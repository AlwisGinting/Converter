import { getSupabaseAdmin } from "@/lib/supabase";
import type { InterviewEntry } from "@/app/api/interview/route";
import { dateLabel, groupByDay, timeRangeLabel } from "@/lib/interview-schedule";
import { meetingLinkOf } from "@/lib/interview-invite";

export const dynamic = "force-dynamic";

export default async function JadwalPublikPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let title = "";
  let entries: InterviewEntry[] = [];
  let defaultMeetingLink = "";
  let found = false;
  if (/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    const { data } = await getSupabaseAdmin()
      .from("interview_boards")
      .select("title,entries,default_meeting_link")
      .eq("token", token)
      .maybeSingle();
    if (data) {
      found = true;
      title = data.title as string;
      // Hanya field publik yang diteruskan ke halaman siswa; email, catatan
      // hasil, dan status undangan tidak pernah ikut tampil.
      entries = ((data.entries ?? []) as InterviewEntry[]).map((e) => ({
        ...e, email: "", emailStatus: "", emailSentAt: "", emailError: "",
        catatanHasil: "", hasil: "", kehadiran: "",
      }));
      defaultMeetingLink = (data.default_meeting_link as string) ?? "";
    }
  }
  const groups = groupByDay(entries);
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  return (
    <main className="min-h-screen bg-canvas px-5 py-10 text-ink sm:px-8">
      <div className="mx-auto max-w-4xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">StarEd Studio · Jadwal Wawancara</p>
        {!found ? (
          <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-7 shadow-card">
            <h1 className="text-xl font-bold">Link jadwal tidak ditemukan</h1>
            <p className="mt-2 text-sm text-muted">
              Link ini mungkin sudah diganti atau papan jadwalnya dihapus. Minta link terbaru ke guru/admin kamu.
            </p>
          </section>
        ) : (
          <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="mt-1 text-sm text-muted">
              Halaman ini hanya untuk dilihat. Cari nama kamu untuk melihat hari, rentang jam, pewawancara, dan ruangan/link wawancara.
            </p>
            {groups.length === 0 && (
              <p className="mt-5 text-sm text-muted">Jadwal belum diisi. Silakan cek lagi nanti.</p>
            )}
            {groups.map((group) => (
              <div key={group.tanggal} className="mt-6">
                <h2 className="flex flex-wrap items-center gap-2 text-base font-bold">
                  {dateLabel(group.tanggal)}
                  {group.tanggal === todayKey && (
                    <span className="rounded-full bg-teal px-2 py-0.5 text-[11px] font-bold text-white">Hari ini</span>
                  )}
                  <span className="rounded-full bg-teal/10 px-2 py-0.5 text-[11px] font-bold text-teal">
                    {group.entries.length} siswa
                  </span>
                </h2>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-muted">
                        <th className="py-2 pr-3">Jam</th>
                        <th className="py-2 pr-3">Nama siswa</th>
                        <th className="py-2 pr-3">Pewawancara</th>
                        <th className="py-2 pr-3">Ruangan / Link</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.entries.map((e) => (
                        <tr key={e.id} className="border-b border-slate-100">
                          <td className="py-2.5 pr-3">
                            <span className="rounded-full bg-teal/10 px-2 py-0.5 text-xs font-bold text-teal">
                              {timeRangeLabel(e)}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-semibold">{e.nama}</td>
                          <td className="py-2.5 pr-3">{e.pewawancara}</td>
                          <td className="py-2.5 pr-3">
                            {meetingLinkOf(e, defaultMeetingLink) ? (
                              <a className="font-semibold text-teal underline" href={meetingLinkOf(e, defaultMeetingLink)} target="_blank" rel="noreferrer">Gabung Zoom</a>
                            ) : e.ruangan}
                          </td>
                          <td className="py-2.5">{e.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
