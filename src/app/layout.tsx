import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "StarEd Studio — Converter Soal & Bimbel Star Ed",
  description: "Konversi soal ujian, kelola siswa, jadwal, dan SPP bimbel Star Ed dalam satu ruang kerja.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body><script dangerouslySetInnerHTML={{__html:`try{var raw=localStorage.getItem('stared-theme');if(raw){var c=JSON.parse(raw);var r=document.documentElement;if(c.dark)r.classList.add('dark');if(c.accent)r.style.setProperty('--accent',c.accent);if(c.accent2)r.style.setProperty('--accent2',c.accent2);if(c.background)r.style.setProperty('--bg-a',c.background)}else{var t=localStorage.getItem('converter-theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}}catch(e){}`}} />{children}</body>
    </html>
  );
}
