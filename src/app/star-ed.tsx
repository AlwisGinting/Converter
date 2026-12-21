"use client";

import { Download, Mail, Megaphone, MessageCircle, Pencil, Plus, Search, Trash2, Upload, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { backupMediaQuietly } from "@/lib/drive-media-client";

export interface Student {
  id: string;
  nama: string;
  kelas: string;
  program: string;
  sekolah: string;
  nama_orang_tua: string;
  telepon_orang_tua: string;
  telepon_siswa: string;
  email: string;
  alamat: string;
  status: string;
  catatan: string;
}

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:border-teal";
const labelClass = "mb-1 block text-xs font-semibold text-muted";
const btnClass = "inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50";
const ghostClass = "inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm disabled:opacity-50";
const sectionClass = "rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7 scroll-mt-24";

const emptyForm = {
  nama: "", kelas: "", program: "", sekolah: "", nama_orang_tua: "",
  telepon_orang_tua: "", telepon_siswa: "", email: "", alamat: "",
  status: "Aktif", catatan: "",
};

function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  return digits;
}

function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === "," || ch === ";") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const alias: Record<string, string> = {
    nama: "nama", nama_siswa: "nama", siswa: "nama",
    kelas: "kelas", program: "program", sekolah: "sekolah", asal_sekolah: "sekolah",
    nama_orang_tua: "nama_orang_tua", orang_tua: "nama_orang_tua", wali: "nama_orang_tua",
    telepon_orang_tua: "telepon_orang_tua", hp_orang_tua: "telepon_orang_tua", wa_orang_tua: "telepon_orang_tua", no_hp_orang_tua: "telepon_orang_tua",
    telepon_siswa: "telepon_siswa", hp_siswa: "telepon_siswa", wa_siswa: "telepon_siswa", no_hp: "telepon_siswa", telepon: "telepon_siswa",
    email: "email", alamat: "alamat", status: "status", catatan: "catatan",
  };
  return rows.slice(1).map((r) => {
    const out: Record<string, string> = { ...emptyForm };
    header.forEach((h, i) => {
      const key = alias[h];
      if (key) out[key] = (r[i] ?? "").trim();
    });
    return out;
  }).filter((r) => r.nama.trim());
}

