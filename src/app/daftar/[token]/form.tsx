"use client";
import { useState } from "react";
const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:border-teal";
const labelClass = "mb-1 block text-xs font-semibold text-muted";
export default function DaftarForm({ token }: { token: string }) {
  const [form, setForm] = useState({
    nama: "", kelas_tujuan: "", program: "", sekolah: "", nama_orang_tua: "",
    telepon_orang_tua: "", telepon_siswa: "", email: "", alamat: "", catatan: "", website: "",
  });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const res = await fetch("/api/daftar", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, ...form }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Pendaftaran gagal. Coba lagi.");
      setDone(true);
    } catch (err) { setError(err instanceof Error ? err.message : "Pendaftaran gagal. Coba lagi."); }
    finally { setBusy(false); }
  };
  if (done) return (
    <div className="mt-6 rounded-2xl border border-teal/30 bg-teal/5 p-5">
      <h2 className="font-bold text-teal">Pendaftaran terkirim</h2>
      <p className="mt-1 text-sm text-muted">Terima kasih. Admin Star Ed akan menghubungi nomor WhatsApp yang kamu isi untuk info wawancara dan jadwal.</p>
    </div>
  );
  const fields: Array<[keyof typeof form, string, string, boolean]> = [
    ["nama", "Nama siswa *", "Nama lengkap siswa", true],
    ["kelas_tujuan", "Kelas tujuan", "Contoh: 12 / Kelas 9", false],
    ["program", "Program", "Contoh: Reguler / Intensif UTBK", false],
    ["sekolah", "Asal sekolah", "Nama sekolah", false],
    ["nama_orang_tua", "Nama orang tua/wali", "Nama orang tua", false],
    ["telepon_orang_tua", "WhatsApp orang tua *", "08xxxxxxxxxx", true],
    ["telepon_siswa", "WhatsApp siswa", "08xxxxxxxxxx", false],
    ["email", "Email", "nama@email.com", false],
    ["alamat", "Alamat", "Alamat rumah", false],
  ];
  return (
    <form onSubmit={submit} className="mt-6 grid gap-4 sm:grid-cols-2">
      {fields.map(([key, label, placeholder, required]) => (
        <label key={key} className="block">
          <span className={labelClass}>{label}</span>
          <input className={inputClass} value={form[key]} onChange={set(key)} placeholder={placeholder} required={required} />
        </label>
      ))}
      <label className="block sm:col-span-2">
        <span className={labelClass}>Catatan / kebutuhan khusus</span>
        <textarea className={inputClass} rows={3} value={form.catatan} onChange={set("catatan")} placeholder="Tulis kebutuhan atau pertanyaan kamu" />
      </label>
      <input className="hidden" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} aria-hidden="true" />
      {error && <p role="alert" className="text-sm font-semibold text-rose-700 sm:col-span-2">{error}</p>}
      <button type="submit" disabled={busy} className="rounded-full bg-teal px-5 py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-50 sm:col-span-2">
        {busy ? "Mengirim..." : "Kirim pendaftaran"}
      </button>
    </form>
  );
}
