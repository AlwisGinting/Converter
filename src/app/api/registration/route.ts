import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { currentEmail, readBody, str } from "@/lib/star-ed-server";
export const runtime = "nodejs"; export const dynamic = "force-dynamic";
const FCOL = "id,token,title,description,active,updated_at";
const RCOL = "id,form_id,nama,kelas_tujuan,program,sekolah,nama_orang_tua,telepon_orang_tua,telepon_siswa,email,alamat,catatan,status,student_id,created_at";
const STATUSES = ["Baru", "Dihubungi", "Wawancara", "Diterima", "Ditolak"];
export async function GET() {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = getSupabaseAdmin();
  const [f, r] = await Promise.all([
    admin.from("registration_forms").select(FCOL).eq("owner_email", email).order("updated_at", { ascending: false }),
    admin.from("registrations").select(RCOL).eq("owner_email", email).order("created_at", { ascending: false }).limit(2000),
  ]);
  if (f.error || r.error) return NextResponse.json({ error: (f.error ?? r.error)?.message }, { status: 503 });
  return NextResponse.json({ forms: f.data ?? [], registrations: r.data ?? [] });
}
export async function POST(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 });
  const admin = getSupabaseAdmin();
  // Jadikan siswa: { action:"to-student", id }
  if (body.action === "to-student") {
    const { data: reg } = await admin.from("registrations").select(RCOL)
      .eq("id", str(body, "id", 64)).eq("owner_email", email).maybeSingle();
    if (!reg) return NextResponse.json({ error: "Pendaftar tidak ditemukan." }, { status: 404 });
    if (reg.student_id) return NextResponse.json({ error: "Pendaftar ini sudah menjadi siswa." }, { status: 409 });
    const { data: student, error } = await admin.from("students").insert({
      owner_email: email, nama: reg.nama, kelas: reg.kelas_tujuan, program: reg.program,
      sekolah: reg.sekolah, nama_orang_tua: reg.nama_orang_tua,
      telepon_orang_tua: reg.telepon_orang_tua, telepon_siswa: reg.telepon_siswa,
      email: reg.email, alamat: reg.alamat, status: "Aktif",
      catatan: reg.catatan ? `Dari pendaftaran: ${reg.catatan}` : "Dari pendaftaran siswa baru.",
    }).select("id").single();
    if (error) return NextResponse.json({ error: error.message }, { status: 503 });
    const { data, error: upErr } = await admin.from("registrations")
      .update({ student_id: student.id, status: "Diterima", updated_at: new Date().toISOString() })
      .eq("id", reg.id).eq("owner_email", email).select(RCOL).single();
    if (upErr) return NextResponse.json({ error: upErr.message }, { status: 503 });
    return NextResponse.json({ registration: data });
  }
  const { data, error } = await admin.from("registration_forms").insert({
    token: randomBytes(24).toString("base64url"),
    title: str(body, "title", 200) || "Pendaftaran Siswa Baru Star Ed",
    description: str(body, "description", 1000), owner_email: email, active: true,
  }).select(FCOL).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ form: data });
}
export async function PUT(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body || !str(body, "id", 64)) return NextResponse.json({ error: "ID wajib diisi." }, { status: 400 });
  const admin = getSupabaseAdmin();
  if (body.kind === "form") {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (str(body, "title", 200)) patch.title = str(body, "title", 200);
    if (body.description !== undefined) patch.description = str(body, "description", 1000);
    if (typeof body.active === "boolean") patch.active = body.active;
    if (body.regenerateToken === true) patch.token = randomBytes(24).toString("base64url");
    const { data, error } = await admin.from("registration_forms").update(patch)
      .eq("id", str(body, "id", 64)).eq("owner_email", email).select(FCOL).maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 503 });
    if (!data) return NextResponse.json({ error: "Form tidak ditemukan." }, { status: 404 });
    return NextResponse.json({ form: data });
  }
  const status = STATUSES.includes(str(body, "status")) ? str(body, "status") : "Baru";
  const { data, error } = await admin.from("registrations")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", str(body, "id", 64)).eq("owner_email", email).select(RCOL).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  if (!data) return NextResponse.json({ error: "Pendaftar tidak ditemukan." }, { status: 404 });
  return NextResponse.json({ registration: data });
}
export async function DELETE(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body || !str(body, "id", 64)) return NextResponse.json({ error: "ID wajib diisi." }, { status: 400 });
  const table = body.kind === "form" ? "registration_forms" : "registrations";
  const { error } = await getSupabaseAdmin().from(table).delete()
    .eq("id", str(body, "id", 64)).eq("owner_email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
