import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { currentEmail } from "@/lib/star-ed-server";
import { dayNameOf } from "@/lib/class-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Entry { [k: string]: unknown }
const s = (e: Entry, k: string) => (typeof e[k] === "string" ? (e[k] as string) : "");

export async function GET(): Promise<NextResponse> {
  const email = await currentEmail();
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = getSupabaseAdmin();
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jakarta" }));
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const month = today.slice(0, 7);
  const tomorrowDate = new Date(now); tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(2, "0")}-${String(tomorrowDate.getDate()).padStart(2, "0")}`;
  const in3 = new Date(now); in3.setDate(in3.getDate() + 3);
  const in3Key = `${in3.getFullYear()}-${String(in3.getMonth() + 1).padStart(2, "0")}-${String(in3.getDate()).padStart(2, "0")}`;
  const dayName = dayNameOf(today);

  const [interview, classBoards, spp, materials, registrations] = await Promise.all([
    admin.from("interview_boards").select("title,entries").eq("owner_email", email),
    admin.from("class_schedule_boards").select("title,entries").eq("owner_email", email),
    admin.from("spp_payments").select("nama,kelas,nominal,dibayar,status").eq("owner_email", email).eq("bulan", month).neq("status", "Lunas"),
    admin.from("material_boards").select("title,kelas,entries").eq("owner_email", email),
    admin.from("registrations").select("nama,kelas_tujuan,program,created_at").eq("owner_email", email).eq("status", "Baru").order("created_at", { ascending: false }).limit(20),
  ]);

  const wawancaraHariIni = (interview.data ?? []).flatMap((b) =>
    ((b.entries ?? []) as Entry[])
      .filter((e) => s(e, "tanggal") === today && s(e, "status") !== "Tidak hadir")
      .map((e) => ({ nama: s(e, "nama"), jam: s(e, "jamMulai") || s(e, "jam"), jamSelesai: s(e, "jamSelesai"), pewawancara: s(e, "pewawancara"), ruangan: s(e, "ruangan"), papan: b.title as string })))
    .sort((a, b) => a.jam.localeCompare(b.jam));

  const wawancaraBesok = (interview.data ?? []).flatMap((b) =>
    ((b.entries ?? []) as Entry[])
      .filter((e) => s(e, "tanggal") === tomorrow && s(e, "status") !== "Tidak hadir" && s(e, "status") !== "Selesai")
      .map((e) => ({ nama: s(e, "nama"), jam: s(e, "jamMulai") || s(e, "jam"), jamSelesai: s(e, "jamSelesai"), pewawancara: s(e, "pewawancara"), ruangan: s(e, "ruangan"), papan: b.title as string })))
    .sort((a, b) => a.jam.localeCompare(b.jam));

  const kelasHariIni = (classBoards.data ?? []).flatMap((b) =>
    ((b.entries ?? []) as Entry[])
      .filter((e) => s(e, "hari") === dayName)
      .map((e) => ({ kelas: s(e, "kelas"), program: s(e, "program"), mapel: s(e, "mapel"), pengajar: s(e, "pengajar"), ruangan: s(e, "ruangan"), jamMulai: s(e, "jamMulai"), jamSelesai: s(e, "jamSelesai"), papan: b.title as string })))
    .sort((a, b) => a.jamMulai.localeCompare(b.jamMulai));

  const sppBelumLunas = (spp.data ?? []).map((r) => ({
    nama: r.nama as string, kelas: r.kelas as string,
    sisa: Math.max(0, Number(r.nominal) - Number(r.dibayar)), status: r.status as string,
  }));

  const tugasMendekati = (materials.data ?? []).flatMap((b) =>
    ((b.entries ?? []) as Entry[])
      .filter((e) => s(e, "type") === "Tugas" && s(e, "tenggat") >= today && s(e, "tenggat") <= in3Key)
      .map((e) => ({ title: s(e, "title"), mapel: s(e, "mapel"), tenggat: s(e, "tenggat"), kelas: (b.kelas as string) || "", papan: b.title as string })))
    .sort((a, b) => a.tenggat.localeCompare(b.tenggat));

  return NextResponse.json({
    today, dayName, month,
    wawancaraHariIni, wawancaraBesok, tomorrow, kelasHariIni, sppBelumLunas,
    sppTotalSisa: sppBelumLunas.reduce((sum, r) => sum + r.sisa, 0),
    tugasMendekati,
    pendaftarBaru: registrations.data ?? [],
  });
}
