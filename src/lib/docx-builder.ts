import fs from "node:fs/promises";
import path from "node:path";
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import type { ParsedExam } from "@/lib/types";
import { escapeXml, textWithLatexToWordRuns } from "@/lib/math-omml";

export interface TemplateOptions {
  columns: "1" | "2";
  paperSize: "A4" | "F4";
  title?: string;
}

export async function buildExamDocx(
  exam: ParsedExam,
  options: TemplateOptions,
): Promise<{ buffer: Buffer; title: string }> {
  const templateName = `template_${options.columns}col_${options.paperSize.toLowerCase()}.docx`;
  const templatePath = path.join(process.cwd(), "templates", templateName);
  let templateBuffer: Buffer;
  try {
    templateBuffer = await fs.readFile(templatePath);
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      throw new Error(
        `Template ${templateName} is missing. Run "npm run templates" to generate the starter templates.`,
      );
    }
    throw error;
  }

  const safeExam = sanitizeExamText(exam);
  const title = sanitizeXmlText(
    options.title?.trim() || safeExam.judul_dokumen.trim() || "Soal Ujian",
  );
  const zip = new PizZip(templateBuffer);
  let document: Docxtemplater;
  try {
    document = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => "",
    });

    document.render({
      documentTitle: title,
      subject: safeExam.mata_pelajaran,
      conversionDate: new Intl.DateTimeFormat("id-ID", {
        dateStyle: "long",
      }).format(new Date()),
      questionsXml: buildMultipleChoiceXml(safeExam),
      essayXml: buildEssayXml(safeExam),
    });
  } catch (error) {
    const details = getDocxtemplaterErrorDetails(error);
    if (details.length > 0) {
      throw new Error(`DOCX template rendering failed: ${details.join("; ")}`);
    }
    throw error;
  }

  const output = document.getZip().generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  return { buffer: output, title };
}

function sanitizeExamText(exam: ParsedExam): ParsedExam {
  return {
    ...exam,
    judul_dokumen: sanitizeXmlText(exam.judul_dokumen),
    mata_pelajaran: sanitizeXmlText(exam.mata_pelajaran),
    pilihan_ganda: exam.pilihan_ganda.map((question) => ({
      ...question,
      pertanyaan: sanitizeXmlText(question.pertanyaan),
      passage: sanitizeXmlText(question.passage ?? ""),
      options: (question.options ?? []).map(sanitizeXmlText),
      opsi_a: sanitizeXmlText(question.opsi_a),
      opsi_b: sanitizeXmlText(question.opsi_b),
      opsi_c: sanitizeXmlText(question.opsi_c),
      opsi_d: sanitizeXmlText(question.opsi_d),
      opsi_e: question.opsi_e ? sanitizeXmlText(question.opsi_e) : undefined,
      catatan_gambar: question.catatan_gambar
        ? sanitizeXmlText(question.catatan_gambar)
        : undefined,
    })),
    essay: exam.essay.map((question) => ({
      ...question,
      pertanyaan: sanitizeXmlText(question.pertanyaan),
      passage: sanitizeXmlText(question.passage ?? ""),
      options: (question.options ?? []).map(sanitizeXmlText),
      catatan_gambar: question.catatan_gambar
        ? sanitizeXmlText(question.catatan_gambar)
        : undefined,
    })),
  };
}

function sanitizeXmlText(value: string): string {
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
}

function getDocxtemplaterErrorDetails(error: unknown): string[] {
  if (!error || typeof error !== "object" || !("properties" in error)) return [];
  const properties = error.properties;
  if (!properties || typeof properties !== "object" || !("errors" in properties)) {
    return [];
  }
  const errors = properties.errors;
  if (!Array.isArray(errors)) return [];

  return errors.map((detail) => {
    if (detail instanceof Error) return detail.message;
    if (!detail || typeof detail !== "object") return String(detail);

    const item = detail as Record<string, unknown>;
    const itemProperties =
      item.properties && typeof item.properties === "object"
        ? (item.properties as Record<string, unknown>)
        : {};
    const code = typeof itemProperties.id === "string" ? itemProperties.id : "";
    const tag = typeof itemProperties.xtag === "string" ? itemProperties.xtag : "";
    const message = typeof item.message === "string" ? item.message : "Unknown template error";
    return [code, tag ? `tag "${tag}"` : "", message].filter(Boolean).join(": ");
  });
}

function buildMultipleChoiceXml(exam: ParsedExam): string {
  const paragraphs = exam.pilihan_ganda.flatMap((question) => {
    const result = [
      paragraph(
        `<w:r><w:rPr><w:b/></w:rPr><w:t>${question.nomor}. </w:t></w:r>${textWithLatexToWordRuns(question.pertanyaan)}`,
      ),
    ];
    const choices = [
      ["A", question.opsi_a],
      ["B", question.opsi_b],
      ["C", question.opsi_c],
      ["D", question.opsi_d],
      ...(question.opsi_e ? [["E", question.opsi_e] as [string, string]] : []),
    ];

    for (const [label, value] of choices) {
      result.push(
        paragraph(
          `<w:r><w:t>${label}. </w:t></w:r>${textWithLatexToWordRuns(value)}`,
          true,
        ),
      );
    }
    if (question.catatan_gambar) {
      result.push(noteParagraph(question.catatan_gambar));
    }
    return result;
  });

  return paragraphs.length > 0
    ? paragraphs.join("")
    : paragraph("<w:r><w:t>Tidak ada soal pilihan ganda yang terdeteksi.</w:t></w:r>");
}

function buildEssayXml(exam: ParsedExam): string {
  const paragraphs = exam.essay.flatMap((question) => {
    const result = [
      paragraph(
        `<w:r><w:rPr><w:b/></w:rPr><w:t>${question.nomor}. </w:t></w:r>${textWithLatexToWordRuns(question.pertanyaan)}`,
      ),
    ];
    if (question.catatan_gambar) {
      result.push(noteParagraph(question.catatan_gambar));
    }
    return result;
  });

  return paragraphs.length > 0
    ? paragraphs.join("")
    : paragraph("<w:r><w:t>Tidak ada soal esai yang terdeteksi.</w:t></w:r>");
}

function noteParagraph(note: string): string {
  return paragraph(
    `<w:r><w:rPr><w:i/></w:rPr><w:t>[Catatan gambar: ${escapeXml(note)}]</w:t></w:r>`,
    true,
  );
}

function paragraph(runs: string, indented = false): string {
  const indent = indented ? '<w:ind w:left="360"/>' : "";
  return `<w:p><w:pPr><w:spacing w:after="80"/>${indent}</w:pPr>${runs}</w:p>`;
}
