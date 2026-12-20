import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { currentEmail, readBody, str } from "@/lib/star-ed-server";
import { normalizeProfile } from "@/lib/profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEYS = new Set(["bank-soal", "templates", "koreksi", "kunci-paket", "tema", "profil", "catatan", "tanda-tangan"]);
const MAX_BYTES = 2_000_000;

export async function GET(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = new URL(request.url).searchParams.get("key") ?? "";
  if (!KEYS.has(key)) return NextResponse.json({ error: "Kunci tidak dikenal." }, { status: 400 });
  const { data, error } = await getSupabaseAdmin()
    .from("user_workspace_data")
    .select("data,updated_at")
    .eq("owner_email", email)
    .eq("key", key)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ data: data?.data ?? null, updatedAt: data?.updated_at ?? null });
}

export async function PUT(request: Request): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 });
  const key = str(body, "key", 50);
  if (!KEYS.has(key)) return NextResponse.json({ error: "Kunci tidak dikenal." }, { status: 400 });
  if (!("data" in body)) return NextResponse.json({ error: "Data wajib diisi." }, { status: 400 });
  if (JSON.stringify(body.data).length > MAX_BYTES) {
    return NextResponse.json({ error: "Data terlalu besar untuk disinkronkan." }, { status: 413 });
  }
  // Profil dinormalisasi di server: nama/deskripsi dibatasi dan logo
  // hanya diterima sebagai data URL gambar kecil (maks ±200KB).
  const data = key === "profil" ? normalizeProfile(body.data) : body.data;
  const { error } = await getSupabaseAdmin()
    .from("user_workspace_data")
    .upsert(
      { owner_email: email, key, data, updated_at: new Date().toISOString() },
      { onConflict: "owner_email,key" },
    );
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  return NextResponse.json({ saved: true });
}
