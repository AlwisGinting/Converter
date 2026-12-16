"use client";

/**
 * Catatan & Alarm — catatan pribadi per user, tersinkron ke Supabase
 * lewat /api/sync (kunci "catatan") dengan localStorage sebagai cache.
 * Tiap catatan bisa diberi alarm tanggal+jam; saat waktunya tiba dan
 * aplikasi terbuka, muncul notifikasi browser + banner di aplikasi
 * dengan tombol Selesai / Tunda.
 */
import {
  AlarmClock, Bell, BellRing, Check, NotebookPen, Pin, PinOff, Plus,
  Search, StickyNote, Timer, Trash2, X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadSynced, saveSynced } from "@/lib/sync-client";
import { DateField, TimePicker } from "./ui-controls";
import { formatTanggal } from "@/lib/format-date";

export interface NoteItem {
  id: string;
  title: string;
  body: string;
  color: string;
  label: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  /** Alarm: tanggal "YYYY-MM-DD" + jam "HH:MM" (kosong = tanpa alarm). */
  alarmDate: string;
  alarmTime: string;
  /** aktif = menunggu bunyi · selesai = sudah ditangani · ditunda = snooze. */
  alarmStatus: "aktif" | "selesai" | "ditunda" | "";
  /** Waktu bunyi berikutnya setelah ditunda (ISO), bila ada. */
  snoozedUntil: string;
}

const NOTES_KEY = "stared-catatan";
const ALARM_SEEN_KEY = "stared-alarm-catatan-terlihat";

const COLORS: Array<{ id: string; label: string; card: string; dot: string }> = [
  { id: "rose", label: "Rose", card: "border-rose-200 bg-rose-50/70", dot: "bg-rose-400" },
  { id: "lavender", label: "Lavender", card: "border-violet-200 bg-violet-50/70", dot: "bg-violet-400" },
  { id: "peach", label: "Peach", card: "border-orange-200 bg-orange-50/70", dot: "bg-orange-400" },
  { id: "mint", label: "Mint", card: "border-emerald-200 bg-emerald-50/70", dot: "bg-emerald-400" },
  { id: "sky", label: "Sky", card: "border-sky-200 bg-sky-50/70", dot: "bg-sky-400" },
  { id: "kuning", label: "Kuning", card: "border-amber-200 bg-amber-50/70", dot: "bg-amber-400" },
];
const colorOf = (id: string) => COLORS.find((c) => c.id === id) ?? COLORS[0];

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:border-teal";
const labelClass = "mb-1 block text-xs font-semibold text-muted";
const btnClass = "inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50";
const ghostClass = "inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm disabled:opacity-50";

function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

