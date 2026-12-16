import { getSupabaseAdmin } from "@/lib/supabase";
import { sortMaterials, type MaterialEntry } from "@/lib/materials";
export const dynamic = "force-dynamic";
export default async function MateriPublikPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let found = false; let title = ""; let kelas = ""; let program = "";
  let entries: MaterialEntry[] = [];
  if (/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    const { data } = await getSupabaseAdmin().from("material_boards")
      .select("title,kelas,program,entries").eq("token", token).maybeSingle();
    if (data) {
      found = true; title = data.title as string; kelas = data.kelas as string;
      program = data.program as string;
      entries = sortMaterials((data.entries ?? []) as MaterialEntry[]);
    }
  }
  const fmt = (d: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "";
  return (
    <main className="min-h-screen bg-canvas px-5 py-10 text-ink sm:px-8">
      <div className="mx-auto max-w-4xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">StarEd Studio · Materi &amp; Tugas Star Ed</p>
        {!found ? (
          <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-7 shadow-card">
            <h1 className="text-xl font-bold">Link materi tidak ditemukan</h1>
            <p className="mt-2 text-sm text-muted">Link ini mungkin sudah diganti atau papannya dihapus. Minta link terbaru ke guru/admin kamu.</p>
          </section>
        ) : (
          <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="mt-1 text-sm text-muted">
              {[kelas && `Kelas ${kelas}`, program].filter(Boolean).join(" · ")}
              {(kelas || program) ? " — " : ""}halaman ini hanya untuk dilihat.
            </p>
            {entries.length === 0 && <p className="mt-5 text-sm text-muted">Materi belum diisi. Silakan cek lagi nanti.</p>}
            <div className="mt-6 space-y-4">
              {entries.map((e) => (
                <article key={e.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white ${e.type === "Tugas" ? "bg-amber-500" : "bg-teal"}`}>{e.type}</span>
                    {e.mapel && <span className="text-xs font-semibold text-muted">{e.mapel}</span>}
                    {e.tanggal && <span className="text-xs text-muted">{fmt(e.tanggal)}</span>}
                  </div>
                  <h2 className="mt-2 font-bold">{e.title}</h2>
                  {e.description && <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted">{e.description}</p>}
                  {e.type === "Tugas" && e.tenggat && (
                    <p className="mt-2 text-sm font-semibold text-rose-700">Tenggat: {fmt(e.tenggat)}</p>
                  )}
                  {e.url && (
                    <a href={e.url} target="_blank" rel="noreferrer" className="mt-3 inline-flex rounded-full bg-teal px-4 py-2 text-xs font-bold text-white">
                      Buka materi / file
                    </a>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
