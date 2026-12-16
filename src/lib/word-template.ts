import PizZip from "pizzip";

export interface WordPreview {
  header: string[];
  body: string[];
  footer: string[];
  placeholders: string[];
  hasHeader: boolean;
  hasFooter: boolean;
}

const decode = (s: string) => s
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const encode = (s: string) => s
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function paragraphs(xml: string): string[] {
  const out: string[] = [];
  for (const p of xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? []) {
    const text = [...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => decode(m[1])).join("");
    out.push(text);
  }
  return out;
}

function partText(zip: PizZip, prefix: string): { lines: string[]; exists: boolean } {
  const names = Object.keys(zip.files).filter((n) => new RegExp(`^word/${prefix}\\d*\\.xml$`).test(n)).sort();
  const lines: string[] = [];
  for (const n of names) lines.push(...paragraphs(zip.file(n)?.asText() ?? ""));
  return { lines: [...new Set(lines.map((l) => l.trim()).filter(Boolean))].slice(0, 8), exists: names.length > 0 };
}

export function previewWordTemplate(buffer: Buffer): WordPreview {
  const zip = new PizZip(buffer);
  const doc = zip.file("word/document.xml")?.asText();
  if (!doc) throw new Error("File bukan .docx yang valid (word/document.xml tidak ditemukan).");
  const header = partText(zip, "header");
  const footer = partText(zip, "footer");
  const body = paragraphs(doc);
  const placeholders = [...new Set([...doc.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]))];
  return { header: header.lines, body, footer: footer.lines, placeholders, hasHeader: header.exists, hasFooter: footer.exists };
}

function paragraphXml(text: string, bold = false): string {
  if (!text.trim()) return "<w:p/>";
  return `<w:p><w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${encode(text)}</w:t></w:r></w:p>`;
}

/**
 * Generate dokumen dari template Word pengguna.
 * Header/footer TIDAK disentuh sama sekali — hanya word/document.xml yang diubah:
 * placeholder {judul} {mapel} {kelas} {tanggal} {sekolah} {isi}/{soal} diganti,
 * dan bila tidak ada placeholder isi, isi ditambahkan sebelum section properties
 * (referensi header/footer di sectPr tetap utuh).
 */
export function generateFromWordTemplate(
  buffer: Buffer,
  data: { judul: string; mapel: string; kelas: string; tanggal: string; sekolah: string; isi: string },
): Buffer {
  const zip = new PizZip(buffer);
  let doc = zip.file("word/document.xml")?.asText();
  if (!doc) throw new Error("File bukan .docx yang valid.");
  const values: Record<string, string> = {
    judul: data.judul, mapel: data.mapel, mata_pelajaran: data.mapel,
    kelas: data.kelas, tanggal: data.tanggal, sekolah: data.sekolah,
    nama_sekolah: data.sekolah,
  };
  for (const [key, value] of Object.entries(values)) {
    doc = doc.split(`{${key}}`).join(encode(value));
  }
  const lines = data.isi.split(/\r?\n/);
  if (/\{(isi|soal|konten)\}/.test(doc)) {
    const firstLine = lines[0] ?? "";
    doc = doc.replace(/\{(isi|soal|konten)\}/, encode(firstLine));
    const rest = lines.slice(1).map((l) => paragraphXml(l)).join("");
    if (rest) {
      // Sisipkan sisa baris setelah paragraf yang memuat placeholder isi.
      const idx = doc.indexOf(encode(firstLine));
      const end = doc.indexOf("</w:p>", idx);
      if (end >= 0) doc = doc.slice(0, end + 6) + rest + doc.slice(end + 6);
    }
  } else if (data.isi.trim()) {
    const block = [
      data.judul ? paragraphXml(data.judul, true) : "",
      ...lines.map((l) => paragraphXml(l)),
    ].join("");
    const sect = doc.lastIndexOf("<w:sectPr");
    doc = sect >= 0 ? doc.slice(0, sect) + block + doc.slice(sect) : doc.replace("</w:body>", `${block}</w:body>`);
  }
  zip.file("word/document.xml", doc);
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
}
