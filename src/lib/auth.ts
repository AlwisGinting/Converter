export type UserRole = "admin" | "guru" | "staf" | "user";
export type AccountStatus = "approved" | "pending" | "rejected";

export interface AccountAccess {
  role: UserRole;
  status: AccountStatus;
}

const ADMIN_EMAILS = new Set([
  "alwisginting@gmail.com",
  "desiyenipardede@gmail.com",
]);

export function isAdminEmail(email: string | null | undefined): boolean {
  return ADMIN_EMAILS.has(email?.trim().toLowerCase() ?? "");
}

export function getAccountAccess(
  email: string | null | undefined,
  appMetadata: Record<string, unknown> | null | undefined,
): AccountAccess {
  if (isAdminEmail(email)) return { role: "admin", status: "approved" };

  const rawRole = appMetadata?.role;
  const status =
    appMetadata?.status === "approved" ||
    appMetadata?.status === "pending" ||
    appMetadata?.status === "rejected"
      ? appMetadata.status
      : "pending";

  if (rawRole === "guru" || rawRole === "staf") return { role: rawRole, status };
  // Akun lama yang sudah approved sebelum ada peran guru/staf dianggap guru
  // agar akses akademiknya tidak hilang; admin bisa mengubahnya di menu Admin.
  if (rawRole === "user" && status === "approved") return { role: "guru", status };
  return { role: "user", status };
}

/** Menu yang boleh diakses tiap peran. Admin selalu penuh. */
export const MENU_ACCESS: Record<Exclude<UserRole, "admin">, string[]> = {
  guru: [
    "dashboard", "converter", "template", "bank-soal", "generator", "paket-ujian",
    "analitik", "koreksi", "tryout", "presensi", "jadwal-kelas",
    "jadwal-wawancara", "materi", "riwayat", "pengaturan", "catatan", "tanda-tangan", "gabung-berkas",
  ],
  staf: [
    "dashboard", "data-siswa", "spp", "pendaftaran", "pengumuman",
    "jadwal-wawancara", "pengaturan", "catatan", "tanda-tangan", "gabung-berkas",
  ],
  user: ["dashboard", "pengaturan", "catatan", "tanda-tangan", "gabung-berkas"],
};

export function canAccessMenu(role: UserRole, menuId: string): boolean {
  if (role === "admin") return true;
  return MENU_ACCESS[role].includes(menuId);
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: "Admin",
  guru: "Guru",
  staf: "Staf",
  user: "Belum ditentukan",
};
