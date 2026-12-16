import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface AttendanceRecord {
  id: string;
  student_id: string | null;
  nama: string;
  kelas: string;
  program: string;
  tanggal: string;
  pertemuan: string;
  mapel: string;
  status: string;
  catatan: string;
  updated_at: string;
}

const STATUSES = ["Hadir", "Izin", "Sakit", "Alpa"];
const COLUMNS = "id,student_id,nama,kelas,program,tanggal,pertemuan,mapel,status,catatan,updated_at";

async function currentEmail(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.email?.toLowerCase() ?? null;
}

const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export async function GET(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  let query = getSupabaseAdmin()
    .from("attendance_records")
    .select(COLUMNS)
    .eq("owner_email", email)
    .order("tanggal", { ascending: false })
    .order("kelas", { ascending: true })
    .order("nama", { ascending: true })
    .limit(5000);
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  if (isDate(from)) query = query.gte("tanggal", from);
  if (isDate(to)) query = query.lte("tanggal", to);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ records: data ?? [] });
}

/** Simpan satu sesi presensi: { tanggal, pertemuan, mapel, records: [{student_id, status, catatan}] } */
export async function POST(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }

  const tanggal = str(body.tanggal, 10);
  const pertemuan = str(body.pertemuan, 200);
  const mapel = str(body.mapel, 200);
  if (!isDate(tanggal)) return NextResponse.json({ error: "Tanggal tidak valid." }, { status: 400 });
  if (!Array.isArray(body.records) || body.records.length === 0) {
    return NextResponse.json({ error: "Belum ada siswa yang ditandai." }, { status: 400 });
  }

  const wanted = new Map<string, { status: string; catatan: string }>();
  for (const raw of body.records.slice(0, 1000)) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const studentId = str(r.student_id, 64);
    const status = STATUSES.includes(str(r.status, 20)) ? str(r.status, 20) : "Hadir";
    if (studentId) wanted.set(studentId, { status, catatan: str(r.catatan, 300) });
  }
  if (wanted.size === 0) return NextResponse.json({ error: "Belum ada siswa yang ditandai." }, { status: 400 });

  // Hanya siswa milik pemilik yang boleh dipresensi; snapshot nama/kelas/program.
  const admin = getSupabaseAdmin();
  const { data: students, error: studentError } = await admin
    .from("students")
    .select("id,nama,kelas,program")
    .eq("owner_email", email)
    .in("id", [...wanted.keys()]);
  if (studentError) return NextResponse.json({ error: studentError.message }, { status: 503 });
  if (!students || students.length === 0) {
    return NextResponse.json({ error: "Siswa tidak ditemukan di Data Siswa kamu." }, { status: 404 });
  }

  const rows = students.map((s) => ({
    owner_email: email,
    student_id: s.id as string,
    nama: s.nama as string,
    kelas: (s.kelas as string) ?? "",
    program: (s.program as string) ?? "",
    tanggal,
    pertemuan,
    mapel,
    status: wanted.get(s.id as string)!.status,
    catatan: wanted.get(s.id as string)!.catatan,
    updated_at: new Date().toISOString(),
  }));
  const { data, error } = await admin
    .from("attendance_records")
    .upsert(rows, { onConflict: "owner_email,student_id,tanggal,pertemuan" })
    .select(COLUMNS);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ records: data ?? [], saved: data?.length ?? 0 });
}

/** Hapus satu sesi: { tanggal, pertemuan, kelas?, program? } */
export async function DELETE(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }
  const tanggal = str(body.tanggal, 10);
  if (!isDate(tanggal)) return NextResponse.json({ error: "Tanggal tidak valid." }, { status: 400 });
  let query = getSupabaseAdmin()
    .from("attendance_records")
    .delete()
    .eq("owner_email", email)
    .eq("tanggal", tanggal)
    .eq("pertemuan", str(body.pertemuan, 200));
  const kelas = str(body.kelas, 200);
  const program = str(body.program, 200);
  if (kelas) query = query.eq("kelas", kelas);
  if (program) query = query.eq("program", program);
  const { error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