export function alarmWhen(note: NoteItem): Date | null {
  if (note.alarmStatus === "ditunda" && note.snoozedUntil) {
    const d = new Date(note.snoozedUntil);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (!note.alarmDate || !note.alarmTime) return null;
  const d = new Date(`${note.alarmDate}T${note.alarmTime}:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function alarmLabel(note: NoteItem): string {
  const when = alarmWhen(note);
  if (!when) return "";
  const jam = `${String(when.getHours()).padStart(2, "0")}.${String(when.getMinutes()).padStart(2, "0")}`;
  return `${formatTanggal(when.toISOString())}, ${jam}`;
}

function normalizeNotes(value: unknown): NoteItem[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).map((raw) => {
    const n = (raw ?? {}) as Partial<NoteItem>;
    const str = (v: unknown, max = 5000) => (typeof v === "string" ? v.slice(0, max) : "");
    return {
      id: str(n.id, 100) || uid(),
      title: str(n.title, 200),
      body: str(n.body, 10000),
      color: COLORS.some((c) => c.id === n.color) ? (n.color as string) : "rose",
      label: str(n.label, 60),
      pinned: Boolean(n.pinned),
      createdAt: str(n.createdAt, 60) || new Date().toISOString(),
      updatedAt: str(n.updatedAt, 60) || new Date().toISOString(),
      alarmDate: /^\d{4}-\d{2}-\d{2}$/.test(str(n.alarmDate, 20)) ? str(n.alarmDate, 20) : "",
      alarmTime: /^\d{1,2}:\d{2}$/.test(str(n.alarmTime, 10)) ? str(n.alarmTime, 10) : "",
      alarmStatus: (["aktif", "selesai", "ditunda"].includes(n.alarmStatus ?? "") ? n.alarmStatus : "") as NoteItem["alarmStatus"],
      snoozedUntil: str(n.snoozedUntil, 60),
    };
  }).filter((n) => n.title.trim() || n.body.trim());
}

export function useNotes() {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let local: NoteItem[] | null = null;
    try {
      const raw = localStorage.getItem(NOTES_KEY);
      if (raw) { local = normalizeNotes(JSON.parse(raw)); setNotes(local); }
    } catch { /* abaikan */ }
    void loadSynced<NoteItem[]>("catatan", local).then((synced) => {
      if (Array.isArray(synced)) {
        const clean = normalizeNotes(synced);
        setNotes(clean);
        try { localStorage.setItem(NOTES_KEY, JSON.stringify(clean)); } catch { /* abaikan */ }
      }
      setLoaded(true);
    });
  }, []);
  const update = (next: NoteItem[]) => {
    setNotes(next);
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(next)); } catch { /* abaikan */ }
    saveSynced("catatan", next);
  };
  return { notes, setNotes: update, loaded };
}

/**
 * Penjaga alarm global: dipasang sekali di shell aplikasi. Memeriksa
 * catatan tiap 20 detik; alarm yang waktunya tiba memunculkan banner
 * di aplikasi + notifikasi browser (bila diizinkan), sekali per alarm.
 */
export function NotesAlarmWatcher() {
  const { notes, setNotes } = useNotes();
  const [ringing, setRinging] = useState<NoteItem[]>([]);
  const notesRef = useRef(notes);
  notesRef.current = notes;

  useEffect(() => {
    const check = () => {
      const now = Date.now();
      let seen: string[] = [];
      try { seen = JSON.parse(localStorage.getItem(ALARM_SEEN_KEY) || "[]") as string[]; } catch { seen = []; }
      const seenSet = new Set(seen);
      const due = notesRef.current.filter((n) => {
        if (n.alarmStatus !== "aktif" && n.alarmStatus !== "ditunda") return false;
        const when = alarmWhen(n);
        return when !== null && when.getTime() <= now && !seenSet.has(`${n.id}:${when.toISOString()}`);
      });
      if (due.length === 0) return;
      const fresh = due.map((n) => `${n.id}:${alarmWhen(n)!.toISOString()}`);
      try { localStorage.setItem(ALARM_SEEN_KEY, JSON.stringify([...seen, ...fresh].slice(-200))); } catch { /* abaikan */ }
      setRinging((prev) => {
        const ids = new Set(prev.map((n) => n.id));
        return [...prev, ...due.filter((n) => !ids.has(n.id))];
      });
      if ("Notification" in window && Notification.permission === "granted") {
        for (const n of due) {
          try {
            const notif = new Notification(`Alarm catatan — ${n.title || "Catatan"}`, {
              body: n.body.slice(0, 140) || "Waktunya membuka catatan ini.",
              tag: `stared-alarm-${n.id}`,
            });
            notif.onclick = () => { window.focus(); window.location.hash = "catatan"; notif.close(); };
          } catch { /* notifikasi opsional */ }
        }
      }
    };
    check();
    const timer = window.setInterval(check, 20_000);
    return () => window.clearInterval(timer);
  }, []);

  if (ringing.length === 0) return null;

  const settle = (note: NoteItem, action: "selesai" | "tunda-10" | "tunda-60") => {
    const next = notesRef.current.map((n) => {
      if (n.id !== note.id) return n;
      if (action === "selesai") return { ...n, alarmStatus: "selesai" as const, snoozedUntil: "", updatedAt: new Date().toISOString() };
      const minutes = action === "tunda-10" ? 10 : 60;
      return {
        ...n, alarmStatus: "ditunda" as const,
        snoozedUntil: new Date(Date.now() + minutes * 60_000).toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });
    setNotes(next);
    setRinging((prev) => prev.filter((n) => n.id !== note.id));
  };

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 space-y-2 sm:left-auto sm:right-5 sm:w-96" role="alert" aria-live="assertive">
      {ringing.map((n) => (
        <div key={n.id} className="rounded-3xl border border-rose-200 bg-white/95 p-4 shadow-2xl backdrop-blur">
          <p className="flex items-center gap-2 text-sm font-bold text-rose-700">
            <BellRing size={16} className="animate-pulse" /> Alarm catatan · {alarmLabel(n)}
          </p>
          <p className="mt-1 text-sm font-bold">{n.title || "Catatan tanpa judul"}</p>
          {n.body && <p className="mt-0.5 line-clamp-3 text-xs leading-5 text-muted">{n.body}</p>}
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button type="button" className={btnClass} onClick={() => settle(n, "selesai")}>
              <Check size={13} /> Selesai</button>
            <button type="button" className={ghostClass} onClick={() => settle(n, "tunda-10")}>
              <Timer size={13} /> Tunda 10 mnt</button>
            <button type="button" className={ghostClass} onClick={() => settle(n, "tunda-60")}>
              <Timer size={13} /> Tunda 1 jam</button>
            <a href="#catatan" className={ghostClass} onClick={() => setRinging((prev) => prev.filter((x) => x.id !== n.id))}>
              Buka catatan</a>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Ringkasan catatan + alarm mendatang untuk dashboard. */
export function NotesSummary() {
  const { notes } = useNotes();
  const now = Date.now();
  const upcoming = notes
    .filter((n) => (n.alarmStatus === "aktif" || n.alarmStatus === "ditunda"))
    .map((n) => ({ note: n, when: alarmWhen(n) }))
    .filter((x): x is { note: NoteItem; when: Date } => x.when !== null)
    .sort((a, b) => a.when.getTime() - b.when.getTime());
  const pinned = notes.filter((n) => n.pinned);
  const recent = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  return (
    <div className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold">
          <NotebookPen size={16} className="text-teal" /> Catatan &amp; Alarm
          <span className="rounded-full bg-teal/10 px-2 py-0.5 text-[11px] font-bold text-teal">{notes.length} catatan</span>
          {pinned.length > 0 && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">{pinned.length} disematkan</span>}
        </p>
        <a href="#catatan" className="text-xs font-bold text-teal">Buka catatan →</a>
      </div>
      {notes.length === 0 ? (
        <p className="mt-1 text-xs text-muted">Belum ada catatan. Buat catatan pertama dan beri alarm bila perlu diingatkan.</p>
      ) : (
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div>
            <p className="text-xs font-bold text-teal">Alarm mendatang ({upcoming.length})</p>
            {upcoming.length === 0
              ? <p className="mt-1 text-xs text-muted">Tidak ada alarm aktif.</p>
              : <ul className="mt-1.5 space-y-1 text-xs text-muted">
                  {upcoming.slice(0, 5).map(({ note, when }) => (
                    <li key={note.id} className="flex items-center gap-1.5 truncate">
                      <AlarmClock size={13} className={when.getTime() <= now ? "shrink-0 text-rose-600" : "shrink-0 text-teal"} />
                      <span className="truncate"><b className="text-ink">{note.title || "Tanpa judul"}</b> · {alarmLabel(note)}{note.alarmStatus === "ditunda" ? " (ditunda)" : ""}</span>
                    </li>
                  ))}
                </ul>}
          </div>
          <div>
            <p className="text-xs font-bold text-teal">Catatan terakhir</p>
            <ul className="mt-1.5 space-y-1 text-xs text-muted">
              {recent.map((n) => (
                <li key={n.id} className="flex items-center gap-1.5 truncate">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${colorOf(n.color).dot}`} />
                  <span className="truncate"><b className="text-ink">{n.title || "Tanpa judul"}</b>{n.label ? ` · ${n.label}` : ""}{n.pinned ? " · 📌" : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

const emptyForm = { title: "", body: "", color: "rose", label: "", pinned: false, alarmDate: "", alarmTime: "" };

export default function Catatan() {
  const { notes, setNotes, loaded } = useNotes();
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [labelFilter, setLabelFilter] = useState("");
  const [onlyAlarm, setOnlyAlarm] = useState(false);
  const [notice, setNotice] = useState("");
  const [notifPerm, setNotifPerm] = useState("default");
  useEffect(() => { if ("Notification" in window) setNotifPerm(Notification.permission); }, []);

  const labels = useMemo(() => [...new Set(notes.map((n) => n.label).filter(Boolean))].sort(), [notes]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...notes]
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
      .filter((n) =>
        (!labelFilter || n.label === labelFilter)
        && (!onlyAlarm || n.alarmStatus === "aktif" || n.alarmStatus === "ditunda")
        && (!q || `${n.title} ${n.body} ${n.label}`.toLowerCase().includes(q)));
  }, [notes, query, labelFilter, onlyAlarm]);
  const upcoming = useMemo(() => notes
    .filter((n) => n.alarmStatus === "aktif" || n.alarmStatus === "ditunda")
    .map((n) => ({ note: n, when: alarmWhen(n) }))
    .filter((x): x is { note: NoteItem; when: Date } => x.when !== null)
    .sort((a, b) => a.when.getTime() - b.when.getTime()), [notes]);

  const resetForm = () => { setForm(emptyForm); setEditingId(null); };

  const save = () => {
    if (!form.title.trim() && !form.body.trim()) { setNotice("Judul atau isi catatan wajib diisi."); return; }
    if ((form.alarmDate && !form.alarmTime) || (!form.alarmDate && form.alarmTime)) {
      setNotice("Alarm butuh tanggal dan jam sekaligus — isi keduanya atau kosongkan keduanya."); return;
    }
    const nowIso = new Date().toISOString();
    const previous = editingId ? notes.find((n) => n.id === editingId) : undefined;
    const alarmChanged = !previous || previous.alarmDate !== form.alarmDate || previous.alarmTime !== form.alarmTime;
    const item: NoteItem = {
      id: editingId ?? uid(),
      title: form.title.trim(), body: form.body.trim(), color: form.color,
      label: form.label.trim(), pinned: form.pinned,
      createdAt: previous?.createdAt ?? nowIso, updatedAt: nowIso,
      alarmDate: form.alarmDate, alarmTime: form.alarmTime,
      alarmStatus: form.alarmDate && form.alarmTime
        ? (alarmChanged ? "aktif" : (previous?.alarmStatus === "selesai" ? "aktif" : previous?.alarmStatus || "aktif"))
        : "",
      snoozedUntil: alarmChanged ? "" : (previous?.snoozedUntil ?? ""),
    };
    setNotes(editingId ? notes.map((n) => (n.id === editingId ? item : n)) : [item, ...notes]);
    setNotice(editingId ? "Catatan diperbarui dan tersinkron." : "Catatan ditambahkan dan tersinkron.");
    resetForm();
  };

  const startEdit = (n: NoteItem) => {
    setEditingId(n.id);
    setForm({ title: n.title, body: n.body, color: n.color, label: n.label, pinned: n.pinned, alarmDate: n.alarmDate, alarmTime: n.alarmTime });
    window.setTimeout(() => document.getElementById("form-catatan")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const patch = (n: NoteItem, changes: Partial<NoteItem>) => {
    setNotes(notes.map((x) => (x.id === n.id ? { ...x, ...changes, updatedAt: new Date().toISOString() } : x)));
  };

  const enableNotifications = async () => {
    if (!("Notification" in window)) return;
    setNotifPerm(await Notification.requestPermission());
  };

  return (
    <section id="catatan" className="scroll-mt-24 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
      <div className="flex items-center gap-3">
        <NotebookPen className="text-teal" size={20} />
        <h2 className="text-lg font-bold">Catatan &amp; Alarm</h2>
      </div>
      <p className="mt-1 text-sm text-muted">
        Catatan pribadi dengan warna, label, dan sematan — tersinkron antar perangkat. Beri alarm tanggal dan jam,
        nanti muncul notifikasi dan banner pengingat saat waktunya tiba selama aplikasi terbuka.
      </p>
      {notice && <p className="mt-3 rounded-xl bg-teal/10 px-3 py-2 text-xs font-semibold text-teal">{notice}</p>}
      {"Notification" in window && notifPerm !== "granted" && (
        <button type="button" onClick={() => void enableNotifications()}
          className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-rose-600 shadow-sm ring-1 ring-rose-100 transition hover:bg-rose-50">
          <Bell size={13} /> {notifPerm === "denied" ? "Notifikasi alarm diblokir browser — banner di aplikasi tetap muncul" : "Aktifkan notifikasi alarm catatan"}
        </button>
      )}
      {upcoming.length > 0 && (
        <div className="mt-4 rounded-2xl border border-teal/25 bg-teal/5 p-3">
          <p className="flex items-center gap-1.5 text-xs font-bold text-teal"><AlarmClock size={14} /> Alarm mendatang ({upcoming.length})</p>
          <ul className="mt-2 space-y-1 text-xs text-muted">
            {upcoming.slice(0, 6).map(({ note }) => (
              <li key={note.id} className="flex flex-wrap items-center justify-between gap-2">
                <span><b className="text-ink">{note.title || "Tanpa judul"}</b> · {alarmLabel(note)}{note.alarmStatus === "ditunda" ? " (ditunda)" : ""}</span>
                <span className="flex gap-1.5">
                  <button type="button" className={ghostClass} onClick={() => patch(note, { alarmStatus: "selesai", snoozedUntil: "" })}>
                    <Check size={12} /> Selesai</button>
                  <button type="button" className={ghostClass}
                    onClick={() => patch(note, { alarmStatus: "ditunda", snoozedUntil: new Date(Date.now() + 60 * 60_000).toISOString() })}>
                    <Timer size={12} /> Tunda 1 jam</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div id="form-catatan" className={`mt-5 scroll-mt-24 rounded-3xl border p-4 sm:p-5 ${editingId ? "border-teal/50 bg-teal/5" : "border-slate-100"}`}>
        <h3 className="text-sm font-bold">{editingId ? "Edit catatan" : "Catatan baru"}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="sm:col-span-2"><span className={labelClass}>Judul</span>
            <input className={inputClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="mis. Ingatkan SPP kelas 9" /></label>
          <label><span className={labelClass}>Label</span>
            <input className={inputClass} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })}
              placeholder="mis. SPP, Wawancara, Pribadi" list="label-catatan" />
            <datalist id="label-catatan">{labels.map((l) => <option key={l} value={l} />)}</datalist></label>
          <div><span className={labelClass}>Warna</span>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {COLORS.map((c) => (
                <button key={c.id} type="button" title={c.label} aria-label={`Warna ${c.label}`} aria-pressed={form.color === c.id}
                  onClick={() => setForm({ ...form, color: c.id })}
                  className={`h-7 w-7 rounded-full ${c.dot} shadow-sm transition ${form.color === c.id ? "ring-2 ring-teal ring-offset-2" : "opacity-70 hover:opacity-100"}`} />
              ))}
            </div></div>
          <label className="sm:col-span-2 lg:col-span-4"><span className={labelClass}>Isi catatan</span>
            <textarea className={`${inputClass} leading-6`} rows={4} value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="Tulis catatanmu di sini…" /></label>
          <div><span className={labelClass}>Tanggal alarm (opsional)</span>
            <DateField value={form.alarmDate} onChange={(v) => setForm({ ...form, alarmDate: v })} label="Tanggal alarm catatan" /></div>
          <div><span className={labelClass}>Jam alarm</span>
            <TimePicker label="Jam alarm catatan" value={form.alarmTime} onChange={(v) => setForm({ ...form, alarmTime: v })} /></div>
          <div className="flex flex-wrap items-end gap-2 pb-1">
            <button type="button" aria-pressed={form.pinned} onClick={() => setForm({ ...form, pinned: !form.pinned })}
              className={`${form.pinned ? btnClass : ghostClass}`}>
              {form.pinned ? <Pin size={13} /> : <PinOff size={13} />} {form.pinned ? "Disematkan" : "Sematkan"}</button>
            {(form.alarmDate || form.alarmTime) && (
              <button type="button" className={ghostClass} onClick={() => setForm({ ...form, alarmDate: "", alarmTime: "" })}>
                <X size={13} /> Hapus alarm</button>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnClass} onClick={save}>
            <Plus size={14} /> {editingId ? "Simpan perubahan" : "Tambah catatan"}</button>
          {editingId && <button type="button" className={ghostClass} onClick={resetForm}>Batal edit</button>}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-end gap-2">
        <label className="relative min-w-52 flex-1">
          <span className={labelClass}>Cari catatan</span>
          <Search size={14} className="pointer-events-none absolute bottom-3 left-3 text-muted" />
          <input className={`${inputClass} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Judul, isi, atau label…" />
        </label>
        <label><span className={labelClass}>Label</span>
          <select className={inputClass} value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)}>
            <option value="">Semua label</option>
            {labels.map((l) => <option key={l} value={l}>{l}</option>)}
          </select></label>
        <button type="button" aria-pressed={onlyAlarm} onClick={() => setOnlyAlarm((v) => !v)}
          className={onlyAlarm ? btnClass : ghostClass}>
          <AlarmClock size={13} /> Alarm aktif saja</button>
      </div>

      {!loaded && notes.length === 0
        ? <p className="mt-4 text-sm text-muted">Memuat catatan…</p>
        : filtered.length === 0
          ? <p className="mt-4 flex items-center gap-2 text-sm text-muted"><StickyNote size={16} />
              {notes.length === 0 ? "Belum ada catatan. Buat catatan pertamamu di atas." : "Tidak ada catatan yang cocok dengan pencarian/filter ini."}</p>
          : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((n) => (
                <article key={n.id} className={`flex flex-col rounded-3xl border p-4 shadow-sm ${colorOf(n.color).card}`}>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="min-w-0 text-sm font-bold">{n.title || "Tanpa judul"}</h3>
                    <button type="button" aria-label={n.pinned ? "Lepas sematan" : "Sematkan catatan"}
                      title={n.pinned ? "Lepas sematan" : "Sematkan"}
                      className={`shrink-0 rounded-lg p-1.5 ${n.pinned ? "text-rose-600" : "text-muted hover:text-rose-600"}`}
                      onClick={() => patch(n, { pinned: !n.pinned })}>
                      {n.pinned ? <Pin size={15} /> : <PinOff size={15} />}
                    </button>
                  </div>
                  {n.body && <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted">{n.body}</p>}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {n.label && <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-bold text-teal">{n.label}</span>}
                    {(n.alarmStatus === "aktif" || n.alarmStatus === "ditunda") && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                        <AlarmClock size={11} /> {alarmLabel(n)}{n.alarmStatus === "ditunda" ? " (ditunda)" : ""}
                      </span>
                    )}
                    {n.alarmStatus === "selesai" && n.alarmDate && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-teal/15 px-2 py-0.5 text-[11px] font-bold text-teal">
                        <Check size={11} /> Alarm selesai
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-[11px] text-muted">Diperbarui {formatTanggal(n.updatedAt)}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5 pt-1 mt-auto">
                    <button type="button" className={ghostClass} onClick={() => startEdit(n)}>Edit</button>
                    {(n.alarmStatus === "aktif" || n.alarmStatus === "ditunda") && (
                      <>
                        <button type="button" className={ghostClass} onClick={() => patch(n, { alarmStatus: "selesai", snoozedUntil: "" })}>
                          <Check size={12} /> Alarm selesai</button>
                        <button type="button" className={ghostClass}
                          onClick={() => patch(n, { alarmStatus: "ditunda", snoozedUntil: new Date(Date.now() + 60 * 60_000).toISOString() })}>
                          <Timer size={12} /> Tunda 1 jam</button>
                      </>
                    )}
                    <button type="button" aria-label={`Hapus catatan ${n.title}`} title="Hapus catatan"
                      className="rounded-lg p-2 text-muted hover:text-rose-700"
                      onClick={() => { if (window.confirm(`Hapus catatan "${n.title || "Tanpa judul"}"?`)) setNotes(notes.filter((x) => x.id !== n.id)); }}>
                      <Trash2 size={15} /></button>
                  </div>
                </article>
              ))}
            </div>
          )}
    </section>
  );
}
