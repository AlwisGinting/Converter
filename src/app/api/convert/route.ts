import { NextResponse } from "next/server";
import { buildExamDocx } from "@/lib/docx-builder";
import { extractExamFromPdf, getExamPdfPageCount } from "@/lib/gemini-parser";
import { uploadExamOutputs } from "@/lib/google-drive";
import { insertConversionHistory } from "@/lib/supabase";
import type { DriveOutputLinks, DriveOutputOptions, ParsedExam } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type ProgressMessage =
  | { type: "progress"; step: number; label: string }
  | {
      type: "complete";
      result: {
        title: string;
        links: { docxUrl: string | null; gdocsUrl: string | null; pdfUrl: string | null };
        totalPg: number;
        totalEssay: number;
        warning?: string;
        directDocx?: { filename: string; base64: string };
      };
    }
  | { type: "error"; message: string };

export async function POST(request: Request): Promise<Response> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Request must contain multipart form data." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Pilih file PDF yang tidak kosong untuk dikonversi." }, { status: 400 });
  }
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    return NextResponse.json({ error: "Hanya file PDF yang didukung." }, { status: 415 });
  }

  const columns = formData.get("columns");
  const paperSize = formData.get("paperSize");
  if (columns !== "1" && columns !== "2") {
    return NextResponse.json({ error: "columns must be 1 or 2." }, { status: 400 });
  }
  if (paperSize !== "A4" && paperSize !== "F4") {
    return NextResponse.json({ error: "paperSize must be A4 or F4." }, { status: 400 });
  }

  const outputOptions: DriveOutputOptions = {
    exportDocx: formData.get("exportDocx") === "true",
    exportGoogleDocs: formData.get("exportGoogleDocs") === "true",
    exportPdf: formData.get("exportPdf") === "true",
  };
  if (
    !outputOptions.exportDocx &&
    !outputOptions.exportGoogleDocs &&
    !outputOptions.exportPdf
  ) {
    return NextResponse.json({ error: "Select at least one output format." }, { status: 400 });
  }

  const titleOverride = formData.get("title");
  const title = typeof titleOverride === "string" ? titleOverride.trim() : "";
  const pdfBuffer = Buffer.from(await file.arrayBuffer());
  let pageCount: number;
  try {
    pageCount = await getExamPdfPageCount(pdfBuffer);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "PDF tidak dapat dibaca. Pastikan file tidak rusak atau terkunci.",
      },
      { status: 400 },
    );
  }
  if (pageCount > 24) {
    return NextResponse.json(
      {
        error: `PDF memiliki ${pageCount} halaman. Agar proses selesai dalam batas waktu, pecah file menjadi maksimal 24 halaman per unggahan.`,
      },
      { status: 413 },
    );
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const send = (message: ProgressMessage) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
      };

      void (async () => {
        let extracted: ParsedExam | undefined;
        try {
          send({ type: "progress", step: 0, label: "Membaca PDF dan menyiapkan ekstraksi" });
          send({ type: "progress", step: 1, label: "Mengekstrak soal dan rumus LaTeX" });
          extracted = await extractExamFromPdf(pdfBuffer);

          send({ type: "progress", step: 2, label: "Menyusun dokumen pada template perusahaan" });
          const built = await buildExamDocx(extracted, {
            columns,
            paperSize,
            title,
          });

          const safeBaseName = built.title
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 120);
          const fileBaseName = safeBaseName || "NusaDoc Exam";

          send({ type: "progress", step: 3, label: "Menyimpan dokumen ke Google Drive" });
          const warnings: string[] = [];
          let links: DriveOutputLinks = { docxUrl: null, gdocsUrl: null, pdfUrl: null };
          let driveFailed = false;
          try {
            links = await uploadExamOutputs(built.buffer, fileBaseName, outputOptions);
          } catch (error) {
            driveFailed = true;
            warnings.push(
              `Google Drive gagal menyimpan file: ${
                error instanceof Error ? error.message : "kesalahan tidak diketahui"
              }`,
            );
          }

          try {
            await insertConversionHistory({
              original_filename: file.name,
              document_title: built.title,
              columns_layout: columns,
              paper_size: paperSize,
              docx_url: links.docxUrl,
              gdocs_url: links.gdocsUrl,
              pdf_url: links.pdfUrl,
              total_pg: extracted.pilihan_ganda.length,
              total_essay: extracted.essay.length,
              status: driveFailed ? "drive_failed" : "success",
            });
          } catch (error) {
            warnings.push(
              `Riwayat Supabase tidak tersimpan: ${
                error instanceof Error ? error.message : "kesalahan tidak diketahui"
              }`,
            );
          }

          send({
            type: "complete",
            result: {
              title: built.title,
              links,
              totalPg: extracted.pilihan_ganda.length,
              totalEssay: extracted.essay.length,
              ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
              ...(driveFailed
                ? {
                    directDocx: {
                      filename: `${fileBaseName}.docx`,
                      base64: built.buffer.toString("base64"),
                    },
                  }
                : {}),
            },
          });
        } catch (error) {
          send({
            type: "error",
            message: error instanceof Error ? error.message : "The conversion failed unexpectedly.",
          });
        } finally {
          controller.close();
        }
      })();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
