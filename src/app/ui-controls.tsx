"use client";
import { CalendarDays, Check, Clock3 } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { formatTanggal } from "@/lib/format-date";

const pad = (n: number) => String(n).padStart(2, "0");
const toValue = (h: number, m: number) => `${pad(h)}:${pad(m)}`;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const QUICK_TIMES = ["07:00", "08:00", "09:00", "13:00", "15:30", "19:00"];
const STEPS = [-15, -5, 5, 15];

/**
 * Urai jam ketikan: "08:30", "8.30", "830", "0830", atau "8" (= 08:00).
 * Mengembalikan null bila di luar rentang jam 00–23 / menit 00–59.
 */
function parseTime(raw: string): { h: number; m: number } | null {
  const text = raw.trim();
  const match = /^(\d{1,2})(?:[:.](\d{1,2}))?$/.exec(text) ?? /^(\d{1,2})(\d{2})$/.exec(text);
  if (!match) return null;
  const h = Number(match[1]);
  const m = match[2] === undefined ? 0 : Number(match[2]);
  return h <= 23 && m <= 59 ? { h, m } : null;
}

/**
 * Pemilih jam presisi (pengganti roda scroll yang sering terlewat):
 * grid jam 0–23, grid menit kelipatan 5, ketik manual HH:MM / 8.30,
 * langkah ±5/±15 menit, dan jam cepat. Nilai tetap "HH:MM".
 */
