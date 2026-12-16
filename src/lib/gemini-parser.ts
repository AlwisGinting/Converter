import { GoogleGenAI, Type, type Model } from "@google/genai";
import { PDFDocument } from "pdf-lib";
import type { ParsedExam } from "@/lib/types";

const extractionInstructions = `
Anda adalah mesin ekstraksi dokumen ujian. Keluarkan hanya compact JSON sesuai skema, tanpa Markdown atau whitespace berlebihan.
Proses hanya isi halaman yang diberikan dan pertahankan urutan serta nomor soal asli persis seperti tercetak; jangan mengurutkan berdasarkan topik atau posisi bacaan, jangan menukar isi antar-nomor, dan jangan mulai ulang penomoran untuk setiap batch.
1. Abaikan dan buang total seluruh header/kop surat berulang di bagian atas setiap halaman (termasuk nama lembaga, label seperti "PAKET 2", dan teks sejenis), footer berulang di bagian bawah halaman, nomor halaman, serta watermark.
2. Abaikan dan buang teks watermark diagonal atau berulang di tengah halaman, terutama URL promosi seperti "www.ruangparabintang.com" atau URL serupa; jangan pernah menganggap teks semacam itu sebagai isi soal.
3. Ekstrak seluruh wacana/bacaan pengantar dan semua isi tabel data secara utuh ke field passage pada soal pertama yang merujuknya, tepat sebelum nomor soal tersebut. Pertahankan keterkaitan bacaan dan nomor soal; jika sumber memuat bacaan genetika/kromosom sebelum soal 8 atau bacaan Indeks Harga/IHK sebelum soal 14, jangan pindahkan bacaan itu ke soal lain. Untuk tabel angka (termasuk tabel data ekonomi seperti konsumsi barang), salin semua baris dan nilai ke dalam baris teks rapi dengan label dan nama kolom tetap jelas; contohnya: "Beras: P0=10.000, Q0=5, Pn=12.000". Jangan memecah atau membuang baris, label, nilai, satuan, maupun judul kolom. Soal berikutnya yang merujuk bacaan yang sama tidak perlu mengulang passage.
4. Perbaiki teks yang terpotong baris atau salah spasi akibat layout kolom ganda atau pemformatan dokumen. Koreksi typo OCR bahasa Indonesia atau simbol kimia umum jika konteksnya jelas, misalnya "meruopakan" menjadi "merupakan", "gugas" menjadi "gugus", "gulatamt" menjadi "glutamat", "planick" menjadi "Planck", "Mansuia" menjadi "Manusia", "Za" menjadi "Zn", dan "jumla" menjadi "jumlah"; benahi juga kapitalisasi kata di tengah kalimat seperti "Ketika" menjadi "ketika". Jangan mengubah angka, simbol, singkatan, maupun istilah yang belum pasti.
5. Jangan keluarkan sintaks LaTeX mentah, tanda dolar, atau kata-kata yang mengeja format seperti "subscript" atau "superscript". Tulis rumus sebagai teks Unicode bersih yang siap cetak di Word: gunakan ×, ÷, ±, ≈, ≠, ≤, ≥, √, π, α, β, γ, Δ, θ, λ, μ, ρ, Σ, Ω, ° serta superscript/subscript Unicode seperti ², ³, ⁻¹, ₀, ₁, ₂, ₃, ₄, ₖ. Ubah notasi verbal seperti "E subscript k" menjadi simbol langsung "Eₖ"; gunakan karakter Unicode yang sesuai tanpa kata "subscript"/"superscript". Contoh: H₂O, CO₂, 10⁻³ m/s², x² + 2x - 3 = 0, dan pecahan sebagai (a + b) / c. Hindari $...$, \\frac, \\sqrt, \\times, \\alpha, ^{2}, dan _{2}.
6. Isi gambar_bbox HANYA jika soal benar-benar memiliki grafik, diagram, peta, atau ilustrasi visual yang perlu disisipkan. Jangan isi bbox untuk teks biasa, tabel teks, simbol, atau rumus. Jika ada objek visual, gunakan kotak ternormalisasi skala 0–1000: {page, ymin, xmin, ymax, xmax}. page adalah nomor halaman 1-based di dalam PDF yang dilampirkan pada permintaan ini. Batas kotak harus mengurung objek visual saja, bukan seluruh halaman. Tetap isi catatan_gambar dengan deskripsi singkat sebagai fallback jika gambar tidak dapat dipotong.
7. Isi tipe_soal dengan salah satu "pilihan_ganda", "pilihan_ganda_kompleks", "benar_salah", "isian_singkat", atau "essay" sesuai bentuk soal. Masukkan soal isian singkat dan uraian ke array essay dengan tipe_soal yang sesuai. Untuk tabel Benar/Salah, ekstrak setiap pernyataan ke pernyataan_bs sebagai {teks, kunci?}; isi kunci hanya jika jawaban memang tercetak pada kunci jawaban sumber.
8. Jika terdapat kunci jawaban atau pembahasan di bagian akhir PDF, ekstrak ke kunci_jawaban pada level root sebagai array {nomor, jawaban, pembahasan?}. Jangan menebak jawaban yang tidak tersedia.
9. Jangan pernah mengubah Pilihan Ganda menjadi Essay hanya karena satu atau beberapa opsinya terpotong, tidak terbaca, atau tidak tersedia. Tetap masukkan ke pilihan_ganda sesuai nomor aslinya dan isi opsi yang tidak terbaca dengan string kosong; jangan mengarang pilihan pengganti. Soal hanya masuk essay jika bentuknya memang uraian atau isian pada dokumen sumber.
Pertahankan makna dan urutan soal. Jangan mengarang isi yang tidak terbaca.
`;

