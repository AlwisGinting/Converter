import fs from "node:fs/promises";
import path from "node:path";
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import type { ParsedExam } from "@/lib/types";
import { escapeXml, textWithLatexToWordRuns } from "@/lib/math-omml";
import {
  DEFAULT_TEMPLATE,
  FONT_LABELS,
  formatQuestionNumber,
  type ExamTemplateConfig,
} from "@/lib/template-config";

export interface TemplateOptions {
  columns: "1" | "2";
  paperSize: "A4" | "F4";
  title?: string;
  template?: ExamTemplateConfig;
}

let activeTemplate: ExamTemplateConfig = DEFAULT_TEMPLATE;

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

  activeTemplate = options.template ?? DEFAULT_TEMPLATE;
  const safeExam = sanitizeExamText(exam);
  const title = sanitizeXmlText(
    options.title?.trim() || activeTemplate.title.trim() || safeExam.judul_dokumen.trim() || "Soal Ujian",
  );
  const templateZip = new PizZip(templateBuffer);
  const zip = new PizZip(templateBuffer);
  const documentXmlFile = zip.file("word/document.xml");
  if (!documentXmlFile) {
    throw new Error(`Template ${templateName} does not contain word/document.xml.`);
  }
  const templateDocumentXml = documentXmlFile.asText();
  const hasQuestionLoop = /\{#\s*(pilihan_ganda|questions)\s*\}/i.test(templateDocumentXml);
  const templateTagPattern = /\{[#/@^]?\s*[A-Za-z_][\w.]*\s*\}/;
  const hasTemplateTags = Object.keys(zip.files).some((partName) => {
    if (!/^word\/(?:document|header[^/]*|footer[^/]*)\.xml$/i.test(partName)) {
      return false;
    }
    return templateTagPattern.test(zip.file(partName)?.asText() ?? "");
  });
  let normalizedDocumentXml = applyTemplateTextReplacements(
    templateDocumentXml.replace(/JUDUL FILE/gi, escapeXml(title)),
    activeTemplate,
  );
  const imageDrawings = registerQuestionImages(
    zip,
    safeExam,
    options.columns,
    normalizedDocumentXml,
  );
  if (imageDrawings.size > 0) {
    normalizedDocumentXml = ensureDrawingNamespaces(normalizedDocumentXml);
  }
  zip.file("word/document.xml", normalizedDocumentXml);
  const passageTracker = { previous: "" };
  const questionsXml = buildMultipleChoiceXml(safeExam, passageTracker, imageDrawings);
  const shortAnswerQuestions = safeExam.essay.filter(
    (question) => question.tipe_soal === "isian_singkat",
  );
  const essayQuestions = safeExam.essay.filter(
    (question) => question.tipe_soal !== "isian_singkat",
  );
  const shortAnswerXml = buildEssayXml(
    { ...safeExam, essay: shortAnswerQuestions },
    passageTracker,
    imageDrawings,
  );
  const essayXml = buildEssayXml(
    { ...safeExam, essay: essayQuestions },
    passageTracker,
    imageDrawings,
  );
  const allEssayXml = buildEssayXml(safeExam, { previous: "" }, imageDrawings);
  const answerKeyXml = buildAnswerKeyXml(safeExam.kunci_jawaban ?? []);

  let outputZip = zip;
  if (hasTemplateTags) {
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
        essayXml: hasQuestionLoop ? allEssayXml : "",
      });
      outputZip = document.getZip();
    } catch (error) {
      const details = getDocxtemplaterErrorDetails(error);
      if (details.length > 0) {
        throw new Error(`DOCX template rendering failed: ${details.join("; ")}`);
      }
      throw error;
    }
  }

  const renderedDocument = outputZip.file("word/document.xml");
  if (!renderedDocument) {
    throw new Error(`Rendered template ${templateName} does not contain word/document.xml.`);
  }
  const additionalContent = [
    identityAndInstructionsXml(activeTemplate, safeExam.mata_pelajaran),
    ...(!hasQuestionLoop
      ? [
          ...(safeExam.pilihan_ganda.length > 0
            ? [sectionHeading("PILIHAN GANDA"), questionsXml]
            : []),
          ...(shortAnswerQuestions.length > 0
            ? [sectionHeading("ISIAN SINGKAT"), shortAnswerXml]
            : []),
          ...(essayQuestions.length > 0
            ? [sectionHeading("ESSAY"), essayXml]
            : []),
        ]
      : []),
    ...(safeExam.kunci_jawaban?.length ? [answerKeyXml] : []),
  ].join("");
  if (additionalContent) {
    const updatedDocumentXml = insertBeforeFinalSectionProperties(
      renderedDocument.asText(),
      additionalContent,
    );
    outputZip.file(
      "word/document.xml",
      imageDrawings.size > 0
        ? ensureDrawingNamespaces(updatedDocumentXml)
        : updatedDocumentXml,
    );
  } else {
    outputZip.file(
      "word/document.xml",
      imageDrawings.size > 0
        ? ensureDrawingNamespaces(renderedDocument.asText())
        : renderedDocument.asText(),
    );
  }

  for (const partName of Object.keys(outputZip.files)) {
    if (/^word\/(?:header|footer)[^/]*\.xml$/i.test(partName)) {
      const part = outputZip.file(partName);
      if (part) outputZip.file(partName, applyTemplateTextReplacements(part.asText(), activeTemplate));
    }
  }
  assertTemplatePartsPreserved(templateZip, outputZip);
  disableEvenAndOddHeaders(outputZip);
  ensureActiveHeaderWatermarks(outputZip);
  const output = outputZip.generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  return { buffer: output, title };
}

