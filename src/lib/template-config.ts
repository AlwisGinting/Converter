export type TemplateFontFamily = "times" | "arial" | "calibri" | "georgia" | "courier";
export type TemplateNumbering = "dot" | "paren" | "bracket";

export interface ExamTemplateConfig {
  id: string;
  name: string;
  headerLeft: string;
  headerRightTop: string;
  headerRightBottom: string;
  packageLabel: string;
  title: string;
  school: string;
  subject: string;
  className: string;
  duration: string;
  instructions: string;
  footerLeft: string;
  footerRight: string;
  footerQuote: string;
  watermarkText: string;
  watermarkOpacity: number;
  numbering: TemplateNumbering;
  columns: "1" | "2";
  paperSize: "A4" | "F4";
  fontFamily: TemplateFontFamily;
  fontSize: number;
  marginCm: number;
  lineSpacing: number;
  showIdentity: boolean;
  showInstructions: boolean;
  showPageNumber: boolean;
  showWatermark: boolean;
}

export const FONT_LABELS: Record<TemplateFontFamily, string> = {
  times: "Times New Roman",
  arial: "Arial",
  calibri: "Calibri",
  georgia: "Georgia",
  courier: "Courier New",
};

export function formatQuestionNumber(nomor: number, numbering: TemplateNumbering): string {
  if (numbering === "paren") return `${nomor}) `;
  if (numbering === "bracket") return `(${nomor}) `;
  return `${nomor}. `;
}

export const DEFAULT_TEMPLATE: ExamTemplateConfig = {
  id: "default-ruang-para-bintang",
  name: "Ruang Para Bintang (Bawaan)",
  headerLeft: "Ruang Para Bintang",
  headerRightTop: "SOAL PEMANTAPAN BIMBEL FOKUS",
  headerRightBottom: "SMA PLUS / UNGGUL",
  packageLabel: "PAKET 2",
  title: "",
  school: "SMA PLUS/UNGGUL",
  subject: "",
  className: "",
  duration: "",
  instructions: "Pilihlah jawaban yang paling tepat. Kerjakan dengan jujur dan teliti.",
  footerLeft: "Ruang para bintang membimbing secara online dengan target lulus",
  footerRight: "Semangat belajar buat kalian semua!",
  footerQuote:
    "Seseorang yang berhenti belajar adalah orang lanjut usia, meskipun umurnya masih remaja, Seseorang yang tidak pernah berhenti belajar akan selamanya menjadi pemuda",
  watermarkText: "www.ruangparabintang.com",
  watermarkOpacity: 8,
  numbering: "dot",
  columns: "1",
  paperSize: "A4",
  fontFamily: "times",
  fontSize: 11,
  marginCm: 1.5,
  lineSpacing: 1.35,
  showIdentity: true,
  showInstructions: true,
  showPageNumber: true,
  showWatermark: true,
};

export const TEMPLATE_PRESETS: ExamTemplateConfig[] = [
  DEFAULT_TEMPLATE,
  {
    ...DEFAULT_TEMPLATE,
    id: "preset-sekolah-formal",
    name: "Sekolah Formal",
    headerLeft: "Nama Sekolah",
    headerRightTop: "UJIAN SEMESTER",
    headerRightBottom: "TAHUN AJARAN 2026/2027",
    packageLabel: "PAKET A",
    school: "Nama Sekolah",
    footerLeft: "Dokumen resmi sekolah",
    footerRight: "Selamat mengerjakan",
    footerQuote: "",
    watermarkText: "DOKUMEN UJIAN",
    watermarkOpacity: 6,
    fontFamily: "times",
    fontSize: 12,
  },
  {
    ...DEFAULT_TEMPLATE,
    id: "preset-bimbel-2-kolom",
    name: "Bimbel 2 Kolom Hemat Kertas",
    columns: "2",
    fontFamily: "arial",
    fontSize: 10,
    marginCm: 1.2,
    lineSpacing: 1.2,
    numbering: "paren",
  },
  {
    ...DEFAULT_TEMPLATE,
    id: "preset-bersih-minimal",
    name: "Bersih Minimal",
    headerLeft: "",
    headerRightTop: "LATIHAN SOAL",
    headerRightBottom: "",
    packageLabel: "",
    school: "",
    footerLeft: "",
    footerRight: "",
    footerQuote: "",
    watermarkText: "",
    showWatermark: false,
    fontFamily: "calibri",
    fontSize: 11,
    marginCm: 2,
  },
];

const text = (value: unknown, fallback: string, max = 300): string =>
  typeof value === "string" ? value.slice(0, max) : fallback;
const num = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};
const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === "boolean" ? value : fallback;

export function sanitizeTemplateConfig(value: unknown): ExamTemplateConfig {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const d = DEFAULT_TEMPLATE;
  const font = raw.fontFamily;
  const numbering = raw.numbering;
  return {
    id: text(raw.id, d.id, 80) || d.id,
    name: text(raw.name, d.name, 80) || d.name,
    headerLeft: text(raw.headerLeft, d.headerLeft, 120),
    headerRightTop: text(raw.headerRightTop, d.headerRightTop, 120),
    headerRightBottom: text(raw.headerRightBottom, d.headerRightBottom, 120),
    packageLabel: text(raw.packageLabel, d.packageLabel, 40),
    title: text(raw.title, d.title, 180),
    school: text(raw.school, d.school, 120),
    subject: text(raw.subject, d.subject, 120),
    className: text(raw.className, d.className, 80),
    duration: text(raw.duration, d.duration, 80),
    instructions: text(raw.instructions, d.instructions, 1000),
    footerLeft: text(raw.footerLeft, d.footerLeft, 200),
    footerRight: text(raw.footerRight, d.footerRight, 200),
    footerQuote: text(raw.footerQuote, d.footerQuote, 500),
    watermarkText: text(raw.watermarkText, d.watermarkText, 120),
    watermarkOpacity: num(raw.watermarkOpacity, d.watermarkOpacity, 0, 40),
    numbering: numbering === "paren" || numbering === "bracket" ? numbering : "dot",
    columns: raw.columns === "2" ? "2" : "1",
    paperSize: raw.paperSize === "F4" ? "F4" : "A4",
    fontFamily:
      font === "arial" || font === "calibri" || font === "georgia" || font === "courier"
        ? font
        : "times",
    fontSize: num(raw.fontSize, d.fontSize, 8, 16),
    marginCm: num(raw.marginCm, d.marginCm, 0.8, 3),
    lineSpacing: num(raw.lineSpacing, d.lineSpacing, 1, 2),
    showIdentity: bool(raw.showIdentity, d.showIdentity),
    showInstructions: bool(raw.showInstructions, d.showInstructions),
    showPageNumber: bool(raw.showPageNumber, d.showPageNumber),
    showWatermark: bool(raw.showWatermark, d.showWatermark),
  };
}

export function parseTemplateConfig(value: unknown): ExamTemplateConfig | undefined {
  if (!value) return undefined;
  try {
    return sanitizeTemplateConfig(typeof value === "string" ? JSON.parse(value) : value);
  } catch {
    return undefined;
  }
}
