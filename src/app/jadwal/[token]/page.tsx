import { getSupabaseAdmin } from "@/lib/supabase";
import type { InterviewEntry } from "@/app/api/interview/route";

export const dynamic = "force-dynamic";

export default async function JadwalPublikPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let title = "";
  let entries: InterviewEntry[] = [];
  let found = false;
  if (/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    const { data } = await getSupabaseAdmin()
      .from("interview_boards")
      .select("title,entries")
      .eq("token", token)
      .maybeSingle();
    if (data) {
      found = true;
      title = data.title as string;
      entries = (data.entries ?? []) as InterviewEntry[];
    }
  }
  const sorted = [...entries].sort((a, b) =>
    `${a.tanggal} ${a.jam}`.localeCompare(`${b.tanggal} ${b.jam}`));

  return (
    <main className="min-h-screen bg-canvas px-5 py-10 text-ink sm:px-8">
      <div className="mx-auto max-w-4xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">NusaDoc · Jadwal Wawancara</p>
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
              Halaman ini hanya untuk dilihat. Cari nama kamu untuk melihat tanggal, jam, pewawancara, dan ruangan/link wawancara.
            </p>
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-muted">
                    <th className="py-2 pr-3">Nama siswa</th>
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Jam</th>
                    <th className="py-2 pr-3">Pewawancara</th>
                    <th className="py-2 pr-3">Ruangan / Link</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((e) => (
                    <tr key={e.id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-semibold">{e.nama}</td>
                      <td className="py-2.5 pr-3">{e.tanggal}</td>
                      <td className="py-2.5 pr-3">{e.jam}</td>
                      <td className="py-2.5 pr-3">{e.pewawancara}</td>
                      <td className="py-2.5 pr-3">
                        {/^https?:\/\//.test(e.ruangan) ? (
                          <a className="font-semibold text-teal underline" href={e.ruangan} target="_blank" rel="noreferrer">Buka link</a>
                        ) : e.ruangan}
                      </td>
                      <td className="py-2.5">{e.status}</td>
                    </tr>
                  ))}
                  {sorted.length === 0 && (
                    <tr><td colSpan={6} className="py-4 text-muted">Jadwal belum diisi. Silakan cek lagi nanti.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
