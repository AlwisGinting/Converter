import { getSupabaseAdmin } from "@/lib/supabase";
import DaftarForm from "./form";
export const dynamic = "force-dynamic";
export default async function DaftarPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let found = false; let title = ""; let description = ""; let active = false;
  if (/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    const { data } = await getSupabaseAdmin().from("registration_forms")
      .select("title,description,active").eq("token", token).maybeSingle();
    if (data) { found = true; title = data.title as string; description = data.description as string; active = data.active as boolean; }
  }
  return (
    <main className="min-h-screen bg-canvas px-5 py-10 text-ink sm:px-8">
      <div className="mx-auto max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">StarEd Studio · Pendaftaran Star Ed</p>
        <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
          {!found ? (
            <>
              <h1 className="text-xl font-bold">Link pendaftaran tidak ditemukan</h1>
              <p className="mt-2 text-sm text-muted">Link ini mungkin sudah diganti. Minta link terbaru ke admin Star Ed.</p>
            </>
          ) : !active ? (
            <>
              <h1 className="text-xl font-bold">{title}</h1>
              <p className="mt-2 text-sm text-muted">Pendaftaran sedang ditutup. Silakan hubungi admin Star Ed untuk info gelombang berikutnya.</p>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-bold">{title}</h1>
              {description && <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted">{description}</p>}
              <DaftarForm token={token} />
            </>
          )}
        </section>
      </div>
    </main>
  );
}
