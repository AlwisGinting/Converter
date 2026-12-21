"use client";

/**
 * Gabung Berkas — satukan beberapa PDF dan gambar (JPG/PNG) menjadi satu
 * PDF berwarna, misalnya transkrip + bukti akreditasi untuk pendaftaran
 * CPNS. Semua diproses di browser; hasil gabungan dicadangkan ke Drive
 * desiyenipardede@gmail.com folder StarEd Studio/Gabung Berkas.
 */
import { ArrowDown, ArrowUp, Download, FilePlus2, Files, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { backupMediaToDrive } from "@/lib/drive-media-client";

interface MergeItem {
  id: string;
  file: File;
  kind: "pdf" | "image";
  pages: number | null; // jumlah halaman PDF, null bila belum terbaca
}

const btnClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50";
const ghostClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm disabled:opacity-50";
const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink outline-none focus:border-teal";

function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

export default function MergeFiles() {
  const [items, setItems] = useState<MergeItem[]>([]);
  const [outputName, setOutputName] = useState("berkas-gabungan");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [driveStatus, setDriveStatus] = useState("");
  const [driveUrl, setDriveUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const totalPages = items.reduce((sum, i) => sum + (i.kind === "image" ? 1 : (i.pages ?? 0)), 0);

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError("");
    const next: MergeItem[] = [];
    for (const file of Array.from(files)) {
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      const isImage = ["image/jpeg", "image/png"].includes(file.type) || /\.(jpe?g|png)$/i.test(file.name);
      if (!isPdf && !isImage) {
        setError(`"${file.name}" dilewati: hanya PDF dan gambar JPG/PNG yang bisa digabung.`);
        continue;
      }
      const item: MergeItem = { id: uid(), file, kind: isPdf ? "pdf" : "image", pages: null };
      if (isPdf) {
        try {
          const { PDFDocument } = await import("pdf-lib");
          const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
          item.pages = doc.getPageCount();
        } catch {
          setError(`"${file.name}" tidak bisa dibaca sebagai PDF (mungkin terenkripsi/rusak), jadi dilewati.`);
          continue;
        }
      }
      next.push(item);
    }
    setItems((prev) => [...prev, ...next]);
  };

  const move = (index: number, dir: -1 | 1) => {
    setItems((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  };

  const merge = async () => {
    if (items.length === 0) { setError("Tambahkan dulu file yang mau digabung."); return; }
    setError(""); setMessage(""); setDriveStatus(""); setDriveUrl("");
    setBusy("Menggabungkan berkas…");
    try {
      const { PDFDocument } = await import("pdf-lib");
      const out = await PDFDocument.create();
      for (const item of items) {
        const bytes = await item.file.arrayBuffer();
        if (item.kind === "pdf") {
          const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
          const pages = await out.copyPages(src, src.getPageIndices());
          pages.forEach((page) => out.addPage(page));
        } else {
          const isPng = item.file.type === "image/png" || item.file.name.toLowerCase().endsWith(".png");
          const image = isPng ? await out.embedPng(bytes) : await out.embedJpg(bytes);
          // Halaman A4; gambar diskalakan proporsional memenuhi halaman
          // dengan margin kecil, tetap berwarna seperti aslinya.
          const pageW = 595.28, pageH = 841.89, margin = 24;
          const scale = Math.min((pageW - margin * 2) / image.width, (pageH - margin * 2) / image.height);
          const w = image.width * scale, h = image.height * scale;
          const page = out.addPage([pageW, pageH]);
          page.drawImage(image, { x: (pageW - w) / 2, y: (pageH - h) / 2, width: w, height: h });
        }
      }
      const blob = new Blob([(await out.save()).buffer as ArrayBuffer], { type: "application/pdf" });
      const name = `${outputName.trim().replace(/[^\w-]+/g, "-") || "berkas-gabungan"}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setMessage(`Berhasil: ${items.length} file menjadi ${name} (${out.getPageCount()} halaman, ${Math.max(1, Math.round(blob.size / 1024))} KB). Cek folder unduhan.`);
      setDriveStatus("Mencadangkan hasil gabungan ke Drive desiyenipardede@gmail.com…");
      const backup = await backupMediaToDrive(blob, name, "Gabung Berkas");
      if (backup.saved) {
        setDriveStatus("Cadangan Drive tersimpan di folder StarEd Studio/Gabung Berkas (desiyenipardede@gmail.com).");
        setDriveUrl(backup.url ?? "");
      } else {
        setDriveStatus(`Cadangan Drive belum tersimpan: ${backup.error ?? "alasan tidak diketahui."} File hasil tetap ada di unduhan perangkat ini.`);
      }
    } catch (err) {
      setError(err instanceof Error ? `Gagal menggabung: ${err.message}` : "Gagal menggabung berkas.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="mb-10 w-full space-y-6 px-4 sm:px-6 lg:px-8">
      <section aria-label="Gabung Berkas" className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Files size={19} className="text-teal" /> Gabung Berkas jadi Satu PDF</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          Satukan beberapa PDF dan gambar JPG/PNG menjadi satu PDF berwarna — misalnya transkrip nilai + bukti akreditasi
          untuk pendaftaran CPNS. Atur urutannya dengan tombol naik/turun, lalu unduh. Hasilnya juga dicadangkan ke
          Drive <strong>desiyenipardede@gmail.com</strong> folder StarEd Studio/Gabung Berkas.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => inputRef.current?.click()} className={btnClass}>
            <FilePlus2 size={15} /> Tambah file (PDF/JPG/PNG)
          </button>
          <input ref={inputRef} type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" multiple className="sr-only"
            onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
          <span className="text-xs font-semibold text-muted">
            {items.length} file · total {totalPages} halaman
          </span>
        </div>

        {items.length === 0 ? (
          <p className="mt-4 rounded-2xl bg-slate-50 px-4 py-5 text-center text-sm text-muted">
            Belum ada file. Tambahkan misalnya transkrip nilai (PDF) lalu screenshot akreditasi (gambar), urutan di daftar ini jadi urutan halaman hasil.
          </p>
        ) : (
          <ol className="mt-4 space-y-2">
            {items.map((item, index) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 px-3 py-2.5 text-xs">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal/10 font-bold text-teal">{index + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-ink">{item.file.name}</span>
                  <span className="text-muted">
                    {item.kind === "pdf" ? `PDF · ${item.pages ?? "?"} halaman` : "Gambar · 1 halaman A4"} · {Math.max(1, Math.round(item.file.size / 1024))} KB
                  </span>
                </span>
                <button type="button" aria-label={`Naikkan ${item.file.name}`} disabled={index === 0} onClick={() => move(index, -1)} className={ghostClass}><ArrowUp size={13} /></button>
                <button type="button" aria-label={`Turunkan ${item.file.name}`} disabled={index === items.length - 1} onClick={() => move(index, 1)} className={ghostClass}><ArrowDown size={13} /></button>
                <button type="button" aria-label={`Hapus ${item.file.name}`} onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-rose-100 bg-white px-3 py-2 text-[11px] font-semibold text-rose-700 shadow-sm">
                  <Trash2 size={13} /> Hapus
                </button>
              </li>
            ))}
          </ol>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div>
            <label className="mb-1 block text-xs font-semibold text-muted" htmlFor="merge-name">Nama file hasil</label>
            <input id="merge-name" value={outputName} onChange={(e) => setOutputName(e.target.value)} className={inputClass} placeholder="mis. transkrip-dan-akreditasi" />
          </div>
          <button type="button" disabled={items.length === 0 || Boolean(busy)} onClick={() => void merge()} className={btnClass}>
            <Download size={15} /> {busy || "Gabung & unduh PDF"}
          </button>
        </div>

        {message && <p role="status" className="mt-3 rounded-2xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold leading-5 text-emerald-700">{message}</p>}
        {driveStatus && (
          <p role="status" className="mt-2 rounded-2xl bg-slate-50 px-3 py-2.5 text-xs font-semibold leading-5 text-muted">
            {driveStatus}
            {driveUrl && <> <a href={driveUrl} target="_blank" rel="noreferrer" className="font-bold text-teal underline">Buka di Drive</a></>}
          </p>
        )}
        {error && <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-3 py-2.5 text-xs font-semibold leading-5 text-rose-700">{error}</p>}
      </section>
    </div>
  );
}
