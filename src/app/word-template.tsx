"use client";
import { CloudUpload, Download, FileCheck2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DateField } from "./ui-controls";

interface Preview { header: string[]; body: string[]; footer: string[]; placeholders: string[]; hasHeader: boolean; hasFooter: boolean }
interface DriveInfo { saved: boolean; url: string | null; email: string | null; message: string }

const inputClass = "w-full rounded-2xl border border-rose-100 bg-white/80 px-3 py-2 text-sm text-ink shadow-sm outline-none focus:border-rose-300";
const labelClass = "mb-1 block text-xs font-semibold text-muted";

function PagePreview({ preview, title }: { preview: Preview; title: string }) {
  return (
    <div>
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">{title}</p>
      <div className="mx-auto aspect-[1/1.414] w-full max-w-md overflow-hidden rounded-lg bg-white p-6 text-slate-800 shadow-xl ring-1 ring-rose-100">
        {preview.header.length > 0 && (
          <div className="border-b-2 border-slate-800 pb-2 text-center">
            {preview.header.map((l, i) => <p key={i} className="text-[11px] font-bold leading-4">{l}</p>)}
          </div>
        )}
        <div className="mt-3 space-y-1">
          {preview.body.filter((l) => l.trim()).slice(0, 40).map((l, i) => (
            <p key={i} className="text-[11px] leading-4">{l}</p>
          ))}
          {preview.body.every((l) => !l.trim()) && <p className="text-[11px] italic text-slate-400">(isi dokumen kosong — hasil generate akan mengisi area ini)</p>}
        </div>
        {preview.footer.length > 0 && (
          <div className="mt-4 border-t border-slate-300 pt-2 text-center">
            {preview.footer.map((l, i) => <p key={i} className="text-[10px] italic leading-4 text-slate-500">{l}</p>)}
          </div>
        )}
      </div>
      <p className="mt-2 text-center text-[11px] text-muted">
        Header {preview.hasHeader ? "terdeteksi & dipertahankan apa adanya" : "tidak ada"} · Footer {preview.hasFooter ? "terdeteksi & dipertahankan apa adanya" : "tidak ada"}
      </p>
    </div>
  );
}

