// Salin worker PDF.js dari node_modules ke public/ agar pratinjau PDF
// di menu Tanda Tangan bisa jalan di browser. File hasil salinan tidak
// di-commit (lihat .gitignore); versi selalu mengikuti pdfjs-dist terpasang.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.min.mjs");
const targetDir = join(root, "public");
mkdirSync(targetDir, { recursive: true });
copyFileSync(source, join(targetDir, "pdf.worker.min.mjs"));
console.log("pdf.worker.min.mjs disalin ke public/");
