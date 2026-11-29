import { GoogleGenAI, Type, type Model } from "@google/genai";
import { PDFDocument } from "pdf-lib";
import type { ParsedExam } from "@/lib/types";

const extractionInstructions = `
Anda adalah mesin ekstraksi dokumen ujian. Keluarkan hanya compact JSON sesuai skema, tanpa Markdown atau whitespace berlebihan.
Proses hanya isi halaman yang diberikan dan pertahankan nomor soal asli; jangan mulai ulang penomoran untuk setiap batch.
1. Abaikan dan buang total seluruh header/kop surat berulang di bagian atas setiap halaman (termasuk nama lembaga, label seperti "PAKET 2", dan teks sejenis), footer berulang di bagian bawah halaman, nomor halaman, serta watermark.
2. Abaikan dan buang teks watermark diagonal atau berulang di tengah halaman, terutama URL promosi seperti "www.ruangparabintang.com" atau URL serupa; jangan pernah menganggap teks semacam itu sebagai isi soal.
3. Ekstrak seluruh wacana/bacaan pengantar dan semua isi tabel data secara utuh ke field passage pada soal pertama yang merujuknya. Jangan memecah atau membuang baris, label, nilai, satuan, maupun judul kolom tabel. Soal berikutnya yang merujuk bacaan yang sama tidak perlu mengulang passage.
4. Perbaiki teks yang terpotong baris atau salah spasi akibat layout PDF kolom ganda. Koreksi typo OCR ringan hanya jika konteksnya jelas, misalnya "Za" menjadi "Zn" pada rumus kimia, "jumla" menjadi "jumlah", atau kapitalisasi kata di tengah kalimat seperti "Ketika" menjadi "ketika". Jangan mengubah angka, simbol, singkatan, maupun istilah yang belum pasti.
5. Jangan keluarkan sintaks LaTeX mentah atau tanda dolar. Tulis rumus sebagai teks Unicode bersih yang siap cetak di Word: gunakan ×, ÷, ±, ≈, ≠, ≤, ≥, √, π, α, β, γ, Δ, θ, λ, μ, ρ, Σ, Ω, ° serta superscript/subscript Unicode seperti ², ³, ⁻¹, ₀, ₁, ₂, ₃, ₄. Contoh: H₂O, CO₂, 10⁻³ m/s², x² + 2x - 3 = 0, dan pecahan sebagai (a + b) / c. Hindari $...$, \\frac, \\sqrt, \\times, \\alpha, ^{2}, dan _{2}.
6. Jika soal merujuk pada gambar, grafik, atau diagram yang tidak dapat direpresentasikan sebagai teks, isi catatan_gambar dengan deskripsi singkat letak gambar untuk penyisipan manual.
Pertahankan makna dan urutan soal. Jangan mengarang isi yang tidak terbaca.
`;

const pageBatchSize = 4;
const maxConcurrentBatches = 3;
const maxPdfPages = 24;
const requestTimeoutMs = 20_000;
const discoveryTimeoutMs = 5_000;
const totalExtractionBudgetMs = 45_000;
const modelListCacheTtlMs = 10 * 60 * 1000;

let modelListCache: {
  apiKey: string;
  models: string[];
  expiresAt: number;
} | null = null;
let modelListRequest: {
  apiKey: string;
  promise: Promise<string[]>;
} | null = null;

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
  const sourcePdf = await loadPdf(pdf);
  const pageCount = sourcePdf.getPageCount();
  if (pageCount > maxPdfPages) {
    throw new Error(
      `PDF memiliki ${pageCount} halaman. Demi menjaga proses tetap selesai, unggah maksimal 24 halaman per file.`,
    );
  }
  if (sourcePdf.getPageCount() <= pageBatchSize) {
    return ensureQuestionsDetected(
      await extractExamChunk(pdf, ai, deadline, apiKey),
    );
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
        exams[index] = await extractExamChunk(chunks[index], ai, deadline, apiKey);
      }
    },
  );
  const results = await Promise.allSettled(workers);
  const failure = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failure) throw failure.reason;

  return ensureQuestionsDetected(mergeChunkExams(exams));
}

export async function getExamPdfPageCount(pdf: Buffer): Promise<number> {
  const document = await loadPdf(pdf);
  return document.getPageCount();
}

