import { NextResponse } from "next/server";
import { buildExamDocx } from "@/lib/docx-builder";
import { buildExamPdf } from "@/lib/pdf-builder";
import { getExamPdfPageCount } from "@/lib/gemini-parser";
import {
  extractExamFromInput,
  isPdfInput,
  isSupportedExamInput,
} from "@/lib/extractor";
import { cropQuestionImages } from "@/lib/image-cropper";
import { uploadExamOutputs } from "@/lib/google-drive";
import { insertConversionHistory } from "@/lib/supabase";
import { parseTemplateConfig, type ExamTemplateConfig } from "@/lib/template-config";
import type {
  ConversionBatchResult,
  ConversionDocumentResult,
  ConversionOutputMode,
  DriveOutputLinks,
  DriveOutputOptions,
  ParsedExam,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type ProgressMessage =
  | { type: "progress"; step: number; label: string }
  | { type: "complete"; result: ConversionBatchResult }
  | { type: "error"; message: string };

type ExtractionResult =
  | { success: true; exam: ParsedExam }
  | { success: false; error: string };

export async function POST(request: Request): Promise<Response> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Request harus berisi data form multipart." }, { status: 400 });
  }

  const uploadedFiles = formData.getAll("files");
  const legacyFile = formData.get("file");
  const fileValues = uploadedFiles.length > 0 ? uploadedFiles : legacyFile ? [legacyFile] : [];
  const files = fileValues.filter((value): value is File => value instanceof File);
  if (fileValues.length === 0 || files.length !== fileValues.length) {
    return NextResponse.json({ error: "Pilih setidaknya satu file soal." }, { status: 400 });
  }
  const emptyFile = files.find((file) => file.size === 0);
  if (emptyFile) {
    return NextResponse.json(
      { error: `File "${emptyFile.name}" kosong.` },
      { status: 400 },
    );
  }
  const invalidFile = files.find((file) => !isSupportedExamInput(file.name));
  if (invalidFile) {
    return NextResponse.json(
      {
        error: `Format "${invalidFile.name}" tidak didukung. Gunakan PDF, DOCX, DOC, TXT, JPG, PNG, atau WEBP.`,
      },
      { status: 415 },
    );
  }
  const oversizedFile = files.find((file) => file.size > 20 * 1024 * 1024);
  if (oversizedFile) {
    return NextResponse.json(
      { error: `File "${oversizedFile.name}" melebihi batas ukuran 20 MB.` },
      { status: 413 },
    );
  }

  const columns = formData.get("columns");
  const paperSize = formData.get("paperSize");
  if (columns !== "1" && columns !== "2") {
    return NextResponse.json({ error: "columns harus bernilai 1 atau 2." }, { status: 400 });
  }
  if (paperSize !== "A4" && paperSize !== "F4") {
    return NextResponse.json({ error: "paperSize harus A4 atau F4." }, { status: 400 });
  }

  const requestedMode = formData.get("outputMode");
  if (
    requestedMode !== null &&
    requestedMode !== "separate" &&
    requestedMode !== "merged"
  ) {
    return NextResponse.json(
      { error: "outputMode harus bernilai separate atau merged." },
      { status: 400 },
    );
  }
  const outputMode: ConversionOutputMode =
    requestedMode === "merged" ? "merged" : "separate";

  const requestedStorage = formData.get("storageDestination");
  if (
    requestedStorage !== null &&
    requestedStorage !== "direct" &&
    requestedStorage !== "google_drive"
  ) {
    return NextResponse.json(
      { error: "storageDestination harus bernilai direct atau google_drive." },
      { status: 400 },
    );
  }
  const requestedDriveToggle = formData.get("saveToGoogleDrive");
  const requestedDirectToggle = formData.get("downloadDirect");
  if (
    (requestedDriveToggle !== null &&
      requestedDriveToggle !== "true" &&
      requestedDriveToggle !== "false") ||
    (requestedDirectToggle !== null &&
      requestedDirectToggle !== "true" &&
      requestedDirectToggle !== "false")
  ) {
    return NextResponse.json(
      { error: "Opsi penyimpanan harus bernilai true atau false." },
      { status: 400 },
    );
  }
  const saveToGoogleDrive =
    requestedDriveToggle === null
      ? requestedStorage !== "direct"
      : requestedDriveToggle === "true";
  const downloadDirect =
    requestedDirectToggle === null
      ? requestedStorage === null || requestedStorage === "direct"
      : requestedDirectToggle === "true";
  const outputOptions: DriveOutputOptions = {
    exportDocx: formData.get("exportDocx") === "true",
    exportPdf: formData.get("exportPdf") === "true",
  };
  const hasDriveOutput = outputOptions.exportDocx || outputOptions.exportPdf;
  if (!downloadDirect && (!saveToGoogleDrive || !hasDriveOutput)) {
    return NextResponse.json(
      { error: "Pilih setidaknya satu format keluaran." },
      { status: 400 },
    );
  }

  const template = parseTemplateConfig(formData.get("template"));
  const titleValue = formData.get("title");
  const title = typeof titleValue === "string" ? titleValue.trim() : "";
  const inputBuffers = await Promise.all(
    files.map(async (file) => Buffer.from(await file.arrayBuffer())),
  );
  try {
    await Promise.all(
      inputBuffers.map(async (buffer, index) => {
        if (!isPdfInput(files[index].name)) return;
        let pageCount: number;
        try {
          pageCount = await getExamPdfPageCount(buffer);
        } catch (error) {
          const reason =
            error instanceof Error ? error.message : "PDF tidak dapat dibaca atau terkunci.";
          throw new Error(`File "${files[index].name}": ${reason}`);
        }
        if (pageCount > 24) {
          throw new Error(
            `File "${files[index].name}" memiliki ${pageCount} halaman. Pecah PDF menjadi maksimal 24 halaman per unggahan.`,
          );
        }
      }),
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Salah satu PDF tidak dapat dibaca atau terkunci.",
      },
      { status: 400 },
    );
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const send = (message: ProgressMessage) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
      };

      void (async () => {
        try {
          let results: ConversionDocumentResult[];
          if (outputMode === "merged") {
            send({
              type: "progress",
              step: 0,
              label: `Membaca ${files.length} file dan menyiapkan ekstraksi`,
            });
            const exams = await Promise.all(
              inputBuffers.map(async (buffer, index) => {
                send({
                  type: "progress",
                  step: 1,
                  label: `Mengekstrak ${index + 1}/${files.length}: ${files[index].name}`,
                });
                return extractAndCropExam(buffer, files[index]);
              }),
            );
            const mergedExam = mergeParsedExams(exams, title);
            send({
              type: "progress",
              step: 2,
              label: "Menggabungkan soal dan menyusun satu dokumen",
            });
            send({
              type: "progress",
              step: 3,
              label: saveToGoogleDrive && hasDriveOutput
                ? "Menyimpan dokumen gabungan ke Google Drive"
                : "Menyiapkan file unduhan",
            });
            results = [
              await buildAndSaveExam({
                exam: mergedExam,
                sourceFilename: files.map((file) => file.name).join(", "),
                originalFilename: files.map((file) => file.name).join(", "),
                title: mergedExam.judul_dokumen,
                columns,
                paperSize,
                template,
                outputOptions,
                saveToGoogleDrive,
                downloadDirect,
              }),
            ];
          } else {
            send({
              type: "progress",
              step: 0,
              label: `Membaca ${files.length} file dan menyiapkan ekstraksi`,
            });
            send({
              type: "progress",
              step: 1,
              label: `Mengekstrak soal dari ${files.length} file`,
            });
            const extractions: ExtractionResult[] = await Promise.all(
              files.map(async (file, index) => {
                try {
                  return {
                    success: true as const,
                    exam: await extractAndCropExam(inputBuffers[index], file),
                  };
                } catch (error) {
                  return {
                    success: false as const,
                    error: error instanceof Error ? error.message : "Ekstraksi file gagal.",
                  };
                }
              }),
            );
            send({
              type: "progress",
              step: 2,
              label: "Menyusun dokumen untuk setiap file",
            });
            send({
              type: "progress",
              step: 3,
              label:
                saveToGoogleDrive && hasDriveOutput
                  ? `Menyimpan ${files.length} hasil ke Google Drive`
                  : "Menyiapkan file unduhan",
            });
            results = await Promise.all(
              extractions.map(async (extraction, index) => {
                if (!extraction.success) {
                  return failedResult(files[index].name, extraction.error);
                }
                const sourceTitle = files[index].name.replace(/\.[^.]+$/, "").trim();
                const documentTitle =
                  files.length > 1
                    ? `${title || extraction.exam.judul_dokumen || "Soal"} - ${sourceTitle}`
                    : title;
                try {
                  return await buildAndSaveExam({
                    exam: extraction.exam,
                    sourceFilename: files[index].name,
                    originalFilename: files[index].name,
                    title: documentTitle || extraction.exam.judul_dokumen,
                    columns,
                    paperSize,
                    template,
                    outputOptions,
                    saveToGoogleDrive,
                    downloadDirect,
                  });
                } catch (error) {
                  return failedResult(
                    files[index].name,
                    error instanceof Error ? error.message : "Pembuatan dokumen gagal.",
                  );
                }
              }),
            );
          }

          send({ type: "complete", result: { outputMode, results } });
        } catch (error) {
          send({
            type: "error",
            message: error instanceof Error ? error.message : "Konversi dokumen gagal.",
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

async function cropExamImages(pdfBuffer: Buffer, exam: ParsedExam): Promise<ParsedExam> {
  const questions = await cropQuestionImages(pdfBuffer, [
    ...exam.pilihan_ganda,
    ...exam.essay,
  ]);
  const multipleChoiceCount = exam.pilihan_ganda.length;
  return {
    ...exam,
    pilihan_ganda: questions.slice(0, multipleChoiceCount) as ParsedExam["pilihan_ganda"],
    essay: questions.slice(multipleChoiceCount) as ParsedExam["essay"],
  };
}

async function extractAndCropExam(
  buffer: Buffer,
  file: File,
): Promise<ParsedExam> {
  const exam = await extractExamFromInput(buffer, file.name);
  return isPdfInput(file.name) ? cropExamImages(buffer, exam) : exam;
}

async function buildAndSaveExam({
  exam,
  sourceFilename,
  originalFilename,
  title,
  columns,
  paperSize,
  template,
  outputOptions,
  saveToGoogleDrive,
  downloadDirect,
}: {
  exam: ParsedExam;
  sourceFilename: string;
  originalFilename: string;
  title: string;
  columns: "1" | "2";
  paperSize: "A4" | "F4";
  template?: ExamTemplateConfig;
  outputOptions: DriveOutputOptions;
  saveToGoogleDrive: boolean;
  downloadDirect: boolean;
}): Promise<ConversionDocumentResult> {
  const built = await buildExamDocx(exam, { columns, paperSize, title, template });
  const pdfBuffer = await buildExamPdf(exam, built.title, { columns, paperSize, template });
  const safeBaseName = built.title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const fileBaseName = safeBaseName || "StarEd Studio";
  const warnings: string[] = [];
  let links: DriveOutputLinks = { docxUrl: null, gdocsUrl: null, pdfUrl: null };
  const hasDriveOutput = outputOptions.exportDocx || outputOptions.exportPdf;
  const shouldSaveDriveOutputs = saveToGoogleDrive && hasDriveOutput;
  let docxBase64: ConversionDocumentResult["docxBase64"];
  let pdfBase64: ConversionDocumentResult["pdfBase64"] = downloadDirect
    ? pdfBuffer.toString("base64")
    : undefined;
  let driveFailed = false;

  if (downloadDirect) {
    docxBase64 = built.buffer.toString("base64");
  }
  if (shouldSaveDriveOutputs) {
    try {
      const driveResult = await uploadExamOutputs(
        built.buffer,
        fileBaseName,
        outputOptions,
        pdfBuffer,
      );
      links = driveResult.links;
    } catch (error) {
      driveFailed = shouldSaveDriveOutputs;
      warnings.push(
        `Google Drive gagal menyimpan file: ${
          error instanceof Error ? error.message : "kesalahan tidak diketahui"
        }`,
      );
      if (!docxBase64) docxBase64 = built.buffer.toString("base64");
    }
  }
  try {
    await insertConversionHistory({
      original_filename: originalFilename,
      document_title: built.title,
      columns_layout: columns,
      paper_size: paperSize,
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

  return {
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
}

function mergeParsedExams(exams: ParsedExam[], titleOverride: string): ParsedExam {
  const multipleChoice = exams.flatMap((exam) => exam.pilihan_ganda);
  const essay = exams.flatMap((exam) => exam.essay);
  const subjects = [...new Set(exams.map((exam) => exam.mata_pelajaran.trim()).filter(Boolean))];
  const title =
    titleOverride ||
    exams.find((exam) => exam.judul_dokumen.trim())?.judul_dokumen ||
    "Soal Gabungan";
  const answerKeys: NonNullable<ParsedExam["kunci_jawaban"]> = [];
  let multipleChoiceOffset = 0;
  let essayOffset = 0;
  for (const exam of exams) {
    for (const answer of exam.kunci_jawaban ?? []) {
      const multipleChoiceIndex = exam.pilihan_ganda.findIndex(
        (question) => question.nomor === answer.nomor,
      );
      const essayIndex = exam.essay.findIndex((question) => question.nomor === answer.nomor);
      answerKeys.push({
        ...answer,
        nomor:
          multipleChoiceIndex >= 0
            ? multipleChoiceOffset + multipleChoiceIndex + 1
            : essayIndex >= 0
              ? multipleChoice.length + essayOffset + essayIndex + 1
              : answer.nomor,
      });
    }
    multipleChoiceOffset += exam.pilihan_ganda.length;
    essayOffset += exam.essay.length;
  }

  return {
    judul_dokumen: title,
    mata_pelajaran: subjects.join(" / "),
    pilihan_ganda: multipleChoice.map((question, index) => ({
      ...question,
      nomor: index + 1,
    })),
    essay: essay.map((question, index) => ({
      ...question,
      nomor: multipleChoice.length + index + 1,
    })),
    kunci_jawaban: answerKeys,
  };
}

function failedResult(sourceFilename: string, error: string): ConversionDocumentResult {
  return {
    sourceFilename,
    title: sourceFilename,
    links: { docxUrl: null, gdocsUrl: null, pdfUrl: null },
    totalPg: 0,
    totalEssay: 0,
    error,
  };
}
