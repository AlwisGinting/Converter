"use client";

import {
  BarChart3, BookOpenCheck, ClipboardList, Database, Download, FilePlus2,
  AlertTriangle, Bell, CalendarClock, CalendarPlus, Printer, ClipboardCopy, ChevronLeft, ChevronRight, Copy, GraduationCap, Layers, Mail, MessageCircle, Pencil, Plus, Search, Shuffle, Trash2, X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ConversionHistory, PreviewDocumentResult } from "@/lib/types";
import type { ExamTemplateConfig } from "@/lib/template-config";
import StarEd from "./star-ed";
import { JadwalKelas, Presensi } from "./star-ed-schedule";
import { MateriTugas, PembayaranSpp, PendaftaranSiswa, TryOutHasil } from "./star-ed-more";
import { classTimeLabel, dayNameOf, sortClassEntries, type ClassEntry } from "@/lib/class-schedule";
import { loadSynced, saveSynced, saveSyncedNow } from "@/lib/sync-client";
import { backupMediaQuietly } from "@/lib/drive-media-client";
import { canAccessMenu, type UserRole } from "@/lib/auth";
import {
  addMinutes, conflictEntryIds, dateLabel, findConflicts, groupByDay,
  sortEntries, startTime, timeRangeLabel, toMinutes, type InterviewEntryLike,
} from "@/lib/interview-schedule";
import {
  buildInviteWhatsApp, DEFAULT_INVITE_WHATSAPP_TEMPLATE, inviteMailto, inviteWhatsAppUrl,
  isHttpUrl, isValidEmail, meetingLinkOf, normalizeWhatsAppNumber,
} from "@/lib/interview-invite";
import { DateField, TimePicker } from "./ui-controls";
import { formatTanggal } from "@/lib/format-date";
import { printReport } from "@/lib/print-report";
import type { Student } from "./star-ed";
import Catatan, { NotesSummary } from "./notes";

export interface BankQuestion {
  id: string;
  type: "pg" | "esai";
  mapel: string;
  topik: string;
  kesulitan: "Mudah" | "Sedang" | "Sulit";
  pertanyaan: string;
  opsi: string[];
  kunci: string;
  createdAt: string;
}

const BANK_KEY = "nusadoc-bank-soal";
const GRADE_KEY = "nusadoc-koreksi-nilai";
const LAST_KEY = "nusadoc-kunci-paket-terakhir";
const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:border-teal";
const labelClass = "mb-1 block text-xs font-semibold text-muted";
const btnClass = "inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50";
const ghostClass = "inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm disabled:opacity-50";
const sectionClass = "rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7 scroll-mt-24";

function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

export function useQuestionBank() {
  const [bank, setBank] = useState<BankQuestion[]>([]);
  useEffect(() => {
    let local: BankQuestion[] | null = null;
    try {
      const raw = localStorage.getItem(BANK_KEY);
      if (raw) { local = JSON.parse(raw) as BankQuestion[]; setBank(local); }
    } catch { /* abaikan */ }
    // Sinkron antar perangkat; data lokal lama dimigrasi bila server kosong.
    void loadSynced<BankQuestion[]>("bank-soal", local).then((synced) => {
      if (Array.isArray(synced)) {
        setBank(synced);
        try { localStorage.setItem(BANK_KEY, JSON.stringify(synced)); } catch { /* abaikan */ }
      }
    });
  }, []);
  const update = (next: BankQuestion[]) => {
    setBank(next);
    try { localStorage.setItem(BANK_KEY, JSON.stringify(next)); } catch { /* abaikan */ }
    saveSynced("bank-soal", next);
  };
  return { bank, setBank: update };
}

function downloadBase64(base64: string, filename: string, mime: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  backupMediaQuietly(new Blob([bytes], { type: mime }), filename, "Laporan");
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface ExamPayload {
  judul_dokumen: string;
  mata_pelajaran: string;
  pilihan_ganda: Array<Record<string, unknown>>;
  essay: Array<Record<string, unknown>>;
  kunci_jawaban?: Array<{ nomor: number; jawaban: string }>;
}

async function renderExam(exam: ExamPayload, template: ExamTemplateConfig, formats: { docx: boolean; pdf: boolean }) {
  const response = await fetch("/api/render-docx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      exam, columns: template.columns, paperSize: template.paperSize,
      outputFormats: formats, saveToGoogleDrive: false, downloadDirect: true,
      title: exam.judul_dokumen, template, sourceFilename: exam.judul_dokumen,
    }),
  });
  const data = (await response.json()) as {
    result?: { docxBase64?: string; pdfBase64?: string; docxFilename?: string; pdfFilename?: string };
    error?: string;
  };
  if (!response.ok || !data.result) throw new Error(data.error || "Dokumen gagal dibuat.");
  if (formats.docx && data.result.docxBase64) {
    downloadBase64(data.result.docxBase64, data.result.docxFilename || `${exam.judul_dokumen}.docx`,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  }
  if (formats.pdf && data.result.pdfBase64) {
    downloadBase64(data.result.pdfBase64, data.result.pdfFilename || `${exam.judul_dokumen}.pdf`, "application/pdf");
  }
}

function pgPayload(q: BankQuestion, nomor: number, opsi: string[]) {
  return {
    nomor, pertanyaan: q.pertanyaan,
    opsi_a: opsi[0] ?? "", opsi_b: opsi[1] ?? "", opsi_c: opsi[2] ?? "",
    opsi_d: opsi[3] ?? "", opsi_e: opsi[4] || undefined,
  };
}

/* ---------------- Dashboard ringkasan ---------------- */


function InterviewCalendar() {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const [entries, setEntries] = useState<Array<InterviewEntryLike & { boardTitle: string }>>([]);
  const [classEntries, setClassEntries] = useState<Array<ClassEntry & { boardTitle: string }>>([]);
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState(todayKey);
  useEffect(() => {
    let alive = true;
    fetch("/api/interview", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { boards?: Array<{ title: string; entries: InterviewEntryLike[] }> } | null) => {
        if (!alive || !data?.boards) return;
        setEntries(data.boards.flatMap((b) => (b.entries ?? []).map((e) => ({ ...e, boardTitle: b.title }))));
      })
      .catch(() => { /* kalender opsional */ });
    fetch("/api/class-schedule", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { boards?: Array<{ title: string; entries: ClassEntry[] }> } | null) => {
        if (!alive || !data?.boards) return;
        setClassEntries(data.boards.flatMap((b) => (b.entries ?? []).map((e) => ({ ...e, boardTitle: b.title }))));
      })
      .catch(() => { /* kalender opsional */ });
    return () => { alive = false; };
  }, []);
  const byDate = useMemo(() => {
    const map = new Map<string, typeof entries>();
    for (const e of sortEntries(entries)) {
      if (!e.tanggal) continue;
      const list = map.get(e.tanggal) ?? [];
      list.push(e);
      map.set(e.tanggal, list);
    }
    return map;
  }, [entries]);
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Senin = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<string | null> = [
    ...Array.from({ length: startOffset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) =>
      `${year}-${String(month + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`),
  ];
  const agenda = byDate.get(selected) ?? [];
  const classAgenda = sortClassEntries(classEntries.filter((e) => e.hari === dayNameOf(selected)));
  const move = (delta: number) => setCursor(new Date(year, month + delta, 1));
  return (
    <div className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold"><CalendarClock className="text-teal" size={17} /> Kalender Jadwal Wawancara & Kelas</p>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Bulan sebelumnya" className="rounded-lg p-1.5 text-muted hover:text-teal" onClick={() => move(-1)}><ChevronLeft size={16} /></button>
          <span className="min-w-36 text-center text-sm font-bold">
            {cursor.toLocaleDateString("id-ID", { month: "long", year: "numeric" })}
          </span>
          <button type="button" aria-label="Bulan berikutnya" className="rounded-lg p-1.5 text-muted hover:text-teal" onClick={() => move(1)}><ChevronRight size={16} /></button>
          <button type="button" className="ml-1 rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold"
            onClick={() => { setCursor(new Date(today.getFullYear(), today.getMonth(), 1)); setSelected(todayKey); }}>Hari ini</button>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-muted">
        {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((d) => <span key={d} className="py-1">{d}</span>)}
        {cells.map((key, i) => key === null ? <span key={`x${i}`} /> : (
          <button key={key} type="button" onClick={() => setSelected(key)}
            className={`relative rounded-xl px-1 py-2 text-sm font-semibold transition ${
              key === selected ? "bg-teal text-white" : key === todayKey ? "bg-teal/10 text-teal" : "hover:bg-slate-50"}`}>
            {Number(key.slice(8))}
            {((byDate.get(key)?.length ?? 0) > 0 || classEntries.some((e) => e.hari === dayNameOf(key))) && (
              <span className={`absolute bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full ${key === selected ? "bg-white" : "bg-teal"}`} />
            )}
          </button>
        ))}
      </div>
      <div className="mt-3 border-t border-slate-100 pt-3">
        <p className="text-xs font-bold">{dateLabel(selected)}</p>
        {agenda.length === 0 && classAgenda.length === 0 ? (
          <p className="mt-1 text-xs text-muted">Tidak ada jadwal wawancara atau kelas pada tanggal ini.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {agenda.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-2 text-xs">
                <span className="rounded-full bg-teal/10 px-2 py-0.5 font-bold text-teal">{timeRangeLabel(e)}</span>
                <b>{e.nama}</b>
                <span className="text-muted">{e.pewawancara} · {e.ruangan} · {e.status} · {e.boardTitle}</span>
              </li>
            ))}
          </ul>
        )}
        {classAgenda.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {classAgenda.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-2 text-xs">
                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">{classTimeLabel(e)}</span>
                <b>{e.kelas}{e.mapel ? ` · ${e.mapel}` : ""}</b>
                <span className="text-muted">{[e.program, e.pengajar, e.ruangan].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
        <span className="mt-2 flex gap-4">
          <a href="#jadwal-wawancara" className="text-xs font-bold text-teal">Kelola jadwal wawancara →</a>
          <a href="#jadwal-kelas" className="text-xs font-bold text-teal">Kelola jadwal kelas →</a>
        </span>
      </div>
    </div>
  );
}

/* ---------------- Pengingat hari ini ---------------- */

interface Reminders {
  today: string; dayName: string; month: string;
  wawancaraHariIni: Array<{ nama: string; jam: string; jamSelesai: string; pewawancara: string; ruangan: string }>;
  wawancaraBesok?: Array<{ nama: string; jam: string; jamSelesai: string; pewawancara: string; ruangan: string }>;
  tomorrow?: string;
  kelasHariIni: Array<{ kelas: string; mapel: string; pengajar: string; ruangan: string; jamMulai: string; jamSelesai: string }>;
  sppBelumLunas: Array<{ nama: string; kelas: string; sisa: number; status: string }>;
  sppTotalSisa: number;
  tugasMendekati: Array<{ title: string; mapel: string; tenggat: string; kelas: string }>;
  pendaftarBaru: Array<{ nama: string; kelas_tujuan: string; program: string }>;
}

const NOTIFY_SEEN_KEY = "stared-notifikasi-terlihat";

function notifyBrowser(title: string, body: string, hash: string) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, { body, tag: `stared-${hash}` });
    n.onclick = () => { window.focus(); window.location.hash = hash; n.close(); };
  } catch { /* notifikasi opsional */ }
}

/** Notifikasi browser: pendaftar baru & wawancara ≤60 menit, sekali per item. */
function checkNotifications(data: Reminders, role: UserRole) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  let seen: string[] = [];
  try { seen = JSON.parse(localStorage.getItem(NOTIFY_SEEN_KEY) || "[]") as string[]; } catch { seen = []; }
  const seenSet = new Set(seen);
  const fresh: string[] = [];
  if (canAccessMenu(role, "pendaftaran")) {
    for (const e of data.pendaftarBaru) {
      const key = `daftar:${data.today}:${e.nama}`;
      if (!seenSet.has(key)) {
        fresh.push(key);
        notifyBrowser("Pendaftar baru — Star Ed",
          `${e.nama}${e.kelas_tujuan ? ` · Kelas ${e.kelas_tujuan}` : ""}${e.program ? ` · ${e.program}` : ""}`,
          "pendaftaran");
      }
    }
  }
  if (canAccessMenu(role, "jadwal-wawancara")) {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    for (const e of data.wawancaraHariIni) {
      const start = toMinutes(e.jam);
      if (start === null) continue;
      const diff = start - nowMin;
      const key = `wawancara:${data.today}:${e.nama}:${e.jam}`;
      if (diff >= 0 && diff <= 60 && !seenSet.has(key)) {
        fresh.push(key);
        notifyBrowser("Wawancara sebentar lagi — Star Ed",
          `${e.jam} · ${e.nama}${e.pewawancara ? ` · ${e.pewawancara}` : ""}${e.ruangan ? ` · ${e.ruangan}` : ""}`,
          "jadwal-wawancara");
      }
    }
  }
  if (canAccessMenu(role, "jadwal-wawancara") && data.wawancaraBesok?.length) {
    const key = `wawancara-h1:${data.tomorrow ?? ""}:${data.wawancaraBesok.map((e) => e.nama).join(",")}`;
    if (!seenSet.has(key)) {
      fresh.push(key);
      notifyBrowser("Pengingat H-1 wawancara — Star Ed",
        `Besok ada ${data.wawancaraBesok.length} wawancara: ${data.wawancaraBesok.slice(0, 4).map((e) => `${e.jam} ${e.nama}`).join(" · ")}`,
        "jadwal-wawancara");
    }
  }
  if (fresh.length) {
    try {
      localStorage.setItem(NOTIFY_SEEN_KEY, JSON.stringify([...seen, ...fresh].slice(-200)));
    } catch { /* abaikan */ }
  }
}

