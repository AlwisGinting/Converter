import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createClient } from "@/lib/supabase/server";
import { DAYS, type ClassEntry } from "@/lib/class-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function currentEmail(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.email?.toLowerCase() ?? null;
}

function sanitizeEntries(value: unknown): ClassEntry[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).map((raw) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof e[k] === "string" ? (e[k] as string).trim().slice(0, 300) : "");
    const time = (k: string) => (/^\d{1,2}:\d{2}$/.test(str(k)) ? str(k) : "");
    const hari = (DAYS as readonly string[]).includes(str("hari")) ? str("hari") : "Senin";
    return {
      id: str("id") || randomBytes(6).toString("hex"),
      hari,
      kelas: str("kelas"), program: str("program"), mapel: str("mapel"),
      pengajar: str("pengajar"), ruangan: str("ruangan"),
      jamMulai: time("jamMulai"), jamSelesai: time("jamSelesai"),
      catatan: str("catatan"),
    };
  }).filter((e) => e.kelas.trim() || e.mapel.trim());
}

const COLUMNS = "id,token,title,entries,updated_at";

export async function GET(): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await getSupabaseAdmin()
    .from("class_schedule_boards")
    .select(COLUMNS)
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
  const title = typeof body.title === "string" && body.title.trim()
    ? body.title.trim().slice(0, 200) : "Jadwal Kelas Star Ed";
  const token = randomBytes(24).toString("base64url");
  const { data, error } = await getSupabaseAdmin()
    .from("class_schedule_boards")
    .insert({ token, title, owner_email: email, entries: sanitizeEntries(body.entries) })
    .select(COLUMNS)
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
    .from("class_schedule_boards")
    .update(patch)
    .eq("id", body.id)
    .eq("owner_email", email)
    .select(COLUMNS)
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
    .from("class_schedule_boards").delete().eq("id", body.id).eq("owner_email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
