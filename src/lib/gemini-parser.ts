import { GoogleGenAI, Type } from "@google/genai";
import { PDFDocument } from "pdf-lib";
import type { ParsedExam } from "@/lib/types";

const extractionInstructions = `
Anda adalah mesin ekstraksi dokumen ujian. Keluarkan hanya compact JSON sesuai skema, tanpa Markdown atau whitespace berlebihan.
Proses hanya isi halaman yang diberikan dan pertahankan nomor soal asli; jangan mulai ulang penomoran untuk setiap batch.
1. Abaikan dan buang total seluruh header/kop surat berulang di bagian atas setiap halaman (termasuk nama lembaga, label seperti "PAKET 2", dan teks sejenis), footer berulang di bagian bawah halaman, nomor halaman, serta watermark.
2. Abaikan dan buang teks watermark diagonal atau berulang di tengah halaman, terutama URL promosi seperti "www.ruangparabintang.com" atau URL serupa; jangan pernah menganggap teks semacam itu sebagai isi soal.
3. Perbaiki teks yang terpotong baris atau salah spasi akibat layout PDF kolom ganda.
4. Semua rumus matematika, satuan fisika berpangkat/simbol Yunani, serta rumus dan reaksi kimia (termasuk subscript/ion) wajib menjadi LaTeX standar di dalam $...$ (inline) atau $$...$$ (display).
5. Jika soal merujuk pada gambar, grafik, atau diagram yang tidak dapat direpresentasikan sebagai teks, isi catatan_gambar dengan deskripsi singkat letak gambar untuk penyisipan manual.
Pertahankan makna dan urutan soal. Jangan mengarang isi yang tidak terbaca.
`;

const fallbackModels = ["gemini-2.5-flash-lite", "gemini-2.0-flash"];
const pageBatchSize = 4;
const maxConcurrentBatches = 3;
const requestTimeoutMs = 20_000;
const totalExtractionBudgetMs = 45_000;

const responseSchema = {
  type: Type.OBJECT,
  properties: {
    judul_dokumen: { type: Type.STRING },
    mata_pelajaran: { type: Type.STRING },
    pilihan_ganda: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          nomor: { type: Type.INTEGER },
          pertanyaan: { type: Type.STRING },
          opsi_a: { type: Type.STRING },
          opsi_b: { type: Type.STRING },
          opsi_c: { type: Type.STRING },
          opsi_d: { type: Type.STRING },
          opsi_e: { type: Type.STRING },
          passage: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          catatan_gambar: { type: Type.STRING },
        },
        required: ["nomor", "pertanyaan", "opsi_a", "opsi_b", "opsi_c", "opsi_d"],
      },
    },
    essay: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          nomor: { type: Type.INTEGER },
          pertanyaan: { type: Type.STRING },
          passage: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          catatan_gambar: { type: Type.STRING },
        },
        required: ["nomor", "pertanyaan"],
      },
    },
  },
  required: ["judul_dokumen", "mata_pelajaran", "pilihan_ganda", "essay"],
};

export async function extractExamFromPdf(pdf: Buffer): Promise<ParsedExam> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");

  const ai = new GoogleGenAI({ apiKey });
  const deadline = Date.now() + totalExtractionBudgetMs;
  const sourcePdf = await PDFDocument.load(pdf);
  if (sourcePdf.getPageCount() <= pageBatchSize) {
    return extractExamChunk(pdf, ai, deadline);
  }

  const chunks = await splitPdfIntoChunks(sourcePdf);
  const exams: ParsedExam[] = new Array(chunks.length);
  let nextChunkIndex = 0;
  const workers = Array.from(
    { length: Math.min(maxConcurrentBatches, chunks.length) },
    async () => {
      while (true) {
        const index = nextChunkIndex;
        nextChunkIndex += 1;
        if (index >= chunks.length) return;
        exams[index] = await extractExamChunk(chunks[index], ai, deadline);
      }
    },
  );
  const results = await Promise.allSettled(workers);
  const failure = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failure) throw failure.reason;

  return mergeChunkExams(exams);
}

async function extractExamChunk(
  pdf: Buffer,
  ai: GoogleGenAI,
  deadline: number,
): Promise<ParsedExam> {
  const result = await generateWithFallback(ai, pdf, deadline);
  const text = result.text;
  if (!text) throw new Error("Gemini returned an empty extraction response.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(sanitizeGeminiJson(text));
  } catch (error) {
    throw new Error(
      `Gemini returned invalid JSON for an exam page batch: ${getErrorMessage(error)}`,
    );
  }

  if (!isParsedExam(parsed)) {
    throw new Error("Gemini response does not match the expected exam schema.");
  }
  return addQuestionDefaults(parsed);
}

