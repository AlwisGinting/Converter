export interface ClassEntry {
  id: string;
  hari: string;
  kelas: string;
  program: string;
  mapel: string;
  pengajar: string;
  ruangan: string;
  jamMulai: string;
  jamSelesai: string;
  catatan: string;
}

export const DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"] as const;

/** Nama hari Indonesia dari kunci tanggal YYYY-MM-DD (Senin..Minggu). */
export function dayNameOf(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return "";
  const jsDay = new Date(y, m - 1, d).getDay(); // 0=Minggu
  return DAYS[(jsDay + 6) % 7];
}

export function toMinutes(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time ?? "");
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function sortClassEntries(entries: ClassEntry[]): ClassEntry[] {
  return [...entries].sort((a, b) => {
    const day = DAYS.indexOf(a.hari as typeof DAYS[number]) - DAYS.indexOf(b.hari as typeof DAYS[number]);
    if (day !== 0) return day;
    const time = (toMinutes(a.jamMulai) ?? 0) - (toMinutes(b.jamMulai) ?? 0);
    if (time !== 0) return time;
    return `${a.kelas} ${a.mapel}`.localeCompare(`${b.kelas} ${b.mapel}`);
  });
}

export interface ClassConflict { a: ClassEntry; b: ClassEntry; reason: string }

/** Bentrok: hari sama + jam tumpang tindih + pengajar/ruangan/kelas sama. */
export function findClassConflicts(entries: ClassEntry[]): ClassConflict[] {
  const conflicts: ClassConflict[] = [];
  const sorted = sortClassEntries(entries);
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      const a = sorted[i];
      const b = sorted[j];
      if (a.hari !== b.hari) continue;
      const aStart = toMinutes(a.jamMulai);
      const bStart = toMinutes(b.jamMulai);
      if (aStart === null || bStart === null) continue;
      const aEnd = toMinutes(a.jamSelesai) ?? aStart + 60;
      const bEnd = toMinutes(b.jamSelesai) ?? bStart + 60;
      if (aStart >= bEnd || bStart >= aEnd) continue;
      const reasons: string[] = [];
      if (a.pengajar && a.pengajar.toLowerCase() === b.pengajar.toLowerCase()) reasons.push(`pengajar ${a.pengajar}`);
      if (a.ruangan && a.ruangan.toLowerCase() === b.ruangan.toLowerCase()) reasons.push(`ruangan ${a.ruangan}`);
      if (a.kelas && a.kelas.toLowerCase() === b.kelas.toLowerCase()
        && (a.program || "").toLowerCase() === (b.program || "").toLowerCase()) reasons.push(`kelas ${a.kelas}`);
      if (reasons.length > 0) conflicts.push({ a, b, reason: reasons.join(", ") });
    }
  }
  return conflicts;
}

export function classConflictIds(entries: ClassEntry[]): Set<string> {
  const ids = new Set<string>();
  for (const c of findClassConflicts(entries)) { ids.add(c.a.id); ids.add(c.b.id); }
  return ids;
}

export function classTimeLabel(e: ClassEntry): string {
  return e.jamSelesai ? `${e.jamMulai}–${e.jamSelesai}` : e.jamMulai;
}
