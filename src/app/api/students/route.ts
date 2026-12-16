import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface Student {
  id: string;
  nama: string;
  kelas: string;
  program: string;
  sekolah: string;
  nama_orang_tua: string;
  telepon_orang_tua: string;
  telepon_siswa: string;
  email: string;
  alamat: string;
  status: string;
  catatan: string;
  created_at: string;
  updated_at: string;
}

const FIELDS = [
  "nama", "kelas", "program", "sekolah", "nama_orang_tua",
  "telepon_orang_tua", "telepon_siswa", "email", "alamat", "status", "catatan",
] as const;

async function currentEmail(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.email?.toLowerCase() ?? null;
}

function sanitize(raw: unknown): Record<string, string> | null {
  const e = (raw ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const f of FIELDS) {
    out[f] = typeof e[f] === "string" ? (e[f] as string).trim().slice(0, 500) : "";
  }
  if (!out.nama) return null;
  if (!out.status) out.status = "Aktif";
  return out;
}

const COLUMNS = `id,${FIELDS.join(",")},created_at,updated_at`;

export async function GET(): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await getSupabaseAdmin()
    .from("students")
    .select(COLUMNS)
    .eq("owner_email", email)
    .order("kelas", { ascending: true })
    .order("nama", { ascending: true })
    .limit(2000);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ students: data ?? [] });
}

export async function POST(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }

  // Impor massal (CSV dari klien): { students: [...] }
  if (Array.isArray(body.students)) {
    const rows = body.students.slice(0, 1000)
      .map(sanitize).filter((r): r is Record<string, string> => r !== null)
      .map((r) => ({ ...r, owner_email: email }));
    if (rows.length === 0) return NextResponse.json({ error: "Tidak ada baris siswa valid." }, { status: 400 });
    const { data, error } = await getSupabaseAdmin()
      .from("students").insert(rows).select(COLUMNS);
    if (error) return NextResponse.json({ error: error.message }, { status: 503 });
    return NextResponse.json({ students: data ?? [], imported: data?.length ?? 0 });
  }

  const row = sanitize(body);
  if (!row) return NextResponse.json({ error: "Nama siswa wajib diisi." }, { status: 400 });
  const { data, error } = await getSupabaseAdmin()
    .from("students").insert({ ...row, owner_email: email }).select(COLUMNS).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ student: data });
}

export async function PUT(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }
  if (typeof body.id !== "string" || !body.id) {
    return NextResponse.json({ error: "ID siswa wajib diisi." }, { status: 400 });
  }
  const row = sanitize(body);
  if (!row) return NextResponse.json({ error: "Nama siswa wajib diisi." }, { status: 400 });
  const { data, error } = await getSupabaseAdmin()
    .from("students")
    .update({ ...row, updated_at: new Date().toISOString() })
    .eq("id", body.id)
    .eq("owner_email", email)
    .select(COLUMNS)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  if (!data) return NextResponse.json({ error: "Siswa tidak ditemukan." }, { status: 404 });
  return NextResponse.json({ student: data });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }
  if (typeof body.id !== "string" || !body.id) {
    return NextResponse.json({ error: "ID siswa wajib diisi." }, { status: 400 });
  }
  const { error } = await getSupabaseAdmin()
    .from("students").delete().eq("id", body.id).eq("owner_email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
