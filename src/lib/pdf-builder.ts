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
  const headerLogo = await loadTemplateHeaderLogo(document, options);
  const writer = new ExamPdfWriter(document, title, exam.mata_pelajaran, options, {
    regular,
    bold,
    italic,
  }, headerLogo);

  writer.addPage();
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
  private readonly bottom = 38;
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
    private readonly headerLogo?: PDFImage,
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
    const headerWidth = this.pageSize[0] - this.margin * 2;
    const top = this.pageSize[1] - this.margin;
    const boxHeight = 84;
    const boxY = top - boxHeight;
    const darkInk = rgb(0, 0, 0);
    const accent = rgb(0.525, 0.525, 0.525);
    this.page.drawRectangle({
      x: this.margin,
      y: boxY,
      width: headerWidth,
      height: boxHeight,
      borderColor: darkInk,
      borderWidth: 1.1,
    });
    this.page.drawRectangle({
      x: this.margin + 3,
      y: boxY + 3,
      width: headerWidth - 6,
      height: boxHeight - 6,
      borderColor: rgb(0.753, 0.753, 0.753),
      borderWidth: 0.45,
    });
    const badgeText = "PAKET 2";
    const badgeSize = 7.5;
    const badgeWidth = this.bold.widthOfTextAtSize(badgeText, badgeSize) + 12;
    const logoBox = {
      x: this.margin + 10,
      y: boxY + 13,
      width: Math.min(226, headerWidth * 0.46),
      height: 58,
    };
    if (this.headerLogo) {
      const scale = Math.min(
        logoBox.width / this.headerLogo.width,
        logoBox.height / this.headerLogo.height,
      );
      const width = this.headerLogo.width * scale;
      const height = this.headerLogo.height * scale;
      this.page.drawImage(this.headerLogo, {
        x: logoBox.x + (logoBox.width - width) / 2,
        y: logoBox.y + (logoBox.height - height) / 2,
        width,
        height,
      });
    }
    this.page.drawRectangle({
      x: this.margin + headerWidth - badgeWidth - 12,
      y: boxY + boxHeight - 24,
      width: badgeWidth,
      height: 13,
      color: rgb(0.502, 0.502, 0.502),
    });
    this.page.drawText(badgeText, {
      x: this.margin + headerWidth - badgeWidth - 6,
      y: boxY + boxHeight - 20.5,
      size: badgeSize,
      font: this.bold,
      color: rgb(1, 1, 1),
    });

    const safeTitle = safePdfText(this.title, this.bold);
    const textStart = this.headerLogo
      ? logoBox.x + logoBox.width + 12
      : this.margin + 12;
    const titleAreaWidth = headerWidth - (textStart - this.margin) - badgeWidth - 36;
    const titleSize = fitTextSize(this.bold, safeTitle, 13, 9, titleAreaWidth);
    this.page.drawText(safeTitle, {
      x: textStart,
      y: boxY + 42,
      size: titleSize,
      font: this.bold,
      color: darkInk,
    });
    this.page.drawText("SMA PLUS/UNGGUL", {
      x: textStart,
      y: boxY + 28,
      size: 8,
      font: this.bold,
      color: accent,
    });
    const safeSubject = safePdfText(this.subject, this.regular);
    const subjectAreaWidth = headerWidth - (textStart - this.margin) - 24;
    const subjectSize = fitTextSize(this.regular, safeSubject, 10, 7, subjectAreaWidth);
    this.page.drawText(safeSubject, {
      x: textStart,
      y: boxY + 12,
      size: subjectSize,
      font: this.regular,
      color: rgb(0.3, 0.36, 0.38),
    });
    this.contentTop = boxY - 20;
    this.y = this.contentTop;
    this.page.drawText(String(this.pageNumber), {
      x: this.pageSize[0] - this.margin,
      y: 18,
      size: 8,
      font: this.regular,
      color: rgb(0.48, 0.52, 0.53),
    });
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

async function loadTemplateHeaderLogo(
  document: PDFDocument,
  options: PdfOptions,
): Promise<PDFImage | undefined> {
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
      return undefined;
    }
    throw error;
  }

  const zip = new PizZip(templateBuffer);
  const templateFiles = new Set(Object.keys(zip.files));
  const headerParts = [...templateFiles].filter((name) =>
    /^word\/header[^/]*\.xml$/i.test(name),
  );
  const seenImages = new Set<string>();

  for (const headerName of headerParts) {
    const headerXml = zip.file(headerName)?.asText();
    const relationshipName = `word/_rels/${path.posix.basename(headerName)}.rels`;
    const relationshipsXml = zip.file(relationshipName)?.asText();
    if (!headerXml || !relationshipsXml) continue;

    const referencedIds = new Set(
      [...headerXml.matchAll(/(?:r:embed|r:id)="([^"]+)"/g)].map((match) => match[1]),
    );
    const relationships = relationshipsXml.match(/<Relationship\b[^>]*\/>/g) ?? [];
    for (const relationship of relationships) {
      const id = /\bId="([^"]+)"/.exec(relationship)?.[1];
      const target = /\bTarget="([^"]+)"/.exec(relationship)?.[1];
      const type = /\bType="([^"]+)"/.exec(relationship)?.[1];
      if (!id || !target || !type?.endsWith("/image") || !referencedIds.has(id)) continue;

      const imagePath = target.startsWith("/")
        ? target.slice(1)
        : path.posix.normalize(
            path.posix.join(path.posix.dirname(headerName), target.replace(/\\/g, "/")),
          );
      if (seenImages.has(imagePath)) continue;
      seenImages.add(imagePath);
      const imageFile = zip.file(imagePath);
      if (!imageFile) continue;
      const imageBytes = imageFile.asNodeBuffer();
      const extension = path.posix.extname(imagePath).toLowerCase();
      if (extension === ".png") return document.embedPng(imageBytes);
      if (extension === ".jpg" || extension === ".jpeg") {
        return document.embedJpg(imageBytes);
      }
    }
  }
  return undefined;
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
