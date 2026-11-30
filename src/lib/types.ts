export interface QuestionImageBoundingBox {
  page: number;
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface QuestionImageCrop {
  buffer: Buffer;
  width: number;
  height: number;
}

export type ExamQuestionType =
  | "pilihan_ganda"
  | "pilihan_ganda_kompleks"
  | "benar_salah"
  | "isian_singkat"
  | "essay";

export interface TrueFalseStatement {
  teks: string;
  kunci?: "Benar" | "Salah";
}

interface QuestionImageFields {
  gambar_bbox?: QuestionImageBoundingBox;
  gambar_crop?: QuestionImageCrop;
  tipe_soal?: ExamQuestionType;
  pernyataan_bs?: TrueFalseStatement[];
}

export interface MultipleChoiceQuestion extends QuestionImageFields {
  nomor: number;
  pertanyaan: string;
  passage?: string;
  options?: string[];
  opsi_a: string;
  opsi_b: string;
  opsi_c: string;
  opsi_d: string;
  opsi_e?: string;
  catatan_gambar?: string;
}

export interface EssayQuestion extends QuestionImageFields {
  nomor: number;
  pertanyaan: string;
  passage?: string;
  options?: string[];
  catatan_gambar?: string;
}

export interface ParsedExam {
  judul_dokumen: string;
  mata_pelajaran: string;
  pilihan_ganda: MultipleChoiceQuestion[];
  essay: EssayQuestion[];
  kunci_jawaban?: AnswerKeyEntry[];
}

export interface PreviewImageData {
  base64: string;
  width: number;
  height: number;
}

export type PreviewMultipleChoiceQuestion = Omit<
  MultipleChoiceQuestion,
  "gambar_crop"
> & { gambar_crop?: PreviewImageData };

export type PreviewEssayQuestion = Omit<EssayQuestion, "gambar_crop"> & {
  gambar_crop?: PreviewImageData;
};

export interface PreviewParsedExam
  extends Omit<ParsedExam, "pilihan_ganda" | "essay"> {
  pilihan_ganda: PreviewMultipleChoiceQuestion[];
  essay: PreviewEssayQuestion[];
}

export interface PreviewDocumentResult {
  sourceFilename: string;
  exam?: PreviewParsedExam;
  error?: string;
}

export interface AnswerKeyEntry {
  nomor: number;
  jawaban: string;
  pembahasan?: string;
}

export interface ConversionHistory {
  id: string;
  created_at: string;
  original_filename: string;
  document_title: string;
  columns_layout: "1" | "2";
  paper_size: "A4" | "F4";
  docx_url: string | null;
  gdocs_url: string | null;
  pdf_url: string | null;
  total_pg: number;
  total_essay: number;
  status: string;
}

export interface DriveOutputOptions {
  exportDocx: boolean;
  exportGoogleDocs: boolean;
  exportPdf: boolean;
}

export interface DriveOutputLinks {
  docxUrl: string | null;
  gdocsUrl: string | null;
  pdfUrl: string | null;
}

export type ConversionOutputMode = "separate" | "merged";

export interface ConversionDocumentResult {
  sourceFilename: string;
  title: string;
  links: DriveOutputLinks;
  totalPg: number;
  totalEssay: number;
  warning?: string;
  docxBase64?: string;
  pdfBase64?: string;
  docxFilename?: string;
  pdfFilename?: string;
  error?: string;
}

export type StorageDestination = "direct" | "google_drive";

export type DriveAuthMode = "oauth2" | "service_account" | "not_configured";

export interface ConversionBatchResult {
  outputMode: ConversionOutputMode;
  results: ConversionDocumentResult[];
}
