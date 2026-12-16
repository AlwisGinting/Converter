/** Format tanggal Indonesia: tanggal bulan tahun, mis. 17 Desember 2026. */
export function formatTanggal(value: string | Date | null | undefined): string {
  if (!value) return "";
  const d = typeof value === "string"
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value)
    : value;
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
}
export function formatTanggalPanjang(value: string | Date | null | undefined): string {
  if (!value) return "";
  const d = typeof value === "string"
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value)
    : value;
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
export function formatBulanTahun(value: string | Date): string {
  const d = typeof value === "string" ? new Date(`${value.slice(0, 7)}-01T00:00:00`) : value;
  return d.toLocaleDateString("id-ID", { month: "long", year: "numeric" });
}
