import { NextResponse } from "next/server";
import { buildExamDocx } from "@/lib/docx-builder";
import { buildExamPdf } from "@/lib/pdf-builder";
import { getDriveAuthMode, uploadExamOutputs } from "@/lib/google-drive";
import { insertConversionHistory } from "@/lib/supabase";
import type {
  ConversionDocumentResult,
  DriveOutputLinks,
  DriveOutputOptions,
  EssayQuestion,
  MultipleChoiceQuestion,
  ParsedExam,
  PreviewEssayQuestion,
  PreviewMultipleChoiceQuestion,
  PreviewParsedExam,
  QuestionImageCrop,
  StorageDestination,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const maxImageBytes = 8 * 1024 * 1024;
const maxTotalImageBytes = 24 * 1024 * 1024;

interface RenderRequest {
  exam: PreviewParsedExam;
  columns: "1" | "2";
  paperSize: "A4" | "F4";
  outputFormats: {
    docx: boolean;
    googleDocs: boolean;
    pdf: boolean;
  };
  saveToGoogleDrive?: boolean;
  downloadDirect?: boolean;
  storageDestination?: StorageDestination;
  title?: string;
  sourceFilename?: string;
}

export async function POST(request: Request): Promise<Response> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return NextResponse.json({ error: "Request harus berisi JSON yang valid." }, { status: 400 });
  }
  if (!isRenderRequest(value)) {
    return NextResponse.json({ error: "Data dokumen atau konfigurasi tidak valid." }, { status: 400 });
  }

  let exam: ParsedExam;
  try {
    exam = hydrateExam(value.exam);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Data gambar pratinjau tidak valid." },
      { status: 400 },
    );
  }
  const saveToGoogleDrive =
    value.saveToGoogleDrive ?? value.storageDestination !== "direct";
  const downloadDirect =
    value.downloadDirect ?? value.storageDestination !== "google_drive";
  const hasDriveOutput =
    value.outputFormats.docx ||
    value.outputFormats.googleDocs ||
    value.outputFormats.pdf;
  if (!downloadDirect && (!saveToGoogleDrive || !hasDriveOutput)) {
    return NextResponse.json(
      { error: "Pilih setidaknya satu format keluaran." },
      { status: 400 },
    );
  }

  const title = value.title?.trim() || exam.judul_dokumen.trim() || "Soal Ujian";
  const sourceFilename = value.sourceFilename?.trim() || "Pratinjau hasil ekstraksi";
  try {
    const built = await buildExamDocx(exam, {
      columns: value.columns,
      paperSize: value.paperSize,
      title,
    });
    const fileBaseName =
      built.title
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120) || "NusaDoc Exam";
    const outputOptions: DriveOutputOptions = {
      exportDocx: value.outputFormats.docx,
      exportGoogleDocs: value.outputFormats.googleDocs,
      exportPdf: value.outputFormats.pdf,
    };
    const shouldSaveDriveOutputs = saveToGoogleDrive && hasDriveOutput;
    const shouldExportPdfFromDrive =
      downloadDirect &&
      (shouldSaveDriveOutputs || getDriveAuthMode() === "oauth2");
    let links: DriveOutputLinks = { docxUrl: null, gdocsUrl: null, pdfUrl: null };
    let docxBase64: ConversionDocumentResult["docxBase64"];
    let pdfBase64: ConversionDocumentResult["pdfBase64"];
    const warnings: string[] = [];
    let driveFailed = false;
    if (downloadDirect) {
      docxBase64 = built.buffer.toString("base64");
    }
    if (shouldSaveDriveOutputs || shouldExportPdfFromDrive) {
      try {
        const driveResult = await uploadExamOutputs(
          built.buffer,
          fileBaseName,
          shouldSaveDriveOutputs
            ? outputOptions
            : { exportDocx: false, exportGoogleDocs: false, exportPdf: false },
          shouldExportPdfFromDrive,
        );
        links = driveResult.links;
        if (driveResult.warning) warnings.push(driveResult.warning);
        if (shouldExportPdfFromDrive && driveResult.exportedPdf) {
          pdfBase64 = driveResult.exportedPdf.toString("base64");
        }
      } catch (error) {
        driveFailed = shouldSaveDriveOutputs;
        warnings.push(
          `${shouldSaveDriveOutputs ? "Google Drive gagal menyimpan file" : "Ekspor PDF Google Drive gagal"}: ${
            error instanceof Error ? error.message : "kesalahan tidak diketahui"
          }`,
        );
        if (!docxBase64) docxBase64 = built.buffer.toString("base64");
      }
    }
    if (downloadDirect && !pdfBase64) {
      const pdf = await buildExamPdf(exam, built.title, {
        columns: value.columns,
        paperSize: value.paperSize,
      });
      pdfBase64 = pdf.toString("base64");
    }

    try {
      await insertConversionHistory({
        original_filename: sourceFilename,
        document_title: built.title,
        columns_layout: value.columns,
        paper_size: value.paperSize,
        docx_url: links.docxUrl,
        gdocs_url: links.gdocsUrl,
        pdf_url: links.pdfUrl,
        total_pg: exam.pilihan_ganda.length,
        total_essay: exam.essay.length,
        status: driveFailed
          ? "drive_failed"
          : shouldSaveDriveOutputs
            ? "success"
            : "download_direct",
      });
    } catch (error) {
      warnings.push(
        `Riwayat Supabase tidak tersimpan: ${
          error instanceof Error ? error.message : "kesalahan tidak diketahui"
        }`,
      );
    }

    const result: ConversionDocumentResult = {
      sourceFilename,
      title: built.title,
      links,
      totalPg: exam.pilihan_ganda.length,
      totalEssay: exam.essay.length,
      ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
      ...(docxBase64
        ? { docxBase64, docxFilename: `${fileBaseName}.docx` }
        : {}),
      ...(pdfBase64 ? { pdfBase64, pdfFilename: `${fileBaseName}.pdf` } : {}),
    };
    return NextResponse.json({ result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Dokumen DOCX gagal dibuat." },
      { status: 500 },
    );
  }
}

