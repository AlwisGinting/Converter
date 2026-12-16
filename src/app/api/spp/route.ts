import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { currentEmail, num, readBody, str } from "@/lib/star-ed-server";
export const runtime = "nodejs"; export const dynamic = "force-dynamic";
const COLUMNS = "id,student_id,nama,kelas,program,bulan,nominal,dibayar,status,tanggal_bayar,metode,catatan,created_at,updated_at";
function statusOf(nominal: number, dibayar: number) {
  if (dibayar <= 0) return "Belum";
  if (dibayar < nominal) return "Sebagian";
  return "Lunas";
}
export async function GET() {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await getSupabaseAdmin().from("spp_payments").select(COLUMNS)
    .eq("owner_email", email).order("bulan", { ascending: false }).order("kelas").order("nama").limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ payments: data ?? [] });
}
export async function POST(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 });
  const bulan = str(body, "bulan", 7);
  if (!/^\d{4}-\d{2}$/.test(bulan)) return NextResponse.json({ error: "Bulan wajib format YYYY-MM." }, { status: 400 });
  const nominal = Math.max(0, Math.round(num(body, "nominal")));
  // Buat tagihan massal: { bulan, nominal, students:[{id,nama,kelas,program}] }
  if (Array.isArray(body.students)) {
    const rows = body.students.slice(0, 1000).map((raw) => {
      const s = (raw ?? {}) as Record<string, unknown>;
      return { owner_email: email, student_id: str(s, "id", 64) || null, nama: str(s, "nama"), kelas: str(s, "kelas"), program: str(s, "program"), bulan, nominal, dibayar: 0, status: "Belum" };
    }).filter((r) => r.nama);
    if (!rows.length) return NextResponse.json({ error: "Tidak ada siswa dipilih." }, { status: 400 });
    const { data, error } = await getSupabaseAdmin().from("spp_payments")
      .upsert(rows, { onConflict: "owner_email,student_id,bulan", ignoreDuplicates: true }).select(COLUMNS);
    if (error) return NextResponse.json({ error: error.message }, { status: 503 });
    return NextResponse.json({ payments: data ?? [], created: data?.length ?? 0 });
  }
  const dibayar = Math.max(0, Math.round(num(body, "dibayar")));
  const row = {
    owner_email: email, student_id: str(body, "student_id", 64) || null,
    nama: str(body, "nama"), kelas: str(body, "kelas"), program: str(body, "program"),
    bulan, nominal, dibayar, status: statusOf(nominal, dibayar),
    tanggal_bayar: /^\d{4}-\d{2}-\d{2}$/.test(str(body, "tanggal_bayar", 10)) ? str(body, "tanggal_bayar", 10) : null,
    metode: str(body, "metode"), catatan: str(body, "catatan"),
  };
  if (!row.nama) return NextResponse.json({ error: "Nama siswa wajib diisi." }, { status: 400 });
  const { data, error } = await getSupabaseAdmin().from("spp_payments").insert(row).select(COLUMNS).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ payment: data });
}
export async function PUT(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body || !str(body, "id", 64)) return NextResponse.json({ error: "ID wajib diisi." }, { status: 400 });
  const nominal = Math.max(0, Math.round(num(body, "nominal")));
  const dibayar = Math.max(0, Math.round(num(body, "dibayar")));
  const patch = {
    nominal, dibayar, status: statusOf(nominal, dibayar),
    tanggal_bayar: /^\d{4}-\d{2}-\d{2}$/.test(str(body, "tanggal_bayar", 10)) ? str(body, "tanggal_bayar", 10) : null,
    metode: str(body, "metode"), catatan: str(body, "catatan"), updated_at: new Date().toISOString(),
  };
  const { data, error } = await getSupabaseAdmin().from("spp_payments").update(patch)
    .eq("id", str(body, "id", 64)).eq("owner_email", email).select(COLUMNS).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  if (!data) return NextResponse.json({ error: "Tagihan tidak ditemukan." }, { status: 404 });
  return NextResponse.json({ payment: data });
}
export async function DELETE(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body || !str(body, "id", 64)) return NextResponse.json({ error: "ID wajib diisi." }, { status: 400 });
  const { error } = await getSupabaseAdmin().from("spp_payments").delete()
    .eq("id", str(body, "id", 64)).eq("owner_email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
