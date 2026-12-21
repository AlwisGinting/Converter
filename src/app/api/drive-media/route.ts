import { NextResponse } from "next/server";
import { DRIVE_TARGET_EMAIL, uploadMediaToDrive } from "@/lib/google-drive";
import { currentEmail } from "@/lib/star-ed-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CATEGORIES = new Set([
  "Hasil E-Sign",
  "Tanda Tangan",
  "Ekspor Data",
  "Laporan",
  "Template",
  "Logo",
  "Dokumen",
  "Gabung Berkas",
]);
// Batas badan permintaan serverless; file lebih besar tetap tersimpan
// di perangkat dan bisa diunduh manual.
const MAX_BYTES = 4_000_000;

export async function POST(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Form tidak valid." }, { status: 400 });
  }
  const file = form.get("file");
  const category = String(form.get("category") ?? "Dokumen");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "File wajib diisi." }, { status: 400 });
  }
  if (!CATEGORIES.has(category)) {
    return NextResponse.json({ error: "Kategori tidak dikenal." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: `File lebih dari ${Math.round(MAX_BYTES / 1_000_000)}MB belum bisa dicadangkan otomatis ke Drive ${DRIVE_TARGET_EMAIL}; unduh manual lalu unggah ke Drive.` },
      { status: 413 },
    );
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await uploadMediaToDrive(
      buffer,
      file.name || "StarEd Studio",
      file.type || "application/octet-stream",
      category,
    );
    return NextResponse.json({ saved: true, url: result.url, email: DRIVE_TARGET_EMAIL });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Google Drive gagal menyimpan file.";
    return NextResponse.json({ saved: false, error: message }, { status: 503 });
  }
}
