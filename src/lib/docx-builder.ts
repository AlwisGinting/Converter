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
  const passageTracker = { previous: "" };
  const questionsXml = buildMultipleChoiceXml(safeExam, passageTracker);
  const essayXml = buildEssayXml(safeExam, passageTracker);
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
      questionsXml: hasQuestionLoop ? questionsXml : "",
      essayXml: hasQuestionLoop ? essayXml : "",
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
        ? [sectionHeading("PILIHAN GANDA"), questionsXml]
        : []),
      ...(safeExam.essay.length > 0
        ? [sectionHeading("ESSAY"), essayXml]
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

interface PassageTracker {
  previous: string;
}

interface ParagraphOptions {
  before?: number;
  after?: number;
  line?: number;
  left?: number;
  hanging?: number;
  align?: "left" | "both";
  keepNext?: boolean;
}

const examRunProperties =
  '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Times New Roman" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/>';

function buildMultipleChoiceXml(
  exam: ParsedExam,
  passageTracker: PassageTracker,
): string {
  const paragraphs = exam.pilihan_ganda.flatMap((question) => {
    const result = passageParagraphs(question.passage ?? "", passageTracker);
    result.push(questionParagraph(question.nomor, question.pertanyaan));
    const availableChoices: [string, string][] = [
      ["A", question.opsi_a],
      ["B", question.opsi_b],
      ["C", question.opsi_c],
      ["D", question.opsi_d],
      ...(question.opsi_e ? [["E", question.opsi_e] as [string, string]] : []),
    ];
    let choices = availableChoices.filter(([, value]) => value.trim().length > 0);
    if (question.options?.length && choices.length === 0) {
      choices = question.options.map(
        (value, index) =>
          [String.fromCharCode(65 + index), value] as [string, string],
      );
    }

    for (const [index, [label, value]] of choices.entries()) {
      result.push(
        paragraph(
          styledRuns(
            `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(label)}. </w:t></w:r>`,
          ) + formulaRuns(value),
          {
            before: 0,
            after: index === choices.length - 1 ? 160 : 40,
            left: 720,
            hanging: 360,
            align: "left",
          },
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
    : paragraph(formulaRuns("Tidak ada soal pilihan ganda yang terdeteksi."));
}

function buildEssayXml(exam: ParsedExam, passageTracker: PassageTracker): string {
  const paragraphs = exam.essay.flatMap((question) => {
    const result = passageParagraphs(question.passage ?? "", passageTracker);
    result.push(questionParagraph(question.nomor, question.pertanyaan));
    if (question.catatan_gambar) {
      result.push(noteParagraph(question.catatan_gambar));
    }
    return result;
  });

  return paragraphs.length > 0
    ? paragraphs.join("")
    : paragraph(formulaRuns("Tidak ada soal esai yang terdeteksi."));
}

function sectionHeading(title: string): string {
  const runs = styledRuns(
    `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r>`,
  );
  return paragraph(runs, { before: 240, after: 120, align: "left", keepNext: true });
}

function passageParagraphs(passage: string, tracker: PassageTracker): string[] {
  if (!passage.trim()) return [];
  if (tracker.previous && passageSimilarity(tracker.previous, passage) > 0.85) return [];

  tracker.previous = passage;
  const label = styledRuns(
    '<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Bacalah teks berikut untuk menjawab soal terkait:</w:t></w:r>',
  );
  return [
    paragraph(label, { after: 0, align: "left", keepNext: true }),
    paragraph(formulaRuns(passage), { after: 120, line: 276, align: "both" }),
  ];
}

function questionParagraph(number: number, question: string): string {
  const numberRun = styledRuns(
    `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${number}. </w:t></w:r>`,
  );
  return paragraph(numberRun + formulaRuns(question), {
    before: 120,
    after: 60,
    line: 276,
    left: 360,
    hanging: 360,
    align: "both",
  });
}

function passageSimilarity(first: string, second: string): number {
  const normalize = (value: string) =>
    Array.from(
      value
        .normalize("NFKC")
        .toLocaleLowerCase("id-ID")
        .replace(/[\s\p{P}]/gu, ""),
    );
  const left = normalize(first);
  const right = normalize(second);
  if (left.join("") === right.join("")) return 1;
  if (left.length < 3 || right.length < 3) return 0;
  const grams = (characters: string[]) =>
    new Set(
      Array.from({ length: characters.length - 2 }, (_, index) =>
        characters.slice(index, index + 3).join(""),
      ),
    );
  const leftGrams = grams(left);
  const rightGrams = grams(right);
  let intersection = 0;
  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) intersection += 1;
  }
  return (2 * intersection) / (leftGrams.size + rightGrams.size);
}

function formulaRuns(value: string): string {
  const normalized = normalizeFormulaText(value);
  const scriptExpression = /(\^|_)(?:\{([^{}]*)\}|([+-]?\d+))/g;
  const runs: string[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = scriptExpression.exec(normalized)) !== null) {
    if (match.index > cursor) {
      runs.push(plainTextRuns(normalized.slice(cursor, match.index)));
    }
    const script = (match[2] ?? match[3] ?? "").replace(/[{}$]/g, "");
    if (script) {
      const verticalAlign = match[1] === "^" ? "superscript" : "subscript";
      runs.push(
        `<w:r><w:rPr>${examRunProperties}<w:vertAlign w:val="${verticalAlign}"/></w:rPr><w:t xml:space="preserve">${escapeXml(script)}</w:t></w:r>`,
      );
    }
    cursor = scriptExpression.lastIndex;
  }
  if (cursor < normalized.length) {
    runs.push(plainTextRuns(normalized.slice(cursor)));
  }
  return runs.join("");
}

function normalizeFormulaText(value: string): string {
  let text = value.replace(/\$/g, "").replace(/\\_/g, "_").replace(/\\\^/g, "^");
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const fraction = /\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/.exec(text);
    if (!fraction) break;
    text = text.replace(fraction[0], `(${fraction[1]}) / (${fraction[2]})`);
  }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const root = /\\sqrt\s*\{([^{}]*)\}/.exec(text);
    if (!root) break;
    text = text.replace(root[0], `√(${root[1]})`);
  }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const wrapper = /\\(?:mathrm|text|operatorname|mathbf|mathit|ce)\s*\{([^{}]*)\}/.exec(
      text,
    );
    if (!wrapper) break;
    text = text.replace(wrapper[0], wrapper[1]);
  }

  const commands: Record<string, string> = {
    alpha: "α",
    beta: "β",
    gamma: "γ",
    delta: "δ",
    Delta: "Δ",
    theta: "θ",
    lambda: "λ",
    mu: "μ",
    rho: "ρ",
    Sigma: "Σ",
    sigma: "σ",
    Omega: "Ω",
    omega: "ω",
    pi: "π",
    times: "×",
    cdot: "·",
    div: "÷",
    pm: "±",
    approx: "≈",
    neq: "≠",
    ne: "≠",
    le: "≤",
    leq: "≤",
    ge: "≥",
    geq: "≥",
    infty: "∞",
    rightarrow: "→",
    leftarrow: "←",
    leftrightarrow: "↔",
    degree: "°",
    circ: "°",
    sum: "Σ",
    prod: "Π",
    int: "∫",
    partial: "∂",
    proportional: "∝",
    propto: "∝",
    perp: "⊥",
    parallel: "∥",
    left: "",
    right: "",
    quad: " ",
    qquad: " ",
    displaystyle: "",
    textstyle: "",
  };
  text = text
    .replace(/\\([A-Za-z]+)/g, (command, name: string) => commands[name] ?? "")
    .replace(/\\([%&#{}])/g, "$1")
    .replace(/\\[,;!]/g, " ")
    .replace(/\s+/g, " ");
  return text;
}

function plainTextRuns(value: string): string {
  const cleaned = value.replace(/[{}$]/g, "");
  return styledRuns(textWithLatexToWordRuns(cleaned));
}

function styledRuns(runs: string): string {
  return runs.replace(/<w:r>(?:<w:rPr>)?/g, (runStart) =>
    runStart.endsWith("<w:rPr>")
      ? `${runStart}${examRunProperties}`
      : `<w:r><w:rPr>${examRunProperties}</w:rPr>`,
  );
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
  const runs = styledRuns(
    `<w:r><w:rPr><w:i/><w:color w:val="595959"/></w:rPr><w:t xml:space="preserve">[Catatan gambar: ${escapeXml(note)}]</w:t></w:r>`,
  );
  return paragraph(runs, { after: 120, left: 360, align: "left" });
}

function paragraph(runs: string, options: ParagraphOptions = {}): string {
  const spacing = `<w:spacing w:before="${options.before ?? 0}" w:after="${options.after ?? 0}"${
    options.line ? ` w:line="${options.line}" w:lineRule="auto"` : ""
  }/>`;
  const indent =
    options.left !== undefined
      ? `<w:ind w:left="${options.left}"${
          options.hanging !== undefined ? ` w:hanging="${options.hanging}"` : ""
        }/>`
      : "";
  const alignment = options.align ? `<w:jc w:val="${options.align}"/>` : "";
  const keepNext = options.keepNext ? "<w:keepNext/>" : "";
  return `<w:p><w:pPr><w:pStyle w:val="BodyText"/>${keepNext}${spacing}${indent}${alignment}</w:pPr>${runs}</w:p>`;
}
