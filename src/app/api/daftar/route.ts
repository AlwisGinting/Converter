import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { readBody, str } from "@/lib/star-ed-server";
export const runtime = "nodejs"; export const dynamic = "force-dynamic";
// Anti-spam dasar: batas per IP per jam (in-memory per instance).
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 3600_000);
  list.push(now); hits.set(ip, list);
  return list.length > 5;
}
export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 });
  // Honeypot: field tersembunyi yang hanya diisi bot.
  if (str(body, "website")) return NextResponse.json({ ok: true });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) return NextResponse.json({ error: "Terlalu banyak kiriman. Coba lagi nanti." }, { status: 429 });
  const token = str(body, "token", 64);
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return NextResponse.json({ error: "Link pendaftaran tidak valid." }, { status: 400 });
  const nama = str(body, "nama", 200);
  const telepon = str(body, "telepon_orang_tua", 40) || str(body, "telepon_siswa", 40);
  if (nama.length < 3) return NextResponse.json({ error: "Nama siswa wajib diisi." }, { status: 400 });
  if (telepon.replace(/\D/g, "").length < 9) return NextResponse.json({ error: "Nomor WhatsApp wajib diisi dengan benar." }, { status: 400 });
  const emailVal = str(body, "email", 200);
  if (emailVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
    return NextResponse.json({ error: "Format email tidak valid." }, { status: 400 });
  }
  const admin = getSupabaseAdmin();
  const { data: form } = await admin.from("registration_forms")
    .select("id,owner_email,active").eq("token", token).maybeSingle();
  if (!form || !form.active) return NextResponse.json({ error: "Pendaftaran sedang ditutup atau link tidak ditemukan." }, { status: 404 });
  const { error } = await admin.from("registrations").insert({
    form_id: form.id, owner_email: form.owner_email, nama,
    kelas_tujuan: str(body, "kelas_tujuan", 100), program: str(body, "program", 100),
    sekolah: str(body, "sekolah", 200), nama_orang_tua: str(body, "nama_orang_tua", 200),
    telepon_orang_tua: str(body, "telepon_orang_tua", 40), telepon_siswa: str(body, "telepon_siswa", 40),
    email: emailVal, alamat: str(body, "alamat", 500), catatan: str(body, "catatan", 1000),
    status: "Baru",
  });
  if (error) return NextResponse.json({ error: "Pendaftaran gagal disimpan. Coba lagi." }, { status: 503 });
  return NextResponse.json({ ok: true });
}
