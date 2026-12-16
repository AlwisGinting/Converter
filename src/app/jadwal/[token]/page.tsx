import { getSupabaseAdmin } from "@/lib/supabase";
import type { InterviewEntry } from "@/app/api/interview/route";
import { isHttpUrl, meetingLinkOf } from "@/lib/interview-invite";
import JadwalPublikClient, { type PublicInterviewEntry } from "./jadwal-publik-client";
import { DEFAULT_PROFILE, fetchProfileForOwner } from "@/lib/profile";

export const dynamic = "force-dynamic";

export default async function JadwalPublikPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let title = "";
  let entries: PublicInterviewEntry[] = [];
  let found = false;
  let profile = DEFAULT_PROFILE;
  if (/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    const { data } = await getSupabaseAdmin()
      .from("interview_boards")
      .select("title,entries,default_meeting_link,owner_email")
      .eq("token", token)
      .maybeSingle();
    if (data) {
      found = true;
      title = data.title as string;
      const defaultMeetingLink = (data.default_meeting_link as string) ?? "";
      profile = await fetchProfileForOwner((data.owner_email as string) ?? "");
      // Hanya field publik yang diteruskan ke halaman siswa. Email, catatan
      // hasil, hasil/rekomendasi, kehadiran, pengingat, dan status undangan
      // (field internal) tidak pernah ikut terkirim ke browser.
      entries = ((data.entries ?? []) as InterviewEntry[]).map((e) => ({
        id: e.id,
        nama: e.nama,
        tanggal: e.tanggal,
        jam: e.jam,
        jamMulai: e.jamMulai,
        jamSelesai: e.jamSelesai,
        pewawancara: e.pewawancara,
        ruangan: e.ruangan && !isHttpUrl(e.ruangan) ? e.ruangan : "",
        status: e.status,
        kelas: e.kelas,
        meetingLink: meetingLinkOf(e, defaultMeetingLink),
      }));
    }
  }
  return <JadwalPublikClient found={found} title={title} entries={entries} appName={profile.name} appDescription={profile.description} logo={profile.logo} />;
}
