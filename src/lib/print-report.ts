"use client";

/**
 * Ekspor laporan ke PDF lewat dialog cetak browser (Simpan sebagai PDF).
 * Tanpa library tambahan; tabel rapi A4 dengan kop Star Ed.
 */
export function printReport(opts: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  footer?: string;
}): boolean {
  const esc = (v: string | number) =>
    String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) return false;
  const today = new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
  win.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8">
<title>${esc(opts.title)} — Star Ed</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #1e293b; margin: 24px; }
  .kop { display:flex; justify-content:space-between; align-items:flex-end; border-bottom:3px solid #e11d63; padding-bottom:10px; }
  .kop h1 { font-size:20px; margin:0; color:#be185d; }
  .kop p { margin:2px 0 0; font-size:12px; color:#64748b; }
  .tgl { font-size:12px; color:#64748b; text-align:right; }
  h2 { font-size:16px; margin:18px 0 4px; }
  .sub { font-size:12px; color:#64748b; margin:0 0 14px; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th { background:#fdf2f8; color:#9d174d; text-align:left; padding:7px 8px; border:1px solid #fbcfe8; }
  td { padding:6px 8px; border:1px solid #e2e8f0; vertical-align:top; }
  tr:nth-child(even) td { background:#f8fafc; }
  .foot { margin-top:16px; font-size:12px; font-weight:700; color:#9d174d; }
  .note { margin-top:24px; font-size:11px; color:#94a3b8; }
</style></head><body>
<div class="kop"><div><h1>Star Ed</h1><p>Bimbingan Belajar Star Ed</p></div>
<div class="tgl">Dicetak ${esc(today)}</div></div>
<h2>${esc(opts.title)}</h2>
${opts.subtitle ? `<p class="sub">${esc(opts.subtitle)}</p>` : ""}
<table><thead><tr>${opts.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
<tbody>${opts.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>
${opts.footer ? `<p class="foot">${esc(opts.footer)}</p>` : ""}
<p class="note">Laporan dibuat otomatis dari StarEd Studio.</p>
<script>window.onload=function(){setTimeout(function(){window.print()},250)}</script>
</body></html>`);
  win.document.close();
  return true;
}
