import { GoogleGenAI, Type } from "@google/genai";
import type { ParsedExam } from "@/lib/types";

const extractionInstructions = `
Anda adalah mesin ekstraksi dokumen ujian. Keluarkan hanya JSON yang sesuai skema.
1. Abaikan dan buang total seluruh header/kop surat berulang di bagian atas setiap halaman (termasuk nama lembaga, label seperti "PAKET 2", dan teks sejenis), footer berulang di bagian bawah halaman, nomor halaman, serta watermark.
2. Abaikan dan buang teks watermark diagonal atau berulang di tengah halaman, terutama URL promosi seperti "www.ruangparabintang.com" atau URL serupa; jangan pernah menganggap teks semacam itu sebagai isi soal.
3. Perbaiki teks yang terpotong baris atau salah spasi akibat layout PDF kolom ganda.
4. Semua rumus matematika, satuan fisika berpangkat/simbol Yunani, serta rumus dan reaksi kimia (termasuk subscript/ion) wajib menjadi LaTeX standar di dalam $...$ (inline) atau $$...$$ (display).
5. Jika soal merujuk pada gambar, grafik, atau diagram yang tidak dapat direpresentasikan sebagai teks, isi catatan_gambar dengan deskripsi singkat letak gambar untuk penyisipan manual.
Pertahankan makna dan urutan soal. Jangan mengarang isi yang tidak terbaca.
`;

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
  const result = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
    contents: [
      {
        inlineData: {
          mimeType: "application/pdf",
          data: pdf.toString("base64"),
        },
      },
      { text: "Ekstrak seluruh soal dari PDF ini sesuai instruksi dan skema." },
    ],
    config: {
      systemInstruction: extractionInstructions,
      responseMimeType: "application/json",
      responseSchema,
    },
  });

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
