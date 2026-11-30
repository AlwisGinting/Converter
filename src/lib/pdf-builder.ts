import fs from "node:fs/promises";
import path from "node:path";
import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import PizZip from "pizzip";
import type { ParsedExam } from "@/lib/types";

interface PdfOptions {
  columns: "1" | "2";
  paperSize: "A4" | "F4";
}

interface TextOptions {
  font?: PDFFont;
  size?: number;
  indent?: number;
  before?: number;
  after?: number;
  lineHeight?: number;
}

interface FooterPdfAssets {
  lines: string[];
  images: PDFImage[];
}

interface TemplatePdfAssets {
  logo?: PDFImage;
  evenLogo?: PDFImage;
  headerLines: string[];
  evenHeaderLines: string[];
  defaultFooter: FooterPdfAssets;
  evenFooter: FooterPdfAssets;
  evenAndOddHeaders: boolean;
}

const symbolFallbacks: Record<string, string> = {
  "×": "x",
  "÷": "/",
  "±": "+/-",
  "≈": "~=",
  "≠": "!=",
  "≤": "<=",
  "≥": ">=",
  "√": "sqrt",
  "π": "pi",
  "α": "alpha",
  "β": "beta",
  "γ": "gamma",
  "δ": "delta",
  "Δ": "Delta",
  "θ": "theta",
  "λ": "lambda",
  "μ": "mu",
  "ρ": "rho",
  "Σ": "Sigma",
  "Ω": "Omega",
  "°": " deg",
  "→": "->",
  "←": "<-",
  "↔": "<->",
  "·": "*",
  "∫": "integral",
  "∂": "d",
  "∞": "infinity",
  "₊": "+",
  "₋": "-",
  "⁺": "+",
  "⁻": "-",
};

export async function buildExamPdf(
  exam: ParsedExam,
  title: string,
  options: PdfOptions,
): Promise<Buffer> {
  const document = await PDFDocument.create();
  document.setTitle(title);
  const regular = await document.embedFont(StandardFonts.TimesRoman);
  const bold = await document.embedFont(StandardFonts.TimesRomanBold);
  const italic = await document.embedFont(StandardFonts.TimesRomanItalic);
  const templateAssets = await loadTemplateAssets(document, options);
  const writer = new ExamPdfWriter(document, title, exam.mata_pelajaran, options, {
    regular,
    bold,
    italic,
  }, templateAssets);

  writer.addPage();
  writer.writeTemplateTitleBlock();
  writer.writeSectionHeading("PILIHAN GANDA");
  let previousPassage = "";
  for (const question of exam.pilihan_ganda) {
    const passage = question.passage?.trim() ?? "";
    if (passage && passage !== previousPassage) {
      writer.writeParagraph("Bacalah teks berikut untuk menjawab soal terkait:", {
        font: bold,
        size: 10,
        after: 2,
      });
      writer.writeParagraph(passage, { size: 10, indent: 8, after: 8, lineHeight: 13 });
      previousPassage = passage;
    }
    if (question.gambar_crop) {
      await writer.writeImage(question.gambar_crop.buffer);
    }
    writer.writeHangingParagraph(`${question.nomor}. `, question.pertanyaan, {
      font: regular,
      size: 11,
      after: 4,
      lineHeight: 14,
    });

    if (question.pernyataan_bs?.length) {
      writer.writeTrueFalseTable(question.pernyataan_bs.map((statement) => statement.teks));
    } else {
      const options: [string, string][] = [
        ["A", question.opsi_a],
        ["B", question.opsi_b],
        ["C", question.opsi_c],
        ["D", question.opsi_d],
        ...(question.opsi_e ? [["E", question.opsi_e] as [string, string]] : []),
      ];
      for (const [label, value] of options) {
        if (value.trim()) {
          writer.writeOptionParagraph(label, value);
        }
      }
    }
    if (question.catatan_gambar) {
      writer.writeParagraph(`[Catatan gambar: ${question.catatan_gambar}]`, {
        font: italic,
        size: 9,
        indent: 12,
        after: 7,
      });
    }
  }

  if (exam.essay.length > 0) {
    writer.writeSectionHeading("ESSAY");
    for (const question of exam.essay) {
      const passage = question.passage?.trim() ?? "";
      if (passage && passage !== previousPassage) {
        writer.writeParagraph("Bacalah teks berikut untuk menjawab soal terkait:", {
          font: bold,
          size: 10,
          after: 2,
        });
        writer.writeParagraph(passage, { size: 10, indent: 8, after: 8, lineHeight: 13 });
        previousPassage = passage;
      }
      if (question.gambar_crop) {
        await writer.writeImage(question.gambar_crop.buffer);
      }
      writer.writeHangingParagraph(`${question.nomor}. `, question.pertanyaan, {
        size: 11,
        after: 5,
        lineHeight: 14,
      });
      if (question.pernyataan_bs?.length) {
        writer.writeTrueFalseTable(question.pernyataan_bs.map((statement) => statement.teks));
      }
      if (question.catatan_gambar) {
        writer.writeParagraph(`[Catatan gambar: ${question.catatan_gambar}]`, {
          font: italic,
          size: 9,
          indent: 12,
          after: 7,
        });
      }
    }
  }

  if (exam.kunci_jawaban?.length) {
    writer.startNewPage();
    writer.writeSectionHeading("KUNCI JAWABAN & PEMBAHASAN");
    for (const answer of exam.kunci_jawaban) {
      writer.writeHangingParagraph(`${answer.nomor}. Jawaban: `, answer.jawaban, {
        font: regular,
        size: 10,
        after: answer.pembahasan ? 2 : 8,
        lineHeight: 13,
      });
      if (answer.pembahasan?.trim()) {
        writer.writeParagraph(`Pembahasan: ${answer.pembahasan}`, {
          size: 10,
          indent: 14,
          after: 8,
          lineHeight: 13,
        });
      }
    }
  }

  return Buffer.from(await document.save());
}

