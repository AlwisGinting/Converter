"use client";

/**
 * Sinkronisasi data workspace (Bank Soal, template, rekap nilai) ke Supabase
 * lewat /api/sync, dengan localStorage sebagai cache/fallback offline.
 * Saat pertama login: bila server kosong dan data lokal ada, data lokal
 * diunggah (migrasi); bila server ada isinya, server yang dipakai.
 */
export type SyncKey = "bank-soal" | "templates" | "koreksi" | "kunci-paket" | "tema" | "profil" | "catatan" | "tanda-tangan";

const timers = new Map<SyncKey, number>();

export async function loadSynced<T>(key: SyncKey, local: T | null): Promise<T | null> {
  try {
    const response = await fetch(`/api/sync?key=${key}`, { cache: "no-store" });
    if (!response.ok) return local;
    const payload = (await response.json()) as { data?: T | null };
    if (payload.data !== null && payload.data !== undefined) return payload.data;
    if (local !== null && local !== undefined) {
      // Migrasi pertama: unggah data localStorage yang sudah ada.
      await saveSyncedNow(key, local);
      return local;
    }
    return null;
  } catch {
    return local;
  }
}

export async function saveSyncedNow<T>(key: SyncKey, data: T): Promise<boolean> {
  return (await saveSyncedDetailed(key, data)).ok;
}

export interface SyncResult { ok: boolean; error: string | null }

/** Simpan segera dan kembalikan hasil + alasan gagal, untuk status UI yang jujur. */
export async function saveSyncedDetailed<T>(key: SyncKey, data: T): Promise<SyncResult> {
  try {
    const response = await fetch("/api/sync", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, data }),
    });
    if (response.ok) return { ok: true, error: null };
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: payload?.error ?? `Server menolak sinkronisasi (HTTP ${response.status}).` };
  } catch {
    return { ok: false, error: "Tidak bisa menghubungi server. Periksa koneksi internet." };
  }
}

export interface FetchSyncedResult<T> { ok: boolean; data: T | null; error: string | null }

/** Ambil data server apa adanya (tanpa menimpa lokal), untuk merge di pemanggil. */
export async function fetchSynced<T>(key: SyncKey): Promise<FetchSyncedResult<T>> {
  try {
    const response = await fetch(`/api/sync?key=${key}`, { cache: "no-store" });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      return { ok: false, data: null, error: payload?.error ?? `Server menolak membaca data (HTTP ${response.status}).` };
    }
    const payload = (await response.json()) as { data?: T | null };
    return { ok: true, data: payload.data ?? null, error: null };
  } catch {
    return { ok: false, data: null, error: "Tidak bisa menghubungi server. Periksa koneksi internet." };
  }
}

/** Simpan dengan debounce; kegagalan jaringan tidak mengganggu UI (data tetap di localStorage). */
export function saveSynced<T>(key: SyncKey, data: T): void {
  const existing = timers.get(key);
  if (existing) window.clearTimeout(existing);
  timers.set(key, window.setTimeout(() => { void saveSyncedNow(key, data); }, 800));
}
