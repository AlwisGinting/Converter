import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { currentEmail, num, readBody, str } from "@/lib/star-ed-server";
export const runtime = "nodejs"; export const dynamic = "force-dynamic";
const TCOL = "id,title,mapel,kelas,program,tanggal,sumber,total_soal,catatan,created_at";
const SCOL = "id,tryout_id,student_id,nama,kelas,skor";
export async function GET() {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = getSupabaseAdmin();
  const [t, s] = await Promise.all([
    admin.from("tryouts").select(TCOL).eq("owner_email", email).order("tanggal", { ascending: false }).limit(500),
    admin.from("tryout_scores").select(SCOL).eq("owner_email", email).order("skor", { ascending: false }).limit(10000),
  ]);
  if (t.error || s.error) return NextResponse.json({ error: (t.error ?? s.error)?.message }, { status: 503 });
  return NextResponse.json({ tryouts: t.data ?? [], scores: s.data ?? [] });
}
export async function POST(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 });
  const admin = getSupabaseAdmin();
  // Simpan nilai: { tryout_id, scores:[{student_id,nama,kelas,skor}] }
  if (Array.isArray(body.scores)) {
    const tryoutId = str(body, "tryout_id", 64);
    const { data: own } = await admin.from("tryouts").select("id").eq("id", tryoutId).eq("owner_email", email).maybeSingle();
    if (!own) return NextResponse.json({ error: "Try out tidak ditemukan." }, { status: 404 });
    const rows = body.scores.slice(0, 1000).map((raw) => {
      const s = (raw ?? {}) as Record<string, unknown>;
      return { owner_email: email, tryout_id: tryoutId, student_id: str(s, "student_id", 64) || null,
        nama: str(s, "nama"), kelas: str(s, "kelas"), skor: Math.min(1000, Math.max(0, num(s, "skor"))),
        updated_at: new Date().toISOString() };
    }).filter((r) => r.nama);
    const { data, error } = await admin.from("tryout_scores")
      .upsert(rows, { onConflict: "tryout_id,student_id" }).select(SCOL);
    if (error) return NextResponse.json({ error: error.message }, { status: 503 });
    return NextResponse.json({ scores: data ?? [] });
  }
  const title = str(body, "title", 300);
  if (!title) return NextResponse.json({ error: "Judul try out wajib diisi." }, { status: 400 });
  const row = { owner_email: email, title, mapel: str(body, "mapel"), kelas: str(body, "kelas"),
    program: str(body, "program"),
    tanggal: /^\d{4}-\d{2}-\d{2}$/.test(str(body, "tanggal", 10)) ? str(body, "tanggal", 10) : null,
    sumber: str(body, "sumber"), total_soal: Math.max(0, Math.round(num(body, "total_soal"))), catatan: str(body, "catatan") };
  const { data, error } = await admin.from("tryouts").insert(row).select(TCOL).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ tryout: data });
}
export async function DELETE(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body || !str(body, "id", 64)) return NextResponse.json({ error: "ID wajib diisi." }, { status: 400 });
  const { error } = await getSupabaseAdmin().from("tryouts").delete()
    .eq("id", str(body, "id", 64)).eq("owner_email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