class ExamPdfWriter {
  private readonly pageSize: [number, number];
  private readonly margin = 42;
  private readonly columnGap = 20;
  private readonly columnCount: number;
  private readonly columnWidth: number;
  private readonly bottom = 54;
  private readonly regular: PDFFont;
  private readonly bold: PDFFont;
  private readonly italic: PDFFont;
  private page!: PDFPage;
  private pageNumber = 0;
  private columnIndex = 0;
  private y = 0;
  private contentTop = 0;

  constructor(
    private readonly document: PDFDocument,
    private readonly title: string,
    private readonly subject: string,
    options: PdfOptions,
    fonts: { regular: PDFFont; bold: PDFFont; italic: PDFFont },
    private readonly templateAssets: TemplatePdfAssets,
  ) {
    this.pageSize =
      options.paperSize === "A4" ? [595.28, 841.89] : [612, 936];
    this.columnCount = options.columns === "2" ? 2 : 1;
    this.columnWidth =
      (this.pageSize[0] -
        this.margin * 2 -
        this.columnGap * (this.columnCount - 1)) /
      this.columnCount;
    this.regular = fonts.regular;
    this.bold = fonts.bold;
    this.italic = fonts.italic;
  }

  addPage(): void {
    this.page = this.document.addPage(this.pageSize);
    this.pageNumber += 1;
    this.columnIndex = 0;
    this.drawTemplatePageFrame();
    const headerWidth = this.pageSize[0] - this.margin * 2;
    const top = this.pageSize[1] - this.margin;
    const headerHeight = 38;
    const headerBottom = top - headerHeight;
    const useEvenHeader =
      this.templateAssets.evenAndOddHeaders && this.pageNumber % 2 === 0;
    const headerLogo = useEvenHeader
      ? this.templateAssets.evenLogo ?? this.templateAssets.logo
      : this.templateAssets.logo;
    const headerLines = useEvenHeader
      ? this.templateAssets.evenHeaderLines
      : this.templateAssets.headerLines;
    if (headerLogo) {
      const maxLogoWidth = Math.min(210, headerWidth * 0.46);
      const scale = Math.min(
        maxLogoWidth / headerLogo.width,
        27 / headerLogo.height,
      );
      const width = headerLogo.width * scale;
      const height = headerLogo.height * scale;
      this.page.drawImage(headerLogo, {
        x: this.margin,
        y: headerBottom + (headerHeight - height) / 2,
        width,
        height,
      });
    }
    const textX = this.margin + Math.min(220, headerWidth * 0.48);
    const headerTextWidth = this.pageSize[0] - this.margin - textX;
    headerLines.slice(0, 3).forEach((line, index) => {
      const safeLine = safePdfText(line, index === 0 ? this.bold : this.regular);
      const font = index === 0 ? this.bold : this.regular;
      const size = fitTextSize(font, safeLine, index === 0 ? 8 : 7, 5, headerTextWidth);
      this.page.drawText(safeLine, {
        x: textX,
        y: top - 12 - index * 10,
        size,
        font,
        color: rgb(0.16, 0.2, 0.22),
      });
    });
    this.page.drawLine({
      start: { x: this.margin, y: headerBottom },
      end: { x: this.pageSize[0] - this.margin, y: headerBottom },
      thickness: 0.7,
      color: rgb(0.35, 0.39, 0.4),
    });
    this.contentTop = headerBottom - 20;
    this.y = this.contentTop;
    this.drawTemplateFooter(headerWidth);
    this.page.drawText(String(this.pageNumber), {
      x: this.pageSize[0] - this.margin,
      y: 7,
      size: 8,
      font: this.regular,
      color: rgb(0.48, 0.52, 0.53),
    });
  }

