import { NextResponse } from "next/server";
import { cropQuestionImages } from "@/lib/image-cropper";
import { getExamPdfPageCount } from "@/lib/gemini-parser";
import {
  extractExamFromInput,
  isPdfInput,
  isSupportedExamInput,
} from "@/lib/extractor";
import type {
  EssayQuestion,
  MultipleChoiceQuestion,
  ParsedExam,
  PreviewDocumentResult,
  PreviewParsedExam,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Request harus berisi data form multipart." },
      { status: 400 },
    );
  }

  const uploadedFiles = formData.getAll("files");
  const legacyFile = formData.get("file");
  const values = uploadedFiles.length > 0 ? uploadedFiles : legacyFile ? [legacyFile] : [];
  const files = values.filter((value): value is File => value instanceof File);
  if (values.length === 0 || values.length !== files.length) {
    return NextResponse.json({ error: "Pilih setidaknya satu file soal." }, { status: 400 });
  }
  const invalidFile = files.find(
    (file) => file.size === 0 || !isSupportedExamInput(file.name),
  );
  if (invalidFile) {
    const empty = invalidFile.size === 0;
    return NextResponse.json(
      {
        error: empty
          ? `File "${invalidFile.name}" kosong.`
          : `Format "${invalidFile.name}" tidak didukung. Gunakan PDF, DOCX, DOC, TXT, JPG, PNG, atau WEBP.`,
      },
      { status: empty ? 400 : 415 },
    );
  }
  const oversizedFile = files.find((file) => file.size > 20 * 1024 * 1024);
  if (oversizedFile) {
    return NextResponse.json(
      { error: `File "${oversizedFile.name}" melebihi batas ukuran 20 MB.` },
      { status: 413 },
    );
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
  const outputMode = requestedMode === "merged" ? "merged" : "separate";
  const titleValue = formData.get("title");
  const title = typeof titleValue === "string" ? titleValue.trim() : "";
  const inputBuffers = await Promise.all(
    files.map(async (file) => Buffer.from(await file.arrayBuffer())),
  );
  try {
    await Promise.all(
      inputBuffers.map(async (buffer, index) => {
        if (!isPdfInput(files[index].name)) return;
        const pageCount = await getExamPdfPageCount(buffer);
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

  if (outputMode === "merged") {
    try {
      const exams = await Promise.all(
        inputBuffers.map(async (buffer, index) =>
          extractAndCropExam(buffer, files[index]),
        ),
      );
      const exam = mergeParsedExams(exams, title);
      return NextResponse.json({
        outputMode,
        results: [
          {
            sourceFilename: files.map((file) => file.name).join(", "),
            exam: toPreviewExam(exam),
          },
        ] satisfies PreviewDocumentResult[],
      });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Pratinjau file gagal." },
        { status: 422 },
      );
    }
  }

  const results = await Promise.all(
    files.map(async (file, index): Promise<PreviewDocumentResult> => {
      try {
        const croppedExam = await extractAndCropExam(inputBuffers[index], file);
        const sourceTitle = file.name.replace(/\.[^.]+$/, "").trim();
        return {
          sourceFilename: file.name,
          exam: toPreviewExam({
            ...croppedExam,
            judul_dokumen:
              title && files.length === 1
                ? title
                : title && files.length > 1
                  ? `${title} - ${sourceTitle}`
                  : croppedExam.judul_dokumen,
          }),
        };
      } catch (error) {
        return {
          sourceFilename: file.name,
          error: error instanceof Error ? error.message : "Ekstraksi file gagal.",
        };
      }
    }),
  );
  return NextResponse.json({ outputMode, results });
}

async function cropExamImages(pdfBuffer: Buffer, exam: ParsedExam): Promise<ParsedExam> {
  const questions = await cropQuestionImages(pdfBuffer, [
    ...exam.pilihan_ganda,
    ...exam.essay,
  ]);
  const multipleChoiceCount = exam.pilihan_ganda.length;
  return {
    ...exam,
    pilihan_ganda: questions.slice(0, multipleChoiceCount) as MultipleChoiceQuestion[],
    essay: questions.slice(multipleChoiceCount) as EssayQuestion[],
  };
}

async function extractAndCropExam(
  buffer: Buffer,
  file: File,
): Promise<ParsedExam> {
  const exam = await extractExamFromInput(buffer, file.name);
  return isPdfInput(file.name) ? cropExamImages(buffer, exam) : exam;
}

function toPreviewExam(exam: ParsedExam): PreviewParsedExam {
  const serializeQuestion = <
    T extends MultipleChoiceQuestion | EssayQuestion,
  >(
    question: T,
  ) => ({
    ...question,
    ...(question.gambar_crop
      ? {
          gambar_crop: {
            base64: question.gambar_crop.buffer.toString("base64"),
            width: question.gambar_crop.width,
            height: question.gambar_crop.height,
          },
        }
      : {}),
  });
  return {
    ...exam,
    pilihan_ganda: exam.pilihan_ganda.map(serializeQuestion),
    essay: exam.essay.map(serializeQuestion),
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
