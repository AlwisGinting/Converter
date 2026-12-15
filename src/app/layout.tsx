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
    <html lang="id" suppressHydrationWarning>
      <body><script dangerouslySetInnerHTML={{__html:`try{var t=localStorage.getItem('converter-theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`}} />{children}</body>
    </html>
  );
}
