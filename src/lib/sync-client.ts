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
  try {
    const response = await fetch("/api/sync", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, data }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Simpan dengan debounce; kegagalan jaringan tidak mengganggu UI (data tetap di localStorage). */
export function saveSynced<T>(key: SyncKey, data: T): void {
  const existing = timers.get(key);
  if (existing) window.clearTimeout(existing);
  timers.set(key, window.setTimeout(() => { void saveSyncedNow(key, data); }, 800));
}