async function loadPdf(pdf: Buffer): Promise<PDFDocument> {
  if (pdf.length === 0) throw new Error("File PDF kosong.");
  try {
    const document = await PDFDocument.load(pdf, { ignoreEncryption: false });
    if (document.getPageCount() === 0) {
      throw new Error("PDF tidak memiliki halaman.");
    }
    return document;
  } catch (error) {
    const message = getErrorMessage(error);
    if (/encrypt|password/i.test(message)) {
      throw new Error("PDF terkunci atau dilindungi kata sandi. Buka kunci PDF lalu unggah kembali.");
    }
    if (/PDF tidak memiliki halaman/.test(message)) throw error;
    throw new Error(`PDF tidak dapat dibaca. Pastikan file PDF tidak rusak. ${message}`);
  }
}

async function extractExamChunk(
  pdf: Buffer,
  ai: GoogleGenAI,
  deadline: number,
  apiKey: string,
): Promise<ParsedExam> {
  return generateWithFallback(ai, pdf, deadline, apiKey);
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

function ensureQuestionsDetected(exam: ParsedExam): ParsedExam {
  if (exam.pilihan_ganda.length === 0 && exam.essay.length === 0) {
    throw new Error(
      "Tidak ada teks soal yang terbaca. PDF mungkin berupa hasil scan buram atau tidak memuat soal yang dapat diekstrak.",
    );
  }
  return exam;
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

class GeminiOutputError extends Error {}

function parseExamResponse(text: string): ParsedExam {
  if (!text.trim()) {
    throw new GeminiOutputError("Model Gemini mengembalikan respons kosong.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(sanitizeGeminiJson(text));
  } catch (error) {
    throw new GeminiOutputError(
      `JSON hasil ekstraksi tidak valid atau terpotong: ${getErrorMessage(error)}`,
    );
  }

  if (!isParsedExam(parsed)) {
    throw new GeminiOutputError(
      "Struktur JSON hasil Gemini tidak sesuai skema soal yang diharapkan.",
    );
  }
  return addQuestionDefaults(parsed);
}

async function getAvailableModelNames(
  ai: GoogleGenAI,
  apiKey: string,
  deadline: number,
  forceRefresh = false,
): Promise<string[]> {
  if (
    !forceRefresh &&
    modelListCache?.apiKey === apiKey &&
    modelListCache.expiresAt > Date.now()
  ) {
    return modelListCache.models;
  }
  if (modelListRequest?.apiKey === apiKey) return modelListRequest.promise;

  const promise = discoverAvailableModels(ai, deadline);
  modelListRequest = { apiKey, promise };
  try {
    const models = await promise;
    modelListCache = {
      apiKey,
      models,
      expiresAt: Date.now() + modelListCacheTtlMs,
    };
    return models;
  } finally {
    if (modelListRequest?.promise === promise) modelListRequest = null;
  }
}

async function discoverAvailableModels(
  ai: GoogleGenAI,
  deadline: number,
): Promise<string[]> {
  const timeout = Math.min(discoveryTimeoutMs, deadline - Date.now());
  if (timeout <= 0) return [];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  try {
    const pager = await ai.models.list({
      config: {
        pageSize: 100,
        httpOptions: { timeout, retryOptions: { attempts: 1 } },
        abortSignal: controller.signal,
      },
    });
    const availableModels: Model[] = [];
    for await (const model of pager) {
      availableModels.push(model);
      if (availableModels.length >= 100) break;
    }

    const eligibleModels = availableModels.filter(isEligibleModel);
    const flashModels = eligibleModels
      .filter((model) => model.name?.toLowerCase().includes("flash"))
      .sort(compareFlashPriority)
      .map(normalizeModelName);
    const proModels = eligibleModels
      .filter(
        (model) =>
          model.name?.toLowerCase().includes("pro") &&
          !/(preview|exp)/i.test(model.name),
      )
      .sort(compareModelRecency)
      .map(normalizeModelName);
    return [...new Set([...flashModels, ...proModels])];
  } finally {
    clearTimeout(timeoutId);
  }
}

function isEligibleModel(model: Model): boolean {
  const name = model.name?.replace(/^models\//, "").toLowerCase() ?? "";
  const supportedActions = model.supportedActions ?? [];
  return (
    name.includes("gemini") &&
    (name.includes("flash") || name.includes("pro")) &&
    !/(audio|live|tts|image|vision|embedding|robotics|exp)/i.test(name) &&
    supportedActions.some((action) => action.toLowerCase() === "generatecontent")
  );
}

function normalizeModelName(model: Model): string {
  return model.name?.replace(/^models\//, "") ?? "";
}

function compareFlashPriority(first: Model, second: Model): number {
  const firstName = normalizeModelName(first).toLowerCase();
  const secondName = normalizeModelName(second).toLowerCase();
  const priorityDifference = getFlashPriority(firstName) - getFlashPriority(secondName);
  return priorityDifference || compareModelRecency(first, second);
}

function getFlashPriority(name: string): number {
  if (/^gemini-3(?:\.|-)/.test(name)) return 0;
  if (/^gemini-2\.5-flash(?:-\d{3})?$/.test(name)) return 1;
  if (name === "gemini-flash-latest") return 2;
  if (/^gemini-2\.0-flash(?:-\d{3})?$/.test(name)) return 3;
  return 4;
}

function compareModelRecency(first: Model, second: Model): number {
  const firstVersion = getModelVersion(first);
  const secondVersion = getModelVersion(second);
  for (let index = 0; index < Math.max(firstVersion.length, secondVersion.length); index += 1) {
    const difference = (secondVersion[index] ?? 0) - (firstVersion[index] ?? 0);
    if (difference !== 0) return difference;
  }

  const firstDate = getModelReleaseDate(first);
  const secondDate = getModelReleaseDate(second);
  if (firstDate !== secondDate) return secondDate.localeCompare(firstDate);
  return (second.version ?? "").localeCompare(first.version ?? "", undefined, {
    numeric: true,
  });
}

function getModelVersion(model: Model): number[] {
  const match = model.name?.match(/gemini-(\d+(?:\.\d+)*)/i);
  return match ? match[1].split(".").map(Number) : [];
}

function getModelReleaseDate(model: Model): string {
  const match = `${model.name ?? ""} ${model.version ?? ""}`.match(
    /(20\d{2})[-.]?(\d{2})[-.]?(\d{2})/,
  );
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
}

async function generateWithFallback(
  ai: GoogleGenAI,
  pdf: Buffer,
  deadline: number,
  apiKey: string,
): Promise<ParsedExam> {
  const primaryModel = process.env.GEMINI_MODEL?.trim();
  const attemptedModels: string[] = [];
  const encodedPdf = pdf.toString("base64");
  let lastError: unknown = new Error("No Gemini model request completed.");
  let sawModelNotFound = false;
  const attemptModel = async (model: string): Promise<ParsedExam | undefined> => {
    if (Date.now() >= deadline) return undefined;
    attemptedModels.push(model);
    try {
      return await requestAndParseModel(ai, model, encodedPdf, deadline);
    } catch (error) {
      lastError = error;
      if (getGeminiStatus(error) === 404) sawModelNotFound = true;
      if (error instanceof GeminiOutputError || isRetryableGeminiError(error)) return undefined;
      throw error;
    }
  };

  if (primaryModel) {
    const result = await attemptModel(primaryModel);
    if (result) return result;
  }

  let availableModels: string[] = [];
  let modelListLoaded = false;
  try {
    availableModels = await getAvailableModelNames(ai, apiKey, deadline);
    modelListLoaded = true;
  } catch (error) {
    lastError = error;
  }
  const models = availableModels.filter((model) => model !== primaryModel);
  if (models.length === 0 && attemptedModels.length === 0 && modelListLoaded) {
    lastError = new Error(
      "Tidak ditemukan model Gemini yang mendukung generateContent untuk API key ini.",
    );
  }

  for (const model of models) {
    const result = await attemptModel(model);
    if (result) return result;
  }

  if (sawModelNotFound && Date.now() < deadline) {
    if (modelListCache?.apiKey === apiKey) modelListCache = null;
    try {
      const refreshedModels = await getAvailableModelNames(ai, apiKey, deadline, true);
      for (const model of refreshedModels) {
        if (attemptedModels.includes(model)) continue;
        const result = await attemptModel(model);
        if (result) return result;
      }
    } catch (error) {
      lastError = error;
    }
  }

  const status = getGeminiStatus(lastError);
  const details = getErrorMessage(lastError);
  throw new Error(
    `Ekstraksi Gemini gagal setelah mencoba model ${attemptedModels.join(" -> ") || "yang tersedia"}. ` +
      `Batas waktu ekstraksi ${totalExtractionBudgetMs} ms. ` +
      `Error terakhir${status ? ` (${status})` : ""}: ${details}`,
  );
}

async function requestAndParseModel(
  ai: GoogleGenAI,
  model: string,
  encodedPdf: string,
  deadline: number,
): Promise<ParsedExam> {
  let result;
  try {
    result = await generateForModel(ai, model, encodedPdf, deadline, true);
  } catch (error) {
    if (!isInvalidArgumentError(error)) throw error;
    result = await generateForModel(ai, model, encodedPdf, deadline, false);
  }
  return parseExamResponse(result.text ?? "");
}

async function generateForModel(
  ai: GoogleGenAI,
  model: string,
  encodedPdf: string,
  deadline: number,
  includeResponseSchema: boolean,
) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error("Waktu ekstraksi PDF telah habis.");
  const timeout = Math.min(requestTimeoutMs, remaining);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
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
        ...(includeResponseSchema ? { responseSchema } : {}),
        maxOutputTokens: 8192,
        httpOptions: {
          timeout,
          retryOptions: { attempts: 1 },
        },
        abortSignal: controller.signal,
      },
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

function isInvalidArgumentError(error: unknown): boolean {
  return (
    getGeminiStatus(error) === 400 &&
    /\bINVALID_ARGUMENT\b|invalid argument/i.test(getNestedErrorText(error))
  );
}

function isRetryableGeminiError(error: unknown): boolean {
  const status = getGeminiStatus(error);
  if (status === 400 && isInvalidArgumentError(error)) return true;
  if ([404, 429, 500, 503, 504].includes(status ?? 0)) return true;
  const details = getNestedErrorText(error);
  return (
    /\b(AbortError|TimeoutError|ECONNRESET)\b/i.test(details) ||
    /\b(fetch failed|network error|timeout|timed out|deadline exceeded)\b/i.test(details)
  );
}

function getGeminiStatus(error: unknown): number | undefined {
  const pending: Array<{ value: unknown; depth: number }> = [{ value: error, depth: 0 }];
  const visited = new Set<object>();
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || current.depth > 4 || !current.value) continue;
    if (typeof current.value !== "object") {
      const status = parseStatus(current.value);
      if (status !== undefined) return status;
      continue;
    }

    const record = current.value as Record<string, unknown>;
    if (visited.has(record)) continue;
    visited.add(record);
    if (Array.isArray(current.value)) {
      for (const item of current.value) {
        pending.push({ value: item, depth: current.depth + 1 });
      }
      continue;
    }
    for (const key of ["status", "statusCode", "code", "message", "reason"]) {
      const status = parseStatus(record[key]);
      if (status !== undefined) return status;
    }
    for (const key of ["response", "data", "error", "errors", "cause"]) {
      if (record[key]) pending.push({ value: record[key], depth: current.depth + 1 });
    }
  }
  return undefined;
}

function parseStatus(value: unknown): number | undefined {
  if (typeof value === "number" && [400, 404, 429, 500, 503, 504].includes(value)) return value;
  if (typeof value !== "string") return undefined;
  if (value.toUpperCase().includes("INVALID_ARGUMENT")) return 400;
  if (value.toUpperCase().includes("NOT_FOUND")) return 404;
  if (value.toUpperCase().includes("INTERNAL")) return 500;
  if (value.toUpperCase().includes("DEADLINE_EXCEEDED")) return 504;
  if (value.toUpperCase().includes("UNAVAILABLE")) return 503;
  if (value.toUpperCase().includes("RESOURCE_EXHAUSTED")) return 429;
  const match = value.match(/\b(400|404|429|500|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

function getNestedErrorText(error: unknown): string {
  const details: string[] = [];
  const pending: Array<{ value: unknown; depth: number }> = [{ value: error, depth: 0 }];
  const visited = new Set<object>();
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || current.depth > 4 || !current.value) continue;
    if (typeof current.value === "string" || typeof current.value === "number") {
      details.push(String(current.value));
      continue;
    }
    if (typeof current.value !== "object") continue;
    const record = current.value as Record<string, unknown>;
    if (visited.has(record)) continue;
    visited.add(record);
    if (Array.isArray(current.value)) {
      for (const item of current.value) {
        pending.push({ value: item, depth: current.depth + 1 });
      }
      continue;
    }
    for (const key of ["name", "code", "status", "message", "reason"]) {
      if (typeof record[key] === "string" || typeof record[key] === "number") {
        details.push(String(record[key]));
      }
    }
    for (const key of ["response", "data", "error", "errors", "cause"]) {
      if (record[key]) pending.push({ value: record[key], depth: current.depth + 1 });
    }
  }
  return details.join(" ");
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
