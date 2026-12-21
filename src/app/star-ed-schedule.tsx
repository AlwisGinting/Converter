"use client";

import {
  CalendarRange, ClipboardCheck, Copy, Download, Link2, Pencil, Plus,
  RefreshCw, Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Student } from "./star-ed";
import { DateField, TimePicker } from "./ui-controls";
import {
  DAYS, classConflictIds, classTimeLabel, findClassConflicts,
  sortClassEntries, toMinutes, type ClassEntry,
} from "@/lib/class-schedule";
import { backupMediaQuietly } from "@/lib/drive-media-client";

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:border-teal";
const labelClass = "mb-1 block text-xs font-semibold text-muted";
const btnClass = "inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50";
const ghostClass = "inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm disabled:opacity-50";
const sectionClass = "rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7 scroll-mt-24";

function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

function todayKey(): string {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

function downloadText(text: string, filename: string) {
  backupMediaQuietly(new Blob([text], { type: "text/csv;charset=utf-8" }), filename, "Ekspor Data");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const csvEsc = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;

async function fetchStudents(): Promise<Student[]> {
  const res = await fetch("/api/students", { cache: "no-store" });
  const data = (await res.json()) as { students?: Student[]; error?: string };
  if (!res.ok) throw new Error(data.error || "Data siswa tidak dapat dimuat.");
  return data.students ?? [];
}

/* ---------------- Presensi ---------------- */

interface AttendanceRecord {
  id: string;
  student_id: string | null;
  nama: string; kelas: string; program: string;
  tanggal: string; pertemuan: string; mapel: string;
  status: string; catatan: string;
}

const STATUSES = ["Hadir", "Izin", "Sakit", "Alpa"] as const;
const STATUS_STYLE: Record<string, string> = {
  Hadir: "bg-teal text-white border-teal",
  Izin: "bg-amber-500 text-white border-amber-500",
  Sakit: "bg-sky-500 text-white border-sky-500",
  Alpa: "bg-rose-600 text-white border-rose-600",
};

export function Presensi() {
  const [students, setStudents] = useState<Student[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [kelas, setKelas] = useState("");
  const [program, setProgram] = useState("");
  const [tanggal, setTanggal] = useState(todayKey());
  const [pertemuan, setPertemuan] = useState("");
  const [mapel, setMapel] = useState("");
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rekapKelas, setRekapKelas] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [studentList, res] = await Promise.all([
        fetchStudents(),
        fetch("/api/attendance", { cache: "no-store" }),
      ]);
      const data = (await res.json()) as { records?: AttendanceRecord[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Presensi tidak dapat dimuat.");
      setStudents(studentList);
      setRecords(data.records ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "Presensi tidak dapat dimuat."); }
  };
  useEffect(() => { void load(); }, []);

  const kelasList = useMemo(() => [...new Set(students.map((s) => s.kelas).filter(Boolean))].sort(), [students]);
  const programList = useMemo(() => [...new Set(students.map((s) => s.program).filter(Boolean))].sort(), [students]);

  const roster = useMemo(() => students.filter((s) =>
    s.status === "Aktif"
    && (!kelas || s.kelas === kelas)
    && (!program || s.program === program)), [students, kelas, program]);

  // Isi tanda dari presensi tersimpan untuk sesi yang sama (tanggal+pertemuan).
  useEffect(() => {
    const existing = records.filter((r) => r.tanggal === tanggal && r.pertemuan === pertemuan.trim());
    const nextMarks: Record<string, string> = {};
    const nextNotes: Record<string, string> = {};
    for (const r of existing) {
      if (r.student_id) { nextMarks[r.student_id] = r.status; nextNotes[r.student_id] = r.catatan; }
    }
    setMarks(nextMarks);
    setNotes(nextNotes);
    const savedMapel = existing.find((r) => r.mapel)?.mapel;
    if (savedMapel) setMapel(savedMapel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tanggal, pertemuan, records.length]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { Hadir: 0, Izin: 0, Sakit: 0, Alpa: 0 };
    for (const s of roster) c[marks[s.id] ?? "Hadir"] += 1;
    return c;
  }, [roster, marks]);

  const save = async () => {
    if (roster.length === 0) { setError("Tidak ada siswa aktif untuk kelas/program ini. Isi Data Siswa dulu."); return; }
    if (!tanggal) { setError("Tanggal wajib diisi."); return; }
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tanggal, pertemuan: pertemuan.trim(), mapel: mapel.trim(),
          records: roster.map((s) => ({
            student_id: s.id,
            status: marks[s.id] ?? "Hadir",
            catatan: notes[s.id] ?? "",
          })),
        }),
      });
      const data = (await res.json()) as { saved?: number; error?: string };
      if (!res.ok) throw new Error(data.error || "Presensi gagal disimpan.");
      setNotice(`Presensi ${tanggal}${pertemuan.trim() ? ` (${pertemuan.trim()})` : ""} tersimpan untuk ${data.saved ?? roster.length} siswa.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Presensi gagal disimpan."); }
    finally { setBusy(false); }
  };

  const sessions = useMemo(() => {
    const map = new Map<string, { tanggal: string; pertemuan: string; mapel: string; kelas: string; program: string; total: number; hadir: number }>();
    for (const r of records) {
      const key = `${r.tanggal}|${r.pertemuan}|${r.kelas}|${r.program}`;
      const s = map.get(key) ?? { tanggal: r.tanggal, pertemuan: r.pertemuan, mapel: r.mapel, kelas: r.kelas, program: r.program, total: 0, hadir: 0 };
      s.total += 1;
      if (r.status === "Hadir") s.hadir += 1;
      if (!s.mapel && r.mapel) s.mapel = r.mapel;
      map.set(key, s);
    }
    return [...map.values()].sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  }, [records]);

  const rekapRecords = useMemo(() => records.filter((r) =>
    (!from || r.tanggal >= from) && (!to || r.tanggal <= to)
    && (!rekapKelas || r.kelas === rekapKelas)), [records, from, to, rekapKelas]);

  const rekapSiswa = useMemo(() => {
    const map = new Map<string, { nama: string; kelas: string; program: string; Hadir: number; Izin: number; Sakit: number; Alpa: number; total: number }>();
    for (const r of rekapRecords) {
      const key = r.student_id ?? `${r.nama}|${r.kelas}`;
      const row = map.get(key) ?? { nama: r.nama, kelas: r.kelas, program: r.program, Hadir: 0, Izin: 0, Sakit: 0, Alpa: 0, total: 0 };
      if (r.status in row) (row as unknown as Record<string, number>)[r.status] += 1;
      row.total += 1;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => `${a.kelas} ${a.nama}`.localeCompare(`${b.kelas} ${b.nama}`));
  }, [rekapRecords]);

  const rekapPerKelas = useMemo(() => {
    const map = new Map<string, { kelas: string; Hadir: number; total: number }>();
    for (const r of rekapRecords) {
      const row = map.get(r.kelas || "Tanpa kelas") ?? { kelas: r.kelas || "Tanpa kelas", Hadir: 0, total: 0 };
      row.total += 1;
      if (r.status === "Hadir") row.Hadir += 1;
      map.set(row.kelas, row);
    }
    return [...map.values()].sort((a, b) => a.kelas.localeCompare(b.kelas));
  }, [rekapRecords]);

  const exportRekap = () => {
    const lines = [
      "nama,kelas,program,hadir,izin,sakit,alpa,total,persen_hadir",
      ...rekapSiswa.map((r) => [r.nama, r.kelas, r.program, r.Hadir, r.Izin, r.Sakit, r.Alpa, r.total,
        r.total ? Math.round((r.Hadir / r.total) * 100) : 0].map(csvEsc).join(",")),
    ];
    downloadText(lines.join("\n"), "rekap-presensi-star-ed.csv");
  };

  const exportDetail = () => {
    const lines = [
      "tanggal,pertemuan,mapel,nama,kelas,program,status,catatan",
      ...[...rekapRecords].sort((a, b) => a.tanggal.localeCompare(b.tanggal))
        .map((r) => [r.tanggal, r.pertemuan, r.mapel, r.nama, r.kelas, r.program, r.status, r.catatan].map(csvEsc).join(",")),
    ];
    downloadText(lines.join("\n"), "detail-presensi-star-ed.csv");
  };

  return (
    <section id="presensi" className={sectionClass}>
      <div className="flex items-center gap-3"><ClipboardCheck className="text-teal" size={20} /><h2 className="text-lg font-bold">Presensi — Star Ed</h2></div>
      <p className="mt-1 text-sm text-muted">
        Pilih kelas/program dan tanggal pertemuan, tandai Hadir/Izin/Sakit/Alpa per siswa aktif dari Data Siswa, lalu simpan.
        Presensi tersimpan di Supabase dan hanya bisa diakses akun pemiliknya; sesi yang sama bisa dibuka lagi untuk dikoreksi.
      </p>
      {notice && <p className="mt-3 rounded-xl bg-teal/10 px-3 py-2 text-xs font-semibold text-teal">{notice}</p>}
      {error && <p className="mt-3 text-xs font-semibold text-rose-700">{error}</p>}

      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label><span className={labelClass}>Kelas</span>
          <select className={inputClass} value={kelas} onChange={(e) => setKelas(e.target.value)}>
            <option value="">Semua kelas</option>
            {kelasList.map((k) => <option key={k}>{k}</option>)}
          </select></label>
        <label><span className={labelClass}>Program</span>
          <select className={inputClass} value={program} onChange={(e) => setProgram(e.target.value)}>
            <option value="">Semua program</option>
            {programList.map((k) => <option key={k}>{k}</option>)}
          </select></label>
        <div><span className={labelClass}>Tanggal</span>
          <DateField value={tanggal} onChange={setTanggal} label="Tanggal presensi" /></div>
        <label><span className={labelClass}>Pertemuan</span>
          <input className={inputClass} value={pertemuan} onChange={(e) => setPertemuan(e.target.value)} placeholder="mis. Pertemuan 3" /></label>
        <label><span className={labelClass}>Mapel / materi</span>
          <input className={inputClass} value={mapel} onChange={(e) => setMapel(e.target.value)} placeholder="mis. Matematika" /></label>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-teal">
          {roster.length} siswa aktif · Hadir {counts.Hadir} · Izin {counts.Izin} · Sakit {counts.Sakit} · Alpa {counts.Alpa}
        </span>
        <button type="button" className={ghostClass} disabled={roster.length === 0}
          onClick={() => setMarks(Object.fromEntries(roster.map((s) => [s.id, "Hadir"])))}>
          Tandai semua Hadir</button>
        <button type="button" className={btnClass} disabled={busy || roster.length === 0} onClick={() => void save()}>
          <ClipboardCheck size={14} /> Simpan presensi</button>
      </div>

      <ul className="mt-4 space-y-2">
        {roster.map((s, i) => {
          const current = marks[s.id] ?? "Hadir";
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-100 px-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <b>{i + 1}. {s.nama}</b>
                <span className="text-muted"> · {s.kelas || "-"}{s.program ? ` · ${s.program}` : ""}</span>
              </span>
              <span className="flex gap-1" role="group" aria-label={`Status ${s.nama}`}>
                {STATUSES.map((status) => (
                  <button key={status} type="button" aria-pressed={current === status}
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${current === status ? STATUS_STYLE[status] : "border-slate-200 bg-white text-muted hover:text-ink"}`}
                    onClick={() => setMarks({ ...marks, [s.id]: status })}>
                    {status}
                  </button>
                ))}
              </span>
              <input className="w-40 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-teal"
                value={notes[s.id] ?? ""} placeholder="Catatan (opsional)"
                onChange={(e) => setNotes({ ...notes, [s.id]: e.target.value })} />
            </li>
          );
        })}
        {roster.length === 0 && (
          <li className="text-sm text-muted">
            {students.length === 0
              ? "Belum ada Data Siswa. Isi menu Data Siswa & Kelas dulu, presensi mengambil daftar dari sana."
              : "Tidak ada siswa aktif untuk kelas/program ini."}
          </li>
        )}
      </ul>

      <div className="mt-8 border-t border-slate-100 pt-5">
        <h3 className="text-base font-bold">Rekap kehadiran</h3>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div><span className={labelClass}>Dari tanggal</span>
            <DateField value={from} onChange={setFrom} label="Dari tanggal" /></div>
          <div><span className={labelClass}>Sampai tanggal</span>
            <DateField value={to} onChange={setTo} label="Sampai tanggal" /></div>
          <label><span className={labelClass}>Kelas</span>
            <select className={inputClass} value={rekapKelas} onChange={(e) => setRekapKelas(e.target.value)}>
              <option value="">Semua kelas</option>
              {kelasList.map((k) => <option key={k}>{k}</option>)}
            </select></label>
          <button type="button" className={ghostClass} disabled={rekapSiswa.length === 0} onClick={exportRekap}>
            <Download size={14} /> Ekspor rekap CSV</button>
          <button type="button" className={ghostClass} disabled={rekapRecords.length === 0} onClick={exportDetail}>
            <Download size={14} /> Ekspor detail CSV</button>
        </div>
        {rekapPerKelas.length > 0 && (
          <p className="mt-3 text-xs font-semibold text-muted">
            Per kelas: {rekapPerKelas.map((k) => `${k.kelas} ${k.total ? Math.round((k.Hadir / k.total) * 100) : 0}% hadir (${k.Hadir}/${k.total})`).join(" · ")}
          </p>
        )}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3">Siswa</th><th className="py-2 pr-3">Kelas</th>
                <th className="py-2 pr-3">Hadir</th><th className="py-2 pr-3">Izin</th>
                <th className="py-2 pr-3">Sakit</th><th className="py-2 pr-3">Alpa</th>
                <th className="py-2">% Hadir</th>
              </tr>
            </thead>
            <tbody>
              {rekapSiswa.map((r) => (
                <tr key={`${r.nama}|${r.kelas}`} className="border-b border-slate-100">
                  <td className="py-2.5 pr-3 font-semibold">{r.nama}</td>
                  <td className="py-2.5 pr-3">{r.kelas || "-"}{r.program ? <span className="block text-xs text-muted">{r.program}</span> : null}</td>
                  <td className="py-2.5 pr-3">{r.Hadir}</td>
                  <td className="py-2.5 pr-3">{r.Izin}</td>
                  <td className="py-2.5 pr-3">{r.Sakit}</td>
                  <td className="py-2.5 pr-3">{r.Alpa}</td>
                  <td className="py-2.5 font-bold text-teal">{r.total ? Math.round((r.Hadir / r.total) * 100) : 0}%</td>
                </tr>
              ))}
              {rekapSiswa.length === 0 && (
                <tr><td colSpan={7} className="py-4 text-muted">Belum ada presensi pada periode ini.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {sessions.length > 0 && (
        <div className="mt-8 border-t border-slate-100 pt-5">
          <h3 className="text-base font-bold">Sesi presensi tersimpan</h3>
          <ul className="mt-3 space-y-2">
            {sessions.slice(0, 30).map((s) => (
              <li key={`${s.tanggal}|${s.pertemuan}|${s.kelas}|${s.program}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-100 px-3 py-2.5 text-sm">
                <span>
                  <b>{s.tanggal}</b>
                  <span className="text-muted">
                    {s.pertemuan ? ` · ${s.pertemuan}` : ""}{s.mapel ? ` · ${s.mapel}` : ""}
                    {" · "}{s.kelas || "Semua kelas"}{s.program ? ` · ${s.program}` : ""}
                    {" · "}hadir {s.hadir}/{s.total}
                  </span>
                </span>
                <span className="flex gap-1">
                  <button type="button" className={ghostClass}
                    onClick={() => { setTanggal(s.tanggal); setPertemuan(s.pertemuan); setKelas(s.kelas); setProgram(s.program); setMapel(s.mapel); }}>
                    Buka / koreksi</button>
                  <button type="button" aria-label="Hapus sesi presensi" className="rounded-lg p-2 text-muted hover:text-rose-700"
                    onClick={async () => {
                      if (!window.confirm(`Hapus presensi ${s.tanggal}${s.pertemuan ? ` (${s.pertemuan})` : ""} kelas ${s.kelas || "-"}?`)) return;
                      await fetch("/api/attendance", {
                        method: "DELETE", headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ tanggal: s.tanggal, pertemuan: s.pertemuan, kelas: s.kelas, program: s.program }),
                      });
                      await load();
                    }}>
                    <Trash2 size={15} /></button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/* ---------------- Jadwal Kelas & Pengajar ---------------- */

interface ClassBoard {
  id: string; token: string; title: string;
  entries: ClassEntry[];
  updated_at: string;
}

const emptyEntry = {
  hari: "Senin", kelas: "", program: "", mapel: "", pengajar: "",
  ruangan: "", jamMulai: "15:30", jamSelesai: "17:00", catatan: "",
};

export function JadwalKelas() {
  const [boards, setBoards] = useState<ClassBoard[]>([]);
  const [activeId, setActiveId] = useState("");
  const [title, setTitle] = useState("Jadwal Kelas Star Ed");
  const [form, setForm] = useState(emptyEntry);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dayFilter, setDayFilter] = useState("");
  const [studentOptions, setStudentOptions] = useState<Student[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = boards.find((b) => b.id === activeId) ?? boards[0];
  const publicLink = active && typeof window !== "undefined" ? `${window.location.origin}/jadwal-kelas/${active.token}` : "";
  const conflicts = useMemo(() => (active ? findClassConflicts(active.entries) : []), [active]);
  const conflictIds = useMemo(() => (active ? classConflictIds(active.entries) : new Set<string>()), [active]);
  const kelasOptions = useMemo(() => [...new Set(studentOptions.map((s) => s.kelas).filter(Boolean))].sort(), [studentOptions]);
  const programOptions = useMemo(() => [...new Set(studentOptions.map((s) => s.program).filter(Boolean))].sort(), [studentOptions]);

  const load = async () => {
    try {
      const res = await fetch("/api/class-schedule", { cache: "no-store" });
      const data = (await res.json()) as { boards?: ClassBoard[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Jadwal kelas tidak dapat dimuat.");
      setBoards(data.boards ?? []);
      if (data.boards?.[0]) { setActiveId(data.boards[0].id); setTitle(data.boards[0].title); }
    } catch (e) { setError(e instanceof Error ? e.message : "Jadwal kelas tidak dapat dimuat."); }
  };
  useEffect(() => {
    void load();
    fetchStudents().then(setStudentOptions).catch(() => { /* pilihan kelas opsional */ });
  }, []);

  const createBoard = async () => {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/class-schedule", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, entries: [] }),
      });
      const data = (await res.json()) as { board?: ClassBoard; error?: string };
      if (!res.ok || !data.board) throw new Error(data.error || "Papan jadwal kelas gagal dibuat.");
      setBoards([data.board, ...boards]); setActiveId(data.board.id);
      setNotice("Papan jadwal kelas dibuat. Salin link publiknya untuk dibagikan ke siswa/orang tua.");
    } catch (e) { setError(e instanceof Error ? e.message : "Papan jadwal kelas gagal dibuat."); }
    finally { setBusy(false); }
  };

  const saveBoard = async (entries: ClassEntry[], extra: Record<string, unknown> = {}) => {
    if (!active) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/class-schedule", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: active.id, title, entries, ...extra }),
      });
      const data = (await res.json()) as { board?: ClassBoard; error?: string };
      if (!res.ok || !data.board) throw new Error(data.error || "Jadwal kelas gagal disimpan.");
      setBoards(boards.map((b) => (b.id === data.board!.id ? data.board! : b)));
      setNotice(extra.regenerateToken ? "Link publik diganti. Link lama tidak berlaku lagi." : "Jadwal kelas tersimpan dan link publik langsung terupdate.");
    } catch (e) { setError(e instanceof Error ? e.message : "Jadwal kelas gagal disimpan."); }
    finally { setBusy(false); }
  };

  const draft: ClassEntry = { id: editingId ?? "__draft__", ...form };
  const draftConflicts = active && form.jamMulai
    ? findClassConflicts([...active.entries.filter((e) => e.id !== editingId), draft])
      .filter((c) => c.a.id === draft.id || c.b.id === draft.id)
    : [];

  const saveEntry = () => {
    if (!active) { setError("Buat papan jadwal kelas dulu."); return; }
    if (!form.kelas.trim() && !form.mapel.trim()) { setError("Kelas atau mapel wajib diisi."); return; }
    if (!form.jamMulai) { setError("Jam mulai wajib diisi."); return; }
    const mulai = toMinutes(form.jamMulai);
    const selesai = form.jamSelesai ? toMinutes(form.jamSelesai) : null;
    if (selesai !== null && mulai !== null && selesai <= mulai) {
      setError("Jam selesai harus setelah jam mulai."); return;
    }
    if (draftConflicts.length > 0) {
      const detail = draftConflicts.map((c) => {
        const other = c.a.id === draft.id ? c.b : c.a;
        return `${other.hari} ${classTimeLabel(other)} ${other.kelas} ${other.mapel} (${c.reason})`;
      }).join("; ");
      if (!window.confirm(`Jadwal ini bentrok dengan: ${detail}. Tetap simpan?`)) return;
    }
    const entry: ClassEntry = { ...draft, id: editingId ?? uid() };
    const entries = editingId
      ? active.entries.map((e) => (e.id === editingId ? entry : e))
      : [...active.entries, entry];
    setForm({ ...form, mapel: "", catatan: "" });
    setEditingId(null);
    void saveBoard(entries);
  };

  const sorted = useMemo(() => (active ? sortClassEntries(active.entries) : []), [active]);
  const field = (key: keyof typeof emptyEntry, label: string, props: Record<string, string> = {}) => (
    <label key={key}><span className={labelClass}>{label}</span>
      <input className={inputClass} value={form[key]} {...props}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>
  );

  return (
    <section id="jadwal-kelas" className={sectionClass}>
      <div className="flex items-center gap-3"><CalendarRange className="text-teal" size={20} /><h2 className="text-lg font-bold">Jadwal Kelas &amp; Pengajar — Star Ed</h2></div>
      <p className="mt-1 text-sm text-muted">
        Jadwal les mingguan per kelas, program, mapel, pengajar, dan ruangan dengan rentang jam. Bentrok pengajar/ruangan/kelas
        pada hari dan jam yang sama ditandai otomatis. Link publiknya bisa dibagikan ke siswa/orang tua sebagai viewer read-only tanpa login,
        dan jadwal ini juga tampil di kalender dashboard.
      </p>
      {notice && <p className="mt-3 rounded-xl bg-teal/10 px-3 py-2 text-xs font-semibold text-teal">{notice}</p>}
      {error && <p className="mt-3 text-xs font-semibold text-rose-700">{error}</p>}

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <label className="min-w-56 flex-1"><span className={labelClass}>Judul papan jadwal</span>
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        {boards.length > 0 && (
          <label><span className={labelClass}>Papan aktif</span>
            <select className={inputClass} value={active?.id ?? ""}
              onChange={(e) => {
                const board = boards.find((b) => b.id === e.target.value);
                setActiveId(e.target.value);
                if (board) setTitle(board.title);
              }}>
              {boards.map((b) => <option key={b.id} value={b.id}>{b.title} ({b.entries.length} sesi)</option>)}
            </select></label>
        )}
        <button type="button" className={btnClass} disabled={busy} onClick={() => void createBoard()}>
          <Plus size={14} /> Buat papan baru</button>
        {active && (
          <>
            <button type="button" className={ghostClass} disabled={busy}
              onClick={() => { void navigator.clipboard?.writeText(publicLink); setNotice("Link publik jadwal kelas disalin."); }}>
              <Copy size={14} /> Salin link publik</button>
            <a className={ghostClass} href={publicLink} target="_blank" rel="noreferrer">
              <Link2 size={14} /> Buka link</a>
            <button type="button" className={ghostClass} disabled={busy}
              onClick={() => { if (window.confirm("Ganti link publik? Link lama tidak akan bisa dibuka lagi.")) void saveBoard(active.entries, { regenerateToken: true }); }}>
              <RefreshCw size={14} /> Ganti link</button>
            <button type="button" className={ghostClass} disabled={busy}
              onClick={async () => {
                if (!window.confirm(`Hapus papan "${active.title}" beserta link publiknya?`)) return;
                await fetch("/api/class-schedule", {
                  method: "DELETE", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ id: active.id }),
                });
                setBoards(boards.filter((b) => b.id !== active.id));
                setActiveId("");
              }}>
              <Trash2 size={14} /> Hapus papan</button>
          </>
        )}
      </div>
      {active && <p className="mt-2 break-all text-xs text-muted">Link publik: {publicLink}</p>}

      {conflicts.length > 0 && (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          ⚠ {conflicts.length} bentrok jadwal: {conflicts.map((c) =>
            `${c.a.hari} ${classTimeLabel(c.a)} ${c.a.kelas} ${c.a.mapel} × ${c.b.kelas} ${c.b.mapel} (${c.reason})`).join("; ")}
        </p>
      )}

      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label><span className={labelClass}>Hari</span>
          <select className={inputClass} value={form.hari} onChange={(e) => setForm({ ...form, hari: e.target.value })}>
            {DAYS.map((d) => <option key={d}>{d}</option>)}
          </select></label>
        <label><span className={labelClass}>Kelas</span>
          <input className={inputClass} value={form.kelas} list="kelas-options" placeholder="mis. 9A"
            onChange={(e) => setForm({ ...form, kelas: e.target.value })} />
          <datalist id="kelas-options">{kelasOptions.map((k) => <option key={k} value={k} />)}</datalist></label>
        <label><span className={labelClass}>Program</span>
          <input className={inputClass} value={form.program} list="program-options" placeholder="mis. Reguler"
            onChange={(e) => setForm({ ...form, program: e.target.value })} />
          <datalist id="program-options">{programOptions.map((k) => <option key={k} value={k} />)}</datalist></label>
        {field("mapel", "Mapel", { placeholder: "mis. Matematika" })}
        {field("pengajar", "Pengajar", { placeholder: "Nama pengajar" })}
        {field("ruangan", "Ruangan / link", { placeholder: "mis. Ruang 2" })}
        <div><span className={labelClass}>Jam mulai</span>
          <TimePicker label="Jam mulai kelas" value={form.jamMulai} onChange={(v) => setForm({ ...form, jamMulai: v })} /></div>
        <div><span className={labelClass}>Jam selesai</span>
          <TimePicker label="Jam selesai kelas" value={form.jamSelesai} onChange={(v) => setForm({ ...form, jamSelesai: v })} /></div>
        {field("catatan", "Catatan")}
      </div>
      {draftConflicts.length > 0 && (
        <p className="mt-2 text-xs font-semibold text-amber-700">
          ⚠ Sesi ini bentrok: {draftConflicts.map((c) => c.reason).join("; ")}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnClass} disabled={busy || !active} onClick={saveEntry}>
          <Plus size={14} /> {editingId ? "Simpan perubahan sesi" : "Tambah sesi"}</button>
        {editingId && (
          <button type="button" className={ghostClass} onClick={() => { setEditingId(null); setForm(emptyEntry); }}>Batal edit</button>
        )}
        <label className="ml-auto flex items-center gap-2 text-xs font-semibold">
          Tampil per hari:
          <select className={inputClass} value={dayFilter} onChange={(e) => setDayFilter(e.target.value)}>
            <option value="">Semua hari (mingguan)</option>
            {DAYS.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
      </div>

      {!active && (
        <p className="mt-4 text-sm text-muted">Belum ada papan jadwal kelas. Isi judul lalu klik Buat papan baru.</p>
      )}

      {active && (
        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {DAYS.filter((hari) => !dayFilter || hari === dayFilter).map((hari) => {
            const list = sorted.filter((e) => e.hari === hari);
            return (
              <div key={hari} className="rounded-2xl border border-slate-100 p-3">
                <p className="flex items-center justify-between text-sm font-bold">
                  {hari}
                  <span className="rounded-full bg-teal/10 px-2 py-0.5 text-[11px] font-bold text-teal">{list.length} sesi</span>
                </p>
                <ul className="mt-2 space-y-2">
                  {list.map((e) => (
                    <li key={e.id} className={`rounded-xl px-3 py-2 text-sm ${conflictIds.has(e.id) ? "bg-amber-50" : "bg-slate-50"}`}>
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0">
                          <span className="mr-2 rounded-full bg-teal/10 px-2 py-0.5 text-xs font-bold text-teal">{classTimeLabel(e)}</span>
                          <b>{e.kelas}{e.mapel ? ` · ${e.mapel}` : ""}</b>
                          <span className="block text-xs text-muted">
                            {[e.program, e.pengajar, e.ruangan, e.catatan].filter(Boolean).join(" · ")}
                          </span>
                          {conflictIds.has(e.id) && <span className="text-xs font-bold text-amber-700">⚠ bentrok</span>}
                        </span>
                        <span className="flex shrink-0">
                          <button type="button" aria-label="Edit sesi" className="rounded-lg p-1.5 text-muted hover:text-teal"
                            onClick={() => {
                              setEditingId(e.id);
                              setForm({ hari: e.hari, kelas: e.kelas, program: e.program, mapel: e.mapel, pengajar: e.pengajar, ruangan: e.ruangan, jamMulai: e.jamMulai, jamSelesai: e.jamSelesai, catatan: e.catatan });
                            }}>
                            <Pencil size={14} /></button>
                          <button type="button" aria-label="Hapus sesi" className="rounded-lg p-1.5 text-muted hover:text-rose-700"
                            onClick={() => void saveBoard(active.entries.filter((x) => x.id !== e.id))}>
                            <Trash2 size={14} /></button>
                        </span>
                      </span>
                    </li>
                  ))}
                  {list.length === 0 && <li className="text-xs text-muted">Tidak ada sesi.</li>}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
