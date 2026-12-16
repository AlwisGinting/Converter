"use client";

/** Aturan tema StarEd Studio: preset nuansa + background custom.
 * Nuansa (aksen, blob, gradien background) selalu menyesuaikan background
 * yang dipilih. Pilihan tersimpan per user (sinkron Supabase + cache lokal). */
export interface ThemeChoice {
  preset: string; // id preset atau "custom"
  accent: string; // hex aksen utama
  accent2: string; // hex aksen kedua
  background: string; // hex warna dasar background
  dark: boolean;
}

export interface ThemePreset extends ThemeChoice {
  id: string;
  label: string;
  description: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: "rose", preset: "rose", label: "Rose Elegan", description: "Merah muda lembut, nuansa bawaan Star Ed", accent: "#db2777", accent2: "#a855f7", background: "#fdf2f8", dark: false },
  { id: "lavender", preset: "lavender", label: "Lavender Tenang", description: "Ungu pastel yang kalem dan rapi", accent: "#7c3aed", accent2: "#c084fc", background: "#f5f3ff", dark: false },
  { id: "peach", preset: "peach", label: "Peach Hangat", description: "Oranye peach ceria dan bersahabat", accent: "#ea580c", accent2: "#f59e0b", background: "#fff7ed", dark: false },
  { id: "mint", preset: "mint", label: "Mint Segar", description: "Hijau mint bersih dan menenangkan", accent: "#059669", accent2: "#14b8a6", background: "#ecfdf5", dark: false },
  { id: "sky", preset: "sky", label: "Sky Cerah", description: "Biru langit terang dan profesional", accent: "#0284c7", accent2: "#38bdf8", background: "#f0f9ff", dark: false },
  { id: "plum", preset: "plum", label: "Plum Malam", description: "Gelap elegan untuk kerja malam", accent: "#e879f9", accent2: "#a855f7", background: "#1c0a16", dark: true },
  { id: "midnight", preset: "midnight", label: "Midnight Fokus", description: "Biru gelap pekat, minim distraksi", accent: "#38bdf8", accent2: "#818cf8", background: "#0b1220", dark: true },
];

export const DEFAULT_THEME: ThemeChoice = { preset: "rose", accent: "#db2777", accent2: "#a855f7", background: "#fdf2f8", dark: false };

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [219, 39, 119];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (hex: string, a: number) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
function mix(hex: string, target: string, t: number): string {
  const a = hexToRgb(hex), b = hexToRgb(target);
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Terapkan tema ke dokumen: variabel CSS nuansa mengikuti background. */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  const { accent, accent2, background, dark } = choice;
  root.classList.toggle("dark", dark);
  root.dataset.themePreset = choice.preset;
  const s = root.style;
  s.setProperty("--accent", accent);
  s.setProperty("--accent2", accent2);
  s.setProperty("--accent-soft", rgba(accent, dark ? 0.22 : 0.12));
  s.setProperty("--blob1", rgba(accent, dark ? 0.34 : 0.30));
  s.setProperty("--blob2", rgba(accent2, dark ? 0.30 : 0.26));
  s.setProperty("--blob3", rgba(mix(accent, accent2, 0.5), dark ? 0.18 : 0.16));
  // Gradien background diturunkan dari warna dasar pilihan pengguna.
  s.setProperty("--bg-a", background);
  s.setProperty("--bg-b", mix(background, accent2, dark ? 0.16 : 0.10));
  s.setProperty("--bg-c", mix(background, accent, dark ? 0.12 : 0.08));
  try {
    localStorage.setItem("stared-theme", JSON.stringify(choice));
    localStorage.setItem("converter-theme", dark ? "dark" : "light");
  } catch { /* abaikan */ }
}

export function readLocalTheme(): ThemeChoice | null {
  try {
    const raw = localStorage.getItem("stared-theme");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ThemeChoice>;
    if (!parsed.accent || !parsed.background) return null;
    return { ...DEFAULT_THEME, ...parsed };
  } catch { return null; }
}
