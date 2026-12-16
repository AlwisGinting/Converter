/**
 * Profil aplikasi (nama, deskripsi, logo) yang bisa diedit dari menu
 * Pengaturan. Tersimpan per akun pemilik di tabel user_workspace_data
 * dengan key "profil" (lewat /api/sync), plus cache localStorage agar
 * header dan halaman login langsung menampilkan profil terakhir di
 * browser ini tanpa menunggu jaringan.
 *
 * Modul ini aman diimpor dari komponen client: akses Supabase admin
 * hanya dimuat dinamis di dalam fetchProfileForOwner (server).
 */
export type AppProfile = {
  name: string;
  description: string;
  /** Data URL gambar hasil resize/kompres di client, atau null bila belum ada logo. */
  logo: string | null;
};

export const DEFAULT_PROFILE: AppProfile = {
  name: "StarEd Studio",
  description: "Converter Soal & Bimbel Star Ed",
  logo: null,
};

/** Batas panjang data URL logo: ±270 ribu karakter base64 ≈ 200KB biner. */
export const MAX_LOGO_DATA_URL_LENGTH = 270_000;

export const PROFILE_STORAGE_KEY = "stared-profil";

const LOGO_PATTERN = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/**
 * Normalisasi data profil dari sumber mana pun (sync, localStorage,
 * input user) menjadi AppProfile yang aman ditampilkan. Nama kosong
 * kembali ke default; deskripsi boleh dikosongkan; logo yang bukan
 * data URL gambar kecil dibuang.
 */
export function normalizeProfile(input: unknown): AppProfile {
  if (!input || typeof input !== "object") return { ...DEFAULT_PROFILE };
  const raw = input as Partial<Record<keyof AppProfile, unknown>>;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 60) : "";
  const description =
    typeof raw.description === "string"
      ? raw.description.trim().slice(0, 160)
      : DEFAULT_PROFILE.description;
  const logo =
    typeof raw.logo === "string" &&
    raw.logo.length <= MAX_LOGO_DATA_URL_LENGTH &&
    LOGO_PATTERN.test(raw.logo)
      ? raw.logo
      : null;
  return { name: name || DEFAULT_PROFILE.name, description, logo };
}

/** Baca cache profil dari localStorage (client saja); null bila belum pernah tersimpan. */
export function readLocalProfile(): AppProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return null;
    return normalizeProfile(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

/** Tulis cache profil ke localStorage (client saja); kegagalan cache tidak fatal. */
export function writeLocalProfile(profile: AppProfile): void {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(normalizeProfile(profile)));
  } catch {
    // Cache penuh/dinonaktifkan: profil tetap tersimpan lewat sync.
  }
}

/**
 * Ambil profil aplikasi milik ownerEmail dari user_workspace_data
 * (key "profil") untuk dipakai halaman publik/email di server.
 * Mengembalikan DEFAULT_PROFILE bila belum diatur atau gagal dibaca.
 */
export async function fetchProfileForOwner(ownerEmail: string): Promise<AppProfile> {
  const email = ownerEmail?.trim().toLowerCase();
  if (!email) return { ...DEFAULT_PROFILE };
  try {
    const { getSupabaseAdmin } = await import("@/lib/supabase");
    const { data, error } = await getSupabaseAdmin()
      .from("user_workspace_data")
      .select("data")
      .eq("owner_email", email)
      .eq("key", "profil")
      .maybeSingle();
    if (error || !data) return { ...DEFAULT_PROFILE };
    return normalizeProfile(data.data);
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}