export function TimePicker({ value, onChange, label }: {
  value: string; onChange: (v: string) => void; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const discardDraft = useRef(false);
  const inputId = useId();
  const errorId = useId();

  const parsed = value ? parseTime(value) : null;
  const h = parsed?.h ?? 8;
  const m = parsed?.m ?? 0;

  const apply = (nextH: number, nextM: number) => {
    const next = toValue(nextH, nextM);
    setDraft(next);
    setError(null);
    onChange(next);
  };

  /** Terapkan ketikan manual. Kosong = batalkan ketikan, nilai lama tetap. */
  const commitDraft = (closeAfter: boolean): boolean => {
    const text = draft.trim();
    if (!text) {
      setDraft(parsed ? toValue(parsed.h, parsed.m) : "");
      setError(null);
      if (closeAfter) setOpen(false);
      return true;
    }
    const next = parseTime(text);
    if (!next) {
      setError("Format jam tidak valid. Contoh: 08:30 atau 8.30 (jam 00–23, menit 00–59).");
      return false;
    }
    if (parsed && next.h === parsed.h && next.m === parsed.m) {
      setDraft(toValue(next.h, next.m));
      setError(null);
    } else {
      apply(next.h, next.m);
    }
    if (closeAfter) setOpen(false);
    return true;
  };

  // Draft ketik mengikuti nilai terpilih setiap popover dibuka / nilai berubah
  // (klik grid, langkah, jam cepat), tanpa menimpa ketikan yang sedang berjalan.
  useEffect(() => {
    if (open) {
      setDraft(parsed ? toValue(parsed.h, parsed.m) : "");
      setError(null);
    }
    // parsed diturunkan dari value; cukup picu saat open/value berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        commitDraft(false); // ketikan valid ikut diterapkan saat klik di luar
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        discardDraft.current = true;
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
    // commitDraft membaca draft/value terbaru; pasang ulang listener tiap berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft, value]);

  const toggle = () => {
    if (!open && ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 16);
      setAlignRight(rect.left + width > window.innerWidth - 8 && rect.right - width >= 8);
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUp(spaceBelow < 480 && rect.top > spaceBelow);
    }
    setOpen((o) => !o);
  };

  const step = (delta: number) => {
    const total = (((h * 60 + m + delta) % 1440) + 1440) % 1440;
    apply(Math.floor(total / 60), total % 60);
  };

  /** Navigasi panah/Home/End antar tombol grid (Enter/Spasi memilih). */
  const gridKeys = (cols: number) => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const deltas: Record<string, number> = {
      ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols,
    };
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    let target: number | null = null;
    if (e.key in deltas) target = index + deltas[e.key];
    else if (e.key === "Home") target = 0;
    else if (e.key === "End") target = buttons.length - 1;
    if (target === null) return;
    e.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, target))]?.focus();
  };

  const sectionLabel = "text-[11px] font-bold uppercase tracking-wide text-rose-400";
  const cellClass = (selected: boolean) =>
    `h-9 rounded-xl text-sm tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ${
      selected
        ? "bg-gradient-to-b from-rose-500 to-pink-600 font-extrabold text-white shadow-md shadow-rose-300/60"
        : "bg-white/70 font-semibold text-slate-600 shadow-sm ring-1 ring-rose-100/80 hover:bg-rose-50 hover:text-rose-600 active:scale-95"
    }`;

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={label ?? "Pilih jam"} aria-haspopup="dialog" aria-expanded={open}
        onClick={toggle}
        className="flex w-full items-center justify-between rounded-2xl border border-rose-100 bg-white/80 px-3 py-2 text-sm font-bold tabular-nums text-ink shadow-sm outline-none transition hover:border-rose-200 focus:border-rose-300">
        <span className={parsed ? "" : "text-slate-400"}>
          {parsed ? `${pad(h)}.${pad(m)}` : value || "Pilih jam"}
        </span>
        <Clock3 size={16} className="text-rose-400" />
      </button>
      {open && (
        <div role="dialog" aria-label={label ?? "Pilih jam"}
          className={`absolute z-40 w-[320px] max-w-[calc(100vw-1rem)] rounded-[28px] border border-white/70 bg-white/85 p-3.5 shadow-2xl shadow-rose-200/50 backdrop-blur-2xl ${
            alignRight ? "right-0" : "left-0"
          } ${openUp ? "bottom-full mb-2" : "top-full mt-2"}`}>
          {/* Kepala: jam terpilih + ketik manual */}
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className={sectionLabel}>{label ?? "Pilih jam"}</div>
              <div className="text-3xl font-extrabold leading-tight tabular-nums text-ink">
                {parsed ? `${pad(h)}.${pad(m)}` : "--.--"}
              </div>
            </div>
            <div className="w-[132px] shrink-0">
              <label htmlFor={inputId} className={`${sectionLabel} mb-1 block`}>Ketik jam</label>
              <div className="flex gap-1">
                <input id={inputId} value={draft} inputMode="numeric" autoComplete="off"
                  placeholder="08:30" title="Contoh: 08:30 atau 8.30"
                  aria-label="Ketik jam, format HH:MM"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  onChange={(e) => { setDraft(e.target.value); if (error) setError(null); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitDraft(true); } }}
                  onBlur={() => {
                    if (discardDraft.current) { discardDraft.current = false; return; }
                    commitDraft(false);
                  }}
                  className={`w-full min-w-0 rounded-xl border bg-white/80 px-2.5 py-2 text-center text-sm font-bold tabular-nums text-ink shadow-sm outline-none transition placeholder:font-semibold placeholder:text-slate-300 focus:border-rose-300 focus:ring-2 focus:ring-rose-100 ${
                    error ? "border-rose-400 ring-2 ring-rose-100" : "border-rose-100"
                  }`} />
                <button type="button" aria-label="Terapkan jam yang diketik" title="Terapkan"
                  onClick={() => commitDraft(true)}
                  className="shrink-0 rounded-xl bg-gradient-to-b from-rose-500 to-pink-600 px-2.5 text-white shadow-md shadow-rose-300/60 transition hover:brightness-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
                  <Check size={16} />
                </button>
              </div>
            </div>
          </div>
          {error && (
            <p id={errorId} role="alert"
              className="mt-2 rounded-xl bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 ring-1 ring-rose-100">
              {error}
            </p>
          )}

          {/* Langkah menit (memutar melewati tengah malam) */}
          <div className="mt-3 grid grid-cols-4 gap-1" aria-label="Geser menit">
            {STEPS.map((s) => (
              <button key={s} type="button" onClick={() => step(s)}
                aria-label={`${s > 0 ? "Tambah" : "Kurangi"} ${Math.abs(s)} menit`}
                className="rounded-full bg-rose-50 px-2 py-1.5 text-[11px] font-bold tabular-nums text-rose-600 ring-1 ring-rose-100 transition hover:bg-rose-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
                {s > 0 ? `+${s}` : `−${Math.abs(s)}`} mnt
              </button>
            ))}
          </div>

          {/* Grid jam 0–23 */}
          <div className={`${sectionLabel} mb-1.5 mt-3`}>Jam</div>
          <div className="grid grid-cols-6 gap-1" role="group" aria-label="Pilih jam" onKeyDown={gridKeys(6)}>
            {HOURS.map((n) => (
              <button key={n} type="button" onClick={() => apply(n, m)}
                aria-label={`Jam ${pad(n)}`} aria-pressed={parsed !== null && n === h}
                className={cellClass(parsed !== null && n === h)}>
                {pad(n)}
              </button>
            ))}
          </div>

          {/* Grid menit kelipatan 5 */}
          <div className="mb-1.5 mt-3 flex items-baseline justify-between">
            <span className={sectionLabel}>Menit · kelipatan 5</span>
            {parsed && m % 5 !== 0 && (
              <span className="text-[11px] font-semibold tabular-nums text-amber-600">
                menit kini :{pad(m)} — ketik untuk presisi
              </span>
            )}
          </div>
          <div className="grid grid-cols-6 gap-1" role="group" aria-label="Pilih menit" onKeyDown={gridKeys(6)}>
            {MINUTES.map((n) => (
              <button key={n} type="button" onClick={() => apply(h, n)}
                aria-label={`Menit ${pad(n)}`} aria-pressed={parsed !== null && n === m}
                className={cellClass(parsed !== null && n === m)}>
                {pad(n)}
              </button>
            ))}
          </div>

          {/* Jam cepat + selesai */}
          <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-rose-100/80 pt-3">
            <span className={`${sectionLabel} mr-1`}>Cepat</span>
            {QUICK_TIMES.map((t) => {
              const p = parseTime(t)!;
              const selected = parsed !== null && p.h === h && p.m === m;
              return (
                <button key={t} type="button" aria-pressed={selected}
                  onClick={() => { apply(p.h, p.m); setOpen(false); }}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ${
                    selected
                      ? "bg-gradient-to-b from-rose-500 to-pink-600 text-white shadow-md shadow-rose-300/60"
                      : "bg-rose-50 text-rose-600 ring-1 ring-rose-100 hover:bg-rose-100"
                  }`}>
                  {t.replace(":", ".")}
                </button>
              );
            })}
            <button type="button" onClick={() => commitDraft(true)}
              className="ml-auto rounded-full bg-gradient-to-b from-rose-500 to-pink-600 px-3.5 py-1.5 text-[11px] font-bold text-white shadow-md shadow-rose-300/60 transition hover:brightness-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
              Selesai
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Pilihan tanggal dengan tampilan "17 Desember 2026". */
export function DateField({ value, onChange, label, className }: {
  value: string; onChange: (v: string) => void; label?: string; className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className={`relative block ${className ?? ""}`}>
      <button type="button" aria-label={label ?? "Pilih tanggal"}
        onClick={() => { try { ref.current?.showPicker(); } catch { ref.current?.focus(); } }}
        className="flex w-full items-center justify-between gap-2 rounded-2xl border border-rose-100 bg-white/80 px-3 py-2 text-left text-sm font-semibold text-ink shadow-sm outline-none focus:border-rose-300">
        <span className={value ? "" : "text-slate-400"}>{value ? formatTanggal(value) : "Pilih tanggal"}</span>
        <CalendarDays size={16} className="shrink-0 text-rose-400" />
      </button>
      <input ref={ref} type="date" aria-hidden tabIndex={-1} value={value}
        onChange={(e) => onChange(e.target.value)}
        className="pointer-events-none absolute inset-0 opacity-0" />
      {value && (
        <button type="button" aria-label="Kosongkan tanggal" onClick={() => onChange("")}
          className="absolute -right-1 -top-2 rounded-full bg-rose-100 px-1.5 text-[10px] font-bold text-rose-600">×</button>
      )}
    </span>
  );
}