function downloadText(text: string, filename: string, mime = "text/csv;charset=utf-8") {
  backupMediaQuietly(new Blob([text], { type: mime }), filename, "Ekspor Data");
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CSV_HEADER = "nama,kelas,program,sekolah,nama_orang_tua,telepon_orang_tua,telepon_siswa,email,alamat,status,catatan";

export default function StarEd({ view = "data-siswa" }: { view?: string }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filterKelas, setFilterKelas] = useState("");
  const [filterProgram, setFilterProgram] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Pengumuman
  const [targetKelas, setTargetKelas] = useState("");
  const [targetProgram, setTargetProgram] = useState("");
  const [onlyActive, setOnlyActive] = useState(true);
  const [subject, setSubject] = useState("Pengumuman Bimbel Star Ed");
  const [message, setMessage] = useState(
    "Halo Bapak/Ibu orang tua {nama} (kelas {kelas}),\n\nKami dari Bimbel Star Ed ingin menyampaikan pengumuman berikut:\n\n[isi pengumuman]\n\nTerima kasih atas perhatiannya.\n— Admin Star Ed",
  );

  const load = async () => {
    try {
      const res = await fetch("/api/students", { cache: "no-store" });
      const data = (await res.json()) as { students?: Student[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Data siswa tidak dapat dimuat.");
      setStudents(data.students ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "Data siswa tidak dapat dimuat."); }
  };
  useEffect(() => { void load(); }, []);

  const kelasList = useMemo(() => [...new Set(students.map((s) => s.kelas).filter(Boolean))].sort(), [students]);
  const programList = useMemo(() => [...new Set(students.map((s) => s.program).filter(Boolean))].sort(), [students]);
  const statusList = useMemo(() => [...new Set(students.map((s) => s.status).filter(Boolean))].sort(), [students]);
  const perKelas = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of students) map.set(s.kelas || "Tanpa kelas", (map.get(s.kelas || "Tanpa kelas") ?? 0) + 1);
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [students]);

  const visible = useMemo(() => students.filter((s) => {
    if (filterKelas && s.kelas !== filterKelas) return false;
    if (filterProgram && s.program !== filterProgram) return false;
    if (filterStatus && s.status !== filterStatus) return false;
    if (query) {
      const q = query.toLowerCase();
      const hay = `${s.nama} ${s.kelas} ${s.program} ${s.sekolah} ${s.nama_orang_tua} ${s.telepon_orang_tua} ${s.telepon_siswa} ${s.email}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }), [students, filterKelas, filterProgram, filterStatus, query]);

  const recipients = useMemo(() => students.filter((s) => {
    if (onlyActive && s.status !== "Aktif") return false;
    if (targetKelas && s.kelas !== targetKelas) return false;
    if (targetProgram && s.program !== targetProgram) return false;
    return true;
  }), [students, onlyActive, targetKelas, targetProgram]);

  const renderMessage = (s: Student) => message
    .replaceAll("{nama}", s.nama)
    .replaceAll("{kelas}", s.kelas || "-")
    .replaceAll("{program}", s.program || "-")
    .replaceAll("{orang_tua}", s.nama_orang_tua || "Bapak/Ibu");

  const saveStudent = async () => {
    if (!form.nama.trim()) { setError("Nama siswa wajib diisi."); return; }
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/students", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...form } : form),
      });
      const data = (await res.json()) as { student?: Student; error?: string };
      if (!res.ok || !data.student) throw new Error(data.error || "Siswa gagal disimpan.");
      setStudents(editingId
        ? students.map((s) => (s.id === editingId ? data.student! : s))
        : [...students, data.student].sort((a, b) => `${a.kelas} ${a.nama}`.localeCompare(`${b.kelas} ${b.nama}`)));
      setNotice(editingId ? "Data siswa diperbarui." : "Siswa ditambahkan.");
      setForm({ ...emptyForm, kelas: form.kelas, program: form.program });
      setEditingId(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Siswa gagal disimpan."); }
    finally { setBusy(false); }
  };

  const importCsv = async (file: File) => {
    setBusy(true); setError("");
    try {
      const rows = parseCsv(await file.text());
      if (rows.length === 0) throw new Error("CSV kosong atau kolom nama tidak ditemukan. Unduh template CSV untuk formatnya.");
      const res = await fetch("/api/students", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ students: rows }),
      });
      const data = (await res.json()) as { imported?: number; error?: string };
      if (!res.ok) throw new Error(data.error || "Impor CSV gagal.");
      setNotice(`${data.imported ?? rows.length} siswa berhasil diimpor dari CSV.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Impor CSV gagal."); }
    finally { setBusy(false); }
  };

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
    const lines = [CSV_HEADER, ...visible.map((s) => [
      s.nama, s.kelas, s.program, s.sekolah, s.nama_orang_tua, s.telepon_orang_tua,
      s.telepon_siswa, s.email, s.alamat, s.status, s.catatan,
    ].map(esc).join(","))];
    downloadText(lines.join("\n"), "data-siswa-star-ed.csv");
  };

  const recipientEmails = [...new Set(recipients.map((s) => s.email.trim()).filter((e) => e.includes("@")))];
  const mailtoLink = recipientEmails.length > 0
    ? `mailto:?bcc=${encodeURIComponent(recipientEmails.join(","))}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message.replaceAll("{nama}", "Siswa").replaceAll("{kelas}", targetKelas || "-"))}`
    : "";

  const templates: Array<[string, string, string]> = [
    ["Pengumuman umum", "Pengumuman Bimbel Star Ed",
      "Halo Bapak/Ibu orang tua {nama} (kelas {kelas}),\n\nKami dari Bimbel Star Ed ingin menyampaikan pengumuman berikut:\n\n[isi pengumuman]\n\nTerima kasih atas perhatiannya.\n— Admin Star Ed"],
    ["Pengingat jadwal kelas", "Pengingat Jadwal Kelas Star Ed",
      "Halo Bapak/Ibu, mengingatkan {nama} (kelas {kelas}, program {program}) ada jadwal kelas pada [hari, tanggal, jam] di [ruangan]. Mohon hadir tepat waktu dan membawa perlengkapan belajar. Terima kasih.\n— Admin Star Ed"],
    ["Info try out / ujian", "Info Try Out Star Ed",
      "Halo Bapak/Ibu orang tua {nama} (kelas {kelas}),\n\nTry out akan dilaksanakan pada [hari, tanggal, jam] di [tempat]. Siswa diharapkan membawa alat tulis dan kartu peserta. Hasil akan dibagikan setelah penilaian selesai.\n\nTerima kasih.\n— Admin Star Ed"],
    ["Pengingat pembayaran SPP", "Pengingat Pembayaran SPP Star Ed",
      "Halo Bapak/Ibu orang tua {nama} (kelas {kelas}),\n\nMengingatkan pembayaran SPP bulan [bulan] sebesar [nominal] paling lambat tanggal [tanggal]. Pembayaran dapat dilakukan melalui [metode]. Mohon konfirmasi setelah transfer. Terima kasih.\n— Admin Star Ed"],
    ["Libur / perubahan jadwal", "Perubahan Jadwal Star Ed",
      "Halo Bapak/Ibu orang tua {nama} (kelas {kelas}),\n\nKelas pada [hari, tanggal] diliburkan / digeser ke [jadwal pengganti] karena [alasan]. Jadwal berikutnya berjalan seperti biasa. Terima kasih atas pengertiannya.\n— Admin Star Ed"],
  ];

  const field = (key: keyof typeof emptyForm, label: string, props: Record<string, string> = {}) => (
    <label key={key}><span className={labelClass}>{label}</span>
      <input className={inputClass} value={form[key]} {...props}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>
  );

  return (
    <>
      {view === "data-siswa" && (
      <section id="data-siswa" className={sectionClass}>
        <div className="flex items-center gap-3"><Users className="text-teal" size={20} /><h2 className="text-lg font-bold">Data Siswa &amp; Kelas — Star Ed</h2></div>
        <p className="mt-1 text-sm text-muted">
          Data siswa tersimpan di Supabase dan hanya bisa diakses akun pemiliknya. Total {students.length} siswa
          {perKelas.length > 0 && <> · {perKelas.map(([k, n]) => `${k}: ${n}`).join(" · ")}</>}.
        </p>
        {notice && <p className="mt-3 rounded-xl bg-teal/10 px-3 py-2 text-xs font-semibold text-teal">{notice}</p>}
        {error && <p className="mt-3 text-xs font-semibold text-rose-700">{error}</p>}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {field("nama", "Nama siswa *")}
          {field("kelas", "Kelas", { placeholder: "mis. 9A / Kelas 12 IPA" })}
          {field("program", "Program", { placeholder: "mis. Reguler / Intensif UTBK" })}
          {field("sekolah", "Asal sekolah")}
          {field("nama_orang_tua", "Nama orang tua / wali")}
          {field("telepon_orang_tua", "WhatsApp orang tua", { placeholder: "08xxxxxxxxxx" })}
          {field("telepon_siswa", "WhatsApp siswa", { placeholder: "08xxxxxxxxxx" })}
          {field("email", "Email", { type: "email", placeholder: "nama@email.com" })}
          {field("alamat", "Alamat")}
          <label><span className={labelClass}>Status</span>
            <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option>Aktif</option><option>Cuti</option><option>Lulus</option><option>Keluar</option>
            </select></label>
          {field("catatan", "Catatan")}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnClass} disabled={busy} onClick={() => void saveStudent()}>
            <Plus size={14} /> {editingId ? "Simpan perubahan" : "Tambah siswa"}</button>
          {editingId && (
            <button type="button" className={ghostClass} onClick={() => { setEditingId(null); setForm(emptyForm); }}>Batal edit</button>
          )}
          <button type="button" className={ghostClass} disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> Impor CSV</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ""; }} />
          <button type="button" className={ghostClass}
            onClick={() => downloadText(`${CSV_HEADER}\nContoh Siswa,9A,Reguler,SMP Contoh,Bapak Contoh,081234567890,081298765432,contoh@email.com,Jl. Contoh No. 1,Aktif,\n`, "template-data-siswa.csv")}>
            <Download size={14} /> Template CSV</button>
          <button type="button" className={ghostClass} disabled={visible.length === 0} onClick={exportCsv}>
            <Download size={14} /> Ekspor CSV ({visible.length})</button>
        </div>
        <div className="mt-5 flex flex-wrap items-end gap-3">
          <label className="min-w-56 flex-1"><span className={labelClass}>Cari siswa / orang tua / kontak</span>
            <span className="relative block">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input className={`${inputClass} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nama, sekolah, nomor HP, email…" />
            </span></label>
          <label><span className={labelClass}>Kelas</span>
            <select className={inputClass} value={filterKelas} onChange={(e) => setFilterKelas(e.target.value)}>
              <option value="">Semua kelas</option>
              {kelasList.map((k) => <option key={k}>{k}</option>)}
            </select></label>
          <label><span className={labelClass}>Program</span>
            <select className={inputClass} value={filterProgram} onChange={(e) => setFilterProgram(e.target.value)}>
              <option value="">Semua program</option>
              {programList.map((k) => <option key={k}>{k}</option>)}
            </select></label>
          <label><span className={labelClass}>Status</span>
            <select className={inputClass} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="">Semua status</option>
              {statusList.map((k) => <option key={k}>{k}</option>)}
            </select></label>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3">Siswa</th><th className="py-2 pr-3">Kelas / Program</th>
                <th className="py-2 pr-3">Orang tua</th><th className="py-2 pr-3">Kontak</th>
                <th className="py-2 pr-3">Status</th><th className="py-2">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((s) => (
                <tr key={s.id} className="border-b border-slate-100">
                  <td className="py-2.5 pr-3"><b>{s.nama}</b>{s.sekolah && <span className="block text-xs text-muted">{s.sekolah}</span>}</td>
                  <td className="py-2.5 pr-3">{s.kelas || "-"}<span className="block text-xs text-muted">{s.program}</span></td>
                  <td className="py-2.5 pr-3">{s.nama_orang_tua || "-"}</td>
                  <td className="py-2.5 pr-3 text-xs">
                    {s.telepon_orang_tua && <span className="block">Ortu: {s.telepon_orang_tua}</span>}
                    {s.telepon_siswa && <span className="block">Siswa: {s.telepon_siswa}</span>}
                    {s.email && <span className="block">{s.email}</span>}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${s.status === "Aktif" ? "bg-teal/10 text-teal" : "bg-slate-100 text-muted"}`}>{s.status}</span>
                  </td>
                  <td className="py-2.5">
                    <span className="flex gap-1">
                      <button type="button" aria-label="Edit siswa" className="rounded-lg p-2 text-muted hover:text-teal"
                        onClick={() => { setEditingId(s.id); setForm({ nama: s.nama, kelas: s.kelas, program: s.program, sekolah: s.sekolah, nama_orang_tua: s.nama_orang_tua, telepon_orang_tua: s.telepon_orang_tua, telepon_siswa: s.telepon_siswa, email: s.email, alamat: s.alamat, status: s.status, catatan: s.catatan }); }}>
                        <Pencil size={15} /></button>
                      <button type="button" aria-label="Hapus siswa" className="rounded-lg p-2 text-muted hover:text-rose-700"
                        onClick={async () => {
                          if (!window.confirm(`Hapus data siswa ${s.nama}?`)) return;
                          await fetch("/api/students", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: s.id }) });
                          setStudents(students.filter((x) => x.id !== s.id));
                        }}>
                        <Trash2 size={15} /></button>
                    </span>
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr><td colSpan={6} className="py-4 text-muted">
                  {students.length === 0 ? "Belum ada data siswa. Tambah manual atau impor CSV." : "Tidak ada siswa yang cocok dengan pencarian/filter."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      )}
      {view === "pengumuman" && (
      <section id="pengumuman" className={sectionClass}>
        <div className="flex items-center gap-3"><Megaphone className="text-teal" size={20} /><h2 className="text-lg font-bold">Pengumuman &amp; Email Massal — Star Ed</h2></div>
        <p className="mt-1 text-sm text-muted">
          Pilih penerima dari data siswa, pakai template, lalu kirim per penerima lewat WhatsApp atau email massal via aplikasi email kamu (BCC).
          Email tidak dikirim otomatis dari server — kamu tetap menekan kirim sendiri.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label><span className={labelClass}>Template</span>
            <select className={inputClass} defaultValue="" onChange={(e) => {
              const t = templates.find(([name]) => name === e.target.value);
              if (t) { setSubject(t[1]); setMessage(t[2]); }
            }}>
              <option value="" disabled>Pilih template…</option>
              {templates.map(([name]) => <option key={name}>{name}</option>)}
            </select></label>
          <label><span className={labelClass}>Kelas tujuan</span>
            <select className={inputClass} value={targetKelas} onChange={(e) => setTargetKelas(e.target.value)}>
              <option value="">Semua kelas</option>
              {kelasList.map((k) => <option key={k}>{k}</option>)}
            </select></label>
          <label><span className={labelClass}>Program tujuan</span>
            <select className={inputClass} value={targetProgram} onChange={(e) => setTargetProgram(e.target.value)}>
              <option value="">Semua program</option>
              {programList.map((k) => <option key={k}>{k}</option>)}
            </select></label>
          <label className="flex items-center gap-2 pb-2 text-xs font-semibold">
            <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
            Hanya siswa aktif
          </label>
          <span className="pb-2 text-xs font-bold text-teal">{recipients.length} penerima · {recipientEmails.length} email</span>
        </div>
        <label className="mt-4 block"><span className={labelClass}>Subjek email</span>
          <input className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="mt-3 block"><span className={labelClass}>Isi pengumuman — placeholder: {"{nama}"} {"{kelas}"} {"{program}"} {"{orang_tua}"}</span>
          <textarea className={`${inputClass} min-h-40`} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        {recipients[0] && (
          <div className="mt-3 rounded-2xl bg-slate-50 p-3 text-xs">
            <p className="font-bold text-muted">Pratinjau untuk {recipients[0].nama}:</p>
            <p className="mt-1 whitespace-pre-wrap">{renderMessage(recipients[0])}</p>
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {mailtoLink ? (
            <a className={btnClass} href={mailtoLink}><Mail size={14} /> Email massal ke {recipientEmails.length} alamat (BCC)</a>
          ) : (
            <button type="button" className={btnClass} disabled><Mail size={14} /> Email massal (belum ada email penerima)</button>
          )}
          <button type="button" className={ghostClass} disabled={recipientEmails.length === 0}
            onClick={() => downloadText(recipientEmails.join("\n"), "daftar-email-penerima.txt", "text/plain;charset=utf-8")}>
            <Download size={14} /> Ekspor daftar email</button>
          <button type="button" className={ghostClass}
            onClick={() => { void navigator.clipboard?.writeText(message); setNotice("Isi pengumuman disalin."); }}>
            Salin isi pengumuman</button>
        </div>
        <ul className="mt-4 space-y-2">
          {recipients.map((s) => {
            const phone = normalizePhone(s.telepon_orang_tua || s.telepon_siswa);
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-100 px-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <b>{s.nama}</b>
                  <span className="text-muted"> · {s.kelas || "-"} · {s.program || "-"}
                    {s.nama_orang_tua && <> · ortu {s.nama_orang_tua}</>}
                    {s.email && <> · {s.email}</>}</span>
                </span>
                {phone ? (
                  <a className="inline-flex items-center gap-1.5 rounded-full bg-teal px-3 py-1.5 text-xs font-bold text-white"
                    href={`https://wa.me/${phone}?text=${encodeURIComponent(renderMessage(s))}`}
                    target="_blank" rel="noreferrer">
                    <MessageCircle size={13} /> WhatsApp
                  </a>
                ) : (
                  <span className="text-xs text-muted">Nomor WA belum ada</span>
                )}
              </li>
            );
          })}
          {recipients.length === 0 && (
            <li className="text-sm text-muted">Tidak ada penerima untuk pilihan ini. Isi Data Siswa dulu atau longgarkan filternya.</li>
          )}
        </ul>
      </section>
      )}
    </>
  );
}
