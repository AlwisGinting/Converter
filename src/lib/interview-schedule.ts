export interface InterviewEntryLike {
  id: string;
  nama: string;
  tanggal: string;
  jam: string;
  jamMulai?: string;
  jamSelesai?: string;
  pewawancara: string;
  ruangan: string;
  status: string;
  /** Email siswa/orang tua untuk undangan wawancara. */
  email?: string;
  /** Link Zoom/meeting khusus slot ini (kosong = pakai default papan). */
  linkMeeting?: string;
  /** Status undangan email: "" | "terkirim" | "gagal". */
  emailStatus?: string;
  emailSentAt?: string;
  emailError?: string;
  /** Kehadiran saat wawancara: Belum dicatat | Hadir | Tidak hadir | Izin. */
  kehadiran?: string;
  /** Rekomendasi hasil: Belum dinilai | Lolos | Perlu latihan lagi | Tidak lolos. */
  hasil?: string;
  /** Catatan hasil wawancara (internal, tidak tampil di link publik). */
  catatanHasil?: string;
  /** Pengingat: Tidak ada | 1 jam sebelum | 3 jam sebelum | 1 hari sebelum. */
  pengingat?: string;
  /** Kelas/program siswa saat dijadwalkan. */
  kelas?: string;
  /** Tindak lanjut hasil: Belum | Sudah | Tidak perlu. */
  tindakLanjut?: string;
}

export function startTime(e: InterviewEntryLike): string {
  return e.jamMulai || e.jam || "";
}

export function endTime(e: InterviewEntryLike): string {
  return e.jamSelesai || "";
}

export function timeRangeLabel(e: InterviewEntryLike): string {
  const start = startTime(e);
  const end = endTime(e);
  if (start && end) return `${start}–${end}`;
  return start || end || "Jam belum diatur";
}

export function toMinutes(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function addMinutes(time: string, minutes: number): string {
  const base = toMinutes(time);
  if (base === null) return "";
  const total = Math.min(base + minutes, 23 * 60 + 59);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function sortEntries<T extends InterviewEntryLike>(entries: T[]): T[] {
  return [...entries].sort((a, b) =>
    `${a.tanggal} ${startTime(a)} ${a.nama}`.localeCompare(`${b.tanggal} ${startTime(b)} ${b.nama}`));
}

export function groupByDay<T extends InterviewEntryLike>(entries: T[]): Array<{ tanggal: string; entries: T[] }> {
  const groups = new Map<string, T[]>();
  for (const e of sortEntries(entries)) {
    const key = e.tanggal || "Tanpa tanggal";
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }
  return [...groups.entries()].map(([tanggal, list]) => ({ tanggal, entries: list }));
}

export function dateLabel(tanggal: string): string {
  const d = new Date(`${tanggal}T00:00:00`);
  if (Number.isNaN(d.getTime())) return tanggal || "Tanpa tanggal";
  return d.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export interface ScheduleConflict<T extends InterviewEntryLike = InterviewEntryLike> {
  a: T;
  b: T;
  reason: string;
}

/** Bentrok = tanggal sama, rentang jam tumpang tindih, dan pewawancara/ruangan/siswa sama. */
export function findConflicts<T extends InterviewEntryLike>(entries: T[]): ScheduleConflict<T>[] {
  const conflicts: ScheduleConflict<T>[] = [];
  const active = entries.filter((e) => e.status !== "Tidak hadir");
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (!a.tanggal || a.tanggal !== b.tanggal) continue;
      const aStart = toMinutes(startTime(a));
      const bStart = toMinutes(startTime(b));
      if (aStart === null || bStart === null) continue;
      const aEnd = toMinutes(endTime(a)) ?? aStart + 30;
      const bEnd = toMinutes(endTime(b)) ?? bStart + 30;
      if (aStart >= bEnd || bStart >= aEnd) continue;
      const same = (x: string, y: string) => x.trim() !== "" && x.trim().toLowerCase() === y.trim().toLowerCase();
      const reasons: string[] = [];
      if (same(a.pewawancara, b.pewawancara)) reasons.push(`pewawancara ${a.pewawancara}`);
      if (same(a.ruangan, b.ruangan)) reasons.push(`ruangan ${a.ruangan}`);
      if (same(a.nama, b.nama)) reasons.push(`siswa ${a.nama}`);
      if (reasons.length > 0) conflicts.push({ a, b, reason: reasons.join(" & ") });
    }
  }
  return conflicts;
}

export function conflictEntryIds<T extends InterviewEntryLike>(entries: T[]): Set<string> {
  const ids = new Set<string>();
  for (const c of findConflicts(entries)) {
    ids.add(c.a.id);
    ids.add(c.b.id);
  }
  return ids;
}
