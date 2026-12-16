import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createClient } from "@/lib/supabase/server";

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
    };
  }).filter((e) => e.nama.trim());
}

export async function GET(): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await getSupabaseAdmin()
    .from("interview_boards")
    .select("id,token,title,entries,updated_at")
    .eq("owner_email", email)
    .order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ boards: data ?? [] });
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
    .insert({ token, title, owner_email: email, entries: sanitizeEntries(body.entries) })
    .select("id,token,title,entries,updated_at")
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
  if (body.regenerateToken === true) patch.token = randomBytes(24).toString("base64url");
  const { data, error } = await getSupabaseAdmin()
    .from("interview_boards")
    .update(patch)
    .eq("id", body.id)
    .eq("owner_email", email)
    .select("id,token,title,entries,updated_at")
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
