"use client";

import { useMemo, useState } from "react";
import {
  CalendarClock, CalendarDays, MapPin, Search, User, Users, Video, X,
} from "lucide-react";
import { dateLabel, groupByDay, timeRangeLabel } from "@/lib/interview-schedule";
import { meetingServiceLabel } from "@/lib/interview-invite";

/**
 * Bentuk publik satu agenda: hanya field yang boleh dilihat siswa.
 * Field internal (email, catatan hasil, hasil, kehadiran, status undangan,
 * pengingat) sudah dibuang di server sebelum sampai ke komponen ini.
 */
export interface PublicInterviewEntry {
  id: string;
  nama: string;
  tanggal: string;
  jam: string;
  jamMulai?: string;
  jamSelesai?: string;
  pewawancara: string;
  /** Ruangan fisik (kosong bila wawancara online). */
  ruangan: string;
  status: string;
  kelas?: string;
  /** Link Zoom/Google Meet efektif slot ini ("" bila tatap muka). */
  meetingLink: string;
}

const STATUS_CLASS: Record<string, string> = {
  Terjadwal: "bg-violet-100 text-violet-700",
  "Menunggu konfirmasi": "bg-amber-100 text-amber-800",
  Terkonfirmasi: "bg-teal/15 text-teal",
  Selesai: "bg-slate-100 text-muted",
  Reschedule: "bg-amber-100 text-amber-800",
  "Tidak hadir": "bg-rose-100 text-rose-700",
};