  private drawTemplatePageFrame(): void {
    const inset = 18;
    const right = this.pageSize[0] - inset;
    const top = this.pageSize[1] - inset;
    const radius = 10;
    const outerPath =
      `M ${inset + radius} ${inset} H ${right - radius} ` +
      `Q ${right} ${inset} ${right} ${inset + radius} V ${top - radius} ` +
      `Q ${right} ${top} ${right - radius} ${top} H ${inset + radius} ` +
      `Q ${inset} ${top} ${inset} ${top - radius} V ${inset + radius} ` +
      `Q ${inset} ${inset} ${inset + radius} ${inset} Z`;
    const innerInset = inset + 4;
    const innerRight = this.pageSize[0] - innerInset;
    const innerTop = this.pageSize[1] - innerInset;
    const innerRadius = 8;
    const innerPath =
      `M ${innerInset + innerRadius} ${innerInset} H ${innerRight - innerRadius} ` +
      `Q ${innerRight} ${innerInset} ${innerRight} ${innerInset + innerRadius} V ${innerTop - innerRadius} ` +
      `Q ${innerRight} ${innerTop} ${innerRight - innerRadius} ${innerTop} H ${innerInset + innerRadius} ` +
      `Q ${innerInset} ${innerTop} ${innerInset} ${innerTop - innerRadius} V ${innerInset + innerRadius} ` +
      `Q ${innerInset} ${innerInset} ${innerInset + innerRadius} ${innerInset} Z`;
    this.page.drawSvgPath(outerPath, {
      borderColor: rgb(0.18, 0.2, 0.21),
      borderWidth: 0.8,
    });
    this.page.drawSvgPath(innerPath, {
      borderColor: rgb(0.62, 0.64, 0.65),
      borderWidth: 0.4,
    });
  }

  writeTemplateTitleBlock(): void {
    const width = this.pageSize[0] - this.margin * 2;
    const height = 62;
    this.ensureSpace(height + 12);
    const top = this.y;
    const bottom = top - height;
    const badgeText = "PAKET 2";
    const badgeSize = 7.5;
    const badgeWidth = this.bold.widthOfTextAtSize(badgeText, badgeSize) + 14;
    this.page.drawRectangle({
      x: this.margin,
      y: bottom,
      width,
      height,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1,
    });
    this.page.drawRectangle({
      x: this.margin + 3,
      y: bottom + 3,
      width: width - 6,
      height: height - 6,
      borderColor: rgb(0.72, 0.72, 0.72),
      borderWidth: 0.45,
    });
    if (this.templateAssets.logo) {
      const logoBox = { x: this.margin + 9, y: bottom + 11, width: 130, height: 40 };
      const scale = Math.min(
        logoBox.width / this.templateAssets.logo.width,
        logoBox.height / this.templateAssets.logo.height,
      );
      const imageWidth = this.templateAssets.logo.width * scale;
      const imageHeight = this.templateAssets.logo.height * scale;
      this.page.drawImage(this.templateAssets.logo, {
        x: logoBox.x + (logoBox.width - imageWidth) / 2,
        y: logoBox.y + (logoBox.height - imageHeight) / 2,
        width: imageWidth,
        height: imageHeight,
      });
    }
    const badgeX = this.margin + width - badgeWidth - 10;
    this.page.drawRectangle({
      x: badgeX,
      y: top - 19,
      width: badgeWidth,
      height: 12,
      color: rgb(0.42, 0.42, 0.42),
    });
    this.page.drawText(badgeText, {
      x: badgeX + 7,
      y: top - 15.5,
      size: badgeSize,
      font: this.bold,
      color: rgb(1, 1, 1),
    });
    const textX = this.margin + 150;
    const textWidth = width - 170 - badgeWidth;
    const title = safePdfText(this.title, this.bold);
    this.page.drawText(title, {
      x: textX,
      y: top - 24,
      size: fitTextSize(this.bold, title, 13, 8, textWidth),
      font: this.bold,
      color: rgb(0, 0, 0),
    });
    this.page.drawText("SMA PLUS / UNGGUL", {
      x: textX,
      y: top - 39,
      size: 8,
      font: this.bold,
      color: rgb(0.35, 0.35, 0.35),
    });
    const subject = safePdfText(this.subject, this.regular);
    this.page.drawText(subject, {
      x: textX,
      y: bottom + 9,
      size: fitTextSize(this.regular, subject, 8, 6, textWidth),
      font: this.regular,
      color: rgb(0.3, 0.36, 0.38),
    });
    this.y = bottom - 13;
  }