function applyTemplateTextReplacements(xml: string, template: ExamTemplateConfig): string {
  const replacements: [RegExp, string][] = [
    [/SOAL PEMANTAPAN\s*/gi, template.headerRightTop],
    [/BIMBEL FOKUS\s*/gi, ""],
    [/SMA PLUS\s*\/\s*UNGGUL/gi, template.headerRightBottom || template.school],
    [/www\.ruangparabintang\.com/gi, template.showWatermark ? template.watermarkText : ""],
    [/Ruang para bintang membimbing secara online dengan target lulus/gi, template.footerLeft],
    [/Semangat belajar buat kalian semua!/gi, template.footerRight],
  ];
  let result = xml;
  for (const [pattern, value] of replacements) {
    result = result.replace(pattern, escapeXml(value));
  }
  return result;
}

function identityAndInstructionsXml(template: ExamTemplateConfig, subject: string): string {
  const parts: string[] = [];
  if (template.showIdentity && (template.subject || subject || template.className || template.duration)) {
    parts.push(
      paragraph(
        formulaRuns(
          `Mata Pelajaran: ${template.subject || subject || "-"}    Kelas: ${template.className || "-"}    Waktu: ${template.duration || "-"}`,
        ),
        { before: 120, after: 60, align: "left" },
      ),
    );
  }
  if (template.showInstructions && template.instructions.trim()) {
    parts.push(
      paragraph(formulaRuns(template.instructions), { after: 160, align: "both" }),
    );
  }
  return parts.join("");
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
      pernyataan_bs: (question.pernyataan_bs ?? []).map((statement) => ({
        ...statement,
        teks: sanitizeXmlText(statement.teks),
      })),
    })),
    essay: exam.essay.map((question) => ({
      ...question,
      pertanyaan: sanitizeXmlText(question.pertanyaan),
      passage: sanitizeXmlText(question.passage ?? ""),
      options: (question.options ?? []).map(sanitizeXmlText),
      catatan_gambar: question.catatan_gambar
        ? sanitizeXmlText(question.catatan_gambar)
        : undefined,
      pernyataan_bs: (question.pernyataan_bs ?? []).map((statement) => ({
        ...statement,
        teks: sanitizeXmlText(statement.teks),
      })),
    })),
    kunci_jawaban: (exam.kunci_jawaban ?? []).map((answer) => ({
      ...answer,
      jawaban: sanitizeXmlText(answer.jawaban),
      pembahasan: answer.pembahasan ? sanitizeXmlText(answer.pembahasan) : undefined,
    })),
  };
}

function sanitizeXmlText(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/\s*\?{2,}\s*/g, "\n\n");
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
  tabPosition?: number;
}

type ExamQuestion = ParsedExam["pilihan_ganda"][number] | ParsedExam["essay"][number];
type ImageDrawings = ReadonlyMap<ExamQuestion, string>;