function isRenderRequest(value: unknown): value is RenderRequest {
  if (!isRecord(value) || !isRecord(value.exam) || !isRecord(value.outputFormats)) return false;
  const exam = value.exam;
  const formats = value.outputFormats;
  return (
    (value.columns === "1" || value.columns === "2") &&
    (value.paperSize === "A4" || value.paperSize === "F4") &&
    (value.storageDestination === undefined ||
      value.storageDestination === "direct" ||
      value.storageDestination === "google_drive") &&
    (value.saveToGoogleDrive === undefined ||
      typeof value.saveToGoogleDrive === "boolean") &&
    (value.downloadDirect === undefined ||
      typeof value.downloadDirect === "boolean") &&
    typeof formats.docx === "boolean" &&
    typeof formats.googleDocs === "boolean" &&
    typeof formats.pdf === "boolean" &&
    (value.title === undefined || typeof value.title === "string") &&
    (value.sourceFilename === undefined || typeof value.sourceFilename === "string") &&
    typeof exam.judul_dokumen === "string" &&
    typeof exam.mata_pelajaran === "string" &&
    Array.isArray(exam.pilihan_ganda) &&
    exam.pilihan_ganda.every((question: unknown) => isPreviewQuestion(question, true)) &&
    Array.isArray(exam.essay) &&
    exam.essay.every((question: unknown) => isPreviewQuestion(question, false)) &&
    (exam.kunci_jawaban === undefined ||
      (Array.isArray(exam.kunci_jawaban) &&
        exam.kunci_jawaban.every(
          (answer: unknown) =>
            isRecord(answer) &&
            typeof answer.nomor === "number" &&
            typeof answer.jawaban === "string" &&
            (answer.pembahasan === undefined || typeof answer.pembahasan === "string"),
        )))
  );
}

