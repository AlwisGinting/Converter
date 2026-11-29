import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AlignmentType,
  Document,
  Footer,
  Header,
  PageNumber,
  Packer,
  Paragraph,
  TextRun,
} from "docx";

const outputDirectory = path.join(process.cwd(), "templates");
const pageSizes = {
  A4: { width: 11906, height: 16838 },
  F4: { width: 12240, height: 18720 },
} as const;

async function main(): Promise<void> {
  await mkdir(outputDirectory, { recursive: true });

  for (const paperSize of ["A4", "F4"] as const) {
    for (const columns of ["1", "2"] as const) {
      const document = createTemplate(paperSize, columns);
      const buffer = await Packer.toBuffer(document);
      const filename = `template_${columns}col_${paperSize.toLowerCase()}.docx`;
      await writeFile(path.join(outputDirectory, filename), buffer);
      console.log(`Created templates/${filename}`);
    }
  }
}

function createTemplate(
  paperSize: keyof typeof pageSizes,
  columns: "1" | "2",
): Document {
  const header = new Header({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        border: {
          bottom: {
            color: "087F75",
            size: 12,
            space: 6,
            style: "single",
          },
        },
        children: [
          new TextRun({
            text: "NUSADOC  |  DOKUMEN UJIAN",
            bold: true,
            color: "087F75",
            size: 20,
          }),
        ],
      }),
    ],
  });
  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({ text: "Dokumen internal  •  Halaman " }),
          new TextRun({ children: [PageNumber.CURRENT] }),
        ],
      }),
    ],
  });

  return new Document({
    creator: "NusaDoc Exam Converter",
    title: `Starter template ${paperSize} ${columns} kolom`,
    description: "Template soal starter dengan placeholder Docxtemplater.",
    sections: [
      {
        properties: {
          page: {
            size: pageSizes[paperSize],
            margin: { top: 1440, right: 1080, bottom: 1440, left: 1080 },
          },
          column:
            columns === "2"
              ? { count: 2, space: 420 }
              : { count: 1, space: 720 },
        },
        headers: { default: header },
        footers: { default: footer },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 140 },
            children: [
              new TextRun({
                text: "{documentTitle}",
                bold: true,
                size: 30,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 300 },
            children: [
              new TextRun({ text: "Mata Pelajaran: ", bold: true }),
              new TextRun("{subject}"),
              new TextRun("    |    Tanggal: "),
              new TextRun("{conversionDate}"),
            ],
          }),
          new Paragraph({
            spacing: { before: 160, after: 120 },
            children: [new TextRun({ text: "A. PILIHAN GANDA", bold: true })],
          }),
          new Paragraph({ children: [new TextRun("{@questionsXml}")] }),
          new Paragraph({
            spacing: { before: 260, after: 120 },
            children: [new TextRun({ text: "B. ESAI", bold: true })],
          }),
          new Paragraph({ children: [new TextRun("{@essayXml}")] }),
        ],
      },
    ],
  });
}

main().catch((error: unknown) => {
  console.error("Could not generate the starter templates:", error);
  process.exitCode = 1;
});