  private drawTemplateFooter(width: number): void {
    const useEvenFooter =
      this.templateAssets.evenAndOddHeaders && this.pageNumber % 2 === 0;
    const footer = useEvenFooter
      ? this.templateAssets.evenFooter
      : this.templateAssets.defaultFooter;
    const footerY = 15;
    this.page.drawLine({
      start: { x: this.margin, y: footerY + 25 },
      end: { x: this.pageSize[0] - this.margin, y: footerY + 25 },
      thickness: 0.6,
      color: rgb(0.55, 0.58, 0.59),
    });
    const textWidth = Math.max(50, width - Math.min(115, footer.images.length * 12) - 8);
    footer.lines.slice(0, 2).forEach((line, index) => {
      const safeLine = safePdfText(line, this.regular);
      const size = fitTextSize(this.regular, safeLine, 6.5, 5, textWidth);
      this.page.drawText(safeLine, {
        x: this.margin,
        y: footerY + 12 - index * 9,
        size,
        font: this.regular,
        color: rgb(0.28, 0.31, 0.32),
      });
    });
    let imageX = this.pageSize[0] - this.margin - 8;
    for (const image of footer.images) {
      if (imageX - 8 < this.margin + textWidth) break;
      this.page.drawImage(image, {
        x: imageX - 8,
        y: footerY + 7,
        width: 8,
        height: 8,
      });
      imageX -= 12;
    }
  }

  startNewPage(): void {
    this.addPage();
  }

  writeSectionHeading(text: string): void {
    this.ensureSpace(28);
    const safe = safePdfText(text, this.bold);
    this.y -= 10;
    this.page.drawText(safe, {
      x: this.columnX(),
      y: this.y - 12,
      size: 12,
      font: this.bold,
      color: rgb(0.08, 0.19, 0.22),
    });
    this.y -= 23;
  }

  writeParagraph(text: string, options: TextOptions = {}): void {
    const font = options.font ?? this.regular;
    const size = options.size ?? 10;
    const lineHeight = options.lineHeight ?? size * 1.35;
    const indent = options.indent ?? 0;
    this.y -= options.before ?? 0;
    const lines = wrapText(
      safePdfText(text, font),
      font,
      size,
      this.columnWidth - indent,
    );
    for (const line of lines) {
      this.ensureSpace(lineHeight);
      if (line) {
        this.page.drawText(line, {
          x: this.columnX() + indent,
          y: this.y - size,
          size,
          font,
          color: rgb(0.12, 0.14, 0.15),
        });
      }
      this.y -= lineHeight;
    }
    this.y -= options.after ?? 0;
  }

  writeHangingParagraph(prefix: string, text: string, options: TextOptions = {}): void {
    const font = options.font ?? this.regular;
    const size = options.size ?? 10;
    const lineHeight = options.lineHeight ?? size * 1.35;
    const safePrefix = safePdfText(prefix, font);
    const safeText = safePdfText(text, font);
    const prefixWidth = font.widthOfTextAtSize(safePrefix, size);
    const indent = options.indent ?? Math.max(prefixWidth + 3, 14);
    const lines = wrapFirstPrefixedLine(
      safeText,
      font,
      size,
      this.columnWidth,
      Math.max(12, this.columnWidth - prefixWidth),
    );
    this.y -= options.before ?? 0;
    lines.forEach((line, index) => {
      this.ensureSpace(lineHeight);
      this.page.drawText(`${index === 0 ? safePrefix : ""}${line}`, {
        x: this.columnX() + (index === 0 ? 0 : indent),
        y: this.y - size,
        size,
        font,
        color: rgb(0.12, 0.14, 0.15),
      });
      this.y -= lineHeight;
    });
    this.y -= options.after ?? 0;
  }

