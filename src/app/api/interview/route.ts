import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createClient } from "@/lib/supabase/server";
import { isHttpUrl, isValidEmail } from "@/lib/interview-invite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface InterviewEntry {
  id: string;
  nama: string;
  tanggal: string;
  jam: string;
  jamMulai: string;
  jamSelesai: string;
  pewawancara: string;
  ruangan: string;
  status: string;
  email: string;
  linkMeeting: string;
  emailStatus: string;
  emailSentAt: string;
  emailError: string;
  kehadiran: string;
  hasil: string;
  catatanHasil: string;
  pengingat: string;
  kelas: string;
  tindakLanjut: string;
}

async function currentEmail(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.email?.toLowerCase() ?? null;
}

function sanitizeEntries(value: unknown): InterviewEntry[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).map((raw) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof e[k] === "string" ? (e[k] as string).slice(0, 300) : "");
    const time = (k: string) => (/^\d{1,2}:\d{2}$/.test(str(k)) ? str(k) : "");
    const jamMulai = time("jamMulai") || time("jam");
    return {
      id: str("id") || randomBytes(6).toString("hex"),
      nama: str("nama"), tanggal: str("tanggal"), jam: jamMulai,
      jamMulai, jamSelesai: time("jamSelesai"),
      pewawancara: str("pewawancara"), ruangan: str("ruangan"),
      status: str("status") || "Terjadwal",
      email: isValidEmail(str("email")) ? str("email").trim().toLowerCase() : "",
      linkMeeting: isHttpUrl(str("linkMeeting")) ? str("linkMeeting").trim() : "",
      emailStatus: ["terkirim", "gagal"].includes(str("emailStatus")) ? str("emailStatus") : "",
      emailSentAt: str("emailSentAt"), emailError: str("emailError"),
      kehadiran: ["Hadir", "Tidak hadir", "Izin"].includes(str("kehadiran")) ? str("kehadiran") : "Belum dicatat",
      hasil: ["Lolos", "Perlu latihan lagi", "Tidak lolos"].includes(str("hasil")) ? str("hasil") : "Belum dinilai",
      catatanHasil: typeof e.catatanHasil === "string" ? e.catatanHasil.slice(0, 1000) : "",
      pengingat: ["1 jam sebelum", "3 jam sebelum", "1 hari sebelum"].includes(str("pengingat")) ? str("pengingat") : "Tidak ada",
      kelas: str("kelas"),
      tindakLanjut: ["Sudah", "Tidak perlu"].includes(str("tindakLanjut")) ? str("tindakLanjut") : "Belum",
    };
  }).filter((e) => e.nama.trim());
}

export async function GET(): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await getSupabaseAdmin()
    .from("interview_boards")
    .select("id,token,title,entries,default_meeting_link,updated_at")
    .eq("owner_email", email)
    .order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({
    boards: data ?? [],
    emailConfigured: Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 200) : "Jadwal Wawancara";
  const token = randomBytes(24).toString("base64url");
  const { data, error } = await getSupabaseAdmin()
    .from("interview_boards")
    .insert({ token, title, owner_email: email, entries: sanitizeEntries(body.entries),
        default_meeting_link: typeof body.defaultMeetingLink === "string" && isHttpUrl(body.defaultMeetingLink) ? body.defaultMeetingLink.trim() : "" })
    .select("id,token,title,entries,default_meeting_link,updated_at")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ board: data });
}

export async function PUT(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }
  if (typeof body.id !== "string" || !body.id) {
    return NextResponse.json({ error: "ID papan wajib diisi." }, { status: 400 });
  }
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim().slice(0, 200);
  if (body.entries !== undefined) patch.entries = sanitizeEntries(body.entries);
  if (typeof body.defaultMeetingLink === "string") {
    patch.default_meeting_link = isHttpUrl(body.defaultMeetingLink) ? body.defaultMeetingLink.trim() : "";
  }
  if (body.regenerateToken === true) patch.token = randomBytes(24).toString("base64url");
  const { data, error } = await getSupabaseAdmin()
    .from("interview_boards")
    .update(patch)
    .eq("id", body.id)
    .eq("owner_email", email)
    .select("id,token,title,entries,default_meeting_link,updated_at")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  if (!data) return NextResponse.json({ error: "Papan tidak ditemukan." }, { status: 404 });
  return NextResponse.json({ board: data });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }
  if (typeof body.id !== "string" || !body.id) {
    return NextResponse.json({ error: "ID papan wajib diisi." }, { status: 400 });
  }
  const { error } = await getSupabaseAdmin()
    .from("interview_boards").delete().eq("id", body.id).eq("owner_email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
