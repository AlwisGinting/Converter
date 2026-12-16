export interface MaterialEntry {
  id: string; type: "Materi" | "Tugas"; title: string; description: string;
  url: string; tanggal: string; tenggat: string; mapel: string;
}
export function sortMaterials(entries: MaterialEntry[]): MaterialEntry[] {
  return [...entries].sort((a, b) => (b.tanggal || "").localeCompare(a.tanggal || ""));
}