  writeOptionParagraph(label: string, text: string): void {
    const size = 10;
    const lineHeight = 12;
    const safeText = safePdfText(text, this.regular);
    const labelText = `${safePdfText(label, this.bold)}.`;
    const labelOffset = 18;
    const textOffset = 36;
    const lines = wrapText(
      safeText,
      this.regular,
      size,
      this.columnWidth - textOffset,
    );
    for (const [index, line] of lines.entries()) {
      this.ensureSpace(lineHeight);
      const startX = this.columnX();
      if (index === 0) {
        this.page.drawText(labelText, {
          x: startX + labelOffset,
          y: this.y - size,
          size,
          font: this.bold,
          color: rgb(0.12, 0.14, 0.15),
        });
      }
      this.page.drawText(line, {
        x: startX + textOffset,
        y: this.y - size,
        size,
        font: this.regular,
        color: rgb(0.12, 0.14, 0.15),
      });
      this.y -= lineHeight;
    }
    this.y -= 2;
  }

  async writeImage(buffer: Buffer): Promise<void> {
    const image = await this.document.embedPng(buffer);
    const maxWidth = this.columnWidth;
    const maxHeight = (this.pageSize[1] - this.contentTop - this.bottom) * 0.45;
    const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    this.ensureSpace(height + 8);
    this.page.drawImage(image, {
      x: this.columnX(),
      y: this.y - height,
      width,
      height,
    });
    this.y -= height + 8;
  }

  writeTrueFalseTable(statements: string[]): void {
    const noWidth = 28;
    const answerWidth = Math.min(76, this.columnWidth * 0.28);
    const statementWidth = this.columnWidth - noWidth - answerWidth;
    const rows: { cells: string[]; header: boolean }[] = [
      { cells: ["No", "Pernyataan", "Benar / Salah"], header: true },
      ...statements.map((statement, index) => ({
        cells: [String(index + 1), statement, ""],
        header: false,
      })),
    ];
    for (const row of rows) {
      const size = row.header ? 8 : 9;
      const font = row.header ? this.bold : this.regular;
      const widths = [noWidth, statementWidth, answerWidth];
      const cellLines = row.cells.map((cell, index) =>
        wrapText(
          safePdfText(cell, font),
          font,
          size,
          widths[index] - 8,
        ),
      );
      const lineCount = Math.max(1, ...cellLines.map((lines) => lines.length));
      const rowHeight = Math.max(22, lineCount * 11 + 8);
      this.ensureSpace(rowHeight);
      let x = this.columnX();
      row.cells.forEach((_, index) => {
        this.page.drawRectangle({
          x,
          y: this.y - rowHeight,
          width: widths[index],
          height: rowHeight,
          borderColor: rgb(0.63, 0.67, 0.68),
          borderWidth: 0.5,
          ...(row.header ? { color: rgb(0.93, 0.96, 0.96) } : {}),
        });
        cellLines[index].forEach((line, lineIndex) => {
          this.page.drawText(line, {
            x: x + 4,
            y: this.y - 13 - lineIndex * 11,
            size,
            font,
            color: rgb(0.12, 0.14, 0.15),
          });
        });
        x += widths[index];
      });
      this.y -= rowHeight;
    }
    this.y -= 8;
  }

  private ensureSpace(height: number): void {
    if (this.y - height >= this.bottom) return;
    if (this.columnIndex + 1 < this.columnCount) {
      this.columnIndex += 1;
      this.y = this.contentTop;
      return;
    }
    this.addPage();
  }

  private columnX(): number {
    return this.margin + this.columnIndex * (this.columnWidth + this.columnGap);
  }
}

function fitTextSize(
  font: PDFFont,
  text: string,
  preferred: number,
  minimum: number,
  maxWidth: number,
): number {
  let size = preferred;
  while (size > minimum && font.widthOfTextAtSize(text, size) > maxWidth) {
    size -= 0.5;
  }
  return size;
}

