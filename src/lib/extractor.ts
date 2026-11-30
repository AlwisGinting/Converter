import PizZip from "pizzip";
import WordExtractor from "word-extractor";
import type { ParsedExam } from "@/lib/types";
import {
  extractExamFromImage,
  extractExamFromPdf,
  extractExamFromText,
} from "@/lib/gemini-parser";

const imageMimeTypes: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export function isPdfInput(filename: string): boolean {
  return filename.toLowerCase().endsWith(".pdf");
}

export async function extractExamFromInput(
  buffer: Buffer,
  filename: string,
): Promise<ParsedExam> {
  const extension = getFileExtension(filename);
  if (extension === ".pdf") return extractExamFromPdf(buffer);
  if (extension === ".txt") return extractExamFromText(buffer.toString("utf8"));
  if (extension === ".docx") return extractExamFromText(extractDocxText(buffer));
  if (extension === ".doc") {
    try {
      const document = await new WordExtractor().extract(buffer);
      return extractExamFromText(document.getBody());
    } catch (error) {
      throw new Error(
        `File DOC "${filename}" tidak dapat dibaca: ${
          error instanceof Error ? error.message : "format file tidak valid"
        }`,
      );
    }
  }
  const imageMimeType = imageMimeTypes[extension];
  if (imageMimeType) return extractExamFromImage(buffer, imageMimeType);
  throw new Error(
    "Format file tidak didukung. Gunakan PDF, DOCX, DOC, TXT, JPG, PNG, atau WEBP.",
  );
}

export function isSupportedExamInput(filename: string): boolean {
  const extension = getFileExtension(filename);
  return (
    extension === ".pdf" ||
    extension === ".docx" ||
    extension === ".doc" ||
    extension === ".txt" ||
    extension in imageMimeTypes
  );
}

function extractDocxText(buffer: Buffer): string {
  try {
    const zip = new PizZip(buffer);
    const documentXml = zip.file("word/document.xml")?.asText();
    if (!documentXml) throw new Error("word/document.xml tidak ditemukan.");
    return documentXml
      .replace(/<w:tab\b[^>]*\/>/g, "\t")
      .replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<(?:w|m):t\b[^>]*>([\s\S]*?)<\/(?:w|m):t>/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(
        /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
        (entity, value: string) => {
          switch (value.toLowerCase()) {
            case "amp":
              return "&";
            case "lt":
              return "<";
            case "gt":
              return ">";
            case "quot":
              return '"';
            case "apos":
              return "'";
            default: {
              const codePoint = value.toLowerCase().startsWith("#x")
                ? Number.parseInt(value.slice(2), 16)
                : Number.parseInt(value.slice(1), 10);
              return codePoint <= 0x10ffff
                ? String.fromCodePoint(codePoint)
                : entity;
            }
          }
        },
      )
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch (error) {
    throw new Error(
      `Dokumen DOCX tidak dapat dibaca: ${
        error instanceof Error ? error.message : "arsip DOCX tidak valid"
      }`,
    );
  }
}

function getFileExtension(filename: string): string {
  const finalDot = filename.lastIndexOf(".");
  return finalDot < 0 ? "" : filename.slice(finalDot).toLowerCase();
}
