import { NextResponse, type NextRequest } from "next/server";
import {
  convertDriveDocxToRtf,
  downloadDriveFile,
  exportGoogleDocFile,
  getDriveAuthMode,
  getDriveFileIdFromUrl,
  getDriveFileStatuses,
  isDriveFileNotFoundError,
} from "@/lib/google-drive";
import { getSupabaseAdmin } from "@/lib/supabase";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME = "application/pdf";
const RTF_MIME = "application/rtf";

type DownloadFormat = "docx" | "doc" | "pdf";

export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const historyId = request.nextUrl.searchParams.get("id")?.trim();
  const format = request.nextUrl.searchParams.get("format");
  if (!historyId || !isDownloadFormat(format)) {
    return NextResponse.json(
      { error: "ID riwayat dan format unduhan yang valid wajib diisi." },
      { status: 400 },
    );
  }

  try {
    const { data: history, error } = await getSupabaseAdmin()
      .from("conversion_histories")
      .select("document_title,docx_url,gdocs_url,pdf_url")
      .eq("id", historyId)
      .maybeSingle();
    if (error) throw new Error(`Riwayat tidak dapat dimuat: ${error.message}`);
    if (!history) {
      return NextResponse.json({ error: "Riwayat tidak ditemukan." }, { status: 404 });
    }

    const docxId = history.docx_url
      ? getDriveFileIdFromUrl(history.docx_url)
      : undefined;
    const googleDocsId = history.gdocs_url
      ? getDriveFileIdFromUrl(history.gdocs_url)
      : undefined;
    const pdfId = history.pdf_url
      ? getDriveFileIdFromUrl(history.pdf_url)
      : undefined;

    let fileId: string | undefined;
    let contentType: string;
    let extension: string;
    let getFile: (() => Promise<Buffer>) | undefined;
    if (format === "docx") {
      contentType = DOCX_MIME;
      extension = "docx";
      if (docxId) {
        fileId = docxId;
        getFile = () => downloadDriveFile(docxId);
      } else if (googleDocsId) {
        fileId = googleDocsId;
        getFile = () => exportGoogleDocFile(googleDocsId, DOCX_MIME);
      }
    } else if (format === "pdf") {
      fileId = pdfId;
      contentType = PDF_MIME;
      extension = "pdf";
      if (pdfId) getFile = () => downloadDriveFile(pdfId);
    } else {
      contentType = RTF_MIME;
      extension = "rtf";
      if (googleDocsId) {
        fileId = googleDocsId;
        getFile = () => exportGoogleDocFile(googleDocsId, RTF_MIME);
      } else if (docxId) {
        fileId = docxId;
        getFile = () => convertDriveDocxToRtf(docxId);
      }
    }

    if (!fileId || !getFile) {
      return NextResponse.json(
        { error: `File ${format.toUpperCase()} tidak tersedia pada riwayat ini.` },
        { status: 404 },
      );
    }
    if (getDriveAuthMode() === "not_configured") {
      return NextResponse.json(
        { error: "Kredensial Google Drive belum dikonfigurasi." },
        { status: 503 },
      );
    }

    const statuses = await getDriveFileStatuses([fileId]);
    if (statuses.get(fileId) !== true) {
      return NextResponse.json(
        { error: "File sudah dihapus atau berada di Sampah Google Drive." },
        { status: 404 },
      );
    }

    let buffer: Buffer;
    try {
      buffer = await getFile();
    } catch (downloadError) {
      if (isDriveFileNotFoundError(downloadError)) {
        return NextResponse.json(
          { error: "File sudah dihapus atau berada di Sampah Google Drive." },
          { status: 404 },
        );
      }
      throw downloadError;
    }

    const filename = `${sanitizeFilename(history.document_title)}.${extension}`;
    const asciiFilename = filename
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .replace(/[^\x20-\x7E]/g, "_")
      .replace(/["\\]/g, "_");
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition":
          `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Type": contentType,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "File tidak dapat diunduh.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}

function isDownloadFormat(format: string | null): format is DownloadFormat {
  return format === "docx" || format === "doc" || format === "pdf";
}

function sanitizeFilename(title: string): string {
  return (
    title
      .replace(/[\/\\:*?"<>|\u0000-\u001f]/g, "")
      .replace(/[. ]+$/g, "")
      .trim()
      .slice(0, 120) || "NusaDoc Exam"
  );
}