function TodayReminders({ role }: { role: UserRole }) {
  const [data, setData] = useState<Reminders | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>("default");
  useEffect(() => {
    if ("Notification" in window) setNotifPerm(Notification.permission);
    let alive = true;
    const load = () => {
      fetch("/api/reminders", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: Reminders | null) => {
          if (!alive || !d) return;
          setData(d);
          checkNotifications(d, role);
        })
        .catch(() => { /* pengingat opsional */ });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [role]);
  const enableNotifications = async () => {
    if (!("Notification" in window)) return;
    const perm = await Notification.requestPermission();
    setNotifPerm(perm);
    if (perm === "granted" && data) checkNotifications(data, role);
  };
  if (!data) return null;
  const rp = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
  const blocks: Array<{ title: string; href: string; lines: string[] }> = [];
  if (canAccessMenu(role, "jadwal-wawancara") && data.wawancaraHariIni.length)
    blocks.push({ title: `Wawancara hari ini (${data.wawancaraHariIni.length})`, href: "#jadwal-wawancara",
      lines: data.wawancaraHariIni.slice(0, 5).map((e) => `${e.jam}${e.jamSelesai ? `–${e.jamSelesai}` : ""} · ${e.nama}${e.pewawancara ? ` · ${e.pewawancara}` : ""}${e.ruangan ? ` · ${e.ruangan}` : ""}`) });
  if (canAccessMenu(role, "jadwal-wawancara") && data.wawancaraBesok?.length)
    blocks.push({ title: `Wawancara besok / H-1 (${data.wawancaraBesok.length})`, href: "#jadwal-wawancara",
      lines: data.wawancaraBesok.slice(0, 5).map((e) => `${e.jam}${e.jamSelesai ? `–${e.jamSelesai}` : ""} · ${e.nama}${e.pewawancara ? ` · ${e.pewawancara}` : ""}${e.ruangan ? ` · ${e.ruangan}` : ""}`) });
  if (canAccessMenu(role, "jadwal-kelas") && data.kelasHariIni.length)
    blocks.push({ title: `Kelas hari ${data.dayName} (${data.kelasHariIni.length} sesi)`, href: "#jadwal-kelas",
      lines: data.kelasHariIni.slice(0, 5).map((e) => `${e.jamMulai}${e.jamSelesai ? `–${e.jamSelesai}` : ""} · ${e.kelas}${e.mapel ? ` · ${e.mapel}` : ""}${e.pengajar ? ` · ${e.pengajar}` : ""}`) });
  if (canAccessMenu(role, "spp") && data.sppBelumLunas.length)
    blocks.push({ title: `SPP belum lunas bulan ini (${data.sppBelumLunas.length} siswa · sisa ${rp(data.sppTotalSisa)})`, href: "#spp",
      lines: data.sppBelumLunas.slice(0, 5).map((e) => `${e.nama}${e.kelas ? ` · ${e.kelas}` : ""} · sisa ${rp(e.sisa)}`) });
  if (canAccessMenu(role, "materi") && data.tugasMendekati.length)
    blocks.push({ title: `Tugas mendekati tenggat (${data.tugasMendekati.length})`, href: "#materi",
      lines: data.tugasMendekati.slice(0, 5).map((e) => `${e.tenggat} · ${e.title}${e.kelas ? ` · Kelas ${e.kelas}` : ""}`) });
  if (canAccessMenu(role, "pendaftaran") && data.pendaftarBaru.length)
    blocks.push({ title: `Pendaftar baru (${data.pendaftarBaru.length})`, href: "#pendaftaran",
      lines: data.pendaftarBaru.slice(0, 5).map((e) => `${e.nama}${e.kelas_tujuan ? ` · Kelas ${e.kelas_tujuan}` : ""}${e.program ? ` · ${e.program}` : ""}`) });
  return (
    <div className="rounded-3xl border border-amber-200/80 bg-amber-50/60 p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold">Pengingat hari ini · {data.dayName}, {data.today}</p>
        {"Notification" in window && notifPerm !== "granted" && (
          <button type="button" onClick={() => void enableNotifications()}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-rose-600 shadow-sm ring-1 ring-rose-100 transition hover:bg-rose-50 active:scale-95">
            <Bell size={13} /> {notifPerm === "denied" ? "Notifikasi diblokir browser" : "Aktifkan notifikasi pendaftar & wawancara"}
          </button>
        )}
        {notifPerm === "granted" && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-teal">
            <Bell size={13} /> Notifikasi aktif
          </span>
        )}
      </div>
      {blocks.length === 0
        ? <p className="mt-1 text-xs text-muted">Tidak ada jadwal, tunggakan, tenggat, atau pendaftar baru yang perlu perhatian hari ini.</p>
        : <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {blocks.map((b) => (
              <a key={b.title} href={b.href} className="rounded-2xl bg-white p-3 shadow-sm">
                <p className="text-xs font-bold text-teal">{b.title}</p>
                <ul className="mt-1.5 space-y-1 text-xs text-muted">
                  {b.lines.map((line, i) => <li key={i} className="truncate">{line}</li>)}
                </ul>
              </a>
            ))}
          </div>}
    </div>
  );
}