async function loadTemplateAssets(
  document: PDFDocument,
  options: PdfOptions,
): Promise<TemplatePdfAssets> {
  const emptyAssets: TemplatePdfAssets = {
    headerLines: [],
    evenHeaderLines: [],
    defaultFooter: { lines: [], images: [] },
    evenFooter: { lines: [], images: [] },
    evenAndOddHeaders: false,
  };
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
      return emptyAssets;
    }
    throw error;
  }

  const zip = new PizZip(templateBuffer);
  const documentXml = zip.file("word/document.xml")?.asText() ?? "";
  const documentRels = parseRelationships(
    zip.file("word/_rels/document.xml.rels")?.asText() ?? "",
    "word",
  );
  const sectionProperties = [...documentXml.matchAll(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g)];
  const sectionXml = sectionProperties.at(-1)?.[0] ?? documentXml;
  const references = new Map<string, { default?: string; even?: string; first?: string }>();
  for (const match of sectionXml.matchAll(/<w:(header|footer)Reference\b[^>]*\/?>/g)) {
    const type = getXmlAttribute(match[0], "w:type") ?? "default";
    const id = getXmlAttribute(match[0], "r:id");
    const relationship = id ? documentRels.get(id) : undefined;
    if (!relationship) continue;
    const kind = match[1];
    const current = references.get(kind) ?? {};
    if (type === "default" || type === "even" || type === "first") {
      current[type] = relationship.target;
    }
    references.set(kind, current);
  }

  const headerPart = references.get("header")?.default;
  const evenHeaderPart = references.get("header")?.even;
  const headerXml = headerPart ? zip.file(headerPart)?.asText() ?? "" : "";
  const headerLines = extractTemplateHeaderLines(headerXml);
  const headerImages = headerPart
    ? await embedPartImages(document, zip, headerPart, headerXml)
    : [];
  const evenHeaderXml = evenHeaderPart ? zip.file(evenHeaderPart)?.asText() ?? "" : "";
  const evenHeaderLines = evenHeaderPart
    ? extractTemplateHeaderLines(evenHeaderXml)
    : headerLines;
  const evenHeaderImages = evenHeaderPart
    ? await embedPartImages(document, zip, evenHeaderPart, evenHeaderXml)
    : [];

  const defaultFooterPart = references.get("footer")?.default;
  const evenFooterPart = references.get("footer")?.even;
  const defaultFooter = defaultFooterPart
    ? await loadFooterAssets(document, zip, defaultFooterPart)
    : emptyAssets.defaultFooter;
  const evenFooter = evenFooterPart
    ? await loadFooterAssets(document, zip, evenFooterPart)
    : defaultFooter;
  const settingsXml = zip.file("word/settings.xml")?.asText() ?? "";
  const evenAndOddHeaders = /<w:evenAndOddHeaders\b/.test(settingsXml);

  return {
    logo: headerImages[0] ?? evenHeaderImages[0],
    evenLogo: evenHeaderImages[0],
    headerLines,
    evenHeaderLines: evenHeaderLines.length > 0 ? evenHeaderLines : headerLines,
    defaultFooter,
    evenFooter,
    evenAndOddHeaders,
  };
}

function extractTemplateHeaderLines(xml: string): string[] {
  return uniqueLines(
    extractXmlText(xml).filter((text) =>
      /SOAL PEMANTAPAN|BIMBEL FOKUS|SMA PLUS|RUANG\s*PARA\s*BINTANG|ruangpara/i.test(text),
    ),
  ).slice(0, 3);
}

async function loadFooterAssets(
  document: PDFDocument,
  zip: PizZip,
  partName: string,
): Promise<FooterPdfAssets> {
  const xml = zip.file(partName)?.asText() ?? "";
  const text = extractXmlText(xml);
  const joined = text.join(" ");
  const lines = joined.includes("Jl.Bunga Raya")
    ? [
        "Jl.Bunga Raya, Asam Kumbang Medan",
        "Advanced Learning  |  stareducationmedan@yahoo.com",
      ]
    : joined.includes("membimbing secara online")
      ? [
          "Ruang para bintang membimbing secara online dengan target lulus",
          "Semangat belajar buat kalian semua!",
        ]
      : uniqueLines(text).slice(0, 2);
  return {
    lines,
    images: await embedPartImages(document, zip, partName, xml),
  };
}

