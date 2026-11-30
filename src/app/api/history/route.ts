import { NextResponse } from "next/server";
import {
  getDriveAuthMode,
  getDriveFileIdFromUrl,
  getDriveFileStatuses,
  trashDriveFiles,
} from "@/lib/google-drive";
import { getSupabaseAdmin, listConversionHistories } from "@/lib/supabase";

export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  try {
    const histories = await listConversionHistories();
    if (getDriveAuthMode() === "not_configured") {
      return NextResponse.json({ histories });
    }

    const idsByHistory = histories.map((history) =>
      [
        history.docx_url,
        history.gdocs_url,
        history.pdf_url,
      ]
        .filter((link): link is string => Boolean(link))
        .map(getDriveFileIdFromUrl)
        .filter((fileId): fileId is string => Boolean(fileId)),
    );
    const statuses = await getDriveFileStatuses(idsByHistory.flat());
    const activeHistories = histories.filter(
      (_, index) => hasActiveDriveFiles(idsByHistory[index], statuses),
    );

    return NextResponse.json({ histories: activeHistories });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load conversion history.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Permintaan JSON tidak valid." }, { status: 400 });
  }
  if (
    !body ||
    typeof body !== "object" ||
    !("id" in body) ||
    typeof body.id !== "string" ||
    !body.id.trim()
  ) {
    return NextResponse.json({ error: "ID riwayat wajib diisi." }, { status: 400 });
  }

  try {
    const client = getSupabaseAdmin();
    const { data: history, error: historyError } = await client
      .from("conversion_histories")
      .select("id,docx_url,gdocs_url,pdf_url")
      .eq("id", body.id.trim())
      .maybeSingle();
    if (historyError) throw new Error(`Riwayat tidak dapat dimuat: ${historyError.message}`);
    if (!history) {
      return NextResponse.json({ error: "Riwayat tidak ditemukan." }, { status: 404 });
    }

    const fileIds = [
      history.docx_url,
      history.gdocs_url,
      history.pdf_url,
    ]
      .filter((link): link is string => Boolean(link))
      .map(getDriveFileIdFromUrl)
      .filter((fileId): fileId is string => Boolean(fileId));
    if (fileIds.length > 0 && getDriveAuthMode() === "not_configured") {
      return NextResponse.json(
        { error: "Kredensial Google Drive diperlukan untuk memindahkan file ke Sampah." },
        { status: 503 },
      );
    }
    await trashDriveFiles(fileIds);

    const { error: deleteError } = await client
      .from("conversion_histories")
      .delete()
      .eq("id", body.id.trim());
    if (deleteError) throw new Error(`Riwayat tidak dapat dihapus: ${deleteError.message}`);

    return NextResponse.json({ deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Riwayat tidak dapat dihapus.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}

function hasActiveDriveFiles(
  fileIds: string[],
  statuses: Map<string, boolean>,
): boolean {
  return fileIds.length === 0 || fileIds.every((fileId) => statuses.get(fileId) === true);
}
