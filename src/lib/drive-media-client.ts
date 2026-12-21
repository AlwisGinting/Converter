"use client";

/**
 * Cadangkan media/file hasil StarEd Studio ke Google Drive tujuan
 * (desiyenipardede@gmail.com) lewat /api/drive-media. Server memeriksa
 * akun Drive yang terhubung benar-benar akun tujuan sebelum menyimpan;
 * bila belum terhubung, hasilnya saved:false dengan pesan yang jelas,
 * bukan diam-diam tersimpan ke akun lain.
 */
export interface DriveBackupResult {
  saved: boolean;
  url: string | null;
  error: string | null;
}

export async function backupMediaToDrive(
  blob: Blob,
  fileName: string,
  category: string,
): Promise<DriveBackupResult> {
  try {
    const fd = new FormData();
    fd.set("file", new File([blob], fileName, { type: blob.type || "application/octet-stream" }));
    fd.set("category", category);
    const res = await fetch("/api/drive-media", { method: "POST", body: fd });
    const data = (await res.json().catch(() => null)) as
      | { saved?: boolean; url?: string | null; error?: string }
      | null;
    if (!res.ok || !data?.saved) {
      return { saved: false, url: null, error: data?.error ?? "Google Drive tujuan belum bisa menyimpan file." };
    }
    return { saved: true, url: data.url ?? null, error: null };
  } catch {
    return { saved: false, url: null, error: "Gagal menghubungi server untuk menyimpan ke Google Drive." };
  }
}

/** Cadangkan tanpa memblokir unduhan; kegagalan hanya dicatat di konsol. */
export function backupMediaQuietly(blob: Blob, fileName: string, category: string): void {
  void backupMediaToDrive(blob, fileName, category).then((result) => {
    if (!result.saved) console.warn(`Cadangan Drive "${fileName}" belum tersimpan: ${result.error}`);
  });
}
