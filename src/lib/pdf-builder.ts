import fs from "node:fs/promises";
import path from "node:path";
import {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import PizZip from "pizzip";
import type { ParsedExam } from "@/lib/types";
import {
  DEFAULT_TEMPLATE,
  formatQuestionNumber,
  type ExamTemplateConfig,
} from "@/lib/template-config";

interface PdfOptions {
  columns: "1" | "2";
  paperSize: "A4" | "F4";
  template?: ExamTemplateConfig;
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
  images: PDFImage[];
}

interface TemplatePdfAssets {
  logo?: PDFImage;
  evenLogo?: PDFImage;
  defaultFooter: FooterPdfAssets;
  evenFooter: FooterPdfAssets;
  evenAndOddHeaders: boolean;
}

const symbolFallbacks: Record<string, string> = {
  "×": "×",
  "÷": "/",
  "±": "+/-",
  "≈": "approx.",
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
  "−": "-",
  "∫": "integral",
  "∂": "d",
  "∞": "infinity",
  "₊": "+",
  "₋": "-",
  "⁺": "+",
  "⁻": "-",
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
  "ₖ": "k",
  "ₙ": "n",
  "ₒ": "0",
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
};

export async function buildExamPdf(
  exam: ParsedExam,
  title: string,
  options: PdfOptions,
): Promise<Buffer> {
  const document = await PDFDocument.create();
  document.setTitle(title);
  const template = options.template ?? DEFAULT_TEMPLATE;
  const fontSet =
    template.fontFamily === "arial" || template.fontFamily === "calibri"
      ? [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique]
      : template.fontFamily === "courier"
        ? [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique]
        : [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic];
  const regular = await document.embedFont(fontSet[0]);
  const bold = await document.embedFont(fontSet[1]);
  const italic = await document.embedFont(fontSet[2]);
  const templateAssets = await loadTemplateAssets(document, options);
  const writer = new ExamPdfWriter(document, template.title || title, template.subject || exam.mata_pelajaran, options, {
    regular,
    bold,
    italic,
  }, templateAssets);

  writer.addPage();
  writer.writeTemplateTitleBlock();
  writer.writeIdentityAndInstructions();
  if (exam.pilihan_ganda.length > 0) {
    writer.writeSectionHeading("PILIHAN GANDA");
  }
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
    writer.writeHangingParagraph(formatQuestionNumber(question.nomor, template.numbering), question.pertanyaan, {
      font: regular,
      size: template.fontSize,
      after: 4,
      lineHeight: template.fontSize * template.lineSpacing,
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

  const shortAnswerQuestions = exam.essay.filter(
    (question) => question.tipe_soal === "isian_singkat",
  );
  const essayQuestions = exam.essay.filter(
    (question) => question.tipe_soal !== "isian_singkat",
  );
  const writeEssayQuestions = async (
    questions: typeof exam.essay,
  ): Promise<void> => {
    for (const question of questions) {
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
      writer.writeHangingParagraph(formatQuestionNumber(question.nomor, template.numbering), question.pertanyaan, {
        size: template.fontSize,
        after: 5,
        lineHeight: template.fontSize * template.lineSpacing,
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
  };
  if (shortAnswerQuestions.length > 0) {
    writer.writeSectionHeading("ISIAN SINGKAT");
    await writeEssayQuestions(shortAnswerQuestions);
  }
  if (essayQuestions.length > 0) {
    writer.writeSectionHeading("ESSAY");
    await writeEssayQuestions(essayQuestions);
  }

  if (exam.kunci_jawaban?.length) {
    writer.startNewPage();
    writer.writeSectionHeading("KUNCI JAWABAN & PEMBAHASAN");
    for (const answer of exam.kunci_jawaban) {
      writer.writeHangingParagraph(`${formatQuestionNumber(answer.nomor, template.numbering)}Jawaban: `, answer.jawaban, {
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
  private readonly margin: number;
  private readonly template: ExamTemplateConfig;
  private readonly columnGap = 20;
  private readonly columnCount: number;
  private readonly columnWidth: number;
  private readonly bottom = 132;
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
    this.template = options.template ?? DEFAULT_TEMPLATE;
    this.margin = Math.round(this.template.marginCm * 28.35);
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
    this.drawWatermark();
    this.drawTemplateHeader();
    this.drawTemplatePageFrame();
    this.contentTop =
      this.pageSize[1] - (this.pageNumber === 1 ? 150 : 95);
    this.y = this.contentTop;
    this.drawTemplateFooter();
    if (this.template.showPageNumber) {
      const label = String(this.pageNumber);
      this.page.drawText(label, {
        x: this.pageSize[0] / 2 - this.regular.widthOfTextAtSize(label, 8) / 2,
        y: 8,
        size: 8,
        font: this.regular,
        color: rgb(0.35, 0.38, 0.42),
      });
    }
  }

  writeIdentityAndInstructions(): void {
    const t = this.template;
    if (t.showIdentity && (t.subject || this.subject || t.className || t.duration)) {
      const parts = [
        `Mata Pelajaran: ${t.subject || this.subject || "-"}`,
        `Kelas: ${t.className || "-"}`,
        `Waktu: ${t.duration || "-"}`,
      ];
      this.writeParagraph(parts.join("    "), { size: Math.max(9, t.fontSize - 1), after: 4 });
    }
    if (t.showInstructions && t.instructions.trim()) {
      this.writeParagraph(t.instructions, {
        font: this.italic,
        size: Math.max(9, t.fontSize - 1),
        after: 8,
        lineHeight: Math.max(9, t.fontSize - 1) * t.lineSpacing,
      });
    }
  }

  private drawWatermark(): void {
    if (!this.template.showWatermark || !this.template.watermarkText.trim()) return;
    const text = safePdfText(this.template.watermarkText, this.bold);
    const size = 28;
    const width = this.bold.widthOfTextAtSize(text, size);
    const angle = (35 * Math.PI) / 180;
    const height = size;
    const rotatedCenterX =
      (width * Math.cos(angle) - height * Math.sin(angle)) / 2;
    const rotatedCenterY =
      (width * Math.sin(angle) + height * Math.cos(angle)) / 2;

    this.page.drawText(text, {
      x: this.pageSize[0] / 2 - rotatedCenterX,
      y: this.pageSize[1] / 2 - rotatedCenterY,
      size,
      font: this.bold,
      color: rgb(0.75, 0.76, 0.78),
      opacity: this.template.watermarkOpacity / 100,
      rotate: degrees(35),
    });
  }

  private drawTemplateHeader(): void {
    const topY = this.pageSize[1] - 28;
    const left = this.margin;
    const logoBoxWidth = 215;
    const logoBoxHeight = 46;
    const rightWidth = 255;
    const rightHeight = 38;
    const rightX = this.pageSize[0] - this.margin - rightWidth;
    const rightY = topY - 42;
    const logoBoxY = topY - logoBoxHeight;
    const logoX = left;
    const textX = rightX;
    const paleBlue = rgb(0.8627, 0.902, 0.9686);
    const gray = rgb(0.4196, 0.4471, 0.502);
    const shadow = rgb(0.898, 0.906, 0.922);
    drawRoundedRectangle(
      this.page,
      logoX + 3,
      logoBoxY - 3,
      logoBoxWidth,
      logoBoxHeight,
      8,
      shadow,
      0,
      shadow,
    );
    drawRoundedRectangle(
      this.page,
      logoX,
      logoBoxY,
      logoBoxWidth,
      logoBoxHeight,
      8,
      paleBlue,
      2.5,
      rgb(1, 1, 1),
    );
    drawRoundedRectangle(
      this.page,
      textX,
      rightY,
      rightWidth,
      rightHeight,
      7,
      gray,
      1.8,
      rgb(1, 1, 1),
    );

    const logo = this.templateAssets.logo ?? this.templateAssets.evenLogo;
    if (this.template.headerLeft && this.template.headerLeft !== DEFAULT_TEMPLATE.headerLeft) {
      this.drawCenteredText(this.template.headerLeft, logoX + 6, logoBoxY + 16, logoBoxWidth - 12, this.bold, 13, 8, rgb(0.08, 0.19, 0.22));
    } else if (logo) {
      const maxWidth = logoBoxWidth - 8;
      const maxHeight = logoBoxHeight - 8;
      const scale = Math.min(maxWidth / logo.width, maxHeight / logo.height);
      const width = logo.width * scale;
      const height = logo.height * scale;
      this.page.drawImage(logo, {
        x: logoX + (logoBoxWidth - width) / 2,
        y: logoBoxY + (logoBoxHeight - height) / 2,
        width,
        height,
      });
    }

    this.drawCenteredTwoLineTextBox(
      this.template.headerRightTop,
      this.template.headerRightBottom,
      textX,
      rightY,
      rightWidth,
      rightHeight,
      this.bold,
      9.5,
      8,
      2,
      gray,
    );
  }

  private drawTemplatePageFrame(): void {
    const x = 18;
    const y = 92;
    const width = this.pageSize[0] - x * 2;
    const height = this.getFrameTopY() - y;
    const shadow = rgb(0.898, 0.906, 0.922);
    drawRoundedRectangle(
      this.page,
      x + 3,
      y - 3,
      width,
      height,
      14,
      shadow,
      0,
      shadow,
    );
    drawRoundedRectangle(
      this.page,
      x,
      y,
      width,
      height,
      14,
      rgb(0.8627, 0.902, 0.9686),
      1.3,
      rgb(1, 1, 1),
    );
  }

  writeTemplateTitleBlock(): void {
    const x = this.margin;
    const width = this.pageSize[0] - this.margin * 2;
    const height = 36;
    const topY = this.getFrameTopY() - 9;
    const kopTopY = topY;
    const bottom = kopTopY - height;
    const contentWidth = this.pageSize[0] - this.margin * 2;
    const packageWidth = 105;
    const titleWidth = contentWidth - 220;
    const schoolWidth = 95;
    const boxGap = 10;
    const titleX = x + packageWidth + boxGap;
    const schoolX = titleX + titleWidth + boxGap;
    const badgeY = bottom;
    const boxBorder = rgb(0, 0, 0);

    this.page.drawRectangle({
      x,
      y: bottom,
      width: packageWidth,
      height,
      borderColor: boxBorder,
      borderWidth: 1.8,
    });
    this.page.drawRectangle({
      x: titleX,
      y: bottom,
      width: titleWidth,
      height,
      borderColor: boxBorder,
      borderWidth: 1.8,
    });
    this.drawStarBadge(schoolX, badgeY, schoolWidth, height);
    this.drawCenteredText(
      this.template.packageLabel || "PAKET",
      x,
      bottom + 10,
      packageWidth,
      this.bold,
      14,
      11,
      rgb(0, 0, 0),
    );
    this.drawTitleBoxText(
      this.title.replace(/\s+/g, " ").trim(),
      this.subject,
      titleX + 5,
      bottom,
      titleWidth - 10,
      height,
    );

    const kopBottomY = bottom;
    const firstRuleY = kopBottomY - 8;
    const secondRuleY = firstRuleY - 3;
    this.page.drawLine({
      start: { x, y: firstRuleY },
      end: { x: x + width, y: firstRuleY },
      thickness: 1.8,
      color: boxBorder,
    });
    this.page.drawLine({
      start: { x, y: secondRuleY },
      end: { x: x + width, y: secondRuleY },
      thickness: 1.8,
      color: boxBorder,
    });
    this.y = this.pageSize[1] - 150;
    this.contentTop = this.y;
  }

  private drawTitleBoxText(
    title: string,
    subject: string,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    const safeTitle = safePdfText(title, this.bold).replace(/\s+/g, " ").trim();
    const safeSubject = safePdfText(subject, this.regular)
      .replace(/\s+/g, " ")
      .trim();
    let titleSize = fitTextSize(this.bold, safeTitle, 12, 8.5, width);
    const titleWidth = this.bold.widthOfTextAtSize(safeTitle, titleSize);
    if (titleWidth > width) {
      titleSize *= width / titleWidth;
    }

    if (!safeSubject) {
      const metrics = getFontMetrics(this.bold, titleSize);
      const baseline =
        y + (height - metrics.height) / 2 + metrics.descender;
      this.drawCenteredTextAtBaseline(
        safeTitle,
        x,
        baseline,
        width,
        this.bold,
        titleSize,
        rgb(0, 0, 0),
      );
      return;
    }

    const subjectSize = fitTextSize(this.regular, safeSubject, 8, 6, width);
    const titleMetrics = getFontMetrics(this.bold, titleSize);
    const subjectMetrics = getFontMetrics(this.regular, subjectSize);
    const lineGap = 2;
    const baselineGap = titleMetrics.descender + lineGap + subjectMetrics.ascender;
    const contentHeight =
      titleMetrics.ascender + baselineGap + subjectMetrics.descender;
    const subjectBaseline =
      y + (height - contentHeight) / 2 + subjectMetrics.descender;
    const titleBaseline = subjectBaseline + baselineGap;

    this.drawCenteredTextAtBaseline(
      safeTitle,
      x,
      titleBaseline,
      width,
      this.bold,
      titleSize,
      rgb(0, 0, 0),
    );
    this.drawCenteredTextAtBaseline(
      fitTextToWidth(this.regular, safeSubject, subjectSize, width),
      x,
      subjectBaseline,
      width,
      this.regular,
      subjectSize,
      rgb(0.3, 0.33, 0.36),
    );
  }

  private drawCenteredTwoLineTextBox(
    topText: string,
    bottomText: string,
    x: number,
    y: number,
    width: number,
    height: number,
    font: PDFFont,
    preferredSize: number,
    minimumSize: number,
    lineGap: number,
    color: ReturnType<typeof rgb>,
  ): void {
    const safeTopText = safePdfText(topText, font).replace(/\s+/g, " ").trim();
    const safeBottomText = safePdfText(bottomText, font)
      .replace(/\s+/g, " ")
      .trim();
    const topSize = fitTextSize(font, safeTopText, preferredSize, minimumSize, width);
    const bottomSize = fitTextSize(
      font,
      safeBottomText,
      preferredSize,
      minimumSize,
      width,
    );
    const topMetrics = getFontMetrics(font, topSize);
    const bottomMetrics = getFontMetrics(font, bottomSize);
    const baselineGap =
      bottomMetrics.descender + lineGap + topMetrics.ascender;
    const contentHeight =
      topMetrics.ascender + baselineGap + bottomMetrics.descender;
    const bottomBaseline =
      y + (height - contentHeight) / 2 + bottomMetrics.descender;

    this.drawCenteredText(
      safeTopText,
      x,
      bottomBaseline + baselineGap,
      width,
      font,
      topSize,
      topSize,
      color,
    );
    this.drawCenteredText(
      safeBottomText,
      x,
      bottomBaseline,
      width,
      font,
      bottomSize,
      bottomSize,
      color,
    );
  }

  private drawCenteredTextAtBaseline(
    text: string,
    x: number,
    y: number,
    width: number,
    font: PDFFont,
    size: number,
    color: ReturnType<typeof rgb>,
  ): void {
    const textWidth = font.widthOfTextAtSize(text, size);
    this.page.drawText(text, {
      x: x + Math.max(0, (width - textWidth) / 2),
      y,
      size,
      font,
      color,
    });
  }

  private drawStarBadge(x: number, y: number, width: number, height: number): void {
    const points = 16;
    const centerX = width / 2;
    const centerY = height / 2;
    const path = Array.from({ length: points * 2 }, (_, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI) / points;
      const radiusScale = index % 2 === 0 ? 1 : 0.82;
      const pointX = centerX + Math.cos(angle) * (width / 2) * radiusScale;
      const pointY = centerY + Math.sin(angle) * (height / 2) * radiusScale;
      return `${index === 0 ? "M" : "L"} ${pointX.toFixed(2)} ${pointY.toFixed(2)}`;
    }).join(" ");
    this.page.drawSvgPath(`${path} Z`, {
      x,
      y: y + height,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.4,
      color: rgb(1, 1, 1),
    });
    const schoolParts = (this.template.school || "SMA PLUS/UNGGUL").split(/\s+/);
    this.drawCenteredTwoLineTextBox(
      schoolParts.slice(0, Math.ceil(schoolParts.length / 2)).join(" "),
      schoolParts.slice(Math.ceil(schoolParts.length / 2)).join(" "),
      x + 8,
      y + 5,
      width - 16,
      height - 10,
      this.bold,
      7.5,
      6,
      1.5,
      rgb(0, 0, 0),
    );
  }

  private getFrameTopY(): number {
    return this.pageSize[1] - 28 - 54;
  }

  private drawCenteredText(
    text: string,
    x: number,
    y: number,
    width: number,
    font: PDFFont,
    preferredSize: number,
    minimumSize: number,
    color: ReturnType<typeof rgb>,
  ): void {
    const safeText = safePdfText(text, font).replace(/\s+/g, " ").trim();
    const size = fitTextSize(font, safeText, preferredSize, minimumSize, width);
    const fittedText = fitTextToWidth(font, safeText, size, width);
    const textWidth = font.widthOfTextAtSize(fittedText, size);
    this.page.drawText(fittedText, {
      x: x + Math.max(0, (width - textWidth) / 2),
      y,
      size,
      font,
      color,
    });
  }

  private drawTemplateFooter(): void {
    const useEvenFooter =
      this.templateAssets.evenAndOddHeaders && this.pageNumber % 2 === 0;
    const footer = useEvenFooter
      ? this.templateAssets.evenFooter
      : this.templateAssets.defaultFooter;
    const left = 30;
    const contentWidth = this.pageSize[0] - left * 2;
    const leftText = this.template.footerLeft;
    const rightText = this.template.footerRight;
    const rightWidth = this.regular.widthOfTextAtSize(rightText, 7.3);
    const leftWidth = contentWidth - rightWidth - 14;
    const leftSafe = safePdfText(leftText, this.regular);
    const leftSize = fitTextSize(this.regular, leftSafe, 7.3, 5.5, leftWidth);
    if (leftSafe) this.page.drawText(leftSafe, {
      x: left,
      y: 76,
      size: leftSize,
      font: this.regular,
      color: rgb(0.2, 0.23, 0.26),
    });
    if (rightText) this.page.drawText(safePdfText(rightText, this.regular), {
      x: this.pageSize[0] - left - rightWidth,
      y: 76,
      size: 7.3,
      font: this.regular,
      color: rgb(0.2, 0.23, 0.26),
    });

    const quoteX = left;
    const quoteY = 43;
    const quoteWidth = contentWidth;
    const quote = this.template.footerQuote;
    this.drawCenteredText(
      quote,
      quoteX + 6,
      quoteY + 8,
      quoteWidth - 12,
      this.italic,
      7.2,
      5.2,
      rgb(0.2, 0.23, 0.26),
    );

    const labels = [
      "Ruangparabintang",
      "Ruang Para Bintang",
      "www.ruangparabintang.com",
      "ruang para bintang",
    ];
    const groupWidth = contentWidth / labels.length;
    labels.forEach((label, index) => {
      const groupX = left + index * groupWidth;
      const icon = footer.images[index];
      let labelX = groupX;
      let labelWidth = groupWidth;
      if (icon) {
        const boxSize = 12;
        const scale = Math.min(boxSize / icon.width, boxSize / icon.height);
        const imageWidth = icon.width * scale;
        const imageHeight = icon.height * scale;
        this.page.drawImage(icon, {
          x: groupX + 2,
          y: 16 + (boxSize - imageHeight) / 2,
          width: imageWidth,
          height: imageHeight,
        });
        labelX += 17;
        labelWidth -= 19;
      }
      const safeLabel = safePdfText(label, this.regular);
      const size = fitTextSize(this.regular, safeLabel, 6.8, 5, labelWidth);
      this.page.drawText(safeLabel, {
        x: labelX,
        y: 18,
        size,
        font: this.regular,
        color: rgb(0.22, 0.26, 0.3),
      });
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
    const size = Math.max(9, this.template.fontSize - 1);
    const lineHeight = size * this.template.lineSpacing;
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

function getFontMetrics(
  font: PDFFont,
  size: number,
): { ascender: number; descender: number; height: number } {
  const ascender = font.heightAtSize(size, { descender: false });
  const height = font.heightAtSize(size);
  return {
    ascender,
    descender: Math.max(0, height - ascender),
    height,
  };
}

function fitTextToWidth(
  font: PDFFont,
  text: string,
  size: number,
  maxWidth: number,
): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  const suffix = "...";
  const characters = Array.from(text);
  while (
    characters.length > 0 &&
    font.widthOfTextAtSize(`${characters.join("")}${suffix}`, size) > maxWidth
  ) {
    characters.pop();
  }
  const fitted = characters.join("").trimEnd();
  const result = fitted ? `${fitted}${suffix}` : suffix;
  return font.widthOfTextAtSize(result, size) <= maxWidth ? result : "";
}

function createEmptyTemplateAssets(): TemplatePdfAssets {
  return {
    defaultFooter: { images: [] },
    evenFooter: { images: [] },
    evenAndOddHeaders: false,
  };
}

async function loadTemplateAssets(
  document: PDFDocument,
  options: PdfOptions,
): Promise<TemplatePdfAssets> {
  const emptyAssets = createEmptyTemplateAssets();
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
  const headerImages = headerPart
    ? await embedPartImages(document, zip, headerPart, headerXml)
    : [];
  const evenHeaderXml = evenHeaderPart ? zip.file(evenHeaderPart)?.asText() ?? "" : "";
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
    defaultFooter,
    evenFooter,
    evenAndOddHeaders,
  };
}

async function loadFooterAssets(
  document: PDFDocument,
  zip: PizZip,
  partName: string,
): Promise<FooterPdfAssets> {
  const xml = zip.file(partName)?.asText() ?? "";
  return {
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

function drawRoundedRectangle(
  page: PDFPage,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  borderColor: ReturnType<typeof rgb>,
  borderWidth: number,
  fillColor?: ReturnType<typeof rgb>,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  const path =
    `M ${r} 0 H ${width - r} Q ${width} 0 ${width} ${r} ` +
    `V ${height - r} Q ${width} ${height} ${width - r} ${height} ` +
    `H ${r} Q 0 ${height} 0 ${height - r} V ${r} Q 0 0 ${r} 0 Z`;
  page.drawSvgPath(path, {
    x,
    y: y + height,
    borderColor,
    borderWidth,
    ...(fillColor ? { color: fillColor } : {}),
  });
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
  const cleaned = text
    .replace(/\$+([\s\S]*?)\$+/g, (_match, formula: string) =>
      formula
        .replace(/\\+times(?![A-Za-z])/g, "×")
        .replace(/\s*([=+])\s*/g, " $1 ")
        .trim(),
    )
    .replace(/(^|[\s([{])-\s*(?=www\.ruangparabintang\.com\b)/gi, "$1")
    .replace(/\\+times(?![A-Za-z])/g, "×")
    .replace(/\$+/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/\s*\?{2,}\s*/g, "\n\n");
  const normalized = Array.from(
    cleaned,
    (character) => symbolFallbacks[character] ?? character,
  )
    .join("")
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
