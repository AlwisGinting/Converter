export interface MultipleChoiceQuestion {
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

export interface EssayQuestion {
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
  directDocx?: { filename: string; base64: string };
  error?: string;
}

export interface ConversionBatchResult {
  outputMode: ConversionOutputMode;
  results: ConversionDocumentResult[];
}