function todayKeyLocal(): string {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

export default function JadwalPublikClient({
  found,
  title,
  entries,
  appName = "StarEd Studio",
  appDescription = "",
  logo = null,
}: {
  found: boolean;
  title: string;
  entries: PublicInterviewEntry[];
  appName?: string;
  appDescription?: string;
  logo?: string | null;
}) {
  const [query, setQuery] = useState("");
  const todayKey = useMemo(todayKeyLocal, []);
  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q
      ? entries.filter((e) =>
        [e.nama, e.kelas ?? "", e.pewawancara].join(" ").toLowerCase().includes(q))
      : entries),
    [entries, q],
  );
  const groups = useMemo(() => groupByDay(filtered), [filtered]);
  const todayCount = entries.filter((e) => e.tanggal === todayKey).length;
  const dayCount = useMemo(() => new Set(entries.map((e) => e.tanggal)).size, [entries]);

  return (
    <main className="min-h-screen bg-canvas px-4 py-8 text-ink sm:px-8 sm:py-12">
      <div className="mx-auto max-w-4xl">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-muted">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="h-8 w-8 rounded-full object-cover shadow-sm" />
          ) : (
            <span className="bg-teal inline-flex h-7 w-7 items-center justify-center rounded-full text-white shadow-sm">
              <CalendarClock size={15} />
            </span>
          )}
          <span>{appName} · Jadwal Wawancara{appDescription ? <span className="block normal-case tracking-normal">{appDescription}</span> : null}</span>
        </p>

        {!found ? (
          <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-7 shadow-card">
            <h1 className="text-xl font-bold">Link jadwal tidak ditemukan</h1>
            <p className="mt-2 text-sm leading-6 text-muted">
              Link ini mungkin sudah diganti atau papan jadwalnya dihapus.
              Minta link terbaru ke guru/admin kamu.
            </p>
          </section>
        ) : (
          <>
            <header className="mt-5 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card sm:p-8">
              <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{title}</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
                Halaman ini hanya untuk dilihat (read-only). Cari nama kamu untuk
                melihat hari, jam, pewawancara, dan ruangan/link wawancara.
                Mohon bergabung/hadir 5–10 menit sebelum jam mulai.
              </p>
              <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-bold">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-teal/10 px-3 py-1.5 text-teal">
                  <Users size={13} /> {entries.length} siswa terjadwal
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-teal/10 px-3 py-1.5 text-teal">
                  <CalendarDays size={13} /> {dayCount} hari
                </span>
                {todayCount > 0 && (
                  <span className="bg-teal inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-white">
                    Hari ini: {todayCount} siswa
                  </span>
                )}
              </div>
            </header>

            <div className="sticky top-4 z-10 mt-5">
              <label className="relative block">
                <span className="sr-only">Cari nama siswa</span>
                <Search
                  size={17}
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari nama siswa…"
                  className="w-full rounded-full border border-slate-200/80 bg-white py-3.5 pl-11 pr-11 text-sm font-medium text-ink shadow-card outline-none placeholder:text-muted focus:border-teal"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Bersihkan pencarian"
                    onClick={() => setQuery("")}
                    className="absolute right-3 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-slate-100 text-muted"
                  >
                    <X size={14} />
                  </button>
                )}
              </label>
              {q && (
                <p className="mt-2 px-2 text-xs font-semibold text-muted" role="status">
                  {filtered.length} agenda cocok dengan &ldquo;{query.trim()}&rdquo;
                </p>
              )}
            </div>

            {entries.length === 0 ? (
              <section className="mt-5 rounded-3xl border border-slate-200/80 bg-white p-7 text-center shadow-card">
                <p className="text-sm font-semibold">Jadwal belum diisi</p>
                <p className="mt-1 text-sm text-muted">Silakan cek lagi nanti.</p>
              </section>
            ) : groups.length === 0 ? (
              <section className="mt-5 rounded-3xl border border-slate-200/80 bg-white p-7 text-center shadow-card">
                <p className="text-sm font-semibold">
                  Tidak ada siswa bernama &ldquo;{query.trim()}&rdquo; di jadwal ini
                </p>
                <p className="mt-1 text-sm text-muted">
                  Periksa ejaan namanya, atau tampilkan semua jadwal lagi.
                </p>
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="bg-teal mt-4 inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold text-white shadow-sm"
                >
                  Tampilkan semua jadwal
                </button>
              </section>
            ) : (
              groups.map((group) => {
                const isToday = group.tanggal === todayKey;
                const isPast = group.tanggal < todayKey;
                return (
                  <section key={group.tanggal} className="mt-7" aria-label={dateLabel(group.tanggal)}>
                    <h2 className="flex flex-wrap items-center gap-2 px-1 text-base font-bold sm:text-lg">
                      <CalendarDays size={18} className="text-teal" />
                      <span className={isPast && !isToday ? "text-muted" : undefined}>
                        {dateLabel(group.tanggal)}
                      </span>
                      {isToday && (
                        <span className="bg-teal rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Hari ini
                        </span>
                      )}
                      {isPast && !isToday && (
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-muted">
                          Sudah lewat
                        </span>
                      )}
                      <span className="rounded-full bg-teal/10 px-2.5 py-0.5 text-[11px] font-bold text-teal">
                        {group.entries.length} siswa
                      </span>
                    </h2>
                    <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                      {group.entries.map((e) => (
                        <li
                          key={e.id}
                          className={`flex flex-col rounded-3xl border bg-white p-4 shadow-card sm:p-5 ${
                            isToday ? "border-teal/40" : "border-slate-200/80"
                          } ${isPast && !isToday ? "opacity-70" : ""}`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-teal/10 px-2.5 py-1 text-xs font-bold text-teal">
                              {timeRangeLabel(e)} WIB
                            </span>
                            {e.status && (
                              <span
                                className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${STATUS_CLASS[e.status] ?? "bg-slate-100 text-muted"}`}
                              >
                                {e.status}
                              </span>
                            )}
                          </div>
                          <p className="mt-2.5 text-base font-bold leading-snug">{e.nama}</p>
                          {e.kelas && <p className="mt-0.5 text-xs font-medium text-muted">{e.kelas}</p>}
                          <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
                            <User size={14} className="shrink-0 text-teal" />
                            Pewawancara:{" "}
                            <span className="font-semibold text-ink">
                              {e.pewawancara || "Akan diinformasikan"}
                            </span>
                          </p>
                          <div className="mt-auto pt-4">
                            {e.meetingLink ? (
                              <a
                                href={e.meetingLink}
                                target="_blank"
                                rel="noreferrer"
                                className="bg-teal inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-sm"
                              >
                                <Video size={16} />
                                Gabung {meetingServiceLabel(e.meetingLink)}
                              </a>
                            ) : (
                              <p className="flex items-center gap-1.5 rounded-full bg-slate-100 px-4 py-2.5 text-sm font-semibold">
                                <MapPin size={15} className="shrink-0 text-teal" />
                                {e.ruangan || "Ruangan akan diinformasikan"}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })
            )}

            <footer className="mt-10 px-1 text-center text-xs leading-5 text-muted">
              <p>Jadwal dapat berubah sewaktu-waktu — halaman ini selalu menampilkan versi terbaru.</p>
              <p>Bila jadwalmu bentrok atau berhalangan, hubungi guru/admin Star Ed.</p>
            </footer>
          </>
        )}
      </div>
    </main>
  );
}