async function embedPartImages(
  document: PDFDocument,
  zip: PizZip,
  partName: string,
  partXml: string,
): Promise<PDFImage[]> {
  const relationshipPath = path.posix.join(
    path.posix.dirname(partName),
    "_rels",
    `${path.posix.basename(partName)}.rels`,
  );
  const relationships = parseRelationships(
    zip.file(relationshipPath)?.asText() ?? "",
    path.posix.dirname(partName),
  );
  const referencedIds = new Set(
    [...partXml.matchAll(/(?:r:embed|r:id)="([^"]+)"/g)].map((match) => match[1]),
  );
  const images: PDFImage[] = [];
  const seenPaths = new Set<string>();
  for (const [id, relationship] of relationships) {
    if (!relationship.type.endsWith("/image") || !referencedIds.has(id)) continue;
    if (seenPaths.has(relationship.target)) continue;
    seenPaths.add(relationship.target);
    const imageFile = zip.file(relationship.target);
    if (!imageFile) continue;
    const imageBytes = new Uint8Array(imageFile.asNodeBuffer());
    const extension = path.posix.extname(relationship.target).toLowerCase();
    try {
      if (extension === ".png") images.push(await document.embedPng(imageBytes));
      else if (extension === ".jpg" || extension === ".jpeg") {
        images.push(await document.embedJpg(imageBytes));
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : "unknown image error";
      throw new Error(`Unable to embed template image ${relationship.target}: ${detail}`);
    }
  }
  return images;
}

function parseRelationships(
  xml: string,
  baseDirectory: string,
): Map<string, { target: string; type: string }> {
  const relationships = new Map<string, { target: string; type: string }>();
  for (const match of xml.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const id = getXmlAttribute(match[0], "Id");
    const target = getXmlAttribute(match[0], "Target");
    const type = getXmlAttribute(match[0], "Type");
    if (!id || !target || !type) continue;
    relationships.set(id, {
      target: target.startsWith("/")
        ? path.posix.normalize(target.slice(1))
        : path.posix.normalize(
            path.posix.join(baseDirectory, target.replace(/\\/g, "/")),
          ),
      type,
    });
  }
  return relationships;
}

function getXmlAttribute(xml: string, name: string): string | undefined {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\s)${escapedName}="([^"]*)"`).exec(xml)?.[1];
}

function extractXmlText(xml: string): string[] {
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
    .map((match) =>
      match[1]
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

function uniqueLines(lines: string[]): string[] {
  return [...new Set(lines)];
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const output: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      output.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) output.push(line);
      line = fitLongWord(word, font, size, maxWidth);
      if (line !== word) {
        const fragments = splitLongWord(word, font, size, maxWidth);
        output.push(...fragments.slice(0, -1));
        line = fragments.at(-1) ?? "";
      }
    }
    if (line) output.push(line);
  }
  return output.length > 0 ? output : [""];
}

function wrapFirstPrefixedLine(
  text: string,
  font: PDFFont,
  size: number,
  fullWidth: number,
  firstLineWidth: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let line = "";
  let width = firstLineWidth;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    width = fullWidth;
    line = fitLongWord(word, font, size, width);
    if (line !== word) {
      const fragments = splitLongWord(word, font, size, width);
      lines.push(...fragments.slice(0, -1));
      line = fragments.at(-1) ?? "";
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

function fitLongWord(word: string, font: PDFFont, size: number, maxWidth: number): string {
  return font.widthOfTextAtSize(word, size) <= maxWidth
    ? word
    : splitLongWord(word, font, size, maxWidth)[0] ?? "";
}

function splitLongWord(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const fragments: string[] = [];
  let current = "";
  for (const character of Array.from(word)) {
    const candidate = current + character;
    if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      fragments.push(current);
      current = character;
    } else {
      current = candidate;
    }
  }
  if (current) fragments.push(current);
  return fragments;
}

function safePdfText(text: string, font: PDFFont): string {
  const normalized = text
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/\s*\?{2,}\s*/g, "\n\n")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
  let result = "";
  for (const character of Array.from(normalized)) {
    if (character === "\n") {
      result += character;
      continue;
    }
    const replacement = symbolFallbacks[character] ?? character;
    for (const replacementCharacter of Array.from(replacement)) {
      try {
        font.encodeText(replacementCharacter);
        result += replacementCharacter;
      } catch {
        result += "?";
      }
    }
  }
  return result;
}
