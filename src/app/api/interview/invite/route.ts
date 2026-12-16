import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createClient } from "@/lib/supabase/server";
import { buildInviteEmail, isValidEmail, meetingLinkOf } from "@/lib/interview-invite";
import type { InterviewEntry } from "@/app/api/interview/route";
import { fetchProfileForOwner } from "@/lib/profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface InviteResult {
  entryId: string;
  nama: string;
  email: string;
  status: "terkirim" | "gagal" | "dilewati";
  error?: string;
}

/**
 * Kirim undangan email wawancara (isi: nama, tanggal, jam, pewawancara,
 * link Zoom, link publik jadwal) ke slot terpilih.
 * Pengiriman sungguhan via Resend bila RESEND_API_KEY + EMAIL_FROM terisi
 * di env server; bila belum, balas configured:false agar UI memakai mailto.
 * Status terkirim/gagal + waktu dicatat per slot di entries papan.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const owner = auth.user?.email?.toLowerCase() ?? null;
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 }); }
  const boardId = typeof body.boardId === "string" ? body.boardId : "";
  const entryIds = Array.isArray(body.entryIds)
    ? body.entryIds.filter((x): x is string => typeof x === "string").slice(0, 100)
    : [];
  if (!boardId || entryIds.length === 0) {
    return NextResponse.json({ error: "Papan dan slot tujuan wajib dipilih." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data: board, error } = await admin
    .from("interview_boards")
    .select("id,token,title,entries,default_meeting_link")
    .eq("id", boardId)
    .eq("owner_email", owner)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 503 });
  if (!board) return NextResponse.json({ error: "Papan tidak ditemukan." }, { status: 404 });

  const entries = ((board.entries ?? []) as InterviewEntry[]).map((e) => ({ ...e }));
  const origin = new URL(request.url).origin;
  const publicLink = `${origin}/jadwal/${board.token as string}`;
  const defaultMeeting = (board.default_meeting_link as string) || "";
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const configured = Boolean(apiKey && from);
  const profile = await fetchProfileForOwner(owner);

  const results: InviteResult[] = [];
  const now = new Date().toISOString();
  for (const id of entryIds) {
    const entry = entries.find((e) => e.id === id);
    if (!entry) continue;
    const email = (entry.email ?? "").trim();
    if (!isValidEmail(email)) {
      entry.emailStatus = "gagal";
      entry.emailError = "Email siswa/orang tua belum diisi atau tidak valid.";
      results.push({ entryId: id, nama: entry.nama, email, status: "gagal", error: entry.emailError });
      continue;
    }
    if (!meetingLinkOf(entry, defaultMeeting) && !entry.ruangan) {
      entry.emailStatus = "gagal";
      entry.emailError = "Link Zoom/meeting belum diisi (per slot atau default papan).";
      results.push({ entryId: id, nama: entry.nama, email, status: "gagal", error: entry.emailError });
      continue;
    }
    if (!configured) {
      results.push({ entryId: id, nama: entry.nama, email, status: "dilewati", error: "Resend belum dikonfigurasi." });
      continue;
    }
    const mail = buildInviteEmail(entry, board.title as string, publicLink, defaultMeeting, profile.name);
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [email], subject: mail.subject, text: mail.text, html: mail.html }),
      });
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 300);
        throw new Error(`Resend ${res.status}: ${detail}`);
      }
      entry.emailStatus = "terkirim";
      entry.emailSentAt = now;
      entry.emailError = "";
      results.push({ entryId: id, nama: entry.nama, email, status: "terkirim" });
    } catch (e) {
      entry.emailStatus = "gagal";
      entry.emailError = e instanceof Error ? e.message.slice(0, 300) : "Pengiriman gagal.";
      results.push({ entryId: id, nama: entry.nama, email, status: "gagal", error: entry.emailError });
    }
  }

  if (configured || results.some((r) => r.status === "gagal")) {
    const { error: updateError } = await admin
      .from("interview_boards")
      .update({ entries, updated_at: now })
      .eq("id", boardId)
      .eq("owner_email", owner);
    if (updateError) return NextResponse.json({ error: updateError.message, results }, { status: 503 });
  }

  return NextResponse.json({ configured, results, entries });
}