function isPreviewQuestion(value: unknown, multipleChoice: boolean): boolean {
  if (!isRecord(value)) return false;
  if (
    typeof value.nomor !== "number" ||
    typeof value.pertanyaan !== "string" ||
    (value.passage !== undefined && typeof value.passage !== "string") ||
    (value.catatan_gambar !== undefined && typeof value.catatan_gambar !== "string") ||
    (value.options !== undefined &&
      (!Array.isArray(value.options) ||
        !value.options.every((option: unknown) => typeof option === "string"))) ||
    (value.tipe_soal !== undefined &&
      !["pilihan_ganda", "pilihan_ganda_kompleks", "benar_salah", "essay"].includes(
        String(value.tipe_soal),
      )) ||
    (value.gambar_bbox !== undefined && !isBoundingBox(value.gambar_bbox)) ||
    (value.pernyataan_bs !== undefined &&
      (!Array.isArray(value.pernyataan_bs) ||
        !value.pernyataan_bs.every(
          (statement: unknown) =>
            isRecord(statement) &&
            typeof statement.teks === "string" &&
            (statement.kunci === undefined ||
              statement.kunci === "Benar" ||
              statement.kunci === "Salah"),
        ))) ||
    (value.gambar_crop !== undefined &&
      (!isRecord(value.gambar_crop) ||
        typeof value.gambar_crop.base64 !== "string" ||
        typeof value.gambar_crop.width !== "number" ||
        typeof value.gambar_crop.height !== "number"))
  ) {
    return false;
  }
  if (!multipleChoice) return true;
  return ["opsi_a", "opsi_b", "opsi_c", "opsi_d"].every(
    (key) => typeof value[key] === "string",
  ) && (value.opsi_e === undefined || typeof value.opsi_e === "string");
}

function isBoundingBox(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const coordinates = ["ymin", "xmin", "ymax", "xmax"];
  return (
    Number.isInteger(value.page) &&
    Number(value.page) >= 1 &&
    coordinates.every(
      (key) =>
        Number.isInteger(value[key]) &&
        Number(value[key]) >= 0 &&
        Number(value[key]) <= 1000,
    ) &&
    Number(value.ymin) < Number(value.ymax) &&
    Number(value.xmin) < Number(value.xmax)
  );
}

function hydrateExam(exam: PreviewParsedExam): ParsedExam {
  let totalImageBytes = 0;
  const hydrateImage = (image: { base64: string; width: number; height: number } | undefined):
    QuestionImageCrop | undefined => {
    if (!image) return undefined;
    if (
      image.base64.length > maxImageBytes * 1.4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        image.base64,
      ) ||
      !Number.isInteger(image.width) ||
      !Number.isInteger(image.height) ||
      image.width < 1 ||
      image.height < 1 ||
      image.width > 20_000 ||
      image.height > 20_000
    ) {
      throw new Error("Data gambar pratinjau tidak valid atau terlalu besar.");
    }
    const buffer = Buffer.from(image.base64, "base64");
    if (buffer.length === 0 || buffer.length > maxImageBytes) {
      throw new Error("Ukuran gambar pratinjau melebihi batas 8 MB.");
    }
    totalImageBytes += buffer.length;
    if (totalImageBytes > maxTotalImageBytes) {
      throw new Error("Total gambar pratinjau melebihi batas 24 MB.");
    }
    return { buffer, width: image.width, height: image.height };
  };

  const hydrateMultipleChoice = (
    question: PreviewMultipleChoiceQuestion,
  ): MultipleChoiceQuestion => {
    const { gambar_crop, ...text } = question;
    return {
      ...text,
      ...(gambar_crop ? { gambar_crop: hydrateImage(gambar_crop) } : {}),
    };
  };
  const hydrateEssay = (question: PreviewEssayQuestion): EssayQuestion => {
    const { gambar_crop, ...text } = question;
    return {
      ...text,
      ...(gambar_crop ? { gambar_crop: hydrateImage(gambar_crop) } : {}),
    };
  };
  return {
    ...exam,
    pilihan_ganda: exam.pilihan_ganda.map(hydrateMultipleChoice),
    essay: exam.essay.map(hydrateEssay),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
