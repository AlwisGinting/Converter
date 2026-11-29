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

  const title = options.title?.trim() || exam.judul_dokumen.trim() || "Soal Ujian";
  const zip = new PizZip(templateBuffer);
  const document = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
  });

  document.render({
    documentTitle: title,
    subject: exam.mata_pelajaran,
    conversionDate: new Intl.DateTimeFormat("id-ID", {
      dateStyle: "long",
    }).format(new Date()),
    questionsXml: buildMultipleChoiceXml(exam),
    essayXml: buildEssayXml(exam),
  });

  const output = document.getZip().generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  return { buffer: output, title };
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