export default function WordTemplate() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Preview | null>(null);
  const [drive, setDrive] = useState<DriveInfo | null>(null);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [downloadName, setDownloadName] = useState("Dokumen Soal.docx");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [driveStatus, setDriveStatus] = useState<{ email: string | null; targetConnected: boolean; targetEmail: string } | null>(null);
  const [form, setForm] = useState({ judul: "", mapel: "", kelas: "", sekolah: "", tanggal: "", isi: "" });

  useEffect(() => {
    void fetch("/api/drive-status", { cache: "no-store" }).then((r) => r.json()).then(setDriveStatus).catch(() => {});
  }, []);

  const send = async (action: "preview" | "generate", f: File) => {
    setBusy(true); setError("");
    try {
      const fd = new FormData();
      fd.set("template", f); fd.set("action", action);
      if (action === "generate") for (const [k, v] of Object.entries(form)) fd.set(k, v);
      const res = await fetch("/api/word-template", { method: "POST", body: fd });
      const data = await res.json() as { preview?: Preview; drive?: DriveInfo; docxBase64?: string; filename?: string; error?: string; note?: string | null };
      if (!res.ok || !data.preview) throw new Error(data.error || "Template gagal diproses.");
      setNote(data.note ?? "");
      if (action === "preview") { setPreview(data.preview); setResult(null); setDrive(null); }
      else {
        setResult(data.preview); setDrive(data.drive ?? null);
        if (data.docxBase64) {
          const bytes = Uint8Array.from(atob(data.docxBase64), (c) => c.charCodeAt(0));
          setDownloadUrl(URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })));
          setDownloadName(data.filename ?? "Dokumen Soal.docx");
        }
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Template gagal diproses."); }
    finally { setBusy(false); }
  };

  return (
    <section className="rounded-3xl border border-white/60 bg-white p-5 shadow-card sm:p-7">
      <div className="flex items-center gap-3"><FileCheck2 className="text-rose-500" size={20} />
        <h2 className="text-lg font-bold">Template Soal dari File Word</h2></div>
      <p className="mt-1 text-sm leading-6 text-muted">
        Upload template .docx atau .doc lama milikmu — <b>header dan footer aslinya tidak diubah sama sekali</b>. Isi placeholder
        {" "}<code>{"{judul}"}</code> <code>{"{mapel}"}</code> <code>{"{kelas}"}</code> <code>{"{tanggal}"}</code> <code>{"{sekolah}"}</code> <code>{"{isi}"}</code>{" "}
        di dokumen bila ingin posisi isian tertentu; tanpa placeholder, isi ditambahkan di badan dokumen. Hasil generate tampil di preview,
        bisa diunduh, dan otomatis tersimpan ke Google Drive desiyenipardede@gmail.com bila akun itu yang terhubung.
      </p>
      {driveStatus && (
        <p className={`mt-3 flex items-start gap-2 rounded-2xl px-3 py-2.5 text-xs font-semibold ${driveStatus.targetConnected ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
          {driveStatus.targetConnected
            ? <>Drive terhubung sebagai {driveStatus.email} — hasil generate otomatis tersimpan ke sana.</>
            : <><TriangleAlert size={14} className="mt-0.5 shrink-0" /> Drive tujuan {driveStatus.targetEmail} belum terhubung{driveStatus.email ? ` (yang terhubung: ${driveStatus.email})` : ""}. Hasil generate tetap bisa diunduh; untuk simpan otomatis, hubungkan OAuth Drive dengan akun {driveStatus.targetEmail} di Vercel lalu redeploy.</>}
        </p>
      )}
      <input ref={fileRef} type="file" accept=".docx,.doc" className="sr-only" onChange={(e) => {
        const f = e.target.files?.[0]; e.target.value = "";
        if (f) { setFile(f); void send("preview", f); }
      }} />
      <button type="button" onClick={() => fileRef.current?.click()}
        className="mt-4 flex w-full flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-rose-200 bg-rose-50/50 px-4 py-8 text-sm font-semibold text-rose-600 transition hover:bg-rose-50">
        <CloudUpload size={26} />
        {file ? file.name : "Upload template Word (.docx / .doc)"}
        <span className="text-xs font-medium text-muted">Header & footer dipertahankan persis seperti aslinya</span>
      </button>
      {note && <p className="mt-3 rounded-2xl bg-sky-50 px-3 py-2.5 text-sm text-sky-800">{note}</p>}
      {error && <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}
      {preview && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <PagePreview preview={preview} title="Preview template" />
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Isi dokumen</p>
            {preview.placeholders.length > 0 && (
              <p className="mb-3 text-xs text-muted">Placeholder terdeteksi: {preview.placeholders.map((p) => `{${p}}`).join(" ")}</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={labelClass}>Judul dokumen</span>
                <input className={inputClass} value={form.judul} onChange={(e) => setForm({ ...form, judul: e.target.value })} placeholder="Ujian Evaluasi Kimia dan Fisika" /></label>
              <label><span className={labelClass}>Mata pelajaran</span>
                <input className={inputClass} value={form.mapel} onChange={(e) => setForm({ ...form, mapel: e.target.value })} /></label>
              <label><span className={labelClass}>Kelas</span>
                <input className={inputClass} value={form.kelas} onChange={(e) => setForm({ ...form, kelas: e.target.value })} /></label>
              <label><span className={labelClass}>Sekolah / bimbel</span>
                <input className={inputClass} value={form.sekolah} onChange={(e) => setForm({ ...form, sekolah: e.target.value })} /></label>
              <div><span className={labelClass}>Tanggal</span>
                <DateField value={form.tanggal} onChange={(v) => setForm({ ...form, tanggal: v })} label="Tanggal dokumen" /></div>
            </div>
            <label className="mt-3 block"><span className={labelClass}>Isi soal / dokumen (satu baris = satu paragraf)</span>
              <textarea rows={8} className={inputClass} value={form.isi} onChange={(e) => setForm({ ...form, isi: e.target.value })}
                placeholder={"1. Hasil dari 2x + 6 = 14 adalah …\nA. 2  B. 3  C. 4  D. 5\n\n2. …"} /></label>
            <button type="button" disabled={busy || !file} onClick={() => file && void send("generate", file)}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-rose-500 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-rose-200 disabled:opacity-50">
              {busy ? "Memproses…" : "Generate dokumen"}
            </button>
          </div>
        </div>
      )}
      {result && (
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <PagePreview preview={result} title="Preview hasil generate" />
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Hasil</p>
            {drive && (
              <p className={`rounded-2xl px-3 py-2.5 text-sm font-semibold ${drive.saved ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
                {drive.message}
                {drive.saved && drive.url && <> <a className="underline" href={drive.url} target="_blank" rel="noreferrer">Buka di Drive</a></>}
              </p>
            )}
            {downloadUrl && (
              <a href={downloadUrl} download={downloadName}
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-rose-500 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-rose-200">
                <Download size={16} /> Download {downloadName}
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