async function splitPdfIntoChunks(sourcePdf: PDFDocument): Promise<Buffer[]> {
  const chunks: Buffer[] = [];
  const pageCount = sourcePdf.getPageCount();

  for (let start = 0; start < pageCount; start += pageBatchSize) {
    const end = Math.min(start + pageBatchSize, pageCount);
    const chunk = await PDFDocument.create();
    const pages = await chunk.copyPages(
      sourcePdf,
      Array.from({ length: end - start }, (_, offset) => start + offset),
    );
    for (const page of pages) chunk.addPage(page);
    chunks.push(Buffer.from(await chunk.save()));
  }

  return chunks;
}

function mergeChunkExams(exams: ParsedExam[]): ParsedExam {
  const multipleChoice = new Map<number, ParsedExam["pilihan_ganda"][number]>();
  const essay = new Map<number, ParsedExam["essay"][number]>();

  for (const exam of exams) {
    for (const question of exam.pilihan_ganda) {
      const current = multipleChoice.get(question.nomor);
      multipleChoice.set(
        question.nomor,
        current ? mergeMultipleChoiceQuestions(current, question) : question,
      );
    }
    for (const question of exam.essay) {
      const current = essay.get(question.nomor);
      essay.set(question.nomor, current ? mergeEssayQuestions(current, question) : question);
    }
  }

  return {
    judul_dokumen: exams.find((exam) => exam.judul_dokumen.trim())?.judul_dokumen ?? "",
    mata_pelajaran: exams.find((exam) => exam.mata_pelajaran.trim())?.mata_pelajaran ?? "",
    pilihan_ganda: [...multipleChoice.values()].sort((first, second) => first.nomor - second.nomor),
    essay: [...essay.values()].sort((first, second) => first.nomor - second.nomor),
  };
}

function mergeMultipleChoiceQuestions(
  first: ParsedExam["pilihan_ganda"][number],
  second: ParsedExam["pilihan_ganda"][number],
): ParsedExam["pilihan_ganda"][number] {
  return {
    ...first,
    pertanyaan: longerText(first.pertanyaan, second.pertanyaan),
    passage: longerText(first.passage ?? "", second.passage ?? ""),
    options: [...new Set([...(first.options ?? []), ...(second.options ?? [])])],
    opsi_a: longerText(first.opsi_a, second.opsi_a),
    opsi_b: longerText(first.opsi_b, second.opsi_b),
    opsi_c: longerText(first.opsi_c, second.opsi_c),
    opsi_d: longerText(first.opsi_d, second.opsi_d),
    opsi_e: longerText(first.opsi_e ?? "", second.opsi_e ?? "") || undefined,
    catatan_gambar: first.catatan_gambar || second.catatan_gambar,
  };
}

function mergeEssayQuestions(
  first: ParsedExam["essay"][number],
  second: ParsedExam["essay"][number],
): ParsedExam["essay"][number] {
  return {
    ...first,
    pertanyaan: longerText(first.pertanyaan, second.pertanyaan),
    passage: longerText(first.passage ?? "", second.passage ?? ""),
    options: [...new Set([...(first.options ?? []), ...(second.options ?? [])])],
    catatan_gambar: first.catatan_gambar || second.catatan_gambar,
  };
}

function longerText(first: string, second: string): string {
  return second.length > first.length ? second : first;
}

function addQuestionDefaults(exam: ParsedExam): ParsedExam {
  return {
    ...exam,
    pilihan_ganda: exam.pilihan_ganda.map((question) => ({
      ...question,
      passage: question.passage ?? "",
      options: question.options ?? [],
    })),
    essay: exam.essay.map((question) => ({
      ...question,
      passage: question.passage ?? "",
      options: question.options ?? [],
    })),
  };
}

function sanitizeGeminiJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const source = fenced ? fenced[1] : trimmed;
  let sanitized = "";
  let insideString = false;
  let escaped = false;

  for (const character of source) {
    const code = character.charCodeAt(0);
    if (insideString && code < 0x20) continue;
    if (
      !insideString &&
      code < 0x20 &&
      character !== "\n" &&
      character !== "\r" &&
      character !== "\t"
    ) {
      continue;
    }

    sanitized += character;
    if (insideString && escaped) {
      escaped = false;
    } else if (insideString && character === "\\") {
      escaped = true;
    } else if (character === '"') {
      insideString = !insideString;
    }
  }

  return removeTrailingCommas(sanitized);
}