const pageBatchSize = 2;
const maxConcurrentBatches = 4;
const maxPdfPages = 24;
const requestTimeoutMs = 32_000;
const fallbackRequestTimeoutMs = 16_000;
const discoveryTimeoutMs = 5_000;
const totalExtractionBudgetMs = 50_000;
const maxModelsPerBatch = 3;
const modelListCacheTtlMs = 10 * 60 * 1000;
const maxTextInputLength = 80_000;
// Model yang masih tersedia untuk pengguna baru (Des 2026). Model 2.5-flash/pro
// dan 2.0 sudah deprecated/dimatikan dan mengembalikan 404 untuk user baru,
// jadi jangan pernah dicoba lagi sebagai fallback.
const preferredModels = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.1-flash-lite",
];
const deprecatedModelReplacements: Record<string, string> = {
  "gemini-2.5-flash": "gemini-3.5-flash-lite",
  "gemini-2.5-pro": "gemini-3.8-flash",
  "gemini-2.0-flash": "gemini-3.5-flash-lite",
  "gemini-2.0-flash-lite": "gemini-3.1-flash-lite",
  "gemini-3.5-flash": "gemini-3.6-flash",
  "gemini-3.7-flash": "gemini-3.8-flash",
};
function resolveModelName(model: string): string {
  const normalized = model.replace(/^models\//, "").trim().toLowerCase();
  return deprecatedModelReplacements[normalized] ?? normalized;
}
function isUnavailableModel(name: string): boolean {
  return /^(gemini-2\.5-(flash|pro)|gemini-2\.0-|gemini-3\.5-flash$|gemini-3\.7-flash$|gemini-4-argon)/.test(name);
}

type GeminiInput =
  | {
      kind: "inline";
      mimeType: string;
      data: string;
      prompt: string;
    }
  | {
      kind: "text";
      text: string;
      prompt: string;
    };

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
          gambar_bbox: {
            type: Type.OBJECT,
            properties: {
              page: { type: Type.INTEGER },
              ymin: { type: Type.INTEGER },
              xmin: { type: Type.INTEGER },
              ymax: { type: Type.INTEGER },
              xmax: { type: Type.INTEGER },
            },
            required: ["page", "ymin", "xmin", "ymax", "xmax"],
          },
          tipe_soal: {
            type: Type.STRING,
            enum: ["pilihan_ganda", "pilihan_ganda_kompleks", "benar_salah", "isian_singkat", "essay"],
          },
          pernyataan_bs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                teks: { type: Type.STRING },
                kunci: { type: Type.STRING, enum: ["Benar", "Salah"] },
              },
              required: ["teks"],
            },
          },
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
          gambar_bbox: {
            type: Type.OBJECT,
            properties: {
              page: { type: Type.INTEGER },
              ymin: { type: Type.INTEGER },
              xmin: { type: Type.INTEGER },
              ymax: { type: Type.INTEGER },
              xmax: { type: Type.INTEGER },
            },
            required: ["page", "ymin", "xmin", "ymax", "xmax"],
          },
          tipe_soal: {
            type: Type.STRING,
            enum: ["pilihan_ganda", "pilihan_ganda_kompleks", "benar_salah", "isian_singkat", "essay"],
          },
          pernyataan_bs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                teks: { type: Type.STRING },
                kunci: { type: Type.STRING, enum: ["Benar", "Salah"] },
              },
              required: ["teks"],
            },
          },
        },
        required: ["nomor", "pertanyaan"],
      },
    },
    kunci_jawaban: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          nomor: { type: Type.INTEGER },
          jawaban: { type: Type.STRING },
          pembahasan: { type: Type.STRING },
        },
        required: ["nomor", "jawaban"],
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
        const extracted = await extractExamChunk(
          chunks[index].buffer,
          ai,
          deadline,
          apiKey,
        );
        exams[index] = offsetQuestionImagePages(extracted, chunks[index].startPage);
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