function examRunPropertiesValue(): string {
  const font = FONT_LABELS[activeTemplate.fontFamily];
  const halfPoints = Math.round(activeTemplate.fontSize * 2);
  return `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`;
}
const examRunProperties = new Proxy({} as { toString(): string }, {
  get: (_target, prop) => {
    const value = examRunPropertiesValue();
    const member = (value as unknown as Record<string | symbol, unknown>)[prop];
    return typeof member === "function" ? member.bind(value) : member;
  },
}) as unknown as string;

function buildMultipleChoiceXml(
  exam: ParsedExam,
  passageTracker: PassageTracker,
  imageDrawings: ImageDrawings,
): string {
  const paragraphs = exam.pilihan_ganda.flatMap((question) => {
    const result = passageParagraphs(question.passage ?? "", passageTracker);
    const drawing = imageDrawings.get(question);
    if (drawing) result.push(imageParagraph(drawing));
    result.push(questionParagraph(question.nomor, question.pertanyaan));
    if (question.pernyataan_bs?.length) {
      result.push(trueFalseTable(question.pernyataan_bs));
    }
    const availableChoices: [string, string][] = [
      ["A", question.opsi_a],
      ["B", question.opsi_b],
      ["C", question.opsi_c],
      ["D", question.opsi_d],
      ...(question.opsi_e ? [["E", question.opsi_e] as [string, string]] : []),
    ];
    let choices = question.pernyataan_bs?.length
      ? []
      : availableChoices.filter(([, value]) => value.trim().length > 0);
    if (
      !question.pernyataan_bs?.length &&
      question.options?.length &&
      choices.length === 0
    ) {
      choices = question.options.map(
        (value, index) =>
          [String.fromCharCode(65 + index), value] as [string, string],
      );
    }

    for (const [index, [label, value]] of choices.entries()) {
      result.push(
        paragraph(
          styledRuns(
            `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(label)}.</w:t><w:tab/></w:r>`,
          ) + formulaRuns(value),
          {
            before: 0,
            after: index === choices.length - 1 ? 160 : 40,
            left: 720,
            hanging: 360,
            tabPosition: 720,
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

function buildEssayXml(
  exam: ParsedExam,
  passageTracker: PassageTracker,
  imageDrawings: ImageDrawings,
): string {
  const paragraphs = exam.essay.flatMap((question) => {
    const result = passageParagraphs(question.passage ?? "", passageTracker);
    const drawing = imageDrawings.get(question);
    if (drawing) result.push(imageParagraph(drawing));
    result.push(questionParagraph(question.nomor, question.pertanyaan));
    if (question.pernyataan_bs?.length) {
      result.push(trueFalseTable(question.pernyataan_bs));
    }
    if (question.catatan_gambar) {
      result.push(noteParagraph(question.catatan_gambar));
    }
    return result;
  });

  return paragraphs.length > 0
    ? paragraphs.join("")
    : paragraph(formulaRuns("Tidak ada soal esai yang terdeteksi."));
}

function imageParagraph(drawingXml: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="BodyText"/><w:jc w:val="center"/></w:pPr><w:r>${drawingXml}</w:r></w:p>`;
}

function trueFalseTable(
  statements: NonNullable<ExamQuestion["pernyataan_bs"]>,
): string {
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map(
      (side) =>
        `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`,
    )
    .join("");
  const rows = [
    tableRow(["No", "Pernyataan", "Benar / Salah"], true),
    ...statements.map((statement, index) =>
      tableRow([String(index + 1), statement.teks, ""], false),
    ),
  ].join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="700"/><w:gridCol w:w="6200"/><w:gridCol w:w="2000"/></w:tblGrid>${rows}</w:tbl>`;
}

function tableRow(values: [string, string, string], header: boolean): string {
  const widths = [700, 6200, 2000];
  const cells = values
    .map((value, index) => {
      const runs = header
        ? styledRuns(
            `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`,
          )
        : formulaRuns(value);
      return `<w:tc><w:tcPr><w:tcW w:w="${widths[index]}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0"/>${index === 0 || index === 2 ? '<w:jc w:val="center"/>' : ""}</w:pPr>${runs}</w:p></w:tc>`;
    })
    .join("");
  return `<w:tr>${cells}</w:tr>`;
}

function buildAnswerKeyXml(entries: NonNullable<ParsedExam["kunci_jawaban"]>): string {
  const rows = entries
    .map((entry) => {
      const answerPrefix = styledRuns(
        `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(String(entry.nomor))}. Jawaban: </w:t></w:r>`,
      );
      const answer = paragraph(answerPrefix + formulaRuns(entry.jawaban), {
        before: 120,
        after: entry.pembahasan ? 40 : 120,
        left: 360,
        hanging: 360,
      });
      if (!entry.pembahasan?.trim()) return answer;
      const explanationPrefix = styledRuns(
        '<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Pembahasan: </w:t></w:r>',
      );
      return (
        answer +
        paragraph(explanationPrefix + formulaRuns(entry.pembahasan), {
          after: 120,
          left: 360,
        })
      );
    })
    .join("");
  return `<w:p><w:r><w:br w:type="page"/></w:r></w:p>${sectionHeading("KUNCI JAWABAN & PEMBAHASAN")}${rows}`;
}

function sectionHeading(title: string): string {
  const runs = styledRuns(
    `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r>`,
  );
  return paragraph(runs, { before: 240, after: 120, align: "left", keepNext: true });
}

function ensureDrawingNamespaces(xml: string): string {
  const root = /<w:document\b[^>]*>/;
  const match = root.exec(xml);
  if (!match) throw new Error("Template document.xml has no w:document root element.");
  const namespaces: Record<string, string> = {
    wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    a: "http://schemas.openxmlformats.org/drawingml/2006/main",
    pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
    r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  };
  let opening = match[0];
  for (const [prefix, uri] of Object.entries(namespaces)) {
    if (!new RegExp(`\\bxmlns:${prefix}\\s*=`).test(opening)) {
      opening = opening.slice(0, -1) + ` xmlns:${prefix}="${uri}">`;
    }
  }
  return xml.replace(root, opening);
}

function registerQuestionImages(
  zip: PizZip,
  exam: ParsedExam,
  columns: "1" | "2",
  documentXml: string,
): ImageDrawings {
  const questions: ExamQuestion[] = [...exam.pilihan_ganda, ...exam.essay];
  const withCrops = questions.filter(
    (question): question is ExamQuestion & { gambar_crop: NonNullable<ExamQuestion["gambar_crop"]> } =>
      Boolean(question.gambar_crop?.buffer.length),
  );
  const drawings = new Map<ExamQuestion, string>();
  if (withCrops.length === 0) return drawings;

  const relationshipsFile = zip.file("word/_rels/document.xml.rels");
  let relationshipsXml =
    relationshipsFile?.asText() ??
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const relationshipIds = [...relationshipsXml.matchAll(/\bId="rId(\d+)"/g)].map((match) =>
    Number(match[1]),
  );
  let nextRelationshipId = Math.max(0, ...relationshipIds) + 1;
  let nextDrawingId =
    Math.max(
      0,
      ...[...documentXml.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)].map((match) =>
        Number(match[1]),
      ),
    ) + 1;
  const filenameCounts = new Map<string, number>();

  for (const question of withCrops) {
    const crop = question.gambar_crop;
    const baseName = `image_q${Math.max(1, Math.trunc(question.nomor))}`;
    let count = (filenameCounts.get(baseName) ?? 0) + 1;
    let imageName = `${baseName}${count > 1 ? `_${count}` : ""}.png`;
    while (zip.file(`word/media/${imageName}`)) {
      count += 1;
      imageName = `${baseName}_${count}.png`;
    }
    filenameCounts.set(baseName, count);
    const relationshipId = `rId${nextRelationshipId}`;
    nextRelationshipId += 1;
    const target = `media/${imageName}`;
    zip.file(`word/${target}`, crop.buffer);
    relationshipsXml = relationshipsXml.replace(
      "</Relationships>",
      `<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"/></Relationships>`,
    );

    drawings.set(
      question,
      createImageDrawingXml(
        relationshipId,
        nextDrawingId,
        imageName,
        crop.width,
        crop.height,
        columns,
      ),
    );
    nextDrawingId += 1;
  }

  zip.file("word/_rels/document.xml.rels", relationshipsXml);
  const contentTypesFile = zip.file("[Content_Types].xml");
  if (!contentTypesFile) {
    throw new Error("DOCX package is missing [Content_Types].xml.");
  }
  let contentTypesXml = contentTypesFile.asText();
  if (!/\bExtension="png"/i.test(contentTypesXml)) {
    contentTypesXml = contentTypesXml.replace(
      "</Types>",
      '<Default Extension="png" ContentType="image/png"/></Types>',
    );
  }
  zip.file("[Content_Types].xml", contentTypesXml);
  return drawings;
}

function createImageDrawingXml(
  relationshipId: string,
  drawingId: number,
  imageName: string,
  pixelWidth: number,
  pixelHeight: number,
  columns: "1" | "2",
): string {
  const emuPerPixel = 9525;
  const maxWidth = (columns === "1" ? 14 : 6.8) * 360_000;
  const maxHeight = 20 * 360_000;
  const scale = Math.min(
    1,
    maxWidth / (pixelWidth * emuPerPixel),
    maxHeight / (pixelHeight * emuPerPixel),
  );
  const width = Math.max(1, Math.round(pixelWidth * emuPerPixel * scale));
  const height = Math.max(1, Math.round(pixelHeight * emuPerPixel * scale));
  const safeName = escapeXml(imageName);
  return `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${width}" cy="${height}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${drawingId}" name="${safeName}" descr="Ilustrasi soal"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${drawingId}" name="${safeName}"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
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
    `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(formatQuestionNumber(number, activeTemplate.numbering))}</w:t></w:r>`,
  );
  return paragraph(numberRun + formulaRuns(question), {
    before: 120,
    after: 60,
    line: Math.round(240 * activeTemplate.lineSpacing),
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

function assertTemplatePartsPreserved(source: PizZip, output: PizZip): void {
  const protectedPart =
    /^word\/_rels\/(?!document\.xml\.rels$)[^/]+\.rels$|^word\/media\/|^word\/(?:settings|styles)\.xml$/i;
  for (const partName of Object.keys(source.files)) {
    if (source.files[partName].dir || !protectedPart.test(partName)) continue;
    const sourceFile = source.file(partName);
    const outputFile = output.file(partName);
    if (!sourceFile || !outputFile || !sourceFile.asNodeBuffer().equals(outputFile.asNodeBuffer())) {
      throw new Error(`DOCX generation changed protected template part ${partName}.`);
    }
  }

  const originalDocumentXml = source.file("word/document.xml")?.asText() ?? "";
  const generatedDocumentXml = output.file("word/document.xml")?.asText() ?? "";
  const originalSections = [
    ...originalDocumentXml.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g),
  ].map((match) => match[0]);
  const generatedSections = [
    ...generatedDocumentXml.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g),
  ].map((match) => match[0]);
  if (
    originalSections.length !== generatedSections.length ||
    originalSections.some((section, index) => section !== generatedSections[index])
  ) {
    throw new Error("DOCX generation changed section properties from the source template.");
  }

  const originalRelationships =
    source.file("word/_rels/document.xml.rels")?.asText() ?? "";
  const generatedRelationships =
    output.file("word/_rels/document.xml.rels")?.asText() ?? "";
  for (const relationship of originalRelationships.match(/<Relationship\b[^>]*\/>/g) ?? []) {
    if (!generatedRelationships.includes(relationship)) {
      throw new Error("DOCX generation removed a source document relationship.");
    }
  }
}

function ensureActiveHeaderWatermarks(zip: PizZip): void {
  const documentXml = zip.file("word/document.xml")?.asText();
  const relationshipsXml = zip.file("word/_rels/document.xml.rels")?.asText();
  if (!documentXml || !relationshipsXml) {
    throw new Error("DOCX template is missing document header references.");
  }

  const settingsXml = zip.file("word/settings.xml")?.asText() ?? "";
  const evenAndOddHeaders = /<w:evenAndOddHeaders\b/.test(settingsXml);
  const relationshipTargets = new Map<string, string>();
  for (const relationship of relationshipsXml.match(/<Relationship\b[^>]*\/>/g) ?? []) {
    const id = relationship.match(/\bId="([^"]+)"/)?.[1];
    const target = relationship.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target && /^(?:.*\/)?header[^/]*\.xml$/i.test(target)) {
      relationshipTargets.set(id, target);
    }
  }

  const activeHeaderParts = new Set<string>();
  for (const section of documentXml.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g) ?? []) {
    for (const reference of section.match(/<w:headerReference\b[^>]*\/>/g) ?? []) {
      const type = reference.match(/\bw:type="([^"]+)"/)?.[1] ?? "default";
      if (type === "even" && !evenAndOddHeaders) continue;
      if (type === "first" && !/<w:titlePg\b/.test(section)) continue;
      const relationshipId = reference.match(/\br:id="([^"]+)"/)?.[1];
      const target = relationshipId ? relationshipTargets.get(relationshipId) : undefined;
      if (target) {
        activeHeaderParts.add(
          target.startsWith("/")
            ? target.slice(1)
            : target.startsWith("word/")
              ? path.posix.normalize(target)
              : path.posix.normalize(path.posix.join("word", target)),
        );
      }
    }
  }

  const watermarkParagraph =
    '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="1" w:lineRule="exact"/></w:pPr><w:r><w:pict><v:shapetype id="NusaDocWatermarkType" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,0l@8,0m@5,21600l@6,21600e"><v:formulas><v:f eqn="sum #0 0 10800"/><v:f eqn="prod #0 2 1"/><v:f eqn="sum 21600 0 @1"/><v:f eqn="sum 0 0 @2"/><v:f eqn="sum 21600 0 @3"/><v:f eqn="if @0 @3 0"/><v:f eqn="if @0 21600 @1"/><v:f eqn="if @0 0 @2"/><v:f eqn="if @0 @4 21600"/><v:f eqn="mid @5 @6"/><v:f eqn="mid @8 @5"/><v:f eqn="mid @7 @8"/><v:f eqn="mid @6 @7"/><v:f eqn="sum @6 0 @5"/></v:formulas><v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/><v:textpath on="t" fitshape="t"/><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype><v:shape id="NusaDocWatermark" type="#NusaDocWatermarkType" style="position:absolute;margin-left:0;margin-top:0;width:450pt;height:100pt;rotation:315;z-index:-251658240;mso-wrap-edited:f;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" fillcolor="#D9D9D9" stroked="f" o:allowincell="f"><v:fill opacity="0.10"/><v:textpath style="font-family:Calibri;font-size:1pt" string="www.ruangparabintang.com"/><w10:wrap type="none"/><o:lock v:ext="edit" aspectratio="t"/></v:shape></w:pict></w:r></w:p>';

  for (const partName of activeHeaderParts) {
    const headerFile = zip.file(partName);
    if (!headerFile) {
      throw new Error(`DOCX template references missing header part ${partName}.`);
    }
    const headerXml = headerFile.asText();
    if (/www\.ruangparabintang\.com/i.test(headerXml)) continue;

    const rootTag = headerXml.match(/<w:hdr\b[^>]*>/);
    if (!rootTag) {
      throw new Error(`DOCX template header ${partName} has no w:hdr root.`);
    }
    let updatedHeader = rootTag[0];
    for (const [prefix, namespace] of [
      ["v", "urn:schemas-microsoft-com:vml"],
      ["o", "urn:schemas-microsoft-com:office:office"],
      ["w10", "urn:schemas-microsoft-com:office:word"],
    ]) {
      if (!new RegExp(`\\bxmlns:${prefix}=`).test(updatedHeader)) {
        updatedHeader = updatedHeader.replace(
          />$/,
          ` xmlns:${prefix}="${namespace}">`,
        );
      }
    }
    updatedHeader += watermarkParagraph;
    zip.file(partName, headerXml.replace(rootTag[0], updatedHeader));
  }
}

function disableEvenAndOddHeaders(zip: PizZip): void {
  const settingsFile = zip.file("word/settings.xml");
  if (!settingsFile) return;

  const settingsXml = settingsFile
    .asText()
    .replace(
      /<w:evenAndOddHeaders\b[^>]*\/>|<w:evenAndOddHeaders\b[^>]*>[\s\S]*?<\/w:evenAndOddHeaders>/g,
      "",
    );
  zip.file("word/settings.xml", settingsXml);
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
  const tabs = options.tabPosition
    ? `<w:tabs><w:tab w:val="left" w:pos="${options.tabPosition}"/></w:tabs>`
    : "";
  return `<w:p><w:pPr><w:pStyle w:val="BodyText"/>${keepNext}${spacing}${indent}${tabs}${alignment}</w:pPr>${runs}</w:p>`;
}
