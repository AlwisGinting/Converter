import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { currentEmail, readBody, str } from "@/lib/star-ed-server";
import type { MaterialEntry } from "@/lib/materials";
export const runtime = "nodejs"; export const dynamic = "force-dynamic";
const COLUMNS = "id,token,title,kelas,program,entries,updated_at";
function sanitizeEntries(value: unknown): MaterialEntry[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).map((raw) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const url = str(e, "url", 1000);
    return {
      id: str(e, "id", 64) || randomBytes(6).toString("hex"),
      type: str(e, "type") === "Tugas" ? "Tugas" as const : "Materi" as const,
      title: str(e, "title", 300), description: str(e, "description", 2000),
      url: /^https?:\/\//i.test(url) ? url : "",
      tanggal: /^\d{4}-\d{2}-\d{2}$/.test(str(e, "tanggal", 10)) ? str(e, "tanggal", 10) : "",
      tenggat: /^\d{4}-\d{2}-\d{2}$/.test(str(e, "tenggat", 10)) ? str(e, "tenggat", 10) : "",
      mapel: str(e, "mapel"),
    };
  }).filter((e) => e.title);
}
export async function GET() {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await getSupabaseAdmin().from("material_boards").select(COLUMNS)
    .eq("owner_email", email).order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ boards: data ?? [] });
}
export async function POST(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 });
  const { data, error } = await getSupabaseAdmin().from("material_boards").insert({
    token: randomBytes(24).toString("base64url"),
    title: str(body, "title", 200) || "Materi & Tugas Star Ed",
    kelas: str(body, "kelas"), program: str(body, "program"),
    owner_email: email, entries: sanitizeEntries(body.entries),
  }).select(COLUMNS).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ board: data });
}
export async function PUT(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body || !str(body, "id", 64)) return NextResponse.json({ error: "ID papan wajib diisi." }, { status: 400 });
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (str(body, "title", 200)) patch.title = str(body, "title", 200);
  if (body.kelas !== undefined) patch.kelas = str(body, "kelas");
  if (body.program !== undefined) patch.program = str(body, "program");
  if (body.entries !== undefined) patch.entries = sanitizeEntries(body.entries);
  if (body.regenerateToken === true) patch.token = randomBytes(24).toString("base64url");
  const { data, error } = await getSupabaseAdmin().from("material_boards").update(patch)
    .eq("id", str(body, "id", 64)).eq("owner_email", email).select(COLUMNS).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  if (!data) return NextResponse.json({ error: "Papan tidak ditemukan." }, { status: 404 });
  return NextResponse.json({ board: data });
}
export async function DELETE(request: Request) {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body || !str(body, "id", 64)) return NextResponse.json({ error: "ID papan wajib diisi." }, { status: 400 });
  const { error } = await getSupabaseAdmin().from("material_boards").delete()
    .eq("id", str(body, "id", 64)).eq("owner_email", email);
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