export async function extractExamFromText(text: string): Promise<ParsedExam> {
  const normalizedText = text.trim();
  if (!normalizedText) throw new Error("File tidak memuat teks yang dapat dibaca.");
  if (normalizedText.length > maxTextInputLength) {
    throw new Error("Teks dokumen terlalu panjang. Batasi unggahan hingga 80.000 karakter.");
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");
  const ai = new GoogleGenAI({ apiKey });
  return ensureQuestionsDetected(
    await generateWithFallback(
      ai,
      {
        kind: "text",
        text: normalizedText,
        prompt: "Ekstrak seluruh soal dari teks dokumen ini sesuai instruksi dan skema.",
      },
      Date.now() + totalExtractionBudgetMs,
      apiKey,
    ),
  );
}

export async function extractExamFromImage(
  image: Buffer,
  mimeType: string,
): Promise<ParsedExam> {
  if (image.length === 0) throw new Error("File gambar kosong.");
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
    throw new Error("Format gambar yang didukung adalah JPG, PNG, dan WEBP.");
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");
  const ai = new GoogleGenAI({ apiKey });
  return ensureQuestionsDetected(
    await generateWithFallback(
      ai,
      {
        kind: "inline",
        mimeType,
        data: image.toString("base64"),
        prompt: "Ekstrak seluruh soal dari gambar ini sesuai instruksi dan skema.",
      },
      Date.now() + totalExtractionBudgetMs,
      apiKey,
    ),
  );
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
  return generateWithFallback(
    ai,
    {
      kind: "inline",
      mimeType: "application/pdf",
      data: pdf.toString("base64"),
      prompt: "Ekstrak seluruh soal dari PDF ini sesuai instruksi dan skema.",
    },
    deadline,
    apiKey,
  );
}

interface PdfChunk {
  buffer: Buffer;
  startPage: number;
}

async function splitPdfIntoChunks(sourcePdf: PDFDocument): Promise<PdfChunk[]> {
  const chunks: PdfChunk[] = [];
  const pageCount = sourcePdf.getPageCount();

  for (let start = 0; start < pageCount; start += pageBatchSize) {
    const end = Math.min(start + pageBatchSize, pageCount);
    const chunk = await PDFDocument.create();
    const pages = await chunk.copyPages(
      sourcePdf,
      Array.from({ length: end - start }, (_, offset) => start + offset),
    );
    for (const page of pages) chunk.addPage(page);
    chunks.push({ buffer: Buffer.from(await chunk.save()), startPage: start });
  }

  return chunks;
}

function offsetQuestionImagePages(exam: ParsedExam, startPage: number): ParsedExam {
  const applyOffset = <T extends { gambar_bbox?: { page: number } }>(question: T): T => ({
    ...question,
    ...(question.gambar_bbox
      ? { gambar_bbox: { ...question.gambar_bbox, page: question.gambar_bbox.page + startPage } }
      : {}),
  });
  return {
    ...exam,
    pilihan_ganda: exam.pilihan_ganda.map(applyOffset),
    essay: exam.essay.map(applyOffset),
  };
}

function mergeChunkExams(exams: ParsedExam[]): ParsedExam {
  const multipleChoice = new Map<number, ParsedExam["pilihan_ganda"][number]>();
  const essay = new Map<number, ParsedExam["essay"][number]>();
  const answers = new Map<number, NonNullable<ParsedExam["kunci_jawaban"]>[number]>();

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
    for (const answer of exam.kunci_jawaban ?? []) {
      const current = answers.get(answer.nomor);
      answers.set(answer.nomor, {
        ...answer,
        ...(current && current.pembahasan && !answer.pembahasan
          ? { pembahasan: current.pembahasan }
          : {}),
      });
    }
  }

  return {
    judul_dokumen: exams.find((exam) => exam.judul_dokumen.trim())?.judul_dokumen ?? "",
    mata_pelajaran: exams.find((exam) => exam.mata_pelajaran.trim())?.mata_pelajaran ?? "",
    pilihan_ganda: [...multipleChoice.values()].sort((first, second) => first.nomor - second.nomor),
    essay: [...essay.values()].sort((first, second) => first.nomor - second.nomor),
    kunci_jawaban: [...answers.values()].sort((first, second) => first.nomor - second.nomor),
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
    gambar_bbox: first.gambar_bbox ?? second.gambar_bbox,
    tipe_soal: first.tipe_soal ?? second.tipe_soal,
    pernyataan_bs: longerStatementList(first.pernyataan_bs ?? [], second.pernyataan_bs ?? []),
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
    gambar_bbox: first.gambar_bbox ?? second.gambar_bbox,
    tipe_soal: first.tipe_soal ?? second.tipe_soal,
    pernyataan_bs: longerStatementList(first.pernyataan_bs ?? [], second.pernyataan_bs ?? []),
  };
}