function removeTrailingCommas(json: string): string {
  let result = "";
  let insideString = false;
  let escaped = false;

  for (let index = 0; index < json.length; index += 1) {
    const character = json[index];
    if (insideString && escaped) {
      result += character;
      escaped = false;
      continue;
    }
    if (insideString && character === "\\") {
      result += character;
      escaped = true;
      continue;
    }
    if (character === '"') insideString = !insideString;

    if (!insideString && character === ",") {
      let next = index + 1;
      while (/\s/.test(json[next] ?? "")) next += 1;
      if (json[next] === "}" || json[next] === "]") continue;
    }
    result += character;
  }

  return result;
}

async function generateWithFallback(ai: GoogleGenAI, pdf: Buffer, deadline: number) {
  const primaryModel = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const models = [...new Set([primaryModel, ...fallbackModels])];
  const attemptedModels: string[] = [];
  const encodedPdf = pdf.toString("base64");
  let lastError: unknown = new Error("No Gemini model request completed.");

  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const model = models[modelIndex];
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const timeout = Math.min(requestTimeoutMs, remaining);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);
      attemptedModels.push(model);

      try {
        return await ai.models.generateContent({
          model,
          contents: [
            {
              inlineData: {
                mimeType: "application/pdf",
                data: encodedPdf,
              },
            },
            { text: "Ekstrak seluruh soal dari PDF ini sesuai instruksi dan skema." },
          ],
          config: {
            systemInstruction: extractionInstructions,
            responseMimeType: "application/json",
            responseSchema,
            thinkingConfig: { thinkingBudget: 0 },
            httpOptions: {
              timeout,
              retryOptions: { attempts: 1 },
            },
            abortSignal: controller.signal,
          },
        });
      } catch (error) {
        lastError = error;
        if (!controller.signal.aborted && !isFallbackError(error)) throw error;
      } finally {
        clearTimeout(timeoutId);
      }
      break;
    }
  }

  const status = getGeminiStatus(lastError);
  const details = getErrorMessage(lastError);
  throw new Error(
    `Gemini extraction failed after trying models ${attemptedModels.join(" -> ")}. ` +
      `The shared extraction budget was ${totalExtractionBudgetMs}ms. ` +
      `Last API error${status ? ` (${status})` : ""}: ${details}`,
  );
}

function isFallbackError(error: unknown): boolean {
  const status = getGeminiStatus(error);
  if (status === 429 || status === 503 || status === 504) return true;
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : "";
  const message = typeof record.message === "string" ? record.message : "";
  return (
    name === "AbortError" ||
    name === "TimeoutError" ||
    /\b(timeout|timed out|deadline exceeded)\b/i.test(message)
  );
}

function getGeminiStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") {
    return parseStatus(error);
  }

  const record = error as Record<string, unknown>;
  const response =
    record.response && typeof record.response === "object"
      ? (record.response as Record<string, unknown>)
      : undefined;
  for (const candidate of [
    record.status,
    record.statusCode,
    record.code,
    response?.status,
  ]) {
    const status = parseStatus(candidate);
    if (status !== undefined) return status;
  }

  return parseStatus(record.message);
}

function parseStatus(value: unknown): number | undefined {
  if (typeof value === "number" && [429, 503, 504].includes(value)) return value;
  if (typeof value !== "string") return undefined;
  if (value.toUpperCase().includes("DEADLINE_EXCEEDED")) return 504;
  if (value.toUpperCase().includes("UNAVAILABLE")) return 503;
  if (value.toUpperCase().includes("RESOURCE_EXHAUSTED")) return 429;
  const match = value.match(/\b(429|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return String(error);
}

function isParsedExam(value: unknown): value is ParsedExam {
  if (!value || typeof value !== "object") return false;
  const exam = value as Record<string, unknown>;
  const isStringArray = (value: unknown) =>
    Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
  const isQuestion = (value: unknown, multipleChoice: boolean) => {
    if (!value || typeof value !== "object") return false;
    const question = value as Record<string, unknown>;
    if (
      typeof question.nomor !== "number" ||
      typeof question.pertanyaan !== "string" ||
      (typeof question.passage !== "undefined" &&
        typeof question.passage !== "string") ||
      (typeof question.options !== "undefined" &&
        !isStringArray(question.options))
    ) {
      return false;
    }
    return (
      !multipleChoice ||
      ["opsi_a", "opsi_b", "opsi_c", "opsi_d"].every(
        (key) => typeof question[key] === "string",
      )
    );
  };

  return (
    typeof exam.judul_dokumen === "string" &&
    typeof exam.mata_pelajaran === "string" &&
    Array.isArray(exam.pilihan_ganda) &&
    Array.isArray(exam.essay) &&
    exam.pilihan_ganda.every((item: unknown) => isQuestion(item, true)) &&
    exam.essay.every((item: unknown) => isQuestion(item, false))
  );
}
