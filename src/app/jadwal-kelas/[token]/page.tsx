import { getSupabaseAdmin } from "@/lib/supabase";
import {
  DAYS, classTimeLabel, dayNameOf, sortClassEntries, type ClassEntry,
} from "@/lib/class-schedule";

export const dynamic = "force-dynamic";

export default async function JadwalKelasPublikPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let title = "";
  let entries: ClassEntry[] = [];
  let found = false;
  if (/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    const { data } = await getSupabaseAdmin()
      .from("class_schedule_boards")
      .select("title,entries")
      .eq("token", token)
      .maybeSingle();
    if (data) {
      found = true;
      title = data.title as string;
      entries = sortClassEntries((data.entries ?? []) as ClassEntry[]);
    }
  }
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const todayName = dayNameOf(todayKey);

  return (
    <main className="min-h-screen bg-canvas px-5 py-10 text-ink sm:px-8">
      <div className="mx-auto max-w-5xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">StarEd Studio · Jadwal Kelas Star Ed</p>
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
              Jadwal les mingguan — halaman ini hanya untuk dilihat. Hari ini: <b>{todayName}</b>.
            </p>
            {entries.length === 0 && (
              <p className="mt-5 text-sm text-muted">Jadwal belum diisi. Silakan cek lagi nanti.</p>
            )}
            {DAYS.map((hari) => {
              const list = entries.filter((e) => e.hari === hari);
              if (list.length === 0) return null;
              return (
                <div key={hari} className="mt-6">
                  <h2 className="flex flex-wrap items-center gap-2 text-base font-bold">
                    {hari}
                    {hari === todayName && (
                      <span className="rounded-full bg-teal px-2 py-0.5 text-[11px] font-bold text-white">Hari ini</span>
                    )}
                    <span className="rounded-full bg-teal/10 px-2 py-0.5 text-[11px] font-bold text-teal">
                      {list.length} sesi
                    </span>
                  </h2>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[620px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-muted">
                          <th className="py-2 pr-3">Jam</th>
                          <th className="py-2 pr-3">Kelas / Program</th>
                          <th className="py-2 pr-3">Mapel</th>
                          <th className="py-2 pr-3">Pengajar</th>
                          <th className="py-2">Ruangan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((e) => (
                          <tr key={e.id} className="border-b border-slate-100">
                            <td className="py-2.5 pr-3">
                              <span className="rounded-full bg-teal/10 px-2 py-0.5 text-xs font-bold text-teal">
                                {classTimeLabel(e)}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 font-semibold">
                              {e.kelas}{e.program ? <span className="block text-xs font-normal text-muted">{e.program}</span> : null}
                            </td>
                            <td className="py-2.5 pr-3">{e.mapel}</td>
                            <td className="py-2.5 pr-3">{e.pengajar}</td>
                            <td className="py-2.5">
                              {/^https?:\/\//.test(e.ruangan) ? (
                                <a className="font-semibold text-teal underline" href={e.ruangan} target="_blank" rel="noreferrer">Buka link</a>
                              ) : e.ruangan}
                              {e.catatan ? <span className="block text-xs text-muted">{e.catatan}</span> : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </main>
  );
}