function longerStatementList<T>(first: T[], second: T[]): T[] {
  return second.length > first.length ? second : first;
}

function longerText(first: string, second: string): string {
  return second.length > first.length ? second : first;
}

function addQuestionDefaults(exam: ParsedExam): ParsedExam {
  const pilihanGanda = exam.pilihan_ganda.map((question) => ({
    ...question,
    passage: question.passage ?? "",
    options: question.options ?? [],
  }));
  const essay: ParsedExam["essay"] = [];

  for (const question of exam.essay) {
    const options = question.options ?? [];
    const isMisclassifiedMultipleChoice =
      ["pilihan_ganda", "pilihan_ganda_kompleks", "benar_salah"].includes(
        question.tipe_soal ?? "",
      ) || options.length > 0;

    if (isMisclassifiedMultipleChoice) {
      pilihanGanda.push({
        ...question,
        passage: question.passage ?? "",
        options,
        opsi_a: options[0] ?? "",
        opsi_b: options[1] ?? "",
        opsi_c: options[2] ?? "",
        opsi_d: options[3] ?? "",
        ...(options[4] ? { opsi_e: options[4] } : {}),
      });
    } else {
      essay.push({
        ...question,
        passage: question.passage ?? "",
        options,
      });
    }
  }

  return {
    ...exam,
    pilihan_ganda: pilihanGanda.sort((first, second) => first.nomor - second.nomor),
    essay: essay.sort((first, second) => first.nomor - second.nomor),
    kunci_jawaban: exam.kunci_jawaban ?? [],
  };
}

