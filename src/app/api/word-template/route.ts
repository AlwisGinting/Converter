import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { convertLegacyDocToDocx, generateFromWordTemplate, previewWordTemplate } from "@/lib/word-template";
import { convertDocToDocxViaDrive, DRIVE_TARGET_EMAIL, getDriveAccountEmail, getDriveAuthMode, uploadExamOutputs } from "@/lib/google-drive";
import { formatTanggal } from "@/lib/format-date";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 15 * 1024 * 1024;

async function currentEmail(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.email?.toLowerCase() ?? null;
}

export async function POST(request: Request): Promise<Response> {
  if (!(await currentEmail())) {
    return NextResponse.json({ error: "Silakan login dulu." }, { status: 401 });
  }
  let form: FormData;
  try { form = await request.formData(); } catch {
    return NextResponse.json({ error: "Upload tidak valid." }, { status: 400 });
  }
  const file = form.get("template");
  if (!(file instanceof File) || !/\.docx?$/i.test(file.name)) {
    return NextResponse.json({ error: "Upload file template Word (.docx atau .doc lama)." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File template maksimal 15 MB." }, { status: 400 });
  }
  let buffer: Buffer = Buffer.from(await file.arrayBuffer());
  let conversionNote: string | null = null;
  if (/\.doc$/i.test(file.name)) {
    // File .doc lama (biner Word 97-2003) dikonversi dulu menjadi .docx.
    try {
      if (getDriveAuthMode() === "not_configured") throw new Error("Drive belum terhubung");
      buffer = await convertDocToDocxViaDrive(buffer, file.name);
      conversionNote = "File .doc lama dikonversi menjadi .docx lewat Google Drive — header, footer, dan gambar template dipertahankan.";
    } catch {
      buffer = await convertLegacyDocToDocx(buffer);
      conversionNote = "File .doc lama dikonversi dari teks header/footer-nya (Google Drive belum terhubung, jadi gambar/logo header tidak ikut). Untuk hasil persis aslinya, simpan ulang file sebagai .docx di Word lalu upload lagi, atau hubungkan Drive.";
    }
  }
  const action = String(form.get("action") ?? "preview");
  try {
    if (action === "preview") {
      return NextResponse.json({ preview: previewWordTemplate(buffer), filename: file.name, note: conversionNote });
    }
    const judul = String(form.get("judul") ?? "").trim() || "Dokumen Soal";
    const tanggalRaw = String(form.get("tanggal") ?? "").trim();
    const generated = generateFromWordTemplate(buffer, {
      judul,
      mapel: String(form.get("mapel") ?? "").trim(),
      kelas: String(form.get("kelas") ?? "").trim(),
      sekolah: String(form.get("sekolah") ?? "").trim(),
      tanggal: tanggalRaw ? formatTanggal(tanggalRaw) : formatTanggal(new Date()),
      isi: String(form.get("isi") ?? ""),
    });
    const preview = previewWordTemplate(generated);

    // Simpan otomatis ke Drive HANYA bila akun terhubung benar-benar akun tujuan.
    let drive: { saved: boolean; url: string | null; email: string | null; message: string };
    const mode = getDriveAuthMode();
    const email = mode === "not_configured" ? null : await getDriveAccountEmail();
    if (email === DRIVE_TARGET_EMAIL) {
      try {
        const { links } = await uploadExamOutputs(generated, judul, { exportDocx: true, exportPdf: false });
        drive = { saved: true, url: links.docxUrl, email, message: `Tersimpan otomatis ke Google Drive ${DRIVE_TARGET_EMAIL}.` };
      } catch (e) {
        drive = { saved: false, url: null, email, message: e instanceof Error ? e.message : "Gagal menyimpan ke Drive." };
      }
    } else {
      drive = {
        saved: false, url: null, email,
        message: mode === "not_configured"
          ? `Google Drive belum terhubung. Hubungkan akun ${DRIVE_TARGET_EMAIL} lewat env GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_REFRESH_TOKEN di Vercel (OAuth dengan akun tersebut), lalu redeploy. File tetap bisa diunduh.`
          : `Drive yang terhubung adalah ${email ?? "akun tidak terbaca"}, bukan ${DRIVE_TARGET_EMAIL}, jadi file TIDAK disimpan ke akun yang salah. Ganti refresh token OAuth dengan akun ${DRIVE_TARGET_EMAIL} di Vercel lalu redeploy. File tetap bisa diunduh.`,
      };
    }
    return NextResponse.json({
      preview, drive, note: conversionNote,
      filename: `${judul}.docx`,
      docxBase64: generated.toString("base64"),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Template gagal diproses." }, { status: 400 });
  }
}
