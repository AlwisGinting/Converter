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
  const documentXmlFile = zip.file("word/document.xml");
  if (!documentXmlFile) {
    throw new Error(`Template ${templateName} does not contain word/document.xml.`);
  }
  const hasQuestionLoop = /\{#\s*(pilihan_ganda|questions)\s*\}/i.test(
    documentXmlFile.asText(),
  );
  zip.file(
    "word/document.xml",
    documentXmlFile.asText().replace(/JUDUL FILE/gi, "{documentTitle}"),
  );

  let document: Docxtemplater;
  try {
    document = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => "",
    });

    document.render({
      documentTitle: title,
      judul_dokumen: title,
      subject: safeExam.mata_pelajaran,
      conversionDate: new Intl.DateTimeFormat("id-ID", {
        dateStyle: "long",
      }).format(new Date()),
      pilihan_ganda: safeExam.pilihan_ganda,
      questions: safeExam.pilihan_ganda,
      essay: safeExam.essay,
      questionsXml: hasQuestionLoop ? buildMultipleChoiceXml(safeExam) : "",
      essayXml: hasQuestionLoop ? buildEssayXml(safeExam) : "",
    });
  } catch (error) {
    const details = getDocxtemplaterErrorDetails(error);
    if (details.length > 0) {
      throw new Error(`DOCX template rendering failed: ${details.join("; ")}`);
    }
    throw error;
  }

  const outputZip = document.getZip();
  if (!hasQuestionLoop) {
    const renderedDocument = outputZip.file("word/document.xml");
    if (!renderedDocument) {
      throw new Error(`Rendered template ${templateName} does not contain word/document.xml.`);
    }
    const questionContent = [
      ...(safeExam.pilihan_ganda.length > 0
        ? [sectionHeading("PILIHAN GANDA"), buildMultipleChoiceXml(safeExam)]
        : []),
      ...(safeExam.essay.length > 0
        ? [sectionHeading("ESSAY"), buildEssayXml(safeExam)]
        : []),
    ].join("");
    outputZip.file(
      "word/document.xml",
      insertBeforeFinalSectionProperties(renderedDocument.asText(), questionContent),
    );
  }

  const output = outputZip.generate({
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
    const result: string[] = [];
    if (question.passage?.trim()) {
      result.push(
        paragraph(
          `<w:r><w:rPr><w:b/></w:rPr><w:t>Bacaan: </w:t></w:r>${textWithLatexToWordRuns(question.passage)}`,
          true,
        ),
      );
    }
    result.push(
      paragraph(
        `<w:r><w:rPr><w:b/></w:rPr><w:t>${question.nomor}. </w:t></w:r>${textWithLatexToWordRuns(question.pertanyaan)}`,
      ),
    );
    let choices: [string, string][] = [
      ["A", question.opsi_a],
      ["B", question.opsi_b],
      ["C", question.opsi_c],
      ["D", question.opsi_d],
      ...(question.opsi_e ? [["E", question.opsi_e] as [string, string]] : []),
    ];
    if (question.options?.length && choices.every(([, value]) => !value.trim())) {
      choices = question.options.map((value, index) => [
        String.fromCharCode(65 + index),
        value,
      ]);
    }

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
    const result: string[] = [];
    if (question.passage?.trim()) {
      result.push(
        paragraph(
          `<w:r><w:rPr><w:b/></w:rPr><w:t>Bacaan: </w:t></w:r>${textWithLatexToWordRuns(question.passage)}`,
          true,
        ),
      );
    }
    result.push(
      paragraph(
        `<w:r><w:rPr><w:b/></w:rPr><w:t>${question.nomor}. </w:t></w:r>${textWithLatexToWordRuns(question.pertanyaan)}`,
      ),
    );
    if (question.catatan_gambar) {
      result.push(noteParagraph(question.catatan_gambar));
    }
    return result;
  });

  return paragraphs.length > 0
    ? paragraphs.join("")
    : paragraph("<w:r><w:t>Tidak ada soal esai yang terdeteksi.</w:t></w:r>");
}

function sectionHeading(title: string): string {
  return paragraph(`<w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(title)}</w:t></w:r>`);
}

function insertBeforeFinalSectionProperties(xml: string, content: string): string {
  if (!content) return xml;
  const bodyOpen = /<w:body\b[^>]*>/.exec(xml);
  const bodyClose = xml.lastIndexOf("</w:body>");
  if (!bodyOpen || bodyClose < 0) {
    throw new Error("Template document.xml has no valid Word document body.");
  }

  const bodyContentStart = bodyOpen.index + bodyOpen[0].length;
  const bodyContent = xml.slice(bodyContentStart, bodyClose);
  const tags = /<(\/?)([\w:.-]+)\b[^>]*>/g;
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = tags.exec(bodyContent)) !== null) {
    const [, closing, name] = match;
    if (closing) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (name === "w:sectPr" && depth === 0) {
      const index = bodyContentStart + match.index;
      return `${xml.slice(0, index)}${content}${xml.slice(index)}`;
    }
    if (!/\/\s*>$/.test(match[0])) depth += 1;
  }

  return `${xml.slice(0, bodyClose)}${content}${xml.slice(bodyClose)}`;
}

function noteParagraph(note: string): string {
  return paragraph(
    `<w:r><w:rPr><w:i/></w:rPr><w:t>[Catatan gambar: ${escapeXml(note)}]</w:t></w:r>`,
    true,
  );
}

function paragraph(runs: string, indented = false): string {
  const indent = indented ? '<w:ind w:left="360"/>' : "";
  return `<w:p><w:pPr><w:pStyle w:val="BodyText"/><w:spacing w:after="80"/>${indent}</w:pPr>${runs}</w:p>`;
}