export function DashboardSummary({ histories, bank, pendingCount, isAdmin, role = "admin" }: {
  histories: ConversionHistory[]; bank: BankQuestion[]; pendingCount: number; isAdmin: boolean; role?: UserRole;
}) {
  const totalPg = histories.reduce((s, h) => s + (h.total_pg || 0), 0);
  const totalEsai = histories.reduce((s, h) => s + (h.total_essay || 0), 0);
  const cards = [
    { label: "Dokumen dikonversi", value: histories.length, icon: Layers, href: "#riwayat" },
    { label: "Soal PG terkonversi", value: totalPg, icon: ClipboardList, href: "#converter" },
    { label: "Soal esai terkonversi", value: totalEsai, icon: BookOpenCheck, href: "#converter" },
    { label: "Soal di Bank Soal", value: bank.length, icon: Database, href: "#bank-soal" },
    ...(isAdmin ? [{ label: "Menunggu persetujuan", value: pendingCount, icon: GraduationCap, href: "#admin" }] : []),
  ];
  const shortcuts = ([
    ["Converter Soal", "#converter"], ["Template", "#template"], ["Bank Soal", "#bank-soal"],
    ["Pembayaran SPP", "#spp"], ["Try Out & Hasil", "#tryout"], ["Materi & Tugas", "#materi"], ["Pendaftaran Siswa", "#pendaftaran"],
    ["Generator Dokumen", "#generator"], ["Paket Ujian", "#paket-ujian"],
    ["Laporan & Analitik", "#analitik"], ["Koreksi & Nilai", "#koreksi"], ["Jadwal Wawancara", "#jadwal-wawancara"],
    ["Data Siswa & Kelas", "#data-siswa"], ["Pengumuman & Email", "#pengumuman"],
    ["Presensi", "#presensi"], ["Jadwal Kelas", "#jadwal-kelas"], ["Catatan & Alarm", "#catatan"], ["Tanda Tangan & E-Sign", "#tanda-tangan"],
  ] as const).filter(([, href]) => canAccessMenu(role, href.slice(1)));
  return (
    <section aria-label="Ringkasan dashboard" className="mb-8 space-y-4">
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
        {cards.map((c) => (
          <a key={c.label} href={c.href} className="rounded-3xl border border-slate-200/80 bg-white p-3.5 shadow-card sm:p-4">
            <c.icon className="text-teal" size={20} />
            <p className="mt-2 text-xl font-bold sm:text-2xl">{c.value}</p>
            <p className="text-xs text-muted">{c.label}</p>
          </a>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-muted">Jalan pintas:</span>
        {shortcuts.map(([label, href]) => (
          <a key={href} href={href} className="inline-flex min-h-9 items-center rounded-full border border-white/50 bg-white px-3 py-1.5 text-xs font-semibold text-ink shadow-sm">{label}</a>
        ))}
      </div>
      <TodayReminders role={role} />
      {canAccessMenu(role, "catatan") && <NotesSummary />}
      {(canAccessMenu(role, "jadwal-wawancara") || canAccessMenu(role, "jadwal-kelas")) && <InterviewCalendar />}
      {histories.length > 0 && (
        <div className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-card">
          <p className="text-sm font-bold">Aktivitas terakhir</p>
          <ul className="mt-2 space-y-1 text-xs text-muted">
            {histories.slice(0, 5).map((h) => (
              <li key={h.id} className="flex justify-between gap-3">
                <span className="truncate">{h.document_title}</span>
                <span className="shrink-0">{formatTanggal(h.created_at)} · {h.total_pg} PG · {h.total_essay} esai</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/* ---------------- Bank Soal ---------------- */

const emptyForm = { type: "pg" as "pg" | "esai", mapel: "", topik: "", kesulitan: "Sedang" as BankQuestion["kesulitan"], pertanyaan: "", opsi: ["", "", "", ""], kunci: "A" };

function BankSoal({ bank, setBank, previewResults }: {
  bank: BankQuestion[]; setBank: (b: BankQuestion[]) => void; previewResults: PreviewDocumentResult[];
}) {
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filterMapel, setFilterMapel] = useState("");
  const [filterType, setFilterType] = useState("");
  const [filterKesulitan, setFilterKesulitan] = useState("");
  const [notice, setNotice] = useState("");
  const mapels = useMemo(() => [...new Set(bank.map((q) => q.mapel).filter(Boolean))], [bank]);
  const filtered = bank.filter((q) =>
    (!query || `${q.pertanyaan} ${q.topik} ${q.mapel}`.toLowerCase().includes(query.toLowerCase())) &&
    (!filterMapel || q.mapel === filterMapel) &&
    (!filterType || q.type === filterType) &&
    (!filterKesulitan || q.kesulitan === filterKesulitan));

  const save = () => {
    if (!form.pertanyaan.trim()) { setNotice("Pertanyaan wajib diisi."); return; }
    const item: BankQuestion = {
      id: editingId ?? uid(), type: form.type, mapel: form.mapel.trim() || "Umum",
      topik: form.topik.trim(), kesulitan: form.kesulitan, pertanyaan: form.pertanyaan.trim(),
      opsi: form.type === "pg" ? form.opsi.map((o) => o.trim()) : [],
      kunci: form.kunci.trim().toUpperCase(), createdAt: new Date().toISOString(),
    };
    setBank(editingId ? bank.map((q) => (q.id === editingId ? { ...item, createdAt: q.createdAt } : q)) : [item, ...bank]);
    setForm(emptyForm); setEditingId(null); setNotice(editingId ? "Soal diperbarui." : "Soal ditambahkan ke Bank Soal.");
  };

  const importPreview = () => {
    const imported: BankQuestion[] = [];
    for (const result of previewResults) {
      if (!result.exam) continue;
      const mapel = result.exam.mata_pelajaran || "Umum";
      const keyMap = new Map((result.exam.kunci_jawaban ?? []).map((k) => [k.nomor, k.jawaban]));
      for (const q of result.exam.pilihan_ganda) {
        imported.push({
          id: uid(), type: "pg", mapel, topik: result.exam.judul_dokumen, kesulitan: "Sedang",
          pertanyaan: q.pertanyaan,
          opsi: [q.opsi_a, q.opsi_b, q.opsi_c, q.opsi_d, q.opsi_e ?? ""].filter((o, i) => i < 4 || o),
          kunci: (keyMap.get(q.nomor) ?? "").toUpperCase(), createdAt: new Date().toISOString(),
        });
      }
      for (const q of result.exam.essay) {
        imported.push({
          id: uid(), type: "esai", mapel, topik: result.exam.judul_dokumen, kesulitan: "Sedang",
          pertanyaan: q.pertanyaan, opsi: [], kunci: keyMap.get(q.nomor) ?? "",
          createdAt: new Date().toISOString(),
        });
      }
    }
    if (imported.length === 0) { setNotice("Belum ada hasil pratinjau konversi untuk diimpor. Konversi file dulu lewat menu Converter Soal."); return; }
    setBank([...imported, ...bank]);
    setNotice(`${imported.length} soal diimpor dari hasil konversi ke Bank Soal.`);
  };

  return (
    <section id="bank-soal" className={sectionClass}>
      <div className="flex items-center gap-3"><Database className="text-teal" size={20} /><h2 className="text-lg font-bold">Bank Soal</h2></div>
      <p className="mt-1 text-sm text-muted">Simpan soal per mapel, topik, dan tingkat kesulitan. Tersinkron antar perangkat; soal dari hasil konversi bisa diimpor langsung.</p>
      {notice && <p className="mt-3 rounded-xl bg-teal/10 px-3 py-2 text-xs font-semibold text-teal">{notice}</p>}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label><span className={labelClass}>Tipe</span>
          <select className={inputClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "pg" | "esai" })}>
            <option value="pg">Pilihan Ganda</option><option value="esai">Esai</option>
          </select></label>
        <label><span className={labelClass}>Mata pelajaran</span>
          <input className={inputClass} value={form.mapel} onChange={(e) => setForm({ ...form, mapel: e.target.value })} placeholder="Matematika" /></label>
        <label><span className={labelClass}>Topik</span>
          <input className={inputClass} value={form.topik} onChange={(e) => setForm({ ...form, topik: e.target.value })} placeholder="Aljabar" /></label>
        <label><span className={labelClass}>Kesulitan</span>
          <select className={inputClass} value={form.kesulitan} onChange={(e) => setForm({ ...form, kesulitan: e.target.value as BankQuestion["kesulitan"] })}>
            <option>Mudah</option><option>Sedang</option><option>Sulit</option>
          </select></label>
      </div>
      <label className="mt-3 block"><span className={labelClass}>Pertanyaan</span>
        <textarea className={`${inputClass} min-h-20`} value={form.pertanyaan} onChange={(e) => setForm({ ...form, pertanyaan: e.target.value })} /></label>
      {form.type === "pg" && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {form.opsi.map((opsi, i) => (
            <label key={i}><span className={labelClass}>Opsi {"ABCD"[i]}</span>
              <input className={inputClass} value={opsi} onChange={(e) => {
                const next = [...form.opsi]; next[i] = e.target.value; setForm({ ...form, opsi: next });
              }} /></label>
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="w-40"><span className={labelClass}>{form.type === "pg" ? "Kunci (A-D)" : "Kunci / pedoman"}</span>
          <input className={inputClass} value={form.kunci} onChange={(e) => setForm({ ...form, kunci: e.target.value })} /></label>
        <button type="button" className={btnClass} onClick={save}><Plus size={14} /> {editingId ? "Simpan perubahan" : "Tambah soal"}</button>
        {editingId && <button type="button" className={ghostClass} onClick={() => { setForm(emptyForm); setEditingId(null); }}><X size={14} /> Batal edit</button>}
        <button type="button" className={ghostClass} onClick={importPreview}><Download size={14} /> Impor dari hasil konversi</button>
      </div>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="relative"><Search className="absolute left-3 top-2.5 text-muted" size={15} />
          <input className={`${inputClass} pl-9`} placeholder="Cari soal…" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <select className={inputClass} value={filterMapel} onChange={(e) => setFilterMapel(e.target.value)}>
          <option value="">Semua mapel</option>{mapels.map((m) => <option key={m}>{m}</option>)}
        </select>
        <select className={inputClass} value={filterType} onChange={(e) => setFilterType(e.target.value)}>
          <option value="">Semua tipe</option><option value="pg">Pilihan Ganda</option><option value="esai">Esai</option>
        </select>
        <select className={inputClass} value={filterKesulitan} onChange={(e) => setFilterKesulitan(e.target.value)}>
          <option value="">Semua kesulitan</option><option>Mudah</option><option>Sedang</option><option>Sulit</option>
        </select>
      </div>
      <p className="mt-3 text-xs text-muted">{filtered.length} dari {bank.length} soal</p>
      <ul className="mt-2 space-y-2">
        {filtered.slice(0, 50).map((q) => (
          <li key={q.id} className="rounded-2xl border border-slate-100 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-teal">{q.mapel}{q.topik ? ` · ${q.topik}` : ""} · {q.type === "pg" ? "PG" : "Esai"} · {q.kesulitan}{q.kunci ? ` · Kunci ${q.kunci}` : ""}</p>
                <p className="mt-1 text-sm">{q.pertanyaan}</p>
                {q.type === "pg" && <p className="mt-1 text-xs text-muted">{q.opsi.map((o, i) => `${"ABCDE"[i]}. ${o}`).join("   ")}</p>}
              </div>
              <div className="flex shrink-0 gap-1">
                <button type="button" aria-label="Edit soal" className="rounded-lg p-2 text-muted hover:text-teal"
                  onClick={() => { setEditingId(q.id); setForm({ type: q.type, mapel: q.mapel, topik: q.topik, kesulitan: q.kesulitan, pertanyaan: q.pertanyaan, opsi: [...q.opsi, "", "", "", ""].slice(0, 4), kunci: q.kunci || "A" }); }}>
                  <Pencil size={15} /></button>
                <button type="button" aria-label="Hapus soal" className="rounded-lg p-2 text-muted hover:text-rose-700"
                  onClick={() => setBank(bank.filter((x) => x.id !== q.id))}><Trash2 size={15} /></button>
              </div>
            </div>
          </li>
        ))}
        {filtered.length === 0 && <li className="rounded-2xl border border-dashed border-slate-300 p-4 text-sm text-muted">Belum ada soal. Tambahkan manual atau impor dari hasil konversi.</li>}
      </ul>
    </section>
  );
}

/* ---------------- Generator Dokumen ---------------- */

const docTypes = {
  lpj: { label: "LPJ Kegiatan", fields: [["kegiatan", "Nama kegiatan"], ["waktu", "Waktu pelaksanaan"], ["tempat", "Tempat"], ["peserta", "Jumlah peserta"], ["anggaran", "Realisasi anggaran"], ["penanggung", "Penanggung jawab"]] },
  surat: { label: "Surat Resmi", fields: [["nomor", "Nomor surat"], ["tujuan", "Ditujukan kepada"], ["perihal", "Perihal"], ["isi", "Isi surat"], ["penanda", "Nama penanda tangan"], ["jabatan", "Jabatan"]] },
  rpp: { label: "RPP / Modul Ajar", fields: [["mapel", "Mata pelajaran"], ["kelas", "Kelas / fase"], ["materi", "Materi pokok"], ["tujuan", "Tujuan pembelajaran"], ["kegiatan", "Langkah kegiatan"], ["asesmen", "Asesmen"]] },
  hadir: { label: "Daftar Hadir", fields: [["acara", "Nama acara"], ["waktu", "Hari / tanggal"], ["tempat", "Tempat"], ["peserta", "Daftar peserta (satu per baris)"]] },
} as const;
type DocType = keyof typeof docTypes;

function GeneratorDokumen({ template }: { template: ExamTemplateConfig }) {
  const [type, setType] = useState<DocType>("lpj");
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const generate = async (formats: { docx: boolean; pdf: boolean }) => {
    setBusy(true); setError(""); setDone("");
    try {
      const def = docTypes[type];
      const lines: string[] = [];
      for (const [key, label] of def.fields) {
        const value = (values[key] ?? "").trim();
        if (!value) continue;
        if (type === "hadir" && key === "peserta") {
          lines.push("Daftar peserta:");
          value.split("\n").filter(Boolean).forEach((name, i) => lines.push(`${i + 1}. ${name.trim()} — Tanda tangan: ............`));
        } else if (key === "isi" || key === "kegiatan" || key === "tujuan") {
          lines.push(`${label}:`, value);
        } else {
          lines.push(`${label}: ${value}`);
        }
      }
      if (lines.length === 0) throw new Error("Isi setidaknya satu kolom dulu.");
      const title = `${def.label}${values.kegiatan || values.acara || values.materi ? ` - ${values.kegiatan || values.acara || values.materi}` : ""}`;
      await renderExam({
        judul_dokumen: title, mata_pelajaran: values.mapel ?? "",
        pilihan_ganda: [],
        essay: lines.map((text, i) => ({ nomor: i + 1, pertanyaan: text })),
      }, template, formats);
      setDone(`Dokumen ${def.label} berhasil dibuat dan diunduh.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Dokumen gagal dibuat.");
    } finally { setBusy(false); }
  };

  return (
    <section id="generator" className={sectionClass}>
      <div className="flex items-center gap-3"><FilePlus2 className="text-teal" size={20} /><h2 className="text-lg font-bold">Generator Dokumen</h2></div>
      <p className="mt-1 text-sm text-muted">Buat LPJ, surat, RPP, atau daftar hadir dari form isian. Hasil memakai template aktif dan bisa diunduh sebagai DOCX/PDF.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {(Object.keys(docTypes) as DocType[]).map((key) => (
          <button key={key} type="button" onClick={() => setType(key)}
            className={type === key ? btnClass : ghostClass}>{docTypes[key].label}</button>
        ))}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {docTypes[type].fields.map(([key, label]) => (
          <label key={key} className={key === "isi" || key === "kegiatan" || key === "peserta" ? "sm:col-span-2" : ""}>
            <span className={labelClass}>{label}</span>
            {key === "isi" || key === "kegiatan" || key === "tujuan" || (type === "hadir" && key === "peserta") ? (
              <textarea className={`${inputClass} min-h-24`} value={values[key] ?? ""}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
            ) : (
              <input className={inputClass} value={values[key] ?? ""}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
            )}
          </label>
        ))}
      </div>
      {error && <p className="mt-3 text-xs font-semibold text-rose-700">{error}</p>}
      {done && <p className="mt-3 text-xs font-semibold text-teal">{done}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={btnClass} disabled={busy} onClick={() => void generate({ docx: true, pdf: true })}>
          <Download size={14} /> {busy ? "Membuat…" : "Unduh DOCX + PDF"}</button>
        <button type="button" className={ghostClass} disabled={busy} onClick={() => void generate({ docx: true, pdf: false })}>DOCX saja</button>
        <button type="button" className={ghostClass} disabled={busy} onClick={() => void generate({ docx: false, pdf: true })}>PDF saja</button>
      </div>
    </section>
  );
}

/* ---------------- Pembuat Paket Ujian ---------------- */

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function PaketUjian({ bank, template }: { bank: BankQuestion[]; template: ExamTemplateConfig }) {
  const [title, setTitle] = useState("Paket Ujian");
  const [mapel, setMapel] = useState("");
  const [countPg, setCountPg] = useState(10);
  const [countEsai, setCountEsai] = useState(5);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const pool = bank.filter((q) => !mapel || q.mapel === mapel);
  const mapels = useMemo(() => [...new Set(bank.map((q) => q.mapel).filter(Boolean))], [bank]);

  const build = async () => {
    setBusy(true); setError(""); setDone("");
    try {
      let pg = pool.filter((q) => q.type === "pg");
      let esai = pool.filter((q) => q.type === "esai");
      if (selected.size > 0) {
        pg = pg.filter((q) => selected.has(q.id));
        esai = esai.filter((q) => selected.has(q.id));
      } else {
        pg = (shuffleQuestions ? shuffle(pg) : pg).slice(0, countPg);
        esai = (shuffleQuestions ? shuffle(esai) : esai).slice(0, countEsai);
      }
      if (pg.length + esai.length === 0) throw new Error("Tidak ada soal terpilih. Isi Bank Soal dulu atau longgarkan filter mapel.");
      if (shuffleQuestions && selected.size > 0) { pg = shuffle(pg); esai = shuffle(esai); }
      const keys: Array<{ nomor: number; jawaban: string }> = [];
      const pgPayloads = pg.map((q, i) => {
        let opsi = q.opsi.filter(Boolean);
        let kunci = q.kunci;
        if (shuffleOptions && opsi.length > 1 && /^[A-E]$/.test(kunci)) {
          const correct = opsi["ABCDE".indexOf(kunci)];
          opsi = shuffle(opsi);
          kunci = "ABCDE"[opsi.indexOf(correct)] ?? kunci;
        }
        keys.push({ nomor: i + 1, jawaban: kunci || "-" });
        return pgPayload(q, i + 1, opsi);
      });
      esai.forEach((q, i) => keys.push({ nomor: pg.length + i + 1, jawaban: q.kunci || "-" }));
      await renderExam({
        judul_dokumen: title.trim() || "Paket Ujian", mata_pelajaran: mapel,
        pilihan_ganda: pgPayloads,
        essay: esai.map((q, i) => ({ nomor: i + 1, pertanyaan: q.pertanyaan })),
      }, template, { docx: true, pdf: true });
      await renderExam({
        judul_dokumen: `Kunci Jawaban - ${title.trim() || "Paket Ujian"}`, mata_pelajaran: mapel,
        pilihan_ganda: [],
        essay: keys.map((k, i) => ({ nomor: i + 1, pertanyaan: `Soal ${k.nomor}: ${k.jawaban}` })),
        kunci_jawaban: keys,
      }, template, { docx: true, pdf: false });
      try { const lastKey = keys.filter((k) => /^[A-E]$/.test(k.jawaban)).map((k) => k.jawaban).join(""); localStorage.setItem(LAST_KEY, lastKey); void saveSyncedNow("kunci-paket", lastKey); } catch { /* abaikan */ }
      setDone(`Paket berisi ${pg.length} PG dan ${esai.length} esai berhasil dibuat, beserta kunci jawaban terpisah. Kunci PG juga tersimpan untuk menu Koreksi & Nilai.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Paket gagal dibuat.");
    } finally { setBusy(false); }
  };

  return (
    <section id="paket-ujian" className={sectionClass}>
      <div className="flex items-center gap-3"><ClipboardList className="text-teal" size={20} /><h2 className="text-lg font-bold">Pembuat Paket Ujian</h2></div>
      <p className="mt-1 text-sm text-muted">Rakit naskah dari Bank Soal. Centang soal tertentu, atau biarkan kosong untuk diambil otomatis sesuai jumlah. Hasil: naskah DOCX+PDF dan kunci jawaban terpisah.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label><span className={labelClass}>Judul paket</span>
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label><span className={labelClass}>Mapel</span>
          <select className={inputClass} value={mapel} onChange={(e) => setMapel(e.target.value)}>
            <option value="">Semua mapel</option>{mapels.map((m) => <option key={m}>{m}</option>)}
          </select></label>
        <label><span className={labelClass}>Jumlah PG (otomatis)</span>
          <input type="number" min={0} className={inputClass} value={countPg} onChange={(e) => setCountPg(Number(e.target.value))} /></label>
        <label><span className={labelClass}>Jumlah esai (otomatis)</span>
          <input type="number" min={0} className={inputClass} value={countEsai} onChange={(e) => setCountEsai(Number(e.target.value))} /></label>
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleQuestions} onChange={(e) => setShuffleQuestions(e.target.checked)} /> Acak urutan soal</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleOptions} onChange={(e) => setShuffleOptions(e.target.checked)} /> Acak opsi jawaban (kunci menyesuaikan)</label>
      </div>
      <p className="mt-3 text-xs text-muted">{pool.length} soal tersedia{selected.size > 0 ? ` · ${selected.size} dicentang manual` : " · mode otomatis"}</p>
      <ul className="mt-2 max-h-64 space-y-1 overflow-auto pr-1">
        {pool.slice(0, 100).map((q) => (
          <li key={q.id}>
            <label className="flex items-start gap-2 rounded-xl border border-slate-100 px-3 py-2 text-sm">
              <input type="checkbox" className="mt-1" checked={selected.has(q.id)} onChange={(e) => {
                const next = new Set(selected);
                if (e.target.checked) next.add(q.id); else next.delete(q.id);
                setSelected(next);
              }} />
              <span><span className="text-xs font-semibold text-teal">{q.type === "pg" ? "PG" : "Esai"} · {q.mapel} · </span>{q.pertanyaan}</span>
            </label>
          </li>
        ))}
        {pool.length === 0 && <li className="text-sm text-muted">Bank Soal masih kosong untuk filter ini.</li>}
      </ul>
      {error && <p className="mt-3 text-xs font-semibold text-rose-700">{error}</p>}
      {done && <p className="mt-3 text-xs font-semibold text-teal">{done}</p>}
      <button type="button" className={`${btnClass} mt-4`} disabled={busy} onClick={() => void build()}>
        <Shuffle size={14} /> {busy ? "Membuat paket…" : "Buat naskah + kunci jawaban"}</button>
    </section>
  );
}

/* ---------------- Laporan & Analitik ---------------- */

function Bars({ title, data }: { title: string; data: Array<[string, number]> }) {
  const max = Math.max(1, ...data.map(([, v]) => v));
  return (
    <div className="rounded-2xl border border-slate-100 p-4">
      <p className="text-sm font-bold">{title}</p>
      <div className="mt-3 space-y-2">
        {data.map(([label, value]) => (
          <div key={label} className="flex items-center gap-2 text-xs">
            <span className="w-28 shrink-0 truncate text-muted">{label}</span>
            <span className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
              <span className="block h-full rounded-full bg-teal" style={{ width: `${(value / max) * 100}%` }} />
            </span>
            <span className="w-8 shrink-0 text-right font-semibold">{value}</span>
          </div>
        ))}
        {data.length === 0 && <p className="text-xs text-muted">Belum ada data.</p>}
      </div>
    </div>
  );
}

function Analitik({ histories, bank }: { histories: ConversionHistory[]; bank: BankQuestion[] }) {
  const byMonth = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of histories) {
      const key = new Date(h.created_at).toLocaleDateString("id-ID", { month: "short", year: "2-digit" });
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return [...map.entries()].slice(-8);
  }, [histories]);
  const countBy = (fn: (q: BankQuestion) => string) => {
    const map = new Map<string, number>();
    for (const q of bank) map.set(fn(q), (map.get(fn(q)) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  };
  const totalPg = histories.reduce((s, h) => s + (h.total_pg || 0), 0);
  const totalEsai = histories.reduce((s, h) => s + (h.total_essay || 0), 0);
  const exportPdf = () => {
    const rows: Array<Array<string | number>> = [
      ["Dokumen dikonversi", histories.length],
      ["Soal PG terkonversi", totalPg],
      ["Soal esai terkonversi", totalEsai],
      ["Soal di Bank Soal", bank.length],
      ...byMonth.map(([k, v]): Array<string | number> => [`Konversi ${k}`, v]),
      ...countBy((q) => q.mapel || "Umum").map(([k, v]): Array<string | number> => [`Bank Soal mapel ${k}`, v]),
      ...countBy((q) => q.kesulitan).map(([k, v]): Array<string | number> => [`Bank Soal kesulitan ${k}`, v]),
    ];
    printReport({
      title: "Laporan & Analitik",
      subtitle: "Ringkasan konversi soal dan Bank Soal Star Ed",
      headers: ["Indikator", "Jumlah"],
      rows,
    });
  };
  return (
    <section id="analitik" className={sectionClass}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><BarChart3 className="text-teal" size={20} /><h2 className="text-lg font-bold">Laporan &amp; Analitik</h2></div>
        <button type="button" className={ghostClass} onClick={exportPdf}>
          <Download size={14} /> Ekspor PDF
        </button>
      </div>
      <p className="mt-1 text-sm text-muted">
        {histories.length} dokumen dikonversi · {totalPg} soal PG · {totalEsai} soal esai · {bank.length} soal di Bank Soal
        ({bank.filter((q) => q.type === "pg").length} PG, {bank.filter((q) => q.type === "esai").length} esai).
      </p>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Bars title="Konversi per bulan" data={byMonth} />
        <Bars title="Bank Soal per mapel" data={countBy((q) => q.mapel || "Umum")} />
        <Bars title="Bank Soal per kesulitan" data={countBy((q) => q.kesulitan)} />
      </div>
    </section>
  );
}

/* ---------------- Koreksi & Nilai ---------------- */

interface GradeRow { id: string; nama: string; jawaban: string }

function Koreksi() {
  const [key, setKey] = useState("");
  const [rows, setRows] = useState<GradeRow[]>([{ id: uid(), nama: "", jawaban: "" }]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let local: { key: string; rows: GradeRow[] } | null = null;
    try {
      const raw = localStorage.getItem(GRADE_KEY);
      if (raw) {
        local = JSON.parse(raw) as { key: string; rows: GradeRow[] };
        setKey(local.key); if (local.rows.length) setRows(local.rows);
      }
    } catch { /* abaikan */ }
    void loadSynced<{ key: string; rows: GradeRow[] }>("koreksi", local).then((synced) => {
      if (synced && typeof synced.key === "string" && Array.isArray(synced.rows)) {
        setKey(synced.key); if (synced.rows.length) setRows(synced.rows);
        try { localStorage.setItem(GRADE_KEY, JSON.stringify(synced)); } catch { /* abaikan */ }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const persist = (nextKey: string, nextRows: GradeRow[]) => {
    try { localStorage.setItem(GRADE_KEY, JSON.stringify({ key: nextKey, rows: nextRows })); } catch { /* abaikan */ }
    saveSynced("koreksi", { key: nextKey, rows: nextRows });
  };
  const clean = (s: string) => s.toUpperCase().replace(/[^A-E]/g, "");
  const keyClean = clean(key);
  const score = (jawaban: string) => {
    const ans = clean(jawaban);
    if (!keyClean) return { benar: 0, nilai: 0 };
    let benar = 0;
    for (let i = 0; i < keyClean.length; i++) if (ans[i] === keyClean[i]) benar++;
    return { benar, nilai: Math.round((benar / keyClean.length) * 100) };
  };
  const scored = rows.filter((r) => r.nama.trim() || r.jawaban.trim());
  const average = scored.length ? Math.round(scored.reduce((s, r) => s + score(r.jawaban).nilai, 0) / scored.length) : 0;

  const exportCsv = () => {
    const lines = ["Nama,Benar,Total,Nilai", ...scored.map((r) => {
      const s = score(r.jawaban);
      return `"${r.nama.replace(/"/g, '""')}",${s.benar},${keyClean.length},${s.nilai}`;
    })];
    backupMediaQuietly(new Blob([lines.join("\n")], { type: "text/csv" }), "rekap-nilai.csv", "Ekspor Data");
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "rekap-nilai.csv"; document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section id="koreksi" className={sectionClass}>
      <div className="flex items-center gap-3"><GraduationCap className="text-teal" size={20} /><h2 className="text-lg font-bold">Koreksi &amp; Nilai</h2></div>
      <p className="mt-1 text-sm text-muted">Masukkan kunci jawaban PG (mis. ABCDE…), lalu jawaban tiap siswa. Skor dan nilai 0–100 dihitung otomatis dan tersinkron antar perangkat.</p>
      {notice && <p className="mt-3 rounded-xl bg-teal/10 px-3 py-2 text-xs font-semibold text-teal">{notice}</p>}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="min-w-64 flex-1"><span className={labelClass}>Kunci jawaban ({keyClean.length} soal)</span>
          <input className={`${inputClass} uppercase tracking-widest`} value={key} placeholder="ABCDEABCDE"
            onChange={(e) => { setKey(e.target.value); persist(e.target.value, rows); }} /></label>
        <button type="button" className={ghostClass} onClick={() => {
          void (async () => {
            let last = "";
            try { last = localStorage.getItem(LAST_KEY) ?? ""; } catch { /* abaikan */ }
            if (!last) last = (await loadSynced<string>("kunci-paket", null)) ?? "";
            if (last) { setKey(last); persist(last, rows); setNotice("Kunci dari paket ujian terakhir dimuat."); }
            else setNotice("Belum ada kunci paket ujian tersimpan. Buat paket dulu di menu Paket Ujian.");
          })();
        }}>Pakai kunci paket terakhir</button>
      </div>
      <div className="mt-4 space-y-2">
        {rows.map((row, i) => {
          const s = score(row.jawaban);
          return (
            <div key={row.id} className="grid items-end gap-2 sm:grid-cols-[1fr_1.4fr_auto_auto]">
              <label><span className={labelClass}>Nama siswa {i + 1}</span>
                <input className={inputClass} value={row.nama} onChange={(e) => {
                  const next = rows.map((r) => (r.id === row.id ? { ...r, nama: e.target.value } : r));
                  setRows(next); persist(key, next);
                }} /></label>
              <label><span className={labelClass}>Jawaban</span>
                <input className={`${inputClass} uppercase tracking-widest`} value={row.jawaban} placeholder="ABCDE…"
                  onChange={(e) => {
                    const next = rows.map((r) => (r.id === row.id ? { ...r, jawaban: e.target.value } : r));
                    setRows(next); persist(key, next);
                  }} /></label>
              <p className="pb-2 text-sm font-bold">{keyClean ? `${s.benar}/${keyClean.length} · Nilai ${s.nilai}` : "-"}</p>
              <button type="button" aria-label="Hapus baris" className="mb-1 rounded-lg p-2 text-muted hover:text-rose-700"
                onClick={() => { const next = rows.filter((r) => r.id !== row.id); setRows(next); persist(key, next); }}>
                <Trash2 size={15} /></button>
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className={ghostClass} onClick={() => setRows([...rows, { id: uid(), nama: "", jawaban: "" }])}>
          <Plus size={14} /> Tambah siswa</button>
        <button type="button" className={btnClass} disabled={!keyClean || scored.length === 0} onClick={exportCsv}>
          <Download size={14} /> Ekspor rekap CSV</button>
        {scored.length > 0 && keyClean && <span className="text-sm text-muted">Rata-rata kelas: <b className="text-ink">{average}</b> dari {scored.length} siswa</span>}
      </div>
    </section>
  );
}


/* ---------------- Penjadwalan Wawancara ---------------- */

interface InterviewBoard {
  id: string; token: string; title: string;
  entries: InterviewEntryLike[];
  default_meeting_link?: string;
  updated_at: string;
}

function JadwalWawancara() {
  const [boards, setBoards] = useState<InterviewBoard[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [title, setTitle] = useState("Jadwal Wawancara Persiapan Ujian");
  const emptyForm = { nama: "", tanggal: "", jamMulai: "", jamSelesai: "", pewawancara: "", ruangan: "", status: "Terjadwal", email: "", linkMeeting: "", kehadiran: "Belum dicatat", hasil: "Belum dinilai", catatanHasil: "", pengingat: "1 hari sebelum", kelas: "", tindakLanjut: "Belum" };
  const [form, setForm] = useState(emptyForm);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [interviewerFilter, setInterviewerFilter] = useState("");
  const [rangeFilter, setRangeFilter] = useState<"semua" | "hari-ini" | "minggu-ini" | "mendatang">("semua");
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [defaultMeeting, setDefaultMeeting] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [waTemplate, setWaTemplate] = useState(DEFAULT_INVITE_WHATSAPP_TEMPLATE);
  const [waEditorOpen, setWaEditorOpen] = useState(false);
  const [waQueue, setWaQueue] = useState<InterviewEntryLike[]>([]);
  const [waOpenedIds, setWaOpenedIds] = useState<Set<string>>(new Set());
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [dayFilter, setDayFilter] = useState("");
  const [followUpOnly, setFollowUpOnly] = useState(false);
  const [students, setStudents] = useState<Student[]>([]);
  const [extraInterviewers, setExtraInterviewers] = useState<string[]>([]);
  const [newInterviewer, setNewInterviewer] = useState("");
  const interviewers = [...new Set([
    ...boards.flatMap((b) => b.entries.map((e) => e.pewawancara).filter(Boolean)),
    ...extraInterviewers,
  ])].sort();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = boards.find((b) => b.id === activeId) ?? boards[0];
  const publicLink = active && typeof window !== "undefined" ? `${window.location.origin}/jadwal/${active.token}` : "";
  const conflicts = useMemo(() => (active ? findConflicts(active.entries) : []), [active]);
  const conflictIds = useMemo(() => (active ? conflictEntryIds(active.entries) : new Set<string>()), [active]);
  const todayKey = (() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; })();
  const weekRange = useMemo(() => {
    const now = new Date(); const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { from: key(monday), to: key(sunday) };
  }, []);
  const needsFollowUp = (e: InterviewEntryLike) =>
    (e.tindakLanjut ?? "Belum") === "Belum" && (
      (e.status === "Selesai" && (!e.hasil || e.hasil === "Belum dinilai"))
      || e.kehadiran === "Tidak hadir"
      || e.status === "Tidak hadir"
      || e.status === "Menunggu konfirmasi"
      || e.hasil === "Perlu latihan lagi"
      || (e.tanggal >= todayKey && e.status !== "Selesai" && e.emailStatus !== "terkirim" && isValidEmail(e.email ?? ""))
    );
  const filteredEntries = useMemo(() => {
    if (!active) return [];
    const q = query.trim().toLowerCase();
    return sortEntries(active.entries.filter((e) =>
      (!followUpOnly || needsFollowUp(e))
      && (!dayFilter || e.tanggal === dayFilter)
      && (!statusFilter || e.status === statusFilter)
      && (!interviewerFilter || e.pewawancara === interviewerFilter)
      && (rangeFilter === "semua"
        || (rangeFilter === "hari-ini" && e.tanggal === todayKey)
        || (rangeFilter === "minggu-ini" && e.tanggal >= weekRange.from && e.tanggal <= weekRange.to)
        || (rangeFilter === "mendatang" && e.tanggal >= todayKey))
      && (!q || [e.nama, e.pewawancara, e.ruangan, e.email ?? "", e.kelas ?? "", e.status].join(" ").toLowerCase().includes(q))));
  }, [active, dayFilter, statusFilter, interviewerFilter, rangeFilter, query, todayKey, weekRange, followUpOnly]);
  const visibleGroups = useMemo(() => groupByDay(filteredEntries), [filteredEntries]);
  const stats = useMemo(() => {
    const list = active?.entries ?? [];
    return {
      total: list.length,
      hariIni: list.filter((e) => e.tanggal === todayKey).length,
      terkonfirmasi: list.filter((e) => e.status === "Terkonfirmasi").length,
      selesai: list.filter((e) => e.status === "Selesai").length,
      belumUndangan: list.filter((e) => e.emailStatus !== "terkirim" && e.status !== "Selesai" && e.status !== "Tidak hadir").length,
      mingguIni: list.filter((e) => e.tanggal >= weekRange.from && e.tanggal <= weekRange.to).length,
      hadir: list.filter((e) => e.kehadiran === "Hadir").length,
      tidakHadir: list.filter((e) => e.kehadiran === "Tidak hadir" || e.status === "Tidak hadir").length,
      lolos: list.filter((e) => e.hasil === "Lolos").length,
      perluLatihan: list.filter((e) => e.hasil === "Perlu latihan lagi").length,
      tindakLanjut: list.filter((e) => needsFollowUp(e)).length,
    };
  }, [active, todayKey, weekRange]);
  const upcomingSoon = useMemo(() => {
    const now = Date.now();
    return sortEntries((active?.entries ?? []).filter((e) => {
      if (e.status === "Selesai" || e.status === "Tidak hadir") return false;
      const when = new Date(`${e.tanggal}T${startTime(e) || "00:00"}:00`).getTime();
      return when >= now - 3600_000 && when <= now + 24 * 3600_000;
    }));
  }, [active]);

  const load = async () => {
    try {
      const res = await fetch("/api/interview", { cache: "no-store" });
      const data = (await res.json()) as { boards?: InterviewBoard[]; emailConfigured?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || "Jadwal tidak dapat dimuat.");
      setBoards(data.boards ?? []);
      setEmailConfigured(Boolean(data.emailConfigured));
      if (data.boards?.[0]) { setActiveId(data.boards[0].id); setTitle(data.boards[0].title); setDefaultMeeting(data.boards[0].default_meeting_link ?? ""); }
    } catch (e) { setError(e instanceof Error ? e.message : "Jadwal tidak dapat dimuat."); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    void fetch("/api/students", { cache: "no-store" }).then((r) => r.json())
      .then((d: { students?: Student[] }) => setStudents((d.students ?? []).filter((x) => x.status === "Aktif")))
      .catch(() => setStudents([]));
    try { setExtraInterviewers(JSON.parse(localStorage.getItem("star-ed-pewawancara") ?? "[]") as string[]); } catch {}
    try {
      const savedWa = localStorage.getItem("star-ed-template-wa-wawancara");
      if (savedWa && savedWa.trim()) setWaTemplate(savedWa);
    } catch {}
  }, []);

  const createBoard = async () => {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/interview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, entries: [] }),
      });
      const data = (await res.json()) as { board?: InterviewBoard; error?: string };
      if (!res.ok || !data.board) throw new Error(data.error || "Papan jadwal gagal dibuat.");
      setBoards([data.board, ...boards]); setActiveId(data.board.id);
      setNotice("Papan jadwal dibuat. Salin link publiknya untuk dibagikan ke siswa.");
    } catch (e) { setError(e instanceof Error ? e.message : "Papan jadwal gagal dibuat."); }
    finally { setBusy(false); }
  };

  const saveBoard = async (entries: InterviewBoard["entries"], extra: Record<string, unknown> = {}) => {
    if (!active) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/interview", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: active.id, title, entries, defaultMeetingLink: defaultMeeting, ...extra }),
      });
      const data = (await res.json()) as { board?: InterviewBoard; error?: string };
      if (!res.ok || !data.board) throw new Error(data.error || "Jadwal gagal disimpan.");
      setBoards(boards.map((b) => (b.id === data.board!.id ? data.board! : b)));
      setNotice(extra.regenerateToken ? "Link publik diganti. Link lama tidak berlaku lagi." : "Jadwal tersimpan dan link publik langsung terupdate.");
    } catch (e) { setError(e instanceof Error ? e.message : "Jadwal gagal disimpan."); }
    finally { setBusy(false); }
  };

  const draftEntry: InterviewEntryLike = {
    id: editingEntryId ?? "__draft__", nama: form.nama, tanggal: form.tanggal,
    jam: form.jamMulai, jamMulai: form.jamMulai, jamSelesai: form.jamSelesai,
    pewawancara: form.pewawancara, ruangan: form.ruangan, status: form.status,
    email: form.email.trim(), linkMeeting: form.linkMeeting.trim(),
    kehadiran: form.kehadiran, hasil: form.hasil, catatanHasil: form.catatanHasil.trim(),
    pengingat: form.pengingat, kelas: form.kelas, tindakLanjut: form.tindakLanjut,
  };
  const draftConflicts = active && form.nama.trim() && form.tanggal && form.jamMulai
    ? findConflicts([...active.entries.filter((e) => e.id !== editingEntryId), draftEntry])
      .filter((c) => c.a.id === draftEntry.id || c.b.id === draftEntry.id)
    : [];

  const saveEntry = () => {
    if (!active) { setError("Buat papan jadwal dulu."); return; }
    if (!form.nama.trim()) { setError("Pilih siswa dari Data Siswa & Kelas dulu."); return; }
    const previousEntry = editingEntryId ? active.entries.find((e) => e.id === editingEntryId) : undefined;
    if (students.length > 0 && !students.some((x) => x.nama === form.nama) && previousEntry?.nama !== form.nama) {
      setError("Siswa harus terdaftar dulu di Data Siswa & Kelas (status Aktif)."); return;
    }
    if (!form.tanggal) { setError("Tanggal wajib diisi."); return; }
    if (!form.jamMulai) { setError("Jam mulai wajib diisi."); return; }
    if (form.email.trim() && !isValidEmail(form.email)) { setError("Format email siswa/orang tua tidak valid."); return; }
    if (form.linkMeeting.trim() && !isHttpUrl(form.linkMeeting)) { setError("Link Zoom/meeting harus berupa URL https://…"); return; }
    const mulai = toMinutes(form.jamMulai);
    const selesai = form.jamSelesai ? toMinutes(form.jamSelesai) : null;
    if (selesai !== null && mulai !== null && selesai <= mulai) {
      setError("Jam selesai harus setelah jam mulai."); return;
    }
    if (draftConflicts.length > 0) {
      const detail = draftConflicts.map((c) => {
        const other = c.a.id === draftEntry.id ? c.b : c.a;
        return `${other.nama} (${timeRangeLabel(other)}, ${c.reason})`;
      }).join("; ");
      if (!window.confirm(`Jadwal ini bentrok dengan: ${detail}. Tetap simpan?`)) return;
    }
    const previous = editingEntryId ? active.entries.find((e) => e.id === editingEntryId) : undefined;
    const keepStatus = previous && previous.email === draftEntry.email && previous.tanggal === draftEntry.tanggal
      && startTime(previous) === draftEntry.jamMulai && (previous.linkMeeting ?? "") === draftEntry.linkMeeting;
    const entry: InterviewEntryLike = {
      ...draftEntry, id: editingEntryId ?? uid(), jamSelesai: form.jamSelesai || addMinutes(form.jamMulai, 30),
      emailStatus: keepStatus ? previous?.emailStatus : "", emailSentAt: keepStatus ? previous?.emailSentAt : "",
      emailError: keepStatus ? previous?.emailError : "",
    };
    const entries = editingEntryId
      ? active.entries.map((e) => (e.id === editingEntryId ? entry : e))
      : [...active.entries, entry];
    // Siapkan slot berikutnya: mulai dari jam selesai slot ini, durasi sama.
    const duration = selesai !== null && mulai !== null ? selesai - mulai : 30;
    const nextStart = entry.jamSelesai ?? "";
    setForm({
      ...emptyForm, tanggal: form.tanggal, jamMulai: nextStart,
      jamSelesai: addMinutes(nextStart, duration),
      pewawancara: form.pewawancara, ruangan: form.ruangan, linkMeeting: form.linkMeeting,
      pengingat: form.pengingat,
    });
    setNotice(editingEntryId ? "Perubahan agenda tersimpan." : "Agenda wawancara ditambahkan.");
    setEditingEntryId(null);
    void saveBoard(entries);
  };

  const sendInvites = async (ids: string[]) => {
    if (!active || ids.length === 0) return;
    const targets = active.entries.filter((e) => ids.includes(e.id));
    const noEmail = targets.filter((e) => !isValidEmail(e.email ?? ""));
    const ready = targets.filter((e) => isValidEmail(e.email ?? ""));
    if (ready.length === 0) { setError("Belum ada slot dengan email valid untuk dikirimi undangan."); return; }
    const summary = ready.map((e) => `${e.nama} <${e.email}> — ${dateLabel(e.tanggal)}, ${timeRangeLabel(e)}`).join("\n");
    if (!window.confirm(`Kirim undangan email wawancara ke ${ready.length} siswa berikut?\n\n${summary}${noEmail.length ? `\n\n${noEmail.length} slot dilewati karena email belum valid.` : ""}`)) return;
    setSending(true); setError("");
    try {
      const res = await fetch("/api/interview/invite", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boardId: active.id, entryIds: ready.map((e) => e.id) }),
      });
      const data = (await res.json()) as {
        configured?: boolean; entries?: InterviewEntryLike[];
        results?: Array<{ nama: string; status: string; error?: string }>; error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Undangan gagal dikirim.");
      if (data.entries) setBoards(boards.map((b) => (b.id === active.id ? { ...b, entries: data.entries! } : b)));
      const sent = (data.results ?? []).filter((r) => r.status === "terkirim").length;
      const failed = (data.results ?? []).filter((r) => r.status === "gagal");
      setNotice(data.configured
        ? `Undangan terkirim ke ${sent} siswa.${failed.length ? ` Gagal: ${failed.map((f) => f.nama).join(", ")}.` : ""}`
        : "Pengiriman otomatis belum aktif (Resend belum dikonfigurasi) — gunakan tombol Email (mailto) per siswa.");
      setSelectedIds(new Set());
    } catch (e) { setError(e instanceof Error ? e.message : "Undangan gagal dikirim."); }
    finally { setSending(false); }
  };


  // Nomor WA diambil dari Data Siswa (dicocokkan lewat nama): orang tua dulu,
  // lalu siswa. Tanpa nomor, wa.me dibuka tanpa tujuan agar bisa dipilih manual.
  const waPhoneFor = (e: InterviewEntryLike): { phone: string; label: string } => {
    const st = students.find((x) => x.nama === e.nama);
    const ortu = normalizeWhatsAppNumber(st?.telepon_orang_tua ?? "");
    if (ortu) return { phone: ortu, label: `WhatsApp orang tua ${e.nama}` };
    const siswa = normalizeWhatsAppNumber(st?.telepon_siswa ?? "");
    if (siswa) return { phone: siswa, label: `WhatsApp ${e.nama}` };
    return { phone: "", label: `Nomor WhatsApp ${e.nama} belum ada di Data Siswa — pilih kontak manual di WhatsApp` };
  };
  const waUrlFor = (e: InterviewEntryLike) => (active
    ? inviteWhatsAppUrl(e, active.title, publicLink, defaultMeeting, waPhoneFor(e).phone, waTemplate)
    : "https://wa.me/");
  const updateWaTemplate = (value: string) => {
    setWaTemplate(value);
    try { localStorage.setItem("star-ed-template-wa-wawancara", value); } catch {}
  };
  const startWaQueue = () => {
    if (!active || selectedIds.size === 0) return;
    const targets = sortEntries(active.entries.filter((e) => selectedIds.has(e.id)));
    setWaQueue(targets);
    setWaOpenedIds(new Set());
    setNotice(`Daftar kirim WhatsApp siap untuk ${targets.length} siswa. Klik "Buka berikutnya" atau tombol WhatsApp tiap nama — dibuka satu per satu agar tidak diblokir browser, lalu tekan kirim di WhatsApp.`);
  };
  const markWaOpened = (id: string) => setWaOpenedIds((prev) => new Set(prev).add(id));
  const nextWaEntry = waQueue.find((e) => !waOpenedIds.has(e.id));

  const scrollToForm = () => {
    window.setTimeout(() => document.getElementById("form-wawancara")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const entryToForm = (e: InterviewEntryLike) => ({
    nama: e.nama, tanggal: e.tanggal, jamMulai: startTime(e),
    jamSelesai: e.jamSelesai ?? addMinutes(startTime(e), 30),
    pewawancara: e.pewawancara, ruangan: e.ruangan, status: e.status,
    email: e.email ?? "", linkMeeting: e.linkMeeting ?? "",
    kehadiran: e.kehadiran ?? "Belum dicatat", hasil: e.hasil ?? "Belum dinilai",
    catatanHasil: e.catatanHasil ?? "", pengingat: e.pengingat ?? "1 hari sebelum",
    kelas: e.kelas ?? "", tindakLanjut: e.tindakLanjut ?? "Belum",
  });
  const startEdit = (e: InterviewEntryLike) => {
    setEditingEntryId(e.id);
    setForm(entryToForm(e));
    setError("");
    setNotice(`Mengedit agenda ${e.nama} — ubah tanggal, jam, siswa, pewawancara, ruangan/link, status, atau email di form ini, lalu klik "Simpan perubahan agenda".`);
    scrollToForm();
  };
  const duplicateEntry = (e: InterviewEntryLike) => {
    setEditingEntryId(null);
    setForm({ ...entryToForm(e), status: "Terjadwal", kehadiran: "Belum dicatat", hasil: "Belum dinilai", catatanHasil: "" });
    setNotice(`Duplikat agenda ${e.nama} disiapkan di form — sesuaikan tanggal/jam/siswa, lalu klik "Tambah ke jadwal".`);
    scrollToForm();
  };
  const shiftEntry = (e: InterviewEntryLike, days: number, minutes: number) => {
    if (!active) return;
    const d = new Date(`${e.tanggal}T00:00:00`);
    d.setDate(d.getDate() + days);
    const tanggal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const jamMulai = minutes ? addMinutes(startTime(e), minutes) : startTime(e);
    const duration = (toMinutes(e.jamSelesai ?? "") ?? (toMinutes(startTime(e)) ?? 0) + 30) - (toMinutes(startTime(e)) ?? 0);
    const moved: InterviewEntryLike = {
      ...e, tanggal, jam: jamMulai, jamMulai, jamSelesai: addMinutes(jamMulai, Math.max(duration, 15)),
      status: e.status === "Selesai" ? e.status : "Reschedule",
      emailStatus: "", emailSentAt: "", emailError: "",
    };
    void saveBoard(active.entries.map((x) => (x.id === e.id ? moved : x)));
    setNotice(`Agenda ${e.nama} digeser ke ${dateLabel(tanggal)}, ${timeRangeLabel(moved)}. Kirim ulang undangannya bila perlu.`);
  };
  const quickUpdate = (e: InterviewEntryLike, patch: Partial<InterviewEntryLike>) => {
    if (!active) return;
    void saveBoard(active.entries.map((x) => (x.id === e.id ? { ...x, ...patch } : x)));
  };
  const downloadBlob = (text: string, filename: string, type: string) => {
    backupMediaQuietly(new Blob([text], { type }), filename, "Ekspor Data");
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportCsv = () => {
    const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
    const lines = [
      "tanggal,jam_mulai,jam_selesai,nama,kelas,pewawancara,ruangan,status,kehadiran,hasil,email,link_meeting,pengingat,catatan_hasil",
      ...filteredEntries.map((e) => [e.tanggal, startTime(e), e.jamSelesai ?? "", e.nama, e.kelas ?? "", e.pewawancara,
        e.ruangan, e.status, e.kehadiran ?? "", e.hasil ?? "", e.email ?? "",
        meetingLinkOf(e, defaultMeeting), e.pengingat ?? "", e.catatanHasil ?? ""].map(esc).join(",")),
    ];
    downloadBlob(lines.join("\n"), "agenda-wawancara-star-ed.csv", "text/csv;charset=utf-8");
  };
  const exportIcs = () => {
    const stamp = (tanggal: string, jam: string) => `${tanggal.replaceAll("-", "")}T${(jam || "00:00").replace(":", "")}00`;
    const trigger: Record<string, string> = { "1 jam sebelum": "-PT1H", "3 jam sebelum": "-PT3H", "1 hari sebelum": "-P1D" };
    const events = filteredEntries.filter((e) => e.tanggal && startTime(e)).map((e) => [
      "BEGIN:VEVENT",
      `UID:${e.id}@stared-studio`,
      `DTSTAMP:${stamp(todayKey, "00:00")}`,
      `DTSTART:${stamp(e.tanggal, startTime(e))}`,
      `DTEND:${stamp(e.tanggal, e.jamSelesai || addMinutes(startTime(e), 30))}`,
      `SUMMARY:Wawancara ${e.nama}${e.pewawancara ? ` — ${e.pewawancara}` : ""}`,
      `DESCRIPTION:${[e.kelas, e.status, meetingLinkOf(e, defaultMeeting)].filter(Boolean).join(" · ")}`,
      `LOCATION:${meetingLinkOf(e, defaultMeeting) || e.ruangan}`,
      ...(trigger[e.pengingat ?? ""] ? ["BEGIN:VALARM", "ACTION:DISPLAY", `TRIGGER:${trigger[e.pengingat ?? ""]}`, `DESCRIPTION:Pengingat wawancara ${e.nama}`, "END:VALARM"] : []),
      "END:VEVENT",
    ].join("\r\n"));
    downloadBlob(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//StarEd Studio//Jadwal Wawancara//ID", ...events, "END:VCALENDAR"].join("\r\n"),
      "agenda-wawancara-star-ed.ics", "text/calendar;charset=utf-8");
    setNotice("File kalender (.ics) diunduh — impor ke Google Calendar/HP untuk pengingat otomatis sesuai pilihan pengingat tiap agenda.");
  };

  const dailySummaryText = (tanggal: string) => {
    const list = sortEntries((active?.entries ?? []).filter((e) => e.tanggal === tanggal));
    const lines = [
      `Ringkasan Wawancara — ${active?.title ?? "Star Ed"}`,
      dateLabel(tanggal),
      `Total ${list.length} siswa`,
      "",
      ...list.map((e, i) => `${i + 1}. ${timeRangeLabel(e)} WIB · ${e.nama}${e.kelas ? ` (${e.kelas})` : ""} · ${e.pewawancara || "Pewawancara belum diisi"} · ${meetingLinkOf(e, defaultMeeting) || e.ruangan || "Ruangan belum diisi"} · ${e.status}`),
      "",
      publicLink ? `Jadwal publik: ${publicLink}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  };
  const copyDailySummary = (tanggal: string) => {
    void navigator.clipboard?.writeText(dailySummaryText(tanggal));
    setNotice(`Ringkasan wawancara ${dateLabel(tanggal)} disalin — siap ditempel ke WhatsApp grup.`);
  };
  const printAgenda = () => {
    const ok = printReport({
      title: `Agenda Wawancara — ${active?.title ?? "Star Ed"}`,
      subtitle: `${filteredEntries.length} agenda${dayFilter ? ` · ${dateLabel(dayFilter)}` : ""} · dicetak dari StarEd Studio`,
      headers: ["Tanggal", "Jam (WIB)", "Nama siswa", "Kelas", "Pewawancara", "Ruangan / Link", "Status", "Kehadiran", "Hasil"],
      rows: filteredEntries.map((e) => [
        dateLabel(e.tanggal), timeRangeLabel(e), e.nama, e.kelas ?? "", e.pewawancara,
        meetingLinkOf(e, defaultMeeting) || e.ruangan, e.status, e.kehadiran ?? "", e.hasil ?? "",
      ]),
      footer: `Total ${filteredEntries.length} agenda · ${stats.hadir} hadir · ${stats.lolos} lolos · ${stats.tindakLanjut} perlu tindak lanjut`,
    });
    if (!ok) setError("Popup cetak diblokir browser — izinkan popup untuk situs ini lalu coba lagi.");
  };

  return (
    <section id="jadwal-wawancara" className={sectionClass}>
      <div className="flex items-center gap-3"><CalendarClock className="text-teal" size={20} /><h2 className="text-lg font-bold">Penjadwalan Wawancara</h2></div>
      <p className="mt-1 text-sm text-muted">
        Atur jadwal per hari dengan rentang jam mulai–selesai tiap siswa, lalu bagikan link publiknya. Siswa membuka link tanpa login dan hanya bisa melihat (read-only); yang bisa mengedit hanya akun yang login di sini.
      </p>
      {notice && <p className="mt-3 rounded-xl bg-teal/10 px-3 py-2 text-xs font-semibold text-teal">{notice}</p>}
      {error && <p className="mt-3 text-xs font-semibold text-rose-700">{error}</p>}
      {conflicts.length > 0 && (
        <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          <p className="flex items-center gap-1.5"><AlertTriangle size={14} /> {conflicts.length} bentrok jadwal terdeteksi:</p>
          <ul className="mt-1 list-disc pl-5 font-medium">
            {conflicts.map((c, i) => (
              <li key={i}>{dateLabel(c.a.tanggal)} · {c.a.nama} ({timeRangeLabel(c.a)}) × {c.b.nama} ({timeRangeLabel(c.b)}) — {c.reason}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="min-w-64 flex-1"><span className={labelClass}>Judul papan jadwal</span>
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        {boards.length > 0 && (
          <label><span className={labelClass}>Papan aktif</span>
            <select className={inputClass} value={active?.id ?? ""} onChange={(e) => {
              setActiveId(e.target.value);
              const b = boards.find((x) => x.id === e.target.value);
              if (b) { setTitle(b.title); setDefaultMeeting(b.default_meeting_link ?? ""); setSelectedIds(new Set()); }
            }}>
              {boards.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
            </select></label>
        )}
        <button type="button" className={btnClass} disabled={busy} onClick={() => void createBoard()}>
          <Plus size={14} /> Buat papan baru</button>
      </div>
      {active && (
        <div className="mt-4 rounded-2xl border border-teal/25 bg-teal/5 p-4">
          <p className="text-xs font-semibold text-muted">Link publik untuk siswa (read-only, tanpa login)</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-xl bg-white px-3 py-2 text-xs">{publicLink}</code>
            <button type="button" className={btnClass} onClick={() => {
              void navigator.clipboard?.writeText(publicLink);
              setNotice("Link publik disalin. Kirim ke siswa lewat WhatsApp/grup.");
            }}>Salin link</button>
            <button type="button" className={ghostClass} disabled={busy}
              onClick={() => void saveBoard(active.entries, { regenerateToken: true })}>Ganti link</button>
            <button type="button" className={ghostClass} disabled={busy} onClick={async () => {
              if (!window.confirm("Hapus papan jadwal ini? Link publiknya berhenti berlaku.")) return;
              await fetch("/api/interview", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: active.id }) });
              setBoards(boards.filter((b) => b.id !== active.id)); setActiveId("");
            }}>Hapus papan</button>
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-64 flex-1"><span className={labelClass}>Link Zoom/meeting default papan (dipakai bila slot tidak punya link sendiri)</span>
              <input className={inputClass} value={defaultMeeting} onChange={(e) => setDefaultMeeting(e.target.value)}
                placeholder="https://zoom.us/j/…" /></label>
            <button type="button" className={ghostClass} disabled={busy}
              onClick={() => {
                if (defaultMeeting.trim() && !isHttpUrl(defaultMeeting)) { setError("Link Zoom default harus berupa URL https://…"); return; }
                void saveBoard(active.entries);
              }}>Simpan link default</button>
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            {emailConfigured
              ? "Undangan email otomatis aktif (Resend): isi email siswa/orang tua per slot, centang slotnya, lalu Kirim undangan — isinya nama, tanggal, jam, pewawancara, link Zoom, dan link publik jadwal."
              : "Undangan email otomatis belum aktif. Aktifkan dengan mengisi RESEND_API_KEY dan EMAIL_FROM di Vercel → Settings → Environment Variables (isi sendiri di sana, jangan kirim API key ke chat), lalu redeploy. Sementara itu pakai tombol Email per siswa (mailto, isi sudah terisi)."}
          </p>
        </div>
      )}
      <div id="form-wawancara" className={`mt-5 scroll-mt-24 rounded-3xl border p-4 sm:p-5 ${editingEntryId ? "border-teal/50 bg-teal/5" : "border-slate-100"}`}>
        <h3 className="text-sm font-bold">{editingEntryId ? `Edit agenda — ${form.nama || "siswa"}` : "Tambah agenda wawancara"}</h3>
        <p className="mt-0.5 text-xs text-muted">
          {editingEntryId
            ? "Semua kolom bisa diubah: tanggal, jam, siswa, pewawancara, ruangan/link, status, email, kehadiran, dan catatan hasil. Klik Simpan perubahan agenda untuk menyimpan."
            : "Pilih siswa terdaftar, atur tanggal dan rentang jam, lalu tambah ke jadwal. Agenda yang sudah ada bisa diedit dari tombol Edit di daftar bawah."}
        </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label><span className={labelClass}>Siswa (dari Data Siswa & Kelas)</span>
          <select className={inputClass} value={form.nama} onChange={(e) => {
            const st = students.find((x) => x.nama === e.target.value);
            setForm({ ...form, nama: e.target.value, email: st?.email || form.email,
              kelas: st ? [st.kelas, st.program].filter(Boolean).join(" · ") : form.kelas });
          }}>
            <option value="">{students.length ? "— Pilih siswa terdaftar —" : "Belum ada siswa aktif, daftarkan dulu di Data Siswa"}</option>
            {students.map((st) => <option key={st.id} value={st.nama}>{st.nama} · {st.kelas}{st.program ? ` · ${st.program}` : ""}</option>)}
            {form.nama && !students.some((x) => x.nama === form.nama) && <option value={form.nama}>{form.nama} (jadwal lama)</option>}
          </select></label>
        <div><span className={labelClass}>Tanggal</span>
          <DateField value={form.tanggal} onChange={(v) => setForm({ ...form, tanggal: v })} label="Tanggal wawancara" /></div>
        <div><span className={labelClass}>Jam mulai</span>
          <TimePicker label="Jam mulai wawancara" value={form.jamMulai}
            onChange={(v) => setForm({ ...form, jamMulai: v, jamSelesai: form.jamSelesai && toMinutes(form.jamSelesai)! > toMinutes(v)! ? form.jamSelesai : addMinutes(v, 30) })} /></div>
        <div><span className={labelClass}>Jam selesai</span>
          <TimePicker label="Jam selesai wawancara" value={form.jamSelesai} onChange={(v) => setForm({ ...form, jamSelesai: v })} /></div>
        <div>
          <span className={labelClass}>Durasi cepat</span>
          <div className="flex flex-wrap gap-1.5">
            {[15, 30, 45, 60].map((d) => (
              <button key={d} type="button" disabled={!form.jamMulai}
                className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                onClick={() => setForm({ ...form, jamSelesai: addMinutes(form.jamMulai, d) })}>{d} mnt</button>
            ))}
          </div>
        </div>
        <div><span className={labelClass}>Pewawancara</span>
          <select className={inputClass} value={form.pewawancara} onChange={(e) => setForm({ ...form, pewawancara: e.target.value })}>
            <option value="">— Pilih pewawancara —</option>
            {interviewers.map((n) => <option key={n} value={n}>{n}</option>)}
            {form.pewawancara && !interviewers.includes(form.pewawancara) && <option value={form.pewawancara}>{form.pewawancara}</option>}
          </select>
          <span className="mt-1.5 flex gap-1.5">
            <input className={inputClass} value={newInterviewer} onChange={(e) => setNewInterviewer(e.target.value)}
              placeholder="Pewawancara baru…" aria-label="Nama pewawancara baru" />
            <button type="button" className={ghostClass} disabled={!newInterviewer.trim()} onClick={() => {
              const name = newInterviewer.trim();
              const next = [...new Set([...extraInterviewers, name])];
              setExtraInterviewers(next);
              try { localStorage.setItem("star-ed-pewawancara", JSON.stringify(next)); } catch {}
              setForm({ ...form, pewawancara: name }); setNewInterviewer("");
            }}>+ Add</button>
          </span></div>
        <label><span className={labelClass}>Ruangan / link meeting</span>
          <input className={inputClass} value={form.ruangan} onChange={(e) => setForm({ ...form, ruangan: e.target.value })} placeholder="Ruang 2 atau https://meet…" /></label>
        <label><span className={labelClass}>Email siswa / orang tua</span>
          <input type="email" className={inputClass} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="nama@email.com" /></label>
        <label><span className={labelClass}>Link Zoom slot ini (opsional)</span>
          <input className={inputClass} value={form.linkMeeting} onChange={(e) => setForm({ ...form, linkMeeting: e.target.value })} placeholder="Kosong = link default papan" /></label>
        <label><span className={labelClass}>Status</span>
          <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option>Terjadwal</option><option>Menunggu konfirmasi</option><option>Terkonfirmasi</option><option>Selesai</option><option>Reschedule</option><option>Tidak hadir</option>
          </select></label>
        <label><span className={labelClass}>Kehadiran</span>
          <select className={inputClass} value={form.kehadiran} onChange={(e) => setForm({ ...form, kehadiran: e.target.value })}>
            <option>Belum dicatat</option><option>Hadir</option><option>Tidak hadir</option><option>Izin</option>
          </select></label>
        <label><span className={labelClass}>Hasil / rekomendasi</span>
          <select className={inputClass} value={form.hasil} onChange={(e) => setForm({ ...form, hasil: e.target.value })}>
            <option>Belum dinilai</option><option>Lolos</option><option>Perlu latihan lagi</option><option>Tidak lolos</option>
          </select></label>
        <label><span className={labelClass}>Pengingat</span>
          <select className={inputClass} value={form.pengingat} onChange={(e) => setForm({ ...form, pengingat: e.target.value })}>
            <option>Tidak ada</option><option>1 jam sebelum</option><option>3 jam sebelum</option><option>1 hari sebelum</option>
          </select></label>
        <label><span className={labelClass}>Tindak lanjut</span>
          <select className={inputClass} value={form.tindakLanjut} onChange={(e) => setForm({ ...form, tindakLanjut: e.target.value })}>
            <option value="Belum">Belum ditindaklanjuti</option><option value="Sudah">Sudah ditindaklanjuti</option><option value="Tidak perlu">Tidak perlu</option>
          </select></label>
        <label className="sm:col-span-2 lg:col-span-4"><span className={labelClass}>Catatan hasil wawancara (internal, tidak tampil di link publik)</span>
          <textarea className={inputClass} rows={2} value={form.catatanHasil}
            onChange={(e) => setForm({ ...form, catatanHasil: e.target.value })}
            placeholder="mis. Lancar menjawab, perlu latihan soal cerita, direkomendasikan kelas intensif…" /></label>
      </div>
      {draftConflicts.length > 0 && (
        <p className="mt-3 flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          <AlertTriangle size={14} /> Slot ini bentrok dengan {draftConflicts.map((c) => (c.a.id === draftEntry.id ? c.b.nama : c.a.nama)).join(", ")} — kamu akan diminta konfirmasi saat menyimpan.
        </p>
      )}
      <button type="button" className={`${btnClass} mt-3`} disabled={busy || !active} onClick={saveEntry}>
        {editingEntryId ? <Pencil size={14} /> : <Plus size={14} />} {editingEntryId ? "Simpan perubahan agenda" : "Tambah ke jadwal"}</button>
      {editingEntryId && (
        <button type="button" className={`${ghostClass} mt-3 ml-2`} onClick={() => {
          setEditingEntryId(null);
          setForm({ ...emptyForm, tanggal: form.tanggal, pewawancara: form.pewawancara, ruangan: form.ruangan });
          setNotice("Edit dibatalkan, agenda tidak berubah.");
        }}>Batal edit</button>
      )}
      </div>
      {active && (
        <div className="mt-6">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold">Agenda wawancara</h3>
            {[
              [`${stats.total} total`, ""], [`${stats.hariIni} hari ini`, "hari-ini"],
              [`${stats.terkonfirmasi} terkonfirmasi`, ""], [`${stats.selesai} selesai`, ""],
              [`${stats.belumUndangan} belum terkirim undangan`, ""],
              [`${stats.mingguIni} minggu ini`, "minggu-ini"],
              [`${stats.hadir} hadir`, ""], [`${stats.lolos} lolos`, ""],
              [`${stats.tindakLanjut} perlu tindak lanjut`, ""],
            ].map(([label, range]) => (
              <button key={label} type="button"
                className="rounded-full bg-teal/10 px-2.5 py-1 text-[11px] font-bold text-teal"
                onClick={() => { if (range) setRangeFilter(range as typeof rangeFilter); }}>
                {label}
              </button>
            ))}
            {conflicts.length > 0 && (
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">⚠ {conflicts.length} bentrok</span>
            )}
          </div>
          {upcomingSoon.length > 0 && (
            <p className="mt-3 flex flex-wrap items-center gap-1.5 rounded-2xl border border-teal/25 bg-teal/5 px-3 py-2 text-xs font-semibold">
              <Bell size={14} className="text-teal" />
              Pengingat 24 jam ke depan: {upcomingSoon.map((e) => `${e.nama} (${e.tanggal === todayKey ? "hari ini" : dateLabel(e.tanggal)}, ${timeRangeLabel(e)})`).join(" · ")}
            </p>
          )}

          <div className="mt-3 grid gap-3 rounded-3xl border border-teal/25 bg-teal/5 p-4 lg:grid-cols-3">
            <div>
              <p className="text-xs font-bold text-teal">Statistik wawancara</p>
              <ul className="mt-1.5 space-y-1 text-xs text-muted">
                <li>Total agenda: <b className="text-ink">{stats.total}</b> · minggu ini {stats.mingguIni} · hari ini {stats.hariIni}</li>
                <li>Kehadiran: {stats.hadir} hadir · {stats.tidakHadir} tidak hadir{stats.hadir + stats.tidakHadir > 0 ? ` (${Math.round((stats.hadir / (stats.hadir + stats.tidakHadir)) * 100)}% hadir)` : ""}</li>
                <li>Hasil: {stats.lolos} lolos · {stats.perluLatihan} perlu latihan lagi · {stats.selesai} selesai</li>
                <li>Per pewawancara: {interviewers.length ? interviewers.map((n) => `${n} (${active.entries.filter((e) => e.pewawancara === n).length})`).join(" · ") : "belum ada"}</li>
              </ul>
            </div>
            <div>
              <p className="text-xs font-bold text-teal">Ringkasan harian</p>
              <p className="mt-1 text-xs leading-5 text-muted">Salin ringkasan agenda satu hari untuk ditempel ke WhatsApp grup pewawancara.</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button type="button" className={ghostClass} onClick={() => copyDailySummary(todayKey)}>
                  <ClipboardCopy size={13} /> Salin ringkasan hari ini</button>
                <button type="button" className={ghostClass} onClick={() => {
                  const d = new Date(); d.setDate(d.getDate() + 1);
                  copyDailySummary(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
                }}><ClipboardCopy size={13} /> Salin ringkasan besok</button>
                {dayFilter && dayFilter !== todayKey && (
                  <button type="button" className={ghostClass} onClick={() => copyDailySummary(dayFilter)}>
                    <ClipboardCopy size={13} /> Salin {dateLabel(dayFilter)}</button>
                )}
              </div>
            </div>
            <div>
              <p className="text-xs font-bold text-teal">Tindak lanjut hasil</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                {stats.tindakLanjut > 0
                  ? `${stats.tindakLanjut} agenda perlu ditindaklanjuti: selesai belum dinilai, tidak hadir, menunggu konfirmasi, perlu latihan lagi, atau undangan belum terkirim.`
                  : "Semua agenda sudah ditindaklanjuti. Bagus!"}
              </p>
              <button type="button" aria-pressed={followUpOnly} onClick={() => setFollowUpOnly((v) => !v)}
                className={`mt-2 ${followUpOnly ? btnClass : ghostClass}`}>
                {followUpOnly ? "Menampilkan tindak lanjut saja" : "Lihat yang perlu tindak lanjut"}
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="relative min-w-52 flex-1">
              <span className={labelClass}>Cari agenda</span>
              <Search size={14} className="pointer-events-none absolute bottom-3 left-3 text-muted" />
              <input className={`${inputClass} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="Nama siswa, pewawancara, ruangan, email…" />
            </label>
            <label><span className={labelClass}>Rentang</span>
              <select className={inputClass} value={rangeFilter} onChange={(e) => setRangeFilter(e.target.value as typeof rangeFilter)}>
                <option value="semua">Semua agenda</option>
                <option value="hari-ini">Hari ini</option>
                <option value="minggu-ini">Minggu ini</option>
                <option value="mendatang">Mendatang</option>
              </select></label>
            <label><span className={labelClass}>Status</span>
              <select className={inputClass} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">Semua status</option>
                {["Terjadwal", "Menunggu konfirmasi", "Terkonfirmasi", "Selesai", "Reschedule", "Tidak hadir"].map((x) => <option key={x}>{x}</option>)}
              </select></label>
            <label><span className={labelClass}>Pewawancara</span>
              <select className={inputClass} value={interviewerFilter} onChange={(e) => setInterviewerFilter(e.target.value)}>
                <option value="">Semua pewawancara</option>
                {interviewers.map((n) => <option key={n} value={n}>{n}</option>)}
              </select></label>
            <label><span className={labelClass}>Lihat tanggal</span>
              <DateField className="w-52" value={dayFilter} onChange={setDayFilter} label="Lihat tanggal" /></label>
            {(query || statusFilter || interviewerFilter || dayFilter || rangeFilter !== "semua" || followUpOnly) && (
              <button type="button" className={ghostClass} onClick={() => {
                setQuery(""); setStatusFilter(""); setInterviewerFilter(""); setDayFilter(""); setRangeFilter("semua"); setFollowUpOnly(false);
              }}>Reset filter</button>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-muted">
              Menampilkan {filteredEntries.length} dari {active.entries.length} agenda
              {rangeFilter === "minggu-ini" ? ` · minggu ${dateLabel(weekRange.from)} – ${dateLabel(weekRange.to)}` : ""}
            </span>
            <button type="button" className={ghostClass} disabled={filteredEntries.length === 0}
              onClick={() => setSelectedIds(new Set(filteredEntries.map((e) => e.id)))}>
              Pilih semua tampil</button>
            {selectedIds.size > 0 && (
              <button type="button" className={ghostClass} onClick={() => setSelectedIds(new Set())}>Batal pilih</button>
            )}
            <button type="button" className={btnClass} disabled={sending || selectedIds.size === 0}
              onClick={() => void sendInvites([...selectedIds])}>
              <Mail size={14} /> Kirim undangan terpilih ({selectedIds.size})</button>
            <button type="button" className={btnClass} disabled={selectedIds.size === 0}
              title="Siapkan daftar kirim WhatsApp untuk agenda terpilih (dibuka satu per satu)"
              onClick={startWaQueue}>
              <MessageCircle size={14} /> WhatsApp terpilih ({selectedIds.size})</button>
            <button type="button" className={ghostClass} aria-expanded={waEditorOpen}
              onClick={() => setWaEditorOpen((v) => !v)}>
              <MessageCircle size={14} /> Template WhatsApp</button>
            {dayFilter && (
              <button type="button" className={ghostClass} disabled={sending}
                onClick={() => void sendInvites(active.entries.filter((e) => e.tanggal === dayFilter).map((e) => e.id))}>
                <Mail size={14} /> Kirim undangan tanggal ini</button>
            )}
            <button type="button" className={ghostClass} disabled={filteredEntries.length === 0} onClick={printAgenda}>
              <Printer size={14} /> Cetak agenda</button>
            <button type="button" className={ghostClass} disabled={filteredEntries.length === 0} onClick={exportCsv}>
              <Download size={14} /> Ekspor CSV</button>
            <button type="button" className={ghostClass} disabled={filteredEntries.length === 0} onClick={exportIcs}>
              <CalendarPlus size={14} /> Ekspor kalender (.ics)</button>
          </div>
          {waEditorOpen && (
            <div className="mt-3 rounded-3xl border border-teal/25 bg-teal/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold">Template pesan WhatsApp jadwal wawancara</h4>
                <button type="button" className={ghostClass}
                  onClick={() => { updateWaTemplate(DEFAULT_INVITE_WHATSAPP_TEMPLATE); setNotice("Template WhatsApp dikembalikan ke bawaan."); }}>
                  Reset ke bawaan</button>
              </div>
              <p className="mt-1 text-xs leading-5 text-muted">
                Placeholder yang diganti otomatis per siswa:{" "}
                {["{nama}", "{tanggal}", "{jam}", "{pewawancara}", "{link_meeting}", "{link_jadwal}", "{judul}"].map((ph) => (
                  <code key={ph} className="mr-1 rounded-md bg-white px-1.5 py-0.5 font-semibold text-teal">{ph}</code>
                ))}
                <br />Perubahan tersimpan otomatis di browser ini (localStorage) dan langsung dipakai tombol WhatsApp.
                Nomor tujuan diambil dari Data Siswa (WhatsApp orang tua, lalu siswa); bila belum ada, WhatsApp dibuka tanpa tujuan untuk dipilih manual.
              </p>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <label><span className={labelClass}>Isi template</span>
                  <textarea className={`${inputClass} leading-6`} rows={12} value={waTemplate}
                    onChange={(e) => updateWaTemplate(e.target.value)}
                    aria-label="Template pesan WhatsApp jadwal wawancara" /></label>
                <div><span className={labelClass}>Pratinjau{filteredEntries[0] ? ` — ${filteredEntries[0].nama}` : ""}</span>
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-white px-3 py-2.5 font-sans text-xs leading-6 text-ink">
                    {buildInviteWhatsApp(
                      filteredEntries[0] ?? { id: "contoh", nama: "Nama Siswa", tanggal: todayKey, jam: "09:00", jamMulai: "09:00", jamSelesai: "09:30", pewawancara: "Nama Pewawancara", ruangan: "", status: "Terjadwal" },
                      active.title, publicLink, defaultMeeting, waTemplate)}
                  </pre></div>
              </div>
            </div>
          )}
          {waQueue.length > 0 && (
            <div className="mt-3 rounded-3xl border border-teal/25 bg-teal/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold">
                  Kirim WhatsApp satu per satu ({waOpenedIds.size}/{waQueue.length} dibuka)
                </h4>
                <span className="flex flex-wrap gap-2">
                  {nextWaEntry ? (
                    <a className={btnClass} href={waUrlFor(nextWaEntry)} target="_blank" rel="noreferrer"
                      onClick={() => markWaOpened(nextWaEntry.id)}>
                      <MessageCircle size={14} /> Buka berikutnya: {nextWaEntry.nama}</a>
                  ) : (
                    <span className="rounded-full bg-teal/15 px-3 py-1.5 text-xs font-bold text-teal">Semua sudah dibuka ✓</span>
                  )}
                  <button type="button" className={ghostClass}
                    onClick={() => { setWaQueue([]); setWaOpenedIds(new Set()); }}>Tutup daftar</button>
                </span>
              </div>
              <ul className="mt-3 space-y-1.5">
                {waQueue.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-white px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <b>{e.nama}</b>
                      <span className="text-muted"> · {dateLabel(e.tanggal)}, {timeRangeLabel(e)} WIB</span>
                      {waOpenedIds.has(e.id)
                        ? <span className="ml-2 rounded-full bg-teal/15 px-2 py-0.5 text-[11px] font-bold text-teal">Dibuka ✓</span>
                        : !waPhoneFor(e).phone && <span className="ml-2 text-[11px] font-bold text-amber-700">nomor belum ada — pilih manual</span>}
                    </span>
                    <a className={ghostClass} href={waUrlFor(e)} target="_blank" rel="noreferrer"
                      title={waPhoneFor(e).label} onClick={() => markWaOpened(e.id)}>
                      <MessageCircle size={13} /> WhatsApp</a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {visibleGroups.length === 0 && (
            <p className="mt-3 text-sm text-muted">{active.entries.length === 0 ? "Belum ada siswa terjadwal di papan ini." : "Tidak ada agenda yang cocok dengan pencarian/filter ini."}</p>
          )}
          {visibleGroups.map((group) => (
            <div key={group.tanggal} className="mt-4">
              <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                {dateLabel(group.tanggal)}
                <span className="rounded-full bg-teal/10 px-2 py-0.5 text-[11px] font-bold text-teal">{group.entries.length} siswa</span>
              </p>
              <ul className="mt-2 space-y-2">
                {group.entries.map((e) => (
                  <li key={e.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-3 py-2.5 text-sm ${editingEntryId === e.id ? "border-teal bg-teal/5" : conflictIds.has(e.id) ? "border-amber-300 bg-amber-50" : "border-slate-100"}`}>
                    <span className="flex min-w-0 items-start gap-2">
                      <input type="checkbox" className="mt-1" aria-label={`Pilih ${e.nama}`}
                        checked={selectedIds.has(e.id)}
                        onChange={(ev) => setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (ev.target.checked) next.add(e.id); else next.delete(e.id);
                          return next;
                        })} />
                      <span className="min-w-0">
                        <span className="mr-2 rounded-full bg-teal/10 px-2 py-0.5 text-xs font-bold text-teal">{timeRangeLabel(e)}</span>
                        <b>{e.nama}</b>
                        <span className="text-muted">{e.kelas ? ` · ${e.kelas}` : ""} · {e.pewawancara || "Pewawancara belum diisi"} · {e.ruangan || "Ruangan belum diisi"} · {e.status}</span>
                        {editingEntryId === e.id && <span className="ml-2 rounded-full bg-teal px-2 py-0.5 text-[11px] font-bold text-white">Sedang diedit</span>}
                        {conflictIds.has(e.id) && <span className="ml-2 text-xs font-bold text-amber-700">⚠ bentrok</span>}
                        <span className="block text-xs text-muted">
                          {e.email ? e.email : "Email belum diisi"}
                          {meetingLinkOf(e, defaultMeeting) ? " · Zoom siap" : " · Link Zoom belum ada"}
                          {e.emailStatus === "terkirim" && (
                            <span className="ml-1 font-bold text-teal">· Undangan terkirim{e.emailSentAt ? ` ${`${formatTanggal(e.emailSentAt)} ${new Date(e.emailSentAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }).replace(":", ".")}`}` : ""}</span>
                          )}
                          {e.emailStatus === "gagal" && (
                            <span className="ml-1 font-bold text-rose-700">· Undangan gagal{e.emailError ? `: ${e.emailError}` : ""}</span>
                          )}
                          {e.pengingat && e.pengingat !== "Tidak ada" && <span> · Pengingat {e.pengingat}</span>}
                        </span>
                        {(e.kehadiran && e.kehadiran !== "Belum dicatat") || (e.hasil && e.hasil !== "Belum dinilai") || e.catatanHasil || needsFollowUp(e) || e.tindakLanjut === "Sudah" ? (
                          <span className="mt-1 block text-xs">
                            {e.kehadiran && e.kehadiran !== "Belum dicatat" && (
                              <span className={`mr-1.5 rounded-full px-2 py-0.5 font-bold ${e.kehadiran === "Hadir" ? "bg-teal/15 text-teal" : "bg-rose-100 text-rose-700"}`}>{e.kehadiran}</span>
                            )}
                            {e.hasil && e.hasil !== "Belum dinilai" && (
                              <span className="mr-1.5 rounded-full bg-violet-100 px-2 py-0.5 font-bold text-violet-700">{e.hasil}</span>
                            )}
                            {(e.tindakLanjut ?? "Belum") === "Belum" && needsFollowUp(e) && (
                              <span className="mr-1.5 rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">Perlu tindak lanjut</span>
                            )}
                            {e.tindakLanjut === "Sudah" && (
                              <span className="mr-1.5 rounded-full bg-teal/15 px-2 py-0.5 font-bold text-teal">Sudah ditindaklanjuti</span>
                            )}
                            {e.catatanHasil && <span className="text-muted">{e.catatanHasil}</span>}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-wrap justify-end gap-1">
                      {emailConfigured ? (
                        <button type="button" className={ghostClass} disabled={sending || !isValidEmail(e.email ?? "")}
                          title={isValidEmail(e.email ?? "") ? "Kirim undangan email berisi link Zoom" : "Isi email valid dulu"}
                          onClick={() => void sendInvites([e.id])}><Mail size={13} /> Kirim undangan</button>
                      ) : (
                        <a className={`${ghostClass} ${isValidEmail(e.email ?? "") ? "" : "pointer-events-none opacity-50"}`}
                          href={isValidEmail(e.email ?? "") ? inviteMailto(e, active.title, publicLink, defaultMeeting) : undefined}>
                          <Mail size={13} /> Email undangan</a>
                      )}
                      <a className={ghostClass} href={waUrlFor(e)} target="_blank" rel="noreferrer"
                        title={waPhoneFor(e).label}>
                        <MessageCircle size={13} /> WhatsApp</a>
                      <label className="flex items-center gap-1 text-[11px] font-semibold text-muted">Kehadiran
                        <select aria-label={`Kehadiran ${e.nama}`}
                          className="rounded-full border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-ink"
                          value={e.kehadiran ?? "Belum dicatat"}
                          onChange={(ev) => quickUpdate(e, {
                            kehadiran: ev.target.value,
                            status: ev.target.value === "Hadir" ? "Selesai" : ev.target.value === "Tidak hadir" ? "Tidak hadir" : e.status,
                          })}>
                          <option>Belum dicatat</option><option>Hadir</option><option>Tidak hadir</option><option>Izin</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1 text-[11px] font-semibold text-muted">Hasil
                        <select aria-label={`Hasil ${e.nama}`}
                          className="rounded-full border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-ink"
                          value={e.hasil ?? "Belum dinilai"}
                          onChange={(ev) => quickUpdate(e, { hasil: ev.target.value })}>
                          <option>Belum dinilai</option><option>Lolos</option><option>Perlu latihan lagi</option><option>Tidak lolos</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1 text-[11px] font-semibold text-muted">Tindak lanjut
                        <select aria-label={`Tindak lanjut ${e.nama}`}
                          className="rounded-full border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-ink"
                          value={e.tindakLanjut ?? "Belum"}
                          onChange={(ev) => quickUpdate(e, { tindakLanjut: ev.target.value })}>
                          <option value="Belum">Belum</option><option value="Sudah">Sudah</option><option value="Tidak perlu">Tidak perlu</option>
                        </select>
                      </label>
                      <button type="button" className={ghostClass} disabled={busy} onClick={() => startEdit(e)}>
                        <Pencil size={13} /> Edit agenda</button>
                      <button type="button" className={ghostClass} disabled={busy} title="Duplikat agenda ini ke form"
                        onClick={() => duplicateEntry(e)}>
                        <Copy size={13} /> Duplikat</button>
                      <button type="button" className={ghostClass} disabled={busy} title="Reschedule cepat: geser 1 hari"
                        onClick={() => shiftEntry(e, 1, 0)}>
                        +1 hari</button>
                      <button type="button" className={ghostClass} disabled={busy} title="Reschedule cepat: geser 30 menit"
                        onClick={() => shiftEntry(e, 0, 30)}>
                        +30 mnt</button>
                      <button type="button" aria-label="Hapus jadwal" className="rounded-lg p-2 text-muted hover:text-rose-700"
                        onClick={() => { if (window.confirm(`Hapus agenda ${e.nama} pada ${dateLabel(e.tanggal)}, ${timeRangeLabel(e)}?`)) void saveBoard(active.entries.filter((x) => x.id !== e.id)); }}>
                        <Trash2 size={15} /></button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------------- Gabungan modul ---------------- */

export default function Modules({ histories, bank, setBank, previewResults, template, role = "admin", view }: {
  histories: ConversionHistory[];
  bank: BankQuestion[];
  setBank: (b: BankQuestion[]) => void;
  previewResults: PreviewDocumentResult[];
  template: ExamTemplateConfig;
  role?: UserRole;
  view: string;
}) {
  const can = (menu: string) => view === menu && canAccessMenu(role, menu);
  return (
    <div className="mb-10 w-full space-y-6 px-4 sm:px-6 lg:px-8">
      {can("bank-soal") && <BankSoal bank={bank} setBank={setBank} previewResults={previewResults} />}
      {can("generator") && <GeneratorDokumen template={template} />}
      {can("paket-ujian") && <PaketUjian bank={bank} template={template} />}
      {can("analitik") && <Analitik histories={histories} bank={bank} />}
      {can("koreksi") && <Koreksi />}
      {can("jadwal-wawancara") && <JadwalWawancara />}
      {(can("data-siswa") || can("pengumuman")) && <StarEd view={view} />}
      {can("presensi") && <Presensi />}
      {can("jadwal-kelas") && <JadwalKelas />}
      {can("spp") && <PembayaranSpp />}
      {can("tryout") && <TryOutHasil bank={bank} />}
      {can("materi") && <MateriTugas />}
      {can("pendaftaran") && <PendaftaranSiswa />}
      {can("catatan") && <Catatan />}
    </div>
  );
}
