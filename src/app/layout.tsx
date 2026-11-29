import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NusaDoc Exam Converter",
  description: "Standarkan dokumen soal ujian dan simpan hasilnya ke Google Drive.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
