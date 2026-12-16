"use client";
import { CalendarDays, Check, ChevronDown, ChevronUp, Clock3, Grid3x3, MoveVertical } from "lucide-react";
import {
  useEffect, useId, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from "react";
import { formatTanggal } from "@/lib/format-date";

const pad = (n: number) => String(n).padStart(2, "0");
const toValue = (h: number, m: number) => `${pad(h)}:${pad(m)}`;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const QUICK_TIMES = ["07:00", "08:00", "09:00", "13:00", "15:30", "19:00"];
const STEPS = [-15, -5, 5, 15];
const ITEM_H = 38;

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

const wrapIndex = (i: number, len: number) => ((i % len) + len) % len;

/**
 * Roda jam/menit ala alarm iOS yang presisi:
 * klik-tahan lalu geser (drag) ke atas/bawah, scroll roda mouse,
 * klik angka tetangga, atau tombol panah saat fokus. Nilai menempel
 * (snap) per langkah dan langsung diterapkan, jadi tidak terlewat.
 */
function DragWheel({ values, selected, onSelect, ariaLabel }: {
  values: number[]; selected: number; onSelect: (v: number) => void; ariaLabel: string;
}) {
  const len = values.length;
  const selectedIndex = Math.max(0, values.indexOf(selected));
  const [shift, setShift] = useState(0); // geseran visual px selama drag
  const [settling, setSettling] = useState(false);
  const drag = useRef<{ startY: number; startIndex: number; moved: boolean } | null>(null);
  const wheelAcc = useRef(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const selectIndex = (i: number) => onSelect(values[wrapIndex(i, len)]);

  // Scroll roda mouse: 1 langkah per ±40px akumulasi, halaman tidak ikut scroll.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      wheelAcc.current += e.deltaY;
      const steps = Math.trunc(wheelAcc.current / 40);
      if (steps !== 0) {
        wheelAcc.current -= steps * 40;
        selectIndex(selectedIndex + steps);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, len]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { startY: e.clientY, startIndex: selectedIndex, moved: false };
    setSettling(false);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.startY;
    if (Math.abs(dy) > 4) d.moved = true;
    // Posisi kontinu: geser ke atas = nilai naik. Snap ke langkah terdekat,
    // sisa geseran jadi offset visual supaya gerakan terasa halus.
    const pos = d.startIndex - dy / ITEM_H;
    const snapped = Math.round(pos);
    setShift((snapped - pos) * ITEM_H);
    if (wrapIndex(snapped, len) !== selectedIndex) selectIndex(snapped);
  };
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    setSettling(true);
    setShift(0);
    if (d && !d.moved) {
      // Klik biasa pada angka tetangga: lompat ke angka yang diklik.
      const rect = e.currentTarget.getBoundingClientRect();
      const offset = Math.round((e.clientY - rect.top - rect.height / 2) / ITEM_H);
      if (offset !== 0) selectIndex(selectedIndex + offset);
    }
  };

  return (
    <div ref={boxRef} role="listbox" aria-label={ariaLabel} tabIndex={0}
      aria-activedescendant={undefined}
      title="Klik-tahan lalu geser, atau scroll"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={endDrag} onPointerCancel={endDrag}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); selectIndex(selectedIndex + 1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); selectIndex(selectedIndex - 1); }
        else if (e.key === "PageDown") { e.preventDefault(); selectIndex(selectedIndex + 5); }
        else if (e.key === "PageUp") { e.preventDefault(); selectIndex(selectedIndex - 5); }
      }}
      className="relative h-[190px] flex-1 cursor-grab touch-none select-none overflow-hidden rounded-2xl bg-white/50 shadow-inner ring-1 ring-rose-100/80 outline-none focus-visible:ring-2 focus-visible:ring-rose-400 active:cursor-grabbing">
      {/* Pita tengah penanda pilihan */}
      <div aria-hidden className="pointer-events-none absolute inset-x-1.5 top-1/2 z-10 h-[38px] -translate-y-1/2 rounded-xl bg-gradient-to-b from-rose-500/15 to-pink-500/15 ring-1 ring-rose-300/70" />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-20 h-14 bg-gradient-to-b from-white/90 to-transparent" />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-14 bg-gradient-to-t from-white/90 to-transparent" />
      <div className="absolute inset-x-0 top-1/2"
        style={{
          transform: `translateY(calc(-${ITEM_H / 2}px + ${shift}px))`,
          transition: settling ? "transform 160ms ease-out" : "none",
        }}>
        {[-3, -2, -1, 0, 1, 2, 3].map((offset) => {
          const v = values[wrapIndex(selectedIndex + offset, len)];
          const dist = Math.abs(offset);
          return (
            <div key={offset} role="option" aria-selected={offset === 0}
              className={`flex items-center justify-center tabular-nums ${
                offset === 0
                  ? "text-[26px] font-extrabold text-rose-600"
                  : dist === 1 ? "text-lg font-bold text-slate-500"
                  : dist === 2 ? "text-base font-semibold text-slate-400"
                  : "text-sm font-semibold text-slate-300"
              }`}
              style={{ height: ITEM_H, transform: `translateY(${offset * ITEM_H}px)`, position: offset === 0 ? "relative" : "absolute", insetInline: 0, top: 0 }}>
              {pad(v)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Pemilih jam tiga cara dalam satu kontrol (keputusan final):
 * 1) Ketik langsung di kolomnya (08:30 / 8.30 / 830, panah ↑↓ ±5 menit),
 * 2) Tab "Geser": klik-tahan + drag / scroll roda ala alarm, snap 5 menit,
 * 3) Tab "Grid": klik jam & menit seperti kalender.
 * Nilai tetap "HH:MM".
 */
export function TimePicker({ value, onChange, label }: {
  value: string; onChange: (v: string) => void; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"geser" | "grid">("geser");
  const [alignRight, setAlignRight] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [triggerDraft, setTriggerDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const discardDraft = useRef(false);
  const inputId = useId();
  const errorId = useId();

  const parsed = value ? parseTime(value) : null;
  const h = parsed?.h ?? 8;
  const m = parsed?.m ?? 0;
  const snappedMinute = MINUTES.reduce((best, n) => (Math.abs(n - m) < Math.abs(best - m) ? n : best), 0);

  const apply = (nextH: number, nextM: number) => {
    const next = toValue(wrapIndex(nextH, 24), wrapIndex(nextM, 60));
    setDraft(next);
    setError(null);
    onChange(next);
  };

  const commitText = (text: string): boolean => {
    const trimmed = text.trim();
    if (!trimmed) { setError(null); return true; }
    const next = parseTime(trimmed);
    if (!next) {
      setError("Format jam tidak valid. Contoh: 08:30 atau 8.30 (jam 00–23, menit 00–59).");
      return false;
    }
    apply(next.h, next.m);
    return true;
  };

  const commitDraft = (closeAfter: boolean): boolean => {
    const ok = commitText(draft);
    if (!draft.trim()) setDraft(parsed ? toValue(parsed.h, parsed.m) : "");
    if (ok && closeAfter) setOpen(false);
    return ok;
  };

  useEffect(() => {
    if (open) {
      setDraft(parsed ? toValue(parsed.h, parsed.m) : "");
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        commitDraft(false);
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { discardDraft.current = true; setOpen(false); }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft, value]);

  const toggle = () => {
    if (!open && ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 16);
      setAlignRight(rect.left + width > window.innerWidth - 8 && rect.right - width >= 8);
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUp(spaceBelow < 520 && rect.top > spaceBelow);
    }
    setOpen((o) => !o);
  };

  const step = (delta: number) => {
    const total = (((h * 60 + m + delta) % 1440) + 1440) % 1440;
    apply(Math.floor(total / 60), total % 60);
  };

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
      {/* Kolom bisa diketik langsung; tombol jam membuka pemilih geser/grid */}
      <div className={`flex w-full items-center overflow-hidden rounded-2xl border bg-white/80 shadow-sm transition focus-within:border-rose-300 focus-within:ring-2 focus-within:ring-rose-100 ${
        error && !open ? "border-rose-400" : "border-rose-100 hover:border-rose-200"}`}>
        <input
          aria-label={`${label ?? "Jam"} — ketik langsung, contoh 08:30`}
          inputMode="numeric" autoComplete="off" placeholder="Pilih jam"
          title="Ketik jam langsung, contoh 08:30 atau 8.30. Panah atas/bawah ±5 menit."
          value={editing ? triggerDraft : parsed ? `${pad(h)}.${pad(m)}` : ""}
          onFocus={() => { setEditing(true); setTriggerDraft(parsed ? toValue(parsed.h, parsed.m) : ""); }}
          onChange={(e) => { setTriggerDraft(e.target.value); if (error) setError(null); }}
          onBlur={() => {
            setEditing(false);
            if (triggerDraft.trim() && !commitText(triggerDraft)) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); if (commitText(triggerDraft)) (e.target as HTMLInputElement).blur(); }
            else if (e.key === "ArrowUp") { e.preventDefault(); step(e.shiftKey ? 60 : 5); setTriggerDraft(toValue(...(() => { const t = (((h * 60 + m + (e.shiftKey ? 60 : 5)) % 1440) + 1440) % 1440; return [Math.floor(t / 60), t % 60] as const; })())); }
            else if (e.key === "ArrowDown") { e.preventDefault(); step(e.shiftKey ? -60 : -5); setTriggerDraft(toValue(...(() => { const t = (((h * 60 + m - (e.shiftKey ? 60 : 5)) % 1440) + 1440) % 1440; return [Math.floor(t / 60), t % 60] as const; })())); }
            else if (e.key === "Escape") { setTriggerDraft(parsed ? toValue(parsed.h, parsed.m) : ""); (e.target as HTMLInputElement).blur(); }
          }}
          className="w-full min-w-0 bg-transparent px-3 py-2 text-sm font-bold tabular-nums text-ink outline-none placeholder:font-semibold placeholder:text-slate-400" />
        <button type="button" aria-label={label ?? "Pilih jam"} aria-haspopup="dialog" aria-expanded={open}
          title="Pilih jam: geser atau grid"
          onClick={toggle}
          className="shrink-0 px-2.5 py-2 text-rose-400 transition hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
          <Clock3 size={16} />
        </button>
      </div>
      {open && (
        <div role="dialog" aria-label={label ?? "Pilih jam"}
          className={`absolute z-40 w-[320px] max-w-[calc(100vw-1rem)] rounded-[28px] border border-white/70 bg-white/85 p-3.5 shadow-2xl shadow-rose-200/50 backdrop-blur-2xl ${
            alignRight ? "right-0" : "left-0"
          } ${openUp ? "bottom-full mb-2" : "top-full mt-2"}`}>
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

          {/* Tab mode: Geser (drag/scroll) atau Grid (klik) */}
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-rose-50/80 p-1 ring-1 ring-rose-100" role="tablist" aria-label="Cara memilih jam">
            {([["geser", "Geser", MoveVertical], ["grid", "Grid", Grid3x3]] as const).map(([key, text, Icon]) => (
              <button key={key} type="button" role="tab" aria-selected={mode === key}
                onClick={() => setMode(key)}
                className={`flex items-center justify-center gap-1.5 rounded-full py-1.5 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ${
                  mode === key
                    ? "bg-gradient-to-b from-rose-500 to-pink-600 text-white shadow-md shadow-rose-300/60"
                    : "text-rose-600 hover:bg-white/70"
                }`}>
                <Icon size={13} /> {text}
              </button>
            ))}
          </div>

          {mode === "geser" ? (
            <>
              <div className="mt-3 flex items-stretch gap-2">
                <div className="flex flex-1 flex-col">
                  <div className={`${sectionLabel} mb-1.5 text-center`}>Jam</div>
                  <DragWheel values={HOURS} selected={h} ariaLabel="Geser untuk memilih jam"
                    onSelect={(v) => apply(v, m)} />
                </div>
                <div aria-hidden className="flex items-center pt-6 text-2xl font-extrabold text-rose-300">:</div>
                <div className="flex flex-1 flex-col">
                  <div className={`${sectionLabel} mb-1.5 text-center`}>Menit · 5</div>
                  <DragWheel values={MINUTES} selected={snappedMinute} ariaLabel="Geser untuk memilih menit kelipatan 5"
                    onSelect={(v) => apply(h, v)} />
                </div>
              </div>
              <p className="mt-2 text-center text-[11px] font-semibold text-slate-400">
                Klik-tahan lalu geser, scroll, atau klik angka tetangga.
                {parsed && m % 5 !== 0 ? ` Menit kini :${pad(m)} — ketik untuk presisi.` : ""}
              </p>
              <div className="mt-2 grid grid-cols-4 gap-1" aria-label="Geser menit">
                {STEPS.map((s) => (
                  <button key={s} type="button" onClick={() => step(s)}
                    aria-label={`${s > 0 ? "Tambah" : "Kurangi"} ${Math.abs(s)} menit`}
                    className="flex items-center justify-center gap-0.5 rounded-full bg-rose-50 px-2 py-1.5 text-[11px] font-bold tabular-nums text-rose-600 ring-1 ring-rose-100 transition hover:bg-rose-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
                    {s < 0 ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                    {s > 0 ? `+${s}` : `−${Math.abs(s)}`} mnt
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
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
            </>
          )}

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
