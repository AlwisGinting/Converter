"use client";
import { CalendarDays, Clock3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatTanggal } from "@/lib/format-date";

const pad = (n: number) => String(n).padStart(2, "0");

/** Time picker seperti set alarm iOS: roda jam & menit yang bisa digeser/diklik. */
export function TimePicker({ value, onChange, label }: {
  value: string; onChange: (v: string) => void; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [h, m] = value && /^\d{2}:\d{2}/.test(value) ? value.split(":").map(Number) : [8, 0];
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const wheel = (items: number[], current: number, pick: (n: number) => void, aria: string) => (
    <div aria-label={aria} className="h-44 w-16 snap-y snap-mandatory overflow-y-auto rounded-2xl bg-rose-50/70 py-16 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((n) => (
        <button key={n} type="button" onClick={() => pick(n)}
          className={`block h-11 w-full snap-center text-center text-lg transition ${n === current ? "font-extrabold text-rose-600 scale-110" : "font-medium text-slate-400 hover:text-slate-700"}`}>
          {pad(n)}
        </button>
      ))}
    </div>
  );
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={label ?? "Pilih jam"} aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between rounded-2xl border border-rose-100 bg-white/80 px-3 py-2 text-sm font-bold text-ink shadow-sm outline-none focus:border-rose-300">
        <span>{value ? `${pad(h)}.${pad(m)}` : "Pilih jam"}</span>
        <Clock3 size={16} className="text-rose-400" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-40 mt-2 rounded-[28px] border border-white/70 bg-white/90 p-3 shadow-2xl backdrop-blur-2xl">
          <div className="relative flex items-center gap-1">
            <div className="pointer-events-none absolute inset-x-1 top-1/2 h-11 -translate-y-1/2 rounded-xl bg-rose-100/70" />
            {wheel(Array.from({ length: 24 }, (_, i) => i), h, (n) => onChange(`${pad(n)}:${pad(m)}`), "Jam")}
            <span className="relative text-xl font-extrabold text-rose-400">:</span>
            {wheel(Array.from({ length: 12 }, (_, i) => i * 5), m - (m % 5), (n) => onChange(`${pad(h)}:${pad(n)}`), "Menit")}
          </div>
          <div className="mt-2 flex flex-wrap justify-center gap-1">
            {["07:00", "08:00", "09:00", "13:00", "15:30", "19:00"].map((t) => (
              <button key={t} type="button" onClick={() => { onChange(t); setOpen(false); }}
                className="rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-600">{t.replace(":", ".")}</button>
            ))}
            <button type="button" onClick={() => setOpen(false)}
              className="rounded-full bg-rose-500 px-3 py-1 text-[11px] font-bold text-white">Selesai</button>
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
