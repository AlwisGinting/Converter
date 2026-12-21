"use client";
import { DateField } from "./ui-controls";
import { printReport } from "@/lib/print-report";

import {
  BookOpen, Copy, Download, Link2, MessageCircle, Pencil, Plus, RefreshCw,
  Trash2, Trophy, UserPlus, Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Student } from "./star-ed";
import type { BankQuestion } from "./modules";
import type { MaterialEntry } from "@/lib/materials";
import { backupMediaQuietly } from "@/lib/drive-media-client";

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:border-teal";
const labelClass = "mb-1 block text-xs font-semibold text-muted";
const btnClass = "inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50";
const ghostClass = "inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm disabled:opacity-50";
const sectionClass = "rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7 scroll-mt-24";

function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
const csvEsc = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
function downloadCsv(lines: string[], filename: string) {
  backupMediaQuietly(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }), filename, "Ekspor Data");
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  return digits;
}
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || "Permintaan gagal.");
  return data;
}
const post = (path: string, body: unknown, method = "POST") =>
  api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function fetchStudents(): Promise<Student[]> {
  return (await api<{ students: Student[] }>("/api/students")).students ?? [];
}
function useStudents(setError: (e: string) => void) {
  const [students, setStudents] = useState<Student[]>([]);
  useEffect(() => { fetchStudents().then(setStudents).catch((e) => setError(e instanceof Error ? e.message : "Data siswa gagal dimuat.")); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return students;
}
const monthNow = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`; };
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, (mo || 1) - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" });
};

/* ---------------- Pembayaran SPP ---------------- */

interface SppPayment {
  id: string; student_id: string | null; nama: string; kelas: string; program: string;
  bulan: string; nominal: number; dibayar: number; status: string;
  tanggal_bayar: string | null; metode: string; catatan: string;
}
const SPP_STYLE: Record<string, string> = {
  Lunas: "bg-teal/10 text-teal", Sebagian: "bg-amber-100 text-amber-700", Belum: "bg-rose-100 text-rose-700",
};

export function PembayaranSpp() {
  const [payments, setPayments] = useState<SppPayment[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const students = useStudents(setError);
  const [bulan, setBulan] = useState(monthNow());
  const [filterBulan, setFilterBulan] = useState(monthNow());
  const [nominal, setNominal] = useState("300000");
  const [kelas, setKelas] = useState("");
  const [program, setProgram] = useState("");
  const [search, setSearch] = useState("");
  const [editId, setEditId] = useState("");
  const [editForm, setEditForm] = useState({ nominal: "", dibayar: "", tanggal_bayar: "", metode: "Transfer", catatan: "" });
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { setPayments((await api<{ payments: SppPayment[] }>("/api/spp")).payments ?? []); }
    catch (e) { setError(e instanceof Error ? e.message : "SPP gagal dimuat."); }
  };
  useEffect(() => { void load(); }, []);

  const kelasList = useMemo(() => [...new Set(students.map((s) => s.kelas).filter(Boolean))].sort(), [students]);
  const programList = useMemo(() => [...new Set(students.map((s) => s.program).filter(Boolean))].sort(), [students]);
  const roster = useMemo(() => students.filter((s) => s.status === "Aktif"
    && (!kelas || s.kelas === kelas) && (!program || s.program === program)), [students, kelas, program]);
  const visible = useMemo(() => payments.filter((p) =>
    (!filterBulan || p.bulan === filterBulan)
    && (!kelas || p.kelas === kelas) && (!program || p.program === program)
    && (!search || p.nama.toLowerCase().includes(search.toLowerCase()))), [payments, filterBulan, kelas, program, search]);
  const totals = useMemo(() => ({
    tagihan: visible.reduce((a, p) => a + Number(p.nominal), 0),
    masuk: visible.reduce((a, p) => a + Number(p.dibayar), 0),
    lunas: visible.filter((p) => p.status === "Lunas").length,
    belum: visible.filter((p) => p.status !== "Lunas").length,
  }), [visible]);
  const perBulan = useMemo(() => {
    const map = new Map<string, { tagihan: number; masuk: number }>();
    for (const p of payments) {
      const cur = map.get(p.bulan) ?? { tagihan: 0, masuk: 0 };
      cur.tagihan += Number(p.nominal); cur.masuk += Number(p.dibayar); map.set(p.bulan, cur);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);
  }, [payments]);
  const perKelas = useMemo(() => {
    const map = new Map<string, { tagihan: number; masuk: number }>();
    for (const p of visible) {
      const key = p.kelas || "(tanpa kelas)";
      const cur = map.get(key) ?? { tagihan: 0, masuk: 0 };
      cur.tagihan += Number(p.nominal); cur.masuk += Number(p.dibayar); map.set(key, cur);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visible]);
  const studentById = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  const generate = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await post("/api/spp", {
        bulan, nominal: Number(nominal) || 0,
        students: roster.map((s) => ({ id: s.id, nama: s.nama, kelas: s.kelas, program: s.program })),
      }) as { created: number };
      setNotice(`${res.created} tagihan SPP ${monthLabel(bulan)} dibuat (yang sudah ada dilewati).`);
      setFilterBulan(bulan);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal membuat tagihan."); }
    finally { setBusy(false); }
  };
  const startEdit = (p: SppPayment) => {
    setEditId(p.id);
    setEditForm({ nominal: String(p.nominal), dibayar: String(p.dibayar), tanggal_bayar: p.tanggal_bayar ?? "", metode: p.metode || "Transfer", catatan: p.catatan });
  };
  const saveEdit = async () => {
    setBusy(true); setError("");
    try {
      await post("/api/spp", { id: editId, nominal: Number(editForm.nominal) || 0, dibayar: Number(editForm.dibayar) || 0,
        tanggal_bayar: editForm.tanggal_bayar, metode: editForm.metode, catatan: editForm.catatan }, "PUT");
      setEditId(""); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menyimpan pembayaran."); }
    finally { setBusy(false); }
  };
  const markLunas = async (p: SppPayment) => {
    setBusy(true);
    try {
      await post("/api/spp", { id: p.id, nominal: p.nominal, dibayar: p.nominal,
        tanggal_bayar: new Date().toISOString().slice(0, 10), metode: p.metode || "Transfer", catatan: p.catatan }, "PUT");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menandai lunas."); }
    finally { setBusy(false); }
  };
  const remove = async (p: SppPayment) => {
    if (!window.confirm(`Hapus tagihan SPP ${p.nama} ${monthLabel(p.bulan)}?`)) return;
    await post("/api/spp", { id: p.id }, "DELETE").catch((e) => setError(String(e)));
    await load();
  };
  const remind = (p: SppPayment) => {
    const s = p.student_id ? studentById.get(p.student_id) : undefined;
    const phone = normalizePhone(s?.telepon_orang_tua || s?.telepon_siswa || "");
    const sisa = Number(p.nominal) - Number(p.dibayar);
    const text = `Halo Bapak/Ibu${s?.nama_orang_tua ? ` ${s.nama_orang_tua}` : ""}, kami dari Star Ed mengingatkan SPP ${p.nama} bulan ${monthLabel(p.bulan)} sebesar ${rupiah(sisa)}${p.status === "Sebagian" ? " (sisa)" : ""} belum kami terima. Mohon konfirmasinya setelah pembayaran. Terima kasih.`;
    if (phone) window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank");
    else setError(`Nomor WhatsApp orang tua ${p.nama} belum ada di Data Siswa.`);
  };
  const exportPdf = () => {
    const totalNominal = visible.reduce((sum, p) => sum + Number(p.nominal), 0);
    const totalDibayar = visible.reduce((sum, p) => sum + Number(p.dibayar), 0);
    printReport({
      title: `Laporan SPP${filterBulan ? ` ${monthLabel(filterBulan)}` : ""}`,
      subtitle: `${visible.length} tagihan · ${visible.filter((p) => p.status === "Lunas").length} lunas · ${visible.filter((p) => p.status !== "Lunas").length} belum lunas`,
      headers: ["Nama", "Kelas", "Program", "Bulan", "Nominal", "Dibayar", "Sisa", "Status"],
      rows: visible.map((p) => [p.nama, p.kelas, p.program, monthLabel(p.bulan),
        rupiah(Number(p.nominal)), rupiah(Number(p.dibayar)),
        rupiah(Number(p.nominal) - Number(p.dibayar)), p.status]),
      footer: `Total tagihan ${rupiah(totalNominal)} · Pemasukan ${rupiah(totalDibayar)} · Sisa ${rupiah(totalNominal - totalDibayar)}`,
    });
  };
  const exportCsv = () => downloadCsv([
    "nama,kelas,program,bulan,nominal,dibayar,sisa,status,tanggal_bayar,metode,catatan",
    ...visible.map((p) => [p.nama, p.kelas, p.program, p.bulan, p.nominal, p.dibayar,
      Number(p.nominal) - Number(p.dibayar), p.status, p.tanggal_bayar ?? "", p.metode, p.catatan].map(csvEsc).join(",")),
  ], `spp-star-ed-${filterBulan || "semua"}.csv`);

  return (
    <section id="spp" className={sectionClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold"><Wallet size={19} className="text-teal" /> Pembayaran SPP</h2>
          <p className="mt-1 text-sm text-muted">Tagihan per siswa per bulan, status lunas/sebagian/belum, pengingat WhatsApp ke orang tua, dan laporan pemasukan.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={ghostClass} disabled={visible.length === 0} onClick={exportPdf}><Download size={14} /> Ekspor PDF</button>
          <button type="button" className={ghostClass} disabled={visible.length === 0} onClick={exportCsv}><Download size={14} /> Ekspor CSV</button>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && <p className="mt-3 text-sm font-semibold text-teal">{notice}</p>}

      <div className="mt-5 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block"><span className={labelClass}>Bulan tagihan</span>
          <input type="month" className={inputClass} value={bulan} onChange={(e) => setBulan(e.target.value)} /></label>
        <label className="block"><span className={labelClass}>Nominal per siswa (Rp)</span>
          <input type="number" min="0" className={inputClass} value={nominal} onChange={(e) => setNominal(e.target.value)} /></label>
        <label className="block"><span className={labelClass}>Kelas</span>
          <select className={inputClass} value={kelas} onChange={(e) => setKelas(e.target.value)}>
            <option value="">Semua kelas</option>{kelasList.map((k) => <option key={k}>{k}</option>)}
          </select></label>
        <label className="block"><span className={labelClass}>Program</span>
          <select className={inputClass} value={program} onChange={(e) => setProgram(e.target.value)}>
            <option value="">Semua program</option>{programList.map((k) => <option key={k}>{k}</option>)}
          </select></label>
        <div className="flex items-end">
          <button type="button" className={btnClass} disabled={busy || roster.length === 0} onClick={() => void generate()}>
            <Plus size={14} /> Buat tagihan ({roster.length} siswa)
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="block"><span className={labelClass}>Lihat bulan</span>
          <input type="month" className={inputClass} value={filterBulan} onChange={(e) => setFilterBulan(e.target.value)} /></label>
        <button type="button" className={ghostClass} onClick={() => setFilterBulan("")}>Semua bulan</button>
        <label className="block grow"><span className={labelClass}>Cari nama siswa</span>
          <input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nama siswa" /></label>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[["Total tagihan", rupiah(totals.tagihan)], ["Pemasukan masuk", rupiah(totals.masuk)],
          ["Sudah lunas", `${totals.lunas} siswa`], ["Belum lunas", `${totals.belum} siswa`]].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold text-muted">{label}</p>
            <p className="mt-1 text-lg font-bold">{value}</p>
          </div>
        ))}
      </div>

      {(perBulan.length > 0 || perKelas.length > 0) && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 p-4">
            <h3 className="text-sm font-bold">Laporan pemasukan per bulan</h3>
            <ul className="mt-2 space-y-1 text-sm">
              {perBulan.map(([m, v]) => (
                <li key={m} className="flex justify-between gap-2"><span>{monthLabel(m)}</span>
                  <span className="font-semibold">{rupiah(v.masuk)} <span className="font-normal text-muted">/ {rupiah(v.tagihan)}</span></span></li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl border border-slate-200 p-4">
            <h3 className="text-sm font-bold">Pemasukan per kelas (filter saat ini)</h3>
            <ul className="mt-2 space-y-1 text-sm">
              {perKelas.map(([k, v]) => (
                <li key={k} className="flex justify-between gap-2"><span>Kelas {k}</span>
                  <span className="font-semibold">{rupiah(v.masuk)} <span className="font-normal text-muted">/ {rupiah(v.tagihan)}</span></span></li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead><tr className="border-b border-slate-200 text-xs text-muted">
            <th className="py-2 pr-3">Siswa</th><th className="py-2 pr-3">Bulan</th><th className="py-2 pr-3">Nominal</th>
            <th className="py-2 pr-3">Dibayar</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Tanggal / Metode</th><th className="py-2">Aksi</th>
          </tr></thead>
          <tbody>
            {visible.map((p) => (
              <tr key={p.id} className="border-b border-slate-100 align-top">
                <td className="py-2 pr-3"><b>{p.nama}</b><span className="block text-xs text-muted">{[p.kelas && `Kelas ${p.kelas}`, p.program].filter(Boolean).join(" · ")}</span></td>
                <td className="py-2 pr-3">{monthLabel(p.bulan)}</td>
                <td className="py-2 pr-3">{rupiah(Number(p.nominal))}</td>
                <td className="py-2 pr-3">{rupiah(Number(p.dibayar))}</td>
                <td className="py-2 pr-3"><span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${SPP_STYLE[p.status] ?? ""}`}>{p.status}</span></td>
                <td className="py-2 pr-3 text-xs text-muted">{p.tanggal_bayar ?? "-"}{p.metode ? ` · ${p.metode}` : ""}</td>
                <td className="py-2">
                  <div className="flex flex-wrap gap-1.5">
                    {p.status !== "Lunas" && <button type="button" className={ghostClass} disabled={busy} onClick={() => void markLunas(p)}>Lunas</button>}
                    {p.status !== "Lunas" && <button type="button" className={ghostClass} onClick={() => remind(p)}><MessageCircle size={13} /> Ingatkan</button>}
                    <button type="button" className={ghostClass} onClick={() => startEdit(p)}><Pencil size={13} /></button>
                    <button type="button" className={ghostClass} onClick={() => void remove(p)}><Trash2 size={13} /></button>
                  </div>
                  {editId === p.id && (
                    <div className="mt-3 grid min-w-[320px] gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2">
                      <label className="block"><span className={labelClass}>Nominal</span>
                        <input type="number" min="0" className={inputClass} value={editForm.nominal} onChange={(e) => setEditForm({ ...editForm, nominal: e.target.value })} /></label>
                      <label className="block"><span className={labelClass}>Dibayar</span>
                        <input type="number" min="0" className={inputClass} value={editForm.dibayar} onChange={(e) => setEditForm({ ...editForm, dibayar: e.target.value })} /></label>
                      <label className="block"><span className={labelClass}>Tanggal bayar</span>
                        <DateField value={editForm.tanggal_bayar} onChange={(v) => setEditForm({ ...editForm, tanggal_bayar: v })} /></label>
                      <label className="block"><span className={labelClass}>Metode</span>
                        <select className={inputClass} value={editForm.metode} onChange={(e) => setEditForm({ ...editForm, metode: e.target.value })}>
                          {["Transfer", "Tunai", "QRIS", "E-wallet", "Lainnya"].map((m) => <option key={m}>{m}</option>)}
                        </select></label>
                      <label className="block sm:col-span-2"><span className={labelClass}>Catatan</span>
                        <input className={inputClass} value={editForm.catatan} onChange={(e) => setEditForm({ ...editForm, catatan: e.target.value })} /></label>
                      <div className="flex gap-2 sm:col-span-2">
                        <button type="button" className={btnClass} disabled={busy} onClick={() => void saveEdit()}>Simpan</button>
                        <button type="button" className={ghostClass} onClick={() => setEditId("")}>Batal</button>
                      </div>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {visible.length === 0 && <p className="py-6 text-sm text-muted">Belum ada tagihan pada filter ini. Buat tagihan dari panel di atas.</p>}
      </div>
    </section>
  );
}

/* ---------------- Try Out & Hasil ---------------- */

interface Tryout {
  id: string; title: string; mapel: string; kelas: string; program: string;
  tanggal: string | null; sumber: string; total_soal: number; catatan: string;
}
interface TryoutScore { id: string; tryout_id: string; student_id: string | null; nama: string; kelas: string; skor: number; }

export function TryOutHasil({ bank }: { bank: BankQuestion[] }) {
  const [tryouts, setTryouts] = useState<Tryout[]>([]);
  const [scores, setScores] = useState<TryoutScore[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const students = useStudents(setError);
  const [form, setForm] = useState({ title: "", mapel: "", kelas: "", program: "", tanggal: "", sumber: "Bank Soal", total_soal: "", catatan: "" });
  const [selectedId, setSelectedId] = useState("");
  const [scoreInputs, setScoreInputs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const data = await api<{ tryouts: Tryout[]; scores: TryoutScore[] }>("/api/tryout");
      setTryouts(data.tryouts ?? []); setScores(data.scores ?? []);
      if (!selectedId && data.tryouts?.length) setSelectedId(data.tryouts[0].id);
    } catch (e) { setError(e instanceof Error ? e.message : "Try out gagal dimuat."); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const bankByMapel = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of bank) map.set(q.mapel || "(tanpa mapel)", (map.get(q.mapel || "(tanpa mapel)") ?? 0) + 1);
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [bank]);
  const selected = tryouts.find((t) => t.id === selectedId);
  const roster = useMemo(() => students.filter((s) => s.status === "Aktif"
    && (!selected?.kelas || s.kelas === selected.kelas)
    && (!selected?.program || s.program === selected.program)), [students, selected]);
  const selectedScores = useMemo(() => scores.filter((s) => s.tryout_id === selectedId)
    .sort((a, b) => Number(b.skor) - Number(a.skor)), [scores, selectedId]);
  const average = selectedScores.length
    ? selectedScores.reduce((a, s) => a + Number(s.skor), 0) / selectedScores.length : 0;

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const s of scores.filter((x) => x.tryout_id === selectedId)) {
      if (s.student_id) next[s.student_id] = String(s.skor);
    }
    setScoreInputs(next);
  }, [selectedId, scores]);

  const create = async () => {
    if (!form.title.trim()) { setError("Judul try out wajib diisi."); return; }
    setBusy(true); setError("");
    try {
      const res = await post("/api/tryout", { ...form, total_soal: Number(form.total_soal) || 0 }) as { tryout: Tryout };
      setNotice(`Try out "${res.tryout.title}" dibuat. Isi nilai siswa di bawah.`);
      setForm({ title: "", mapel: "", kelas: "", program: "", tanggal: "", sumber: "Bank Soal", total_soal: "", catatan: "" });
      await load(); setSelectedId(res.tryout.id);
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal membuat try out."); }
    finally { setBusy(false); }
  };
  const saveScores = async () => {
    if (!selected) return;
    const rows = roster.filter((s) => scoreInputs[s.id] !== undefined && scoreInputs[s.id] !== "")
      .map((s) => ({ student_id: s.id, nama: s.nama, kelas: s.kelas, skor: Number(scoreInputs[s.id]) || 0 }));
    if (!rows.length) { setError("Isi minimal satu nilai siswa."); return; }
    setBusy(true); setError("");
    try {
      await post("/api/tryout", { tryout_id: selected.id, scores: rows });
      setNotice(`${rows.length} nilai tersimpan untuk ${selected.title}.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menyimpan nilai."); }
    finally { setBusy(false); }
  };
  const remove = async (t: Tryout) => {
    if (!window.confirm(`Hapus try out "${t.title}" beserta nilainya?`)) return;
    await post("/api/tryout", { id: t.id }, "DELETE").catch((e) => setError(String(e)));
    if (selectedId === t.id) setSelectedId("");
    await load();
  };
  const exportCsv = () => {
    if (!selected) return;
    downloadCsv([
      "peringkat,nama,kelas,skor,tryout,mapel,tanggal",
      ...selectedScores.map((s, i) => [i + 1, s.nama, s.kelas, s.skor, selected.title, selected.mapel, selected.tanggal ?? ""].map(csvEsc).join(",")),
    ], `hasil-tryout-${selected.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`);
  };

  // Grafik perkembangan: rata-rata per try out (urut tanggal) dan per siswa terpilih.
  const trend = useMemo(() => [...tryouts]
    .sort((a, b) => (a.tanggal ?? "").localeCompare(b.tanggal ?? ""))
    .map((t) => {
      const list = scores.filter((s) => s.tryout_id === t.id);
      return { title: t.title, tanggal: t.tanggal ?? "", avg: list.length ? list.reduce((a, s) => a + Number(s.skor), 0) / list.length : 0, count: list.length };
    }).filter((t) => t.count > 0), [tryouts, scores]);
  const maxAvg = Math.max(100, ...trend.map((t) => t.avg));
  const perStudent = useMemo(() => {
    const map = new Map<string, { nama: string; kelas: string; list: Array<{ title: string; skor: number }> }>();
    const ordered = [...tryouts].sort((a, b) => (a.tanggal ?? "").localeCompare(b.tanggal ?? ""));
    for (const t of ordered) {
      for (const s of scores.filter((x) => x.tryout_id === t.id)) {
        const key = s.student_id ?? s.nama;
        const cur = map.get(key) ?? { nama: s.nama, kelas: s.kelas, list: [] };
        cur.list.push({ title: t.title, skor: Number(s.skor) }); map.set(key, cur);
      }
    }
    return [...map.values()].filter((s) => s.list.length > 1)
      .sort((a, b) => a.nama.localeCompare(b.nama)).slice(0, 30);
  }, [tryouts, scores]);

  return (
    <section id="tryout" className={sectionClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold"><Trophy size={19} className="text-teal" /> Try Out &amp; Hasil</h2>
          <p className="mt-1 text-sm text-muted">Buat try out dari Bank Soal/paket ujian, input nilai siswa, lihat peringkat, rata-rata, dan perkembangan.</p>
        </div>
        <button type="button" className={ghostClass} disabled={selectedScores.length === 0} onClick={exportCsv}><Download size={14} /> Ekspor hasil CSV</button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && <p className="mt-3 text-sm font-semibold text-teal">{notice}</p>}
      {bankByMapel.length > 0 && (
        <p className="mt-3 text-xs text-muted">Isi Bank Soal saat ini: {bankByMapel.map(([m, c]) => `${m} (${c} soal)`).join(" · ")}. Buat naskahnya lewat menu Paket Ujian, lalu catat hasilnya di sini.</p>
      )}

      <div className="mt-5 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block"><span className={labelClass}>Judul try out *</span>
          <input className={inputClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Try Out 1 - Matematika" /></label>
        <label className="block"><span className={labelClass}>Mapel</span>
          <input className={inputClass} value={form.mapel} onChange={(e) => setForm({ ...form, mapel: e.target.value })} placeholder="Matematika" /></label>
        <label className="block"><span className={labelClass}>Kelas</span>
          <input className={inputClass} value={form.kelas} onChange={(e) => setForm({ ...form, kelas: e.target.value })} placeholder="12" /></label>
        <label className="block"><span className={labelClass}>Program</span>
          <input className={inputClass} value={form.program} onChange={(e) => setForm({ ...form, program: e.target.value })} placeholder="Intensif UTBK" /></label>
        <label className="block"><span className={labelClass}>Tanggal</span>
          <DateField value={form.tanggal} onChange={(v) => setForm({ ...form, tanggal: v })} /></label>
        <label className="block"><span className={labelClass}>Sumber soal</span>
          <select className={inputClass} value={form.sumber} onChange={(e) => setForm({ ...form, sumber: e.target.value })}>
            {["Bank Soal", "Paket Ujian", "Lainnya"].map((s) => <option key={s}>{s}</option>)}
          </select></label>
        <label className="block"><span className={labelClass}>Total soal</span>
          <input type="number" min="0" className={inputClass} value={form.total_soal} onChange={(e) => setForm({ ...form, total_soal: e.target.value })} /></label>
        <div className="flex items-end">
          <button type="button" className={btnClass} disabled={busy} onClick={() => void create()}><Plus size={14} /> Buat try out</button>
        </div>
      </div>

      {tryouts.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2">
          {tryouts.map((t) => (
            <span key={t.id} className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${t.id === selectedId ? "border-teal bg-teal text-white" : "border-slate-200 bg-white text-ink"}`}>
              <button type="button" onClick={() => setSelectedId(t.id)}>{t.title}{t.tanggal ? ` · ${t.tanggal}` : ""}</button>
              <button type="button" aria-label={`Hapus ${t.title}`} onClick={() => void remove(t)}><Trash2 size={12} /></button>
            </span>
          ))}
        </div>
      )}

      {selected && (
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 p-4">
            <h3 className="text-sm font-bold">Input nilai — {selected.title}</h3>
            <p className="mt-1 text-xs text-muted">{roster.length} siswa aktif{selected.kelas ? ` kelas ${selected.kelas}` : ""}. Kosongkan bila tidak ikut.</p>
            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
              {roster.map((s) => (
                <label key={s.id} className="flex items-center justify-between gap-3 text-sm">
                  <span>{s.nama} <span className="text-xs text-muted">{s.kelas && `Kelas ${s.kelas}`}</span></span>
                  <input type="number" min="0" max="1000" step="0.5" className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-teal"
                    value={scoreInputs[s.id] ?? ""} onChange={(e) => setScoreInputs({ ...scoreInputs, [s.id]: e.target.value })} placeholder="0-100" />
                </label>
              ))}
              {roster.length === 0 && <p className="text-sm text-muted">Belum ada siswa aktif yang cocok. Isi Data Siswa dulu.</p>}
            </div>
            <button type="button" className={`${btnClass} mt-4`} disabled={busy || roster.length === 0} onClick={() => void saveScores()}>Simpan nilai</button>
          </div>
          <div className="rounded-2xl border border-slate-200 p-4">
            <h3 className="text-sm font-bold">Peringkat — {selected.title}</h3>
            <p className="mt-1 text-xs text-muted">{selectedScores.length} siswa dinilai · rata-rata {average.toFixed(1)}</p>
            <ol className="mt-3 space-y-1.5 text-sm">
              {selectedScores.map((s, i) => (
                <li key={s.id} className="flex items-center justify-between gap-2">
                  <span><b className="mr-2 text-teal">{i + 1}.</b>{s.nama} <span className="text-xs text-muted">{s.kelas && `Kelas ${s.kelas}`}</span></span>
                  <b>{Number(s.skor)}</b>
                </li>
              ))}
              {selectedScores.length === 0 && <li className="text-muted">Belum ada nilai tersimpan.</li>}
            </ol>
          </div>
        </div>
      )}

      {trend.length > 0 && (
        <div className="mt-5 rounded-2xl border border-slate-200 p-4">
          <h3 className="text-sm font-bold">Perkembangan rata-rata kelas per try out</h3>
          <div className="mt-4 flex items-end gap-3 overflow-x-auto pb-1">
            {trend.map((t) => (
              <div key={t.title + t.tanggal} className="flex min-w-20 flex-col items-center gap-1">
                <span className="text-xs font-bold text-teal">{t.avg.toFixed(1)}</span>
                <div className="w-10 rounded-t-xl bg-teal/80" style={{ height: `${Math.max(8, (t.avg / maxAvg) * 120)}px` }} />
                <span className="max-w-24 text-center text-[11px] leading-tight text-muted">{t.title}</span>
                <span className="text-[11px] text-muted">{t.tanggal} · {t.count} siswa</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {perStudent.length > 0 && (
        <div className="mt-4 rounded-2xl border border-slate-200 p-4">
          <h3 className="text-sm font-bold">Perkembangan per siswa (lebih dari 1 try out)</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {perStudent.map((s) => (
              <li key={s.nama + s.kelas} className="flex flex-wrap justify-between gap-2">
                <span>{s.nama} <span className="text-xs text-muted">{s.kelas && `Kelas ${s.kelas}`}</span></span>
                <span className="font-semibold">{s.list.map((x) => x.skor).join(" → ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/* ---------------- Materi & Tugas ---------------- */

interface MaterialBoard {
  id: string; token: string; title: string; kelas: string; program: string;
  entries: MaterialEntry[]; updated_at: string;
}

export function MateriTugas() {
  const [boards, setBoards] = useState<MaterialBoard[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [boardForm, setBoardForm] = useState({ title: "", kelas: "", program: "" });
  const [selectedId, setSelectedId] = useState("");
  const [entryForm, setEntryForm] = useState({ type: "Materi", title: "", description: "", url: "", tanggal: "", tenggat: "", mapel: "" });
  const [editEntryId, setEditEntryId] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const data = await api<{ boards: MaterialBoard[] }>("/api/materials");
      setBoards(data.boards ?? []);
      if (!selectedId && data.boards?.length) setSelectedId(data.boards[0].id);
    } catch (e) { setError(e instanceof Error ? e.message : "Materi gagal dimuat."); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = boards.find((b) => b.id === selectedId);
  const publicLink = selected ? `${window.location.origin}/materi/${selected.token}` : "";

  const createBoard = async () => {
    setBusy(true); setError("");
    try {
      const res = await post("/api/materials", boardForm) as { board: MaterialBoard };
      setBoardForm({ title: "", kelas: "", program: "" });
      setNotice("Papan materi dibuat. Salin link publiknya untuk dibagikan ke siswa.");
      await load(); setSelectedId(res.board.id);
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal membuat papan materi."); }
    finally { setBusy(false); }
  };
  const saveEntries = async (entries: MaterialEntry[]) => {
    if (!selected) return;
    await post("/api/materials", { id: selected.id, entries }, "PUT");
    await load();
  };
  const saveEntry = async () => {
    if (!selected) return;
    if (!entryForm.title.trim()) { setError("Judul materi/tugas wajib diisi."); return; }
    if (entryForm.url && !/^https?:\/\//i.test(entryForm.url.trim())) { setError("Link harus diawali http:// atau https://"); return; }
    setBusy(true); setError("");
    try {
      const entry: MaterialEntry = {
        id: editEntryId || uid(), type: entryForm.type === "Tugas" ? "Tugas" : "Materi",
        title: entryForm.title.trim(), description: entryForm.description.trim(), url: entryForm.url.trim(),
        tanggal: entryForm.tanggal, tenggat: entryForm.type === "Tugas" ? entryForm.tenggat : "", mapel: entryForm.mapel.trim(),
      };
      const entries = editEntryId
        ? selected.entries.map((e) => (e.id === editEntryId ? entry : e))
        : [entry, ...selected.entries];
      await saveEntries(entries);
      setEntryForm({ type: "Materi", title: "", description: "", url: "", tanggal: "", tenggat: "", mapel: "" });
      setEditEntryId(""); setNotice("Materi/tugas tersimpan dan langsung tampil di link publik.");
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menyimpan materi."); }
    finally { setBusy(false); }
  };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(publicLink); setNotice("Link publik materi tersalin."); }
    catch { setNotice(publicLink); }
  };

  return (
    <section id="materi" className={sectionClass}>
      <h2 className="flex items-center gap-2 text-lg font-bold"><BookOpen size={19} className="text-teal" /> Materi &amp; Tugas</h2>
      <p className="mt-1 text-sm text-muted">Papan materi per kelas/program dengan tugas dan tenggat. Siswa membuka link publik bertoken sebagai viewer, tanpa login.</p>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && <p className="mt-3 break-all text-sm font-semibold text-teal">{notice}</p>}

      <div className="mt-5 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block"><span className={labelClass}>Judul papan</span>
          <input className={inputClass} value={boardForm.title} onChange={(e) => setBoardForm({ ...boardForm, title: e.target.value })} placeholder="Materi Kelas 12 Intensif" /></label>
        <label className="block"><span className={labelClass}>Kelas</span>
          <input className={inputClass} value={boardForm.kelas} onChange={(e) => setBoardForm({ ...boardForm, kelas: e.target.value })} placeholder="12" /></label>
        <label className="block"><span className={labelClass}>Program</span>
          <input className={inputClass} value={boardForm.program} onChange={(e) => setBoardForm({ ...boardForm, program: e.target.value })} placeholder="Intensif UTBK" /></label>
        <div className="flex items-end">
          <button type="button" className={btnClass} disabled={busy} onClick={() => void createBoard()}><Plus size={14} /> Buat papan baru</button>
        </div>
      </div>

      {boards.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {boards.map((b) => (
            <button key={b.id} type="button" onClick={() => setSelectedId(b.id)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${b.id === selectedId ? "border-teal bg-teal text-white" : "border-slate-200 bg-white text-ink"}`}>
              {b.title}{b.kelas ? ` · Kelas ${b.kelas}` : ""} ({b.entries.length})
            </button>
          ))}
        </div>
      )}

      {selected && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-teal/25 bg-teal/5 p-4">
            <Link2 size={16} className="text-teal" />
            <span className="min-w-0 grow break-all text-sm font-semibold">{publicLink}</span>
            <button type="button" className={btnClass} onClick={() => void copyLink()}><Copy size={13} /> Salin link</button>
            <button type="button" className={ghostClass} onClick={() => void post("/api/materials", { id: selected.id, regenerateToken: true }, "PUT").then(load)}>
              <RefreshCw size={13} /> Ganti link
            </button>
            <button type="button" className={ghostClass} onClick={() => {
              if (window.confirm(`Hapus papan "${selected.title}"? Link publiknya ikut mati.`)) {
                void post("/api/materials", { id: selected.id }, "DELETE").then(() => { setSelectedId(""); return load(); });
              }
            }}><Trash2 size={13} /> Hapus papan</button>
          </div>

          <div className="mt-5 grid gap-3 rounded-2xl border border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block"><span className={labelClass}>Jenis</span>
              <select className={inputClass} value={entryForm.type} onChange={(e) => setEntryForm({ ...entryForm, type: e.target.value })}>
                <option>Materi</option><option>Tugas</option>
              </select></label>
            <label className="block"><span className={labelClass}>Judul *</span>
              <input className={inputClass} value={entryForm.title} onChange={(e) => setEntryForm({ ...entryForm, title: e.target.value })} placeholder="Modul Limit Fungsi" /></label>
            <label className="block"><span className={labelClass}>Mapel</span>
              <input className={inputClass} value={entryForm.mapel} onChange={(e) => setEntryForm({ ...entryForm, mapel: e.target.value })} placeholder="Matematika" /></label>
            <label className="block sm:col-span-2"><span className={labelClass}>Link file / Drive / video</span>
              <input className={inputClass} value={entryForm.url} onChange={(e) => setEntryForm({ ...entryForm, url: e.target.value })} placeholder="https://drive.google.com/..." /></label>
            <label className="block"><span className={labelClass}>Tanggal</span>
              <DateField value={entryForm.tanggal} onChange={(v) => setEntryForm({ ...entryForm, tanggal: v })} /></label>
            {entryForm.type === "Tugas" && (
              <label className="block"><span className={labelClass}>Tenggat tugas</span>
                <DateField value={entryForm.tenggat} onChange={(v) => setEntryForm({ ...entryForm, tenggat: v })} /></label>
            )}
            <label className="block sm:col-span-2 lg:col-span-3"><span className={labelClass}>Deskripsi / instruksi</span>
              <textarea className={inputClass} rows={3} value={entryForm.description} onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })} placeholder="Baca halaman 1-10, kerjakan latihan 3 nomor 1-5." /></label>
            <div className="flex gap-2">
              <button type="button" className={btnClass} disabled={busy} onClick={() => void saveEntry()}>
                {editEntryId ? "Simpan perubahan" : "Tambah ke papan"}
              </button>
              {editEntryId && <button type="button" className={ghostClass} onClick={() => { setEditEntryId(""); setEntryForm({ type: "Materi", title: "", description: "", url: "", tanggal: "", tenggat: "", mapel: "" }); }}>Batal</button>}
            </div>
          </div>

          <div className="mt-5 space-y-3">
            {selected.entries.map((e) => (
              <article key={e.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white ${e.type === "Tugas" ? "bg-amber-500" : "bg-teal"}`}>{e.type}</span>
                  {e.mapel && <span className="text-xs font-semibold text-muted">{e.mapel}</span>}
                  {e.tanggal && <span className="text-xs text-muted">{e.tanggal}</span>}
                  {e.tenggat && <span className="text-xs font-bold text-rose-700">Tenggat {e.tenggat}</span>}
                  <span className="ml-auto flex gap-1.5">
                    <button type="button" className={ghostClass} onClick={() => { setEditEntryId(e.id); setEntryForm({ type: e.type, title: e.title, description: e.description, url: e.url, tanggal: e.tanggal, tenggat: e.tenggat, mapel: e.mapel }); }}><Pencil size={13} /></button>
                    <button type="button" className={ghostClass} onClick={() => void saveEntries(selected.entries.filter((x) => x.id !== e.id))}><Trash2 size={13} /></button>
                  </span>
                </div>
                <h3 className="mt-2 font-bold">{e.title}</h3>
                {e.description && <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{e.description}</p>}
                {e.url && <a href={e.url} target="_blank" rel="noreferrer" className="mt-2 inline-block break-all text-sm font-semibold text-teal underline">{e.url}</a>}
              </article>
            ))}
            {selected.entries.length === 0 && <p className="text-sm text-muted">Papan masih kosong. Tambahkan materi atau tugas pertama di atas.</p>}
          </div>
        </>
      )}
    </section>
  );
}

/* ---------------- Pendaftaran Siswa Baru ---------------- */

interface RegistrationForm { id: string; token: string; title: string; description: string; active: boolean; }
interface Registration {
  id: string; nama: string; kelas_tujuan: string; program: string; sekolah: string;
  nama_orang_tua: string; telepon_orang_tua: string; telepon_siswa: string; email: string;
  alamat: string; catatan: string; status: string; student_id: string | null; created_at: string;
}
const REG_STATUSES = ["Baru", "Dihubungi", "Wawancara", "Diterima", "Ditolak"];
const REG_STYLE: Record<string, string> = {
  Baru: "bg-sky-100 text-sky-700", Dihubungi: "bg-amber-100 text-amber-700",
  Wawancara: "bg-violet-100 text-violet-700", Diterima: "bg-teal/10 text-teal", Ditolak: "bg-rose-100 text-rose-700",
};

export function PendaftaranSiswa() {
  const [forms, setForms] = useState<RegistrationForm[]>([]);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formInput, setFormInput] = useState({ title: "", description: "" });
  const [filterStatus, setFilterStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const data = await api<{ forms: RegistrationForm[]; registrations: Registration[] }>("/api/registration");
      setForms(data.forms ?? []); setRegistrations(data.registrations ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "Pendaftaran gagal dimuat."); }
  };
  useEffect(() => { void load(); }, []);
  const visible = registrations.filter((r) => !filterStatus || r.status === filterStatus);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of registrations) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [registrations]);

  const createForm = async () => {
    setBusy(true); setError("");
    try {
      await post("/api/registration", formInput);
      setFormInput({ title: "", description: "" });
      setNotice("Form pendaftaran dibuat. Salin link publiknya untuk dibagikan.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal membuat form."); }
    finally { setBusy(false); }
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setNotice("Link pendaftaran tersalin."); }
    catch { setNotice(text); }
  };
  const setStatus = async (r: Registration, status: string) => {
    await post("/api/registration", { id: r.id, status }, "PUT").catch((e) => setError(String(e)));
    await load();
  };
  const toStudent = async (r: Registration) => {
    if (!window.confirm(`Jadikan ${r.nama} siswa aktif di Data Siswa?`)) return;
    setBusy(true);
    try {
      await post("/api/registration", { action: "to-student", id: r.id });
      setNotice(`${r.nama} masuk Data Siswa dan statusnya Diterima.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menjadikan siswa."); }
    finally { setBusy(false); }
  };
  const waLink = (r: Registration) => {
    const phone = normalizePhone(r.telepon_orang_tua || r.telepon_siswa);
    const text = `Halo Bapak/Ibu${r.nama_orang_tua ? ` ${r.nama_orang_tua}` : ""}, kami dari Star Ed terkait pendaftaran ${r.nama}${r.program ? ` program ${r.program}` : ""}. Kami ingin menjadwalkan wawancara persiapan. Kapan Bapak/Ibu berkenan? Terima kasih.`;
    return phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : "";
  };

  return (
    <section id="pendaftaran" className={sectionClass}>
      <h2 className="flex items-center gap-2 text-lg font-bold"><UserPlus size={19} className="text-teal" /> Pendaftaran Siswa Baru</h2>
      <p className="mt-1 text-sm text-muted">Form publik bertoken untuk calon siswa. Data masuk ke sini; kelola statusnya, jadwalkan wawancara, lalu jadikan siswa.</p>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && <p className="mt-3 break-all text-sm font-semibold text-teal">{notice}</p>}

      <div className="mt-5 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-2">
        <label className="block"><span className={labelClass}>Judul form</span>
          <input className={inputClass} value={formInput.title} onChange={(e) => setFormInput({ ...formInput, title: e.target.value })} placeholder="Pendaftaran Siswa Baru Star Ed 2027" /></label>
        <label className="block"><span className={labelClass}>Deskripsi untuk calon siswa</span>
          <input className={inputClass} value={formInput.description} onChange={(e) => setFormInput({ ...formInput, description: e.target.value })} placeholder="Isi data berikut, admin akan menghubungi via WhatsApp." /></label>
        <div><button type="button" className={btnClass} disabled={busy} onClick={() => void createForm()}><Plus size={14} /> Buat form pendaftaran</button></div>
      </div>

      <div className="mt-4 space-y-3">
        {forms.map((f) => {
          const link = `${window.location.origin}/daftar/${f.token}`;
          return (
            <div key={f.id} className="rounded-2xl border border-teal/25 bg-teal/5 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-sm">{f.title}</b>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${f.active ? "bg-teal/10 text-teal" : "bg-rose-100 text-rose-700"}`}>
                  {f.active ? "Dibuka" : "Ditutup"}
                </span>
              </div>
              <p className="mt-1 break-all text-sm font-semibold">{link}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={btnClass} onClick={() => void copy(link)}><Copy size={13} /> Salin link</button>
                <button type="button" className={ghostClass} onClick={() => void post("/api/registration", { kind: "form", id: f.id, active: !f.active }, "PUT").then(load)}>
                  {f.active ? "Tutup pendaftaran" : "Buka lagi"}
                </button>
                <button type="button" className={ghostClass} onClick={() => void post("/api/registration", { kind: "form", id: f.id, regenerateToken: true }, "PUT").then(load)}>
                  <RefreshCw size={13} /> Ganti link
                </button>
                <button type="button" className={ghostClass} onClick={() => {
                  if (window.confirm(`Hapus form "${f.title}"? Link publiknya ikut mati.`)) {
                    void post("/api/registration", { kind: "form", id: f.id }, "DELETE").then(load);
                  }
                }}><Trash2 size={13} /> Hapus form</button>
              </div>
            </div>
          );
        })}
        {forms.length === 0 && <p className="text-sm text-muted">Belum ada form pendaftaran. Buat satu di atas, lalu bagikan link-nya.</p>}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold">Pendaftar masuk ({registrations.length})</h3>
        <span className="text-xs text-muted">{REG_STATUSES.map((s) => `${s}: ${counts[s] ?? 0}`).join(" · ")}</span>
        <select className="ml-auto rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-teal"
          value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
          <option value="">Semua status</option>
          {REG_STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>
      <div className="mt-3 space-y-3">
        {visible.map((r) => (
          <article key={r.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <b>{r.nama}</b>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${REG_STYLE[r.status] ?? ""}`}>{r.status}</span>
              {r.student_id && <span className="rounded-full bg-teal px-2.5 py-0.5 text-[11px] font-bold text-white">Sudah jadi siswa</span>}
              <span className="text-xs text-muted">{new Date(r.created_at).toLocaleString("id-ID")}</span>
            </div>
            <p className="mt-1 text-sm text-muted">
              {[r.kelas_tujuan && `Kelas tujuan ${r.kelas_tujuan}`, r.program, r.sekolah].filter(Boolean).join(" · ")}
            </p>
            <p className="mt-1 text-sm text-muted">
              {[r.nama_orang_tua && `Orang tua: ${r.nama_orang_tua}`, r.telepon_orang_tua && `WA ortu ${r.telepon_orang_tua}`,
                r.telepon_siswa && `WA siswa ${r.telepon_siswa}`, r.email].filter(Boolean).join(" · ")}
            </p>
            {r.alamat && <p className="mt-1 text-sm text-muted">{r.alamat}</p>}
            {r.catatan && <p className="mt-1 whitespace-pre-wrap text-sm text-muted">Catatan: {r.catatan}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-teal"
                value={r.status} onChange={(e) => void setStatus(r, e.target.value)}>
                {REG_STATUSES.map((s) => <option key={s}>{s}</option>)}
              </select>
              {waLink(r) && (
                <a href={waLink(r)} target="_blank" rel="noreferrer" className={ghostClass}>
                  <MessageCircle size={13} /> WhatsApp / jadwalkan wawancara
                </a>
              )}
              <a href="#jadwal-wawancara" className={ghostClass}>Buka Jadwal Wawancara</a>
              {!r.student_id && (
                <button type="button" className={btnClass} disabled={busy} onClick={() => void toStudent(r)}>
                  <UserPlus size={13} /> Jadikan siswa
                </button>
              )}
              <button type="button" className={ghostClass} onClick={() => {
                if (window.confirm(`Hapus data pendaftar ${r.nama}?`)) {
                  void post("/api/registration", { id: r.id }, "DELETE").then(load);
                }
              }}><Trash2 size={13} /></button>
            </div>
          </article>
        ))}
        {visible.length === 0 && <p className="text-sm text-muted">Belum ada pendaftar pada filter ini.</p>}
      </div>
    </section>
  );
}