function ensureQuestionsDetected(exam: ParsedExam): ParsedExam {
  if (exam.pilihan_ganda.length === 0 && exam.essay.length === 0) {
    throw new Error(
      "Tidak ada teks soal yang terbaca. File mungkin berupa hasil scan buram atau tidak memuat soal yang dapat diekstrak.",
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
    !isUnavailableModel(name) &&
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
  const preferredIndex = preferredModels.findIndex(
    (model) => name === model || name.startsWith(`${model}-`),
  );
  if (preferredIndex >= 0) return preferredIndex;
  if (name === "gemini-flash-latest") return preferredModels.length;
  // 2.5-flash-lite hanya untuk user lama; taruh paling belakang.
  if (/^gemini-2\.5-flash-lite(?:-\d{3})?$/.test(name)) return preferredModels.length + 2;
  return preferredModels.length + 1;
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
  input: GeminiInput,
  deadline: number,
  apiKey: string,
): Promise<ParsedExam> {
  const primaryModel = process.env.GEMINI_MODEL?.trim() ? resolveModelName(process.env.GEMINI_MODEL) : undefined;
  const attemptedModels: string[] = [];
  let lastError: unknown = new Error("No Gemini model request completed.");
  let sawModelNotFound = false;
  const attemptModel = async (model: string): Promise<ParsedExam | undefined> => {
    if (Date.now() >= deadline) return undefined;
    attemptedModels.push(model);
    // Percobaan pertama diberi waktu lebih panjang (ekstraksi PDF 2 halaman
    // sering >18 detik); fallback dibatasi agar total tetap dalam anggaran.
    const attemptDeadline = Math.min(
      deadline,
      Date.now() + (attemptedModels.length === 1 ? requestTimeoutMs : fallbackRequestTimeoutMs),
    );
    try {
      return await requestAndParseModel(ai, model, input, attemptDeadline);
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

  // Fallback statis dulu: discovery memakan hingga 5 detik dari anggaran dan
  // daftar model Google masih memuat model deprecated yang 404 untuk user baru.
  for (const model of preferredModels) {
    if (attemptedModels.includes(model) || attemptedModels.length >= maxModelsPerBatch) continue;
    const result = await attemptModel(model);
    if (result) return result;
  }

  if (sawModelNotFound && Date.now() < deadline) {
    if (modelListCache?.apiKey === apiKey) modelListCache = null;
    try {
      const refreshedModels = await getAvailableModelNames(ai, apiKey, deadline, true);
      for (const model of refreshedModels) {
        if (
          attemptedModels.includes(model) ||
          attemptedModels.length >= maxModelsPerBatch
        ) {
          continue;
        }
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
  input: GeminiInput,
  deadline: number,
): Promise<ParsedExam> {
  let result;
  try {
    result = await generateForModel(ai, model, input, deadline, true);
  } catch (error) {
    if (!isInvalidArgumentError(error)) throw error;
    result = await generateForModel(ai, model, input, deadline, false);
  }
  return parseExamResponse(result.text ?? "");
}

async function generateForModel(
  ai: GoogleGenAI,
  model: string,
  input: GeminiInput,
  deadline: number,
  includeResponseSchema: boolean,
) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error("Waktu ekstraksi dokumen telah habis.");
  const timeout = Math.min(requestTimeoutMs, remaining);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  try {
    const contents =
      input.kind === "inline"
        ? [
            { inlineData: { mimeType: input.mimeType, data: input.data } },
            { text: input.prompt },
          ]
        : [{ text: `${input.prompt}\n\nIsi dokumen:\n${input.text}` }];
    return await ai.models.generateContent({
      model,
      contents,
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
  const isImageBoundingBox = (value: unknown) => {
    if (!value || typeof value !== "object") return false;
    const box = value as Record<string, unknown>;
    const coordinates = ["ymin", "xmin", "ymax", "xmax"];
    return (
      Number.isInteger(box.page) &&
      Number(box.page) >= 1 &&
      coordinates.every(
        (key) => Number.isInteger(box[key]) && Number(box[key]) >= 0 && Number(box[key]) <= 1000,
      ) &&
      Number(box.ymin) < Number(box.ymax) &&
      Number(box.xmin) < Number(box.xmax)
    );
  };
  const isStatementArray = (value: unknown) =>
    Array.isArray(value) &&
    value.every((item: unknown) => {
      if (!item || typeof item !== "object") return false;
      const statement = item as Record<string, unknown>;
      return (
        typeof statement.teks === "string" &&
        (statement.kunci === undefined ||
          statement.kunci === "Benar" ||
          statement.kunci === "Salah")
      );
    });
  const isQuestionType = (value: unknown) =>
    value === undefined ||
    [
      "pilihan_ganda",
      "pilihan_ganda_kompleks",
      "benar_salah",
      "isian_singkat",
      "essay",
    ].includes(String(value));
  const isQuestion = (value: unknown, multipleChoice: boolean) => {
    if (!value || typeof value !== "object") return false;
    const question = value as Record<string, unknown>;
    if (
      typeof question.nomor !== "number" ||
      typeof question.pertanyaan !== "string" ||
      (typeof question.passage !== "undefined" &&
        typeof question.passage !== "string") ||
      (typeof question.options !== "undefined" &&
        !isStringArray(question.options)) ||
      (question.gambar_bbox !== undefined && !isImageBoundingBox(question.gambar_bbox)) ||
      !isQuestionType(question.tipe_soal) ||
      (question.pernyataan_bs !== undefined &&
        !isStatementArray(question.pernyataan_bs))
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
    exam.essay.every((item: unknown) => isQuestion(item, false)) &&
    (exam.kunci_jawaban === undefined ||
      (Array.isArray(exam.kunci_jawaban) &&
        exam.kunci_jawaban.every((item: unknown) => {
          if (!item || typeof item !== "object") return false;
          const answer = item as Record<string, unknown>;
          return (
            typeof answer.nomor === "number" &&
            typeof answer.jawaban === "string" &&
            (answer.pembahasan === undefined || typeof answer.pembahasan === "string")
          );
        })))
  );
}
