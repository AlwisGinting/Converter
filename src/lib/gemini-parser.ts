import { GoogleGenAI, Type } from "@google/genai";
import type { ParsedExam } from "@/lib/types";

const extractionInstructions = `
Anda adalah mesin ekstraksi dokumen ujian. Keluarkan hanya compact JSON sesuai skema, tanpa Markdown atau whitespace berlebihan.
1. Abaikan dan buang total seluruh header/kop surat berulang di bagian atas setiap halaman (termasuk nama lembaga, label seperti "PAKET 2", dan teks sejenis), footer berulang di bagian bawah halaman, nomor halaman, serta watermark.
2. Abaikan dan buang teks watermark diagonal atau berulang di tengah halaman, terutama URL promosi seperti "www.ruangparabintang.com" atau URL serupa; jangan pernah menganggap teks semacam itu sebagai isi soal.
3. Perbaiki teks yang terpotong baris atau salah spasi akibat layout PDF kolom ganda.
4. Semua rumus matematika, satuan fisika berpangkat/simbol Yunani, serta rumus dan reaksi kimia (termasuk subscript/ion) wajib menjadi LaTeX standar di dalam $...$ (inline) atau $$...$$ (display).
5. Jika soal merujuk pada gambar, grafik, atau diagram yang tidak dapat direpresentasikan sebagai teks, isi catatan_gambar dengan deskripsi singkat letak gambar untuk penyisipan manual.
Pertahankan makna dan urutan soal. Jangan mengarang isi yang tidak terbaca.
`;

const fallbackModels = ["gemini-3.0-flash", "gemini-2.0-flash"];
const retryDelayMs = 1_000;
const requestTimeoutMs = 22_000;
const totalRequestBudgetMs = 28_000;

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
  const result = await generateWithFallback(ai, pdf);

  const text = result.text;
  if (!text) throw new Error("Gemini returned an empty extraction response.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Gemini returned invalid JSON for the exam extraction.");
  }

  if (!isParsedExam(parsed)) {
    throw new Error("Gemini response does not match the expected exam schema.");
  }
  return parsed;
}

async function generateWithFallback(ai: GoogleGenAI, pdf: Buffer) {
  const primaryModel = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const models = [...new Set([primaryModel, ...fallbackModels])];
  const attemptedModels: string[] = [];
  const deadline = Date.now() + totalRequestBudgetMs;
  const encodedPdf = pdf.toString("base64");
  let lastError: unknown = new Error("No Gemini model request completed.");
  let primaryRetryUsed = false;

  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const model = models[modelIndex];
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const timeout = Math.min(requestTimeoutMs, remaining);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);
      attemptedModels.push(model);
      let shouldRetryPrimary = false;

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
            httpOptions: {
              timeout,
              retryOptions: { attempts: 1 },
            },
            abortSignal: controller.signal,
          },
        });
      } catch (error) {
        lastError = error;
        if (controller.signal.aborted) break;
        if (!isTemporaryGeminiError(error)) throw error;

        if (modelIndex === 0 && !primaryRetryUsed) {
          primaryRetryUsed = true;
          shouldRetryPrimary = Date.now() + retryDelayMs < deadline;
        }
      } finally {
        clearTimeout(timeoutId);
      }

      if (shouldRetryPrimary) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }
      break;
    }
  }

  const status = getGeminiStatus(lastError);
  const details = getErrorMessage(lastError);
  throw new Error(
    `Gemini extraction failed after trying models ${attemptedModels.join(" -> ")}. ` +
      `The total request budget was ${totalRequestBudgetMs}ms. ` +
      `Last API error${status ? ` (${status})` : ""}: ${details}`,
  );
}

function isTemporaryGeminiError(error: unknown): boolean {
  const status = getGeminiStatus(error);
  return status === 429 || status === 503;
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
  if (typeof value === "number" && (value === 429 || value === 503)) return value;
  if (typeof value !== "string") return undefined;
  if (value.toUpperCase().includes("UNAVAILABLE")) return 503;
  if (value.toUpperCase().includes("RESOURCE_EXHAUSTED")) return 429;
  const match = value.match(/\b(429|503)\b/);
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
  return (
    typeof exam.judul_dokumen === "string" &&
    typeof exam.mata_pelajaran === "string" &&
    Array.isArray(exam.pilihan_ganda) &&
    Array.isArray(exam.essay) &&
    exam.pilihan_ganda.every(
      (item) =>
        !!item &&
        typeof item === "object" &&
        typeof item.nomor === "number" &&
        typeof item.pertanyaan === "string" &&
        ["opsi_a", "opsi_b", "opsi_c", "opsi_d"].every(
          (key) => typeof (item as Record<string, unknown>)[key] === "string",
        ),
    ) &&
    exam.essay.every(
      (item) =>
        !!item &&
        typeof item === "object" &&
        typeof item.nomor === "number" &&
        typeof item.pertanyaan === "string",
    )
  );
}
