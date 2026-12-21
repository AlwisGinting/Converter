"use client";

/**
 * Tanda Tangan & E-Sign — buat tanda tangan (gambar / ketik / unggah),
 * simpan sebagai pustaka per akun (tersinkron lewat /api/sync kunci
 * "tanda-tangan", cache localStorage), lalu tempelkan ke PDF atau gambar
 * dokumen langsung di browser. Dokumen tidak diunggah ke server.
 *
 * Catatan jujur: ini tanda tangan elektronik visual (gambar ditempel ke
 * dokumen), bukan sertifikat digital PSrE.
 */
import {
  Check, ChevronLeft, ChevronRight, Copy, Download, Eraser, FileCheck2,
  BookmarkPlus, Crop, FileUp, Fingerprint, History, IdCard, ImageUp, Layers, LayoutTemplate, LocateFixed, Lock, Minus, MousePointerClick, MoveDiagonal2, Pencil,
  PenLine, Plus, Redo2, RotateCw, ScanSearch, Share2, ShieldCheck, Signature, Sparkles, Stamp, Star, Trash2, WandSparkles,
  Type, Undo2, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchSynced, saveSyncedDetailed } from "@/lib/sync-client";
import { formatTanggal } from "@/lib/format-date";
import { backupMediaToDrive } from "@/lib/drive-media-client";

type SigKind = "tanda-tangan" | "paraf" | "cap";

interface SavedSignature {
  id: string;
  label: string;
  name: string;
  role: string;
  kind: SigKind;
  image: string; // PNG data URL transparan
  width: number;
  height: number;
  isDefault: boolean;
  createdAt: string;
  lastUsedAt: string;
  updatedAt: string; // versi item untuk merge antar perangkat
}

interface SignHistory {
  id: string;
  fileName: string;
  signedAt: string;
  signatureLabel: string;
  pages: number;
  placements: number;
  resultName?: string; // nama file hasil; isinya tersimpan di perangkat (IndexedDB)
  resultSize?: number;
  driveUrl?: string; // tautan cadangan di Drive desiyenipardede@gmail.com
}

interface SigStore {
  signatures: SavedSignature[];
  history: SignHistory[];
  // Penanda hapus, supaya tanda tangan yang dihapus di satu perangkat
  // tidak hidup lagi saat merge union dengan perangkat lain.
  deletedSignatures: Array<{ id: string; deletedAt: string }>;
  historyClearedAt: string;
}

interface Placement {
  id: string;
  signatureId: string;
  page: number; // 1-based
  x: number; // fraksi lebar halaman (kiri)
  y: number; // fraksi tinggi halaman (atas)
  w: number; // fraksi lebar halaman
  opacity: number;
  rotation: number;
}

interface DocState {
  kind: "pdf" | "image";
  name: string;
  pageCount: number;
  pageSizes: Array<{ w: number; h: number }>;
  imageUrl: string; // khusus gambar
}

const STORE_KEY = "stared-tanda-tangan";
const MAX_SIGNATURES = 12;
const MAX_IMAGE_CHARS = 520_000;
const KIND_LABELS: Record<SigKind, string> = {
  "tanda-tangan": "Tanda tangan",
  paraf: "Paraf",
  cap: "Cap / stempel",
};
const INK_COLORS = [
  { label: "Hitam", value: "#111827" },
  { label: "Biru tua", value: "#1e3a8a" },
  { label: "Biru", value: "#1d4ed8" },
  { label: "Ungu", value: "#6d28d9" },
];
const TYPE_FONTS = [
  { label: "Klasik", value: '"Segoe Script","Brush Script MT","Apple Chancery",cursive' },
  { label: "Anggun", value: '"Snell Roundhand","Apple Chancery","Segoe Script",cursive' },
  { label: "Tegas", value: '"Bradley Hand","Segoe Print","Comic Sans MS",cursive' },
];

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink outline-none focus:border-teal";
const labelClass = "mb-1 block text-xs font-semibold text-muted";
const btnClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50";
const ghostClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm disabled:opacity-50";
const checkerStyle = {
  backgroundImage: "linear-gradient(45deg,rgba(148,163,184,.25) 25%,transparent 25%),linear-gradient(-45deg,rgba(148,163,184,.25) 25%,transparent 25%),linear-gradient(45deg,transparent 75%,rgba(148,163,184,.25) 75%),linear-gradient(-45deg,transparent 75%,rgba(148,163,184,.25) 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0,0 8px,8px -8px,-8px 0",
} as const;

function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
function clamp(v: number, min: number, max: number) { return Math.min(max, Math.max(min, v)); }

function normalizeStore(value: unknown): SigStore {
  const raw = (value ?? {}) as Partial<SigStore>;
  const str = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
  const signatures = (Array.isArray(raw.signatures) ? raw.signatures : [])
    .slice(0, MAX_SIGNATURES)
    .map((item) => {
      const s = (item ?? {}) as Partial<SavedSignature>;
      return {
        id: str(s.id, 100) || uid(),
        label: str(s.label, 80) || "Tanda tangan",
        name: str(s.name, 120),
        role: str(s.role, 120),
        kind: (["tanda-tangan", "paraf", "cap"].includes(s.kind ?? "") ? s.kind : "tanda-tangan") as SigKind,
        image: typeof s.image === "string" && s.image.startsWith("data:image/png") ? s.image.slice(0, MAX_IMAGE_CHARS + 100_000) : "",
        width: clamp(Number(s.width) || 600, 10, 4000),
        height: clamp(Number(s.height) || 200, 10, 4000),
        isDefault: Boolean(s.isDefault),
        createdAt: str(s.createdAt, 60) || new Date().toISOString(),
        lastUsedAt: str(s.lastUsedAt, 60),
        updatedAt: str(s.updatedAt, 60) || str(s.lastUsedAt, 60) || str(s.createdAt, 60) || new Date().toISOString(),
      };
    })
    .filter((s) => s.image);
  const history = (Array.isArray(raw.history) ? raw.history : []).slice(0, 30).map((item) => {
    const h = (item ?? {}) as Partial<SignHistory>;
    return {
      id: str(h.id, 100) || uid(),
      fileName: str(h.fileName, 200),
      signedAt: str(h.signedAt, 60) || new Date().toISOString(),
      signatureLabel: str(h.signatureLabel, 80),
      pages: clamp(Number(h.pages) || 1, 1, 1000),
      placements: clamp(Number(h.placements) || 1, 1, 1000),
      ...(str(h.resultName, 200) ? { resultName: str(h.resultName, 200) } : {}),
      ...(Number(h.resultSize) > 0 ? { resultSize: Number(h.resultSize) } : {}),
      ...(str(h.driveUrl, 500) ? { driveUrl: str(h.driveUrl, 500) } : {}),
    };
  });
  const deletedSignatures = (Array.isArray(raw.deletedSignatures) ? raw.deletedSignatures : [])
    .slice(0, 60)
    .map((item) => {
      const d = (item ?? {}) as { id?: unknown; deletedAt?: unknown };
      return { id: str(d.id, 100), deletedAt: str(d.deletedAt, 60) };
    })
    .filter((d) => d.id && d.deletedAt);
  return { signatures, history, deletedSignatures, historyClearedAt: str(raw.historyClearedAt, 60) };
}

function sigVersion(s: SavedSignature): string {
  return [s.updatedAt, s.lastUsedAt, s.createdAt].filter(Boolean).sort().at(-1) ?? "";
}

/**
 * Merge union lokal + server: item yang hanya ada di satu sisi tetap ada,
 * item yang sama dimenangkan versi lebih baru. Penanda hapus ikut digabung
 * agar penghapusan menyebar, bukan dihidupkan lagi oleh perangkat lain.
 */
function mergeStores(local: SigStore, server: SigStore): SigStore {
  const deleted = new Map<string, string>();
  for (const d of [...server.deletedSignatures, ...local.deletedSignatures]) {
    if (!deleted.has(d.id) || deleted.get(d.id)! < d.deletedAt) deleted.set(d.id, d.deletedAt);
  }
  const byId = new Map<string, SavedSignature>();
  for (const item of [...server.signatures, ...local.signatures]) {
    const prev = byId.get(item.id);
    if (!prev || sigVersion(item) >= sigVersion(prev)) byId.set(item.id, item);
  }
  let signatures = [...byId.values()]
    .filter((item) => !(deleted.get(item.id) && deleted.get(item.id)! >= sigVersion(item)))
    .sort((a, b) => sigVersion(b).localeCompare(sigVersion(a)))
    .slice(0, MAX_SIGNATURES);
  const defaults = signatures.filter((x) => x.isDefault);
  if (defaults.length > 1) {
    const winner = defaults.sort((a, b) => sigVersion(b).localeCompare(sigVersion(a)))[0];
    signatures = signatures.map((x) => ({ ...x, isDefault: x.id === winner.id }));
  }
  const historyClearedAt = [local.historyClearedAt, server.historyClearedAt].filter(Boolean).sort().at(-1) ?? "";
  const historyById = new Map<string, SignHistory>();
  for (const h of [...server.history, ...local.history]) {
    const prev = historyById.get(h.id);
    if (!prev || (h.driveUrl && !prev.driveUrl)) historyById.set(h.id, h);
  }
  const history = [...historyById.values()]
    .filter((h) => !historyClearedAt || h.signedAt > historyClearedAt)
    .sort((a, b) => b.signedAt.localeCompare(a.signedAt))
    .slice(0, 30);
  return {
    signatures,
    history,
    deletedSignatures: [...deleted.entries()].map(([id, deletedAt]) => ({ id, deletedAt })).slice(0, 60),
    historyClearedAt,
  };
}

/** Potong area transparan di sekeliling gambar; kembalikan PNG data URL. */
function trimCanvas(source: HTMLCanvasElement, alphaThreshold = 12): { image: string; width: number; height: number } | null {
  const ctx = source.getContext("2d");
  if (!ctx) return null;
  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const pad = 14;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
  const out = document.createElement("canvas");
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out.getContext("2d")?.drawImage(source, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  let image = out.toDataURL("image/png");
  // Kecilkan bertahap bila terlalu besar untuk disinkronkan.
  let scale = 0.8;
  while (image.length > MAX_IMAGE_CHARS && scale > 0.25) {
    const small = document.createElement("canvas");
    small.width = Math.max(60, Math.round(out.width * scale));
    small.height = Math.max(24, Math.round(out.height * scale));
    small.getContext("2d")?.drawImage(out, 0, 0, small.width, small.height);
    image = small.toDataURL("image/png");
    if (image.length <= MAX_IMAGE_CHARS) return { image, width: small.width, height: small.height };
    scale -= 0.18;
  }
  return { image, width: out.width, height: out.height };
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(",")[1] ?? "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

interface Stroke { color: string; width: number; points: Array<{ x: number; y: number; w: number }> }

/**
 * Perbaiki otomatis hasil scan/ekstrak: pola latar KTP yang tipis dan
 * samar dibuang, goresan tinta yang tebal dipertahankan dan dipekatkan.
 * Bekerja pada kanal alpha gambar (RGBA).
 */
function cleanInkAlpha(img: ImageData): void {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) alpha[i] = d[i * 4 + 3] / 255;

  // 1) Median 3x3: garis pola 1 piksel hilang, goresan tebal tetap.
  const med = new Float32Array(n);
  const win = new Array<number>(9);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          win[k++] = alpha[yy * w + xx];
        }
      }
      win.sort((a, b) => a - b);
      med[y * w + x] = win[4];
    }
  }

  // 2) Buang komponen kecil dan garis mendatar tipis (pola latar),
  //    kecuali komponen terbesar (goresan utama tanda tangan).
  const seen = new Uint8Array(n);
  const components: { pixels: number[]; minX: number; maxX: number; minY: number; maxY: number }[] = [];
  for (let start = 0; start < n; start++) {
    if (seen[start] || med[start] <= 0.45) continue;
    const pixels: number[] = [];
    let minX = w, maxX = 0, minY = h, maxY = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const cur = stack.pop() as number;
      pixels.push(cur);
      const cx = cur % w, cy = (cur / w) | 0;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      const neighbours = [cur - 1, cur + 1, cur - w, cur + w];
      for (const nb of neighbours) {
        if (nb < 0 || nb >= n || seen[nb] || med[nb] <= 0.45) continue;
        if (Math.abs((nb % w) - cx) > 1) continue;
        seen[nb] = 1;
        stack.push(nb);
      }
    }
    components.push({ pixels, minX, maxX, minY, maxY });
  }
  const largest = components.reduce((m, c) => Math.max(m, c.pixels.length), 0);
  const minKeep = Math.max(50, n * 0.0008);
  for (const c of components) {
    const bw = c.maxX - c.minX + 1;
    const bh = c.maxY - c.minY + 1;
    const thinStreak = bh <= 3 && bw > 40;
    if (c.pixels.length !== largest && (c.pixels.length < minKeep || thinStreak)) {
      for (const px of c.pixels) med[px] = 0;
    }
  }

  // 3) Gamma: sisa samar makin hilang, tinta pekat tetap pekat.
  for (let i = 0; i < n; i++) {
    d[i * 4 + 3] = Math.round(255 * Math.pow(med[i], 1.7));
  }
}

/* File hasil penandatanganan disimpan di perangkat ini (IndexedDB),
   supaya bisa diunduh/dibagikan lagi dari riwayat tanpa tanda tangan ulang.
   Tidak ikut tersinkron ke server. */
const HISTORY_DB = "stared-esign-files";
function openHistoryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HISTORY_DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore("files"); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function saveHistoryFile(id: string, blob: Blob): Promise<void> {
  const db = await openHistoryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    tx.objectStore("files").put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
async function loadHistoryFile(id: string): Promise<Blob | null> {
  const db = await openHistoryDb();
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    const req = db.transaction("files", "readonly").objectStore("files").get(id);
    req.onsuccess = () => resolve((req.result as Blob) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return blob;
}
async function deleteHistoryFiles(ids?: string[]): Promise<void> {
  const db = await openHistoryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    const store = tx.objectStore("files");
    if (ids) ids.forEach((id) => store.delete(id));
    else store.clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export default function SignatureStudio() {
  const [store, setStore] = useState<SigStore>({ signatures: [], history: [], deletedSignatures: [], historyClearedAt: "" });
  const [syncState, setSyncState] = useState<"memuat" | "menyinkronkan" | "tersinkron" | "gagal">("memuat");
  const [syncAt, setSyncAt] = useState("");
  const [syncError, setSyncError] = useState("");
  const [driveBackupStatus, setDriveBackupStatus] = useState("");
  const storeRef = useRef(store);
  const syncSeqRef = useRef(0);
  const editingIdRef = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<"gambar" | "ketik" | "unggah" | "ktp">("gambar");
  const [draft, setDraft] = useState<{ image: string; width: number; height: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => { editingIdRef.current = editingId; }, [editingId]);
  const [label, setLabel] = useState("");
  const [signerName, setSignerName] = useState("");
  const [signerRole, setSignerRole] = useState("");
  const [kind, setKind] = useState<SigKind>("tanda-tangan");
  const [makeDefault, setMakeDefault] = useState(false);
  const [ink, setInk] = useState(INK_COLORS[1].value);
  const [penWidth, setPenWidth] = useState(4);
  const [typedText, setTypedText] = useState("");
  const [typedFont, setTypedFont] = useState(TYPE_FONTS[0].value);
  const [removeBg, setRemoveBg] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<"semua" | SigKind>("semua");

  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const [strokeCount, setStrokeCount] = useState(0);

  const [selectedSigId, setSelectedSigId] = useState("");
  const [doc, setDoc] = useState<DocState | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [selectedPlacementId, setSelectedPlacementId] = useState("");
  const [docBusy, setDocBusy] = useState("");
  const [includeName, setIncludeName] = useState(true);
  const [includeRole, setIncludeRole] = useState(true);
  const [includePlaceDate, setIncludePlaceDate] = useState(false);
  const [place, setPlace] = useState("");
  const [signDate, setSignDate] = useState(() => formatTanggal(new Date().toISOString()));
  const [includeNote, setIncludeNote] = useState(false);
  const [undoStack, setUndoStack] = useState<Placement[][]>([]);
  const [redoStack, setRedoStack] = useState<Placement[][]>([]);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [docHash, setDocHash] = useState("");
  const [hasLayout, setHasLayout] = useState(false);
  const [historyFiles, setHistoryFiles] = useState<Record<string, { url: string; file: File }>>({});
  const [driveStatus, setDriveStatus] = useState<{ email: string | null; targetConnected: boolean; targetEmail: string } | null>(null);
  useEffect(() => {
    void fetch("/api/drive-status", { cache: "no-store" })
      .then((r) => r.json())
      .then(setDriveStatus)
      .catch(() => undefined);
  }, []);
  const [toast, setToast] = useState("");
  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? "" : cur)), 5000);
  }, []);

  // Muat file hasil riwayat lebih dulu, supaya klik Unduh/Bagikan langsung
  // bekerja dalam gestur ketukan yang sama. Safari iOS menolak unduhan dan
  // lembar bagikan yang dibuka setelah proses async (dianggap tanpa izin
  // pengguna), sehingga sebelumnya klik terasa tidak bereaksi apa-apa.
  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    void (async () => {
      const next: Record<string, { url: string; file: File }> = {};
      for (const h of store.history.slice(0, 15)) {
        if (!h.resultName) continue;
        try {
          const blob = await loadHistoryFile(h.id);
          if (!blob || cancelled) continue;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          next[h.id] = { url, file: new File([blob], h.resultName, { type: blob.type }) };
        } catch { /* file tidak ada di perangkat ini */ }
      }
      if (!cancelled) setHistoryFiles(next);
    })();
    return () => {
      cancelled = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [store.history]);
  useEffect(() => {
    try { setHasLayout(Boolean(localStorage.getItem("stared-sig-layout"))); } catch { /* abaikan */ }
  }, []);
  const signSectionRef = useRef<HTMLElement>(null);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDocRef = useRef<{ getPage: (n: number) => Promise<unknown>; destroy?: () => Promise<void> } | null>(null);
  const pdfBytesRef = useRef<ArrayBuffer | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number; rectW: number; rectH: number } | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ id: string; startDist: number; startW: number } | null>(null);
  const resizeRef = useRef<{ id: string; startX: number; startW: number; rectW: number } | null>(null);
  const [ktpUrl, setKtpUrl] = useState("");
  const [ktpAspect, setKtpAspect] = useState(1.586);
  const [crop, setCrop] = useState({ x: 0.66, y: 0.58, w: 0.31, h: 0.3 });
  const [ktpThreshold, setKtpThreshold] = useState(150);
  const [ktpAutoClean, setKtpAutoClean] = useState(true);
  const [ktpInk, setKtpInk] = useState("#1e3a8a");
  const ktpCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ktpWrapRef = useRef<HTMLDivElement>(null);
  const cropDragRef = useRef<{ mode: "move" | "resize"; startX: number; startY: number; orig: { x: number; y: number; w: number; h: number }; rectW: number; rectH: number } | null>(null);

  const applyStore = useCallback((next: SigStore) => {
    storeRef.current = next;
    setStore(next);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* abaikan */ }
  }, []);

  /** Unggah sekarang juga (tanpa debounce) dan laporkan hasil server apa adanya. */
  const pushStore = useCallback(async (next: SigStore): Promise<boolean> => {
    const seq = ++syncSeqRef.current;
    setSyncState("menyinkronkan");
    const result = await saveSyncedDetailed("tanda-tangan", next);
    if (seq !== syncSeqRef.current) return result.ok; // ada unggahan lebih baru
    if (result.ok) {
      setSyncState("tersinkron");
      setSyncAt(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      setSyncError("");
    } else {
      setSyncState("gagal");
      setSyncError(result.error ?? "Sinkronisasi gagal.");
    }
    return result.ok;
  }, []);

  const persist = useCallback((next: SigStore): Promise<boolean> => {
    applyStore(next);
    return pushStore(next);
  }, [applyStore, pushStore]);

  /** Ambil server, merge union dengan lokal, unggah balik bila hasil merge beda. */
  const refreshFromServer = useCallback(async (): Promise<void> => {
    if (editingIdRef.current) return; // jangan ganggu edit yang sedang berjalan
    const result = await fetchSynced<SigStore>("tanda-tangan");
    if (!result.ok) {
      setSyncState((cur) => (cur === "tersinkron" ? cur : "gagal"));
      setSyncError(result.error ?? "Gagal membaca data server.");
      return;
    }
    const local = storeRef.current;
    const server = result.data ? normalizeStore(result.data) : null;
    const merged = server ? mergeStores(local, server) : local;
    applyStore(merged);
    if (!server || JSON.stringify(merged) !== JSON.stringify(server)) {
      await pushStore(merged);
    } else {
      setSyncState("tersinkron");
      setSyncAt(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      setSyncError("");
    }
  }, [applyStore, pushStore]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) applyStore(normalizeStore(JSON.parse(raw)));
    } catch { /* abaikan */ }
    void refreshFromServer().finally(() => setLoaded(true));
    const onFocus = () => { void refreshFromServer(); };
    const onVisible = () => { if (document.visibilityState === "visible") void refreshFromServer(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshFromServer();
    }, 30_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hanya saat menu dibuka
  }, []);

  const selectedSig = useMemo(
    () => store.signatures.find((s) => s.id === selectedSigId) ?? store.signatures.find((s) => s.isDefault) ?? store.signatures[0] ?? null,
    [store.signatures, selectedSigId],
  );
  const selectedPlacement = placements.find((p) => p.id === selectedPlacementId) ?? null;
  const visibleSignatures = store.signatures.filter((s) =>
    (kindFilter === "semua" || s.kind === kindFilter) &&
    (!search.trim() || `${s.label} ${s.name} ${s.role}`.toLowerCase().includes(search.trim().toLowerCase())));

  /* ---------- menggambar tanda tangan ---------- */
  const redrawStrokes = useCallback(() => {
    const canvas = drawCanvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const stroke of strokesRef.current) {
      ctx.strokeStyle = stroke.color;
      for (let i = 1; i < stroke.points.length; i++) {
        const a = stroke.points[i - 1];
        const b = stroke.points[i];
        ctx.lineWidth = b.w;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      if (stroke.points.length === 1) {
        ctx.fillStyle = stroke.color;
        ctx.beginPath();
        ctx.arc(stroke.points[0].x, stroke.points[0].y, stroke.points[0].w / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, []);

  useEffect(() => {
    if (tab === "gambar") redrawStrokes();
  }, [tab, redrawStrokes]);

  const canvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onDrawDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    drawCanvasRef.current?.setPointerCapture(e.pointerId);
    const p = canvasPoint(e);
    const pressure = e.pressure > 0 && e.pointerType === "pen" ? 0.6 + e.pressure : 1;
    activeStrokeRef.current = { color: ink, width: penWidth, points: [{ ...p, w: penWidth * pressure }] };
    strokesRef.current = [...strokesRef.current, activeStrokeRef.current];
    redrawStrokes();
  };
  const onDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    const p = canvasPoint(e);
    const pressure = e.pressure > 0 && e.pointerType === "pen" ? 0.6 + e.pressure : 1;
    stroke.points.push({ ...p, w: penWidth * pressure });
    redrawStrokes();
  };
  const onDrawUp = () => {
    activeStrokeRef.current = null;
    setStrokeCount(strokesRef.current.length);
    const canvas = drawCanvasRef.current;
    if (canvas && strokesRef.current.length) setDraft(trimCanvas(canvas));
  };
  const undoStroke = () => {
    strokesRef.current = strokesRef.current.slice(0, -1);
    setStrokeCount(strokesRef.current.length);
    redrawStrokes();
    const canvas = drawCanvasRef.current;
    setDraft(canvas && strokesRef.current.length ? trimCanvas(canvas) : null);
  };
  const clearStrokes = () => {
    strokesRef.current = [];
    setStrokeCount(0);
    redrawStrokes();
    setDraft(null);
  };

  const makeTyped = () => {
    const text = typedText.trim();
    if (!text) { setError("Ketik dulu nama untuk tanda tangan ketik."); return; }
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 320;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let size = 150;
    ctx.font = `italic 600 ${size}px ${typedFont}`;
    while (ctx.measureText(text).width > 920 && size > 42) {
      size -= 8;
      ctx.font = `italic 600 ${size}px ${typedFont}`;
    }
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.save();
    ctx.translate(500, 160);
    ctx.rotate(-0.03);
    ctx.fillText(text, 0, 0);
    ctx.restore();
    setDraft(trimCanvas(canvas));
    setError("");
    if (!signerName) setSignerName(text);
    if (!label) setLabel(`Tanda tangan ${text}`);
  };

  const onUploadSignature = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Browser tidak dapat memproses gambar.");
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      if (removeBg) {
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const min = Math.min(d[i], d[i + 1], d[i + 2]);
          const alpha = clamp((248 - min) / 165, 0, 1);
          d[i + 3] = Math.round(d[i + 3] * alpha);
        }
        ctx.putImageData(img, 0, 0);
      }
      const trimmed = trimCanvas(canvas);
      if (!trimmed) throw new Error("Gambar terlihat kosong setelah latar dibersihkan. Coba foto yang lebih kontras atau matikan hapus latar.");
      setDraft(trimmed);
      setMessage("Gambar tanda tangan siap. Periksa pratinjaunya, beri label, lalu simpan.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gambar gagal diproses.");
    }
  };

  /* ---------- ekstrak tanda tangan dari foto KTP ---------- */
  const KTP_CROP = { x: 0.66, y: 0.58, w: 0.31, h: 0.3 };

  const extractKtp = useCallback((box = crop, threshold = ktpThreshold, inkColor = ktpInk, autoClean = ktpAutoClean) => {
    const source = ktpCanvasRef.current;
    if (!source) return;
    const sx = Math.round(box.x * source.width);
    const sy = Math.round(box.y * source.height);
    const sw = Math.max(10, Math.round(box.w * source.width));
    const sh = Math.max(10, Math.round(box.h * source.height));
    const scale = Math.min(1, 1000 / sw);
    const out = document.createElement("canvas");
    out.width = Math.max(10, Math.round(sw * scale));
    out.height = Math.max(10, Math.round(sh * scale));
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, out.width, out.height);
    const img = ctx.getImageData(0, 0, out.width, out.height);
    const d = img.data;
    const inkRgb = inkColor === "asli" ? null : [
      parseInt(inkColor.slice(1, 3), 16),
      parseInt(inkColor.slice(3, 5), 16),
      parseInt(inkColor.slice(5, 7), 16),
    ];
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      // Tinta tanda tangan jauh lebih gelap dari latar KTP; pola latar
      // yang terang ikut hilang, goresan tinta jadi pekat.
      const alpha = clamp((threshold - lum) / 45, 0, 1);
      if (inkRgb) { d[i] = inkRgb[0]; d[i + 1] = inkRgb[1]; d[i + 2] = inkRgb[2]; }
      d[i + 3] = Math.round(255 * alpha);
    }
    if (autoClean) cleanInkAlpha(img);
    ctx.putImageData(img, 0, 0);
    const trimmed = trimCanvas(out, autoClean ? 100 : 12);
    if (!trimmed) {
      setError("Tanda tangan belum terbaca dari area itu. Geser kotak ke posisi tanda tangan di bawah foto KTP, atau naikkan kepekaan tinta.");
      return;
    }
    setDraft(trimmed);
    setError("");
    setKind("tanda-tangan");
    if (!label) setLabel("Tanda tangan dari KTP");
    setMessage("Tanda tangan berhasil diekstrak. Periksa pratinjaunya, atur kotak/kepekaan bila perlu, lalu simpan ke pustaka.");
  }, [crop, ktpThreshold, ktpInk, ktpAutoClean, label]);

  const onUploadKtp = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Browser tidak dapat memproses foto.");
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      ktpCanvasRef.current = canvas;
      setKtpUrl(canvas.toDataURL("image/jpeg", 0.92));
      setKtpAspect(canvas.width / canvas.height);
      setCrop(KTP_CROP);
      // Langsung coba ekstrak dari posisi standar tanda tangan KTP
      // (di bawah foto, kanan bawah) agar tinggal periksa hasilnya.
      window.setTimeout(() => extractKtp(KTP_CROP, ktpThreshold, ktpInk), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Foto KTP gagal dibaca.");
    }
  };

  const rotateKtp = () => {
    const source = ktpCanvasRef.current;
    if (!source) return;
    const out = document.createElement("canvas");
    out.width = source.height;
    out.height = source.width;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    ktpCanvasRef.current = out;
    setKtpUrl(out.toDataURL("image/jpeg", 0.92));
    setKtpAspect(out.width / out.height);
    setCrop(KTP_CROP);
    window.setTimeout(() => extractKtp(KTP_CROP, ktpThreshold, ktpInk), 50);
  };

  const onCropDown = (e: React.PointerEvent<HTMLDivElement>, mode: "move" | "resize") => {
    e.preventDefault();
    e.stopPropagation();
    const wrap = ktpWrapRef.current;
    if (!wrap) return;
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    const rect = wrap.getBoundingClientRect();
    cropDragRef.current = { mode, startX: e.clientX, startY: e.clientY, orig: { ...crop }, rectW: rect.width, rectH: rect.height };
  };
  const onCropMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = cropDragRef.current;
    if (!drag) return;
    e.preventDefault();
    const dx = (e.clientX - drag.startX) / drag.rectW;
    const dy = (e.clientY - drag.startY) / drag.rectH;
    if (drag.mode === "move") {
      setCrop({
        ...drag.orig,
        x: clamp(drag.orig.x + dx, 0, 1 - drag.orig.w),
        y: clamp(drag.orig.y + dy, 0, 1 - drag.orig.h),
      });
    } else {
      setCrop({
        ...drag.orig,
        w: clamp(drag.orig.w + dx, 0.08, 1 - drag.orig.x),
        h: clamp(drag.orig.h + dy, 0.08, 1 - drag.orig.y),
      });
    }
  };
  const onCropUp = () => {
    if (cropDragRef.current) {
      cropDragRef.current = null;
      extractKtp();
    }
  };

  /* ---------- pustaka tanda tangan ---------- */
  const resetForm = () => {
    setEditingId(null);
    setDraft(null);
    setLabel("");
    setMakeDefault(false);
    clearStrokes();
  };

  const saveSignature = async () => {
    setError("");
    const existing = editingId ? store.signatures.find((s) => s.id === editingId) : null;
    const image = draft ?? (existing ? { image: existing.image, width: existing.width, height: existing.height } : null);
    if (!image) { setError("Buat dulu tanda tangannya: gambar, ketik, atau unggah."); return; }
    if (!existing && store.signatures.length >= MAX_SIGNATURES) {
      setError(`Pustaka penuh (maks ${MAX_SIGNATURES}). Hapus yang tidak dipakai dulu.`);
      return;
    }
    const now = new Date().toISOString();
    const item: SavedSignature = {
      id: existing?.id ?? uid(),
      label: label.trim() || KIND_LABELS[kind],
      name: signerName.trim(),
      role: signerRole.trim(),
      kind,
      image: image.image,
      width: image.width,
      height: image.height,
      isDefault: makeDefault || (!existing && store.signatures.length === 0),
      createdAt: existing?.createdAt ?? now,
      lastUsedAt: existing?.lastUsedAt ?? "",
      updatedAt: now,
    };
    if (image.image.length > MAX_IMAGE_CHARS + 60_000) {
      setError("Gambar tanda tangan terlalu besar untuk disinkronkan. Gambar ulang lebih sederhana atau unggah foto yang lebih kecil.");
      return;
    }
    const signatures = (existing
      ? store.signatures.map((s) => (s.id === item.id ? item : s))
      : [item, ...store.signatures]
    ).map((s) => (item.isDefault && s.id !== item.id ? { ...s, isDefault: false } : s));
    if (JSON.stringify(signatures).length > 1_850_000) {
      setError("Total pustaka terlalu besar untuk disinkronkan antar perangkat. Hapus tanda tangan yang tidak dipakai atau simpan gambar yang lebih ringan.");
      return;
    }
    setSelectedSigId(item.id);
    setMessage("Menyimpan dan menyinkronkan tanda tangan ke akunmu…");
    setDriveBackupStatus("Mencadangkan gambar tanda tangan ke Drive desiyenipardede@gmail.com…");
    const [synced, driveBackup] = await Promise.all([
      persist({ ...store, signatures }),
      backupMediaToDrive(
        new Blob([dataUrlToBytes(item.image).buffer as ArrayBuffer], { type: "image/png" }),
        `${item.label.replace(/[^\w-]+/g, "-").toLowerCase() || "tanda-tangan"}.png`,
        "Tanda Tangan",
      ),
    ]);
    setDriveBackupStatus(driveBackup.saved
      ? "Cadangan Drive tersimpan di folder StarEd Studio/Tanda Tangan (desiyenipardede@gmail.com)."
      : `Cadangan Drive belum tersimpan: ${driveBackup.error ?? "alasan tidak diketahui."}`);
    setMessage(synced
      ? (existing ? "Tanda tangan diperbarui dan sudah tersinkron ke akunmu — bisa dipakai di perangkat lain." : "Tanda tangan tersimpan dan sudah tersinkron ke akunmu — bisa dipakai di perangkat lain.")
      : "Tanda tangan tersimpan di perangkat ini, tapi sinkronisasi ke akun gagal. Cek status sinkron di atas lalu coba lagi.");
    resetForm();
    setSignerName(item.name);
    setSignerRole(item.role);
  };

  const editSignature = (s: SavedSignature) => {
    setEditingId(s.id);
    setLabel(s.label);
    setSignerName(s.name);
    setSignerRole(s.role);
    setKind(s.kind);
    setMakeDefault(s.isDefault);
    setDraft(null);
    setMessage(`Mengedit "${s.label}". Gambar/unggah ulang hanya bila ingin mengganti gambarnya.`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const cleanSavedSignature = async (s: SavedSignature) => {
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("Gambar tanda tangan gagal dibaca."));
        image.src = s.image;
      });
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(image, 0, 0);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      cleanInkAlpha(img);
      ctx.putImageData(img, 0, 0);
      const trimmed = trimCanvas(canvas, 100);
      if (!trimmed) {
        setError("Setelah dibersihkan tanda tangannya kosong. Ekstrak ulang dari foto KTP dengan kotak yang lebih pas.");
        return;
      }
      const now = new Date().toISOString();
      const synced = await persist({
        ...storeRef.current,
        signatures: storeRef.current.signatures.map((x) => (x.id === s.id ? { ...x, image: trimmed.image, width: trimmed.width, height: trimmed.height, updatedAt: now } : x)),
      });
      setMessage(synced
        ? `"${s.label}" sudah diperbaiki otomatis dan tersinkron: pola latar dibuang, goresan dipekatkan.`
        : `"${s.label}" sudah diperbaiki di perangkat ini, tapi sinkronisasi gagal — coba lagi dari status sinkron di atas.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tanda tangan gagal dibersihkan.");
    }
  };

  const deleteSignature = (s: SavedSignature) => {
    if (!window.confirm(`Hapus "${s.label}" dari pustaka? Dokumen yang sudah ditandatangani tidak berubah.`)) return;
    void persist({
      ...store,
      signatures: store.signatures.filter((x) => x.id !== s.id),
      deletedSignatures: [{ id: s.id, deletedAt: new Date().toISOString() }, ...store.deletedSignatures].slice(0, 60),
    });
    setPlacements((prev) => prev.filter((p) => p.signatureId !== s.id));
    if (editingId === s.id) resetForm();
  };

  const useSignature = (s: SavedSignature) => {
    setSelectedSigId(s.id);
    setMessage(`"${s.label}" dipilih. Unggah dokumen lalu ketuk posisi tanda tangannya.`);
    signSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  /* ---------- dokumen ---------- */
  const renderPdfPage = useCallback(async (docState: DocState, pageNumber: number) => {
    const pdf = pdfDocRef.current as unknown as {
      getPage: (n: number) => Promise<{
        getViewport: (o: { scale: number }) => { width: number; height: number };
        render: (o: Record<string, unknown>) => { promise: Promise<void>; cancel: () => void };
      }>;
    } | null;
    const canvas = pdfCanvasRef.current;
    if (!pdf || !canvas || docState.kind !== "pdf") return;
    const pdfPage = await pdf.getPage(pageNumber);
    const base = pdfPage.getViewport({ scale: 1 });
    const targetWidth = Math.min(1400, Math.max(640, (previewWrapRef.current?.clientWidth ?? 720) * 1.6));
    const viewport = pdfPage.getViewport({ scale: targetWidth / base.width });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({ canvas, canvasContext: ctx, viewport }).promise;
  }, []);

  useEffect(() => {
    if (doc?.kind === "pdf") void renderPdfPage(doc, page).catch(() => setError("Pratinjau halaman PDF gagal dimuat."));
  }, [doc, page, renderPdfPage]);

  const onUploadDocument = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setMessage("");
    if (file.size > 30_000_000) { setError("Dokumen maks 30MB agar tetap ringan diproses di browser."); return; }
    setDocBusy("Membaca dokumen…");
    try {
      try {
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        setDocHash([...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""));
      } catch { setDocHash(""); }
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (isPdf) {
        const bytes = await file.arrayBuffer();
        pdfBytesRef.current = bytes;
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        // Worker disalin ke public/ saat build (scripts/copy-pdf-worker.mjs).
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) });
        const pdf = await loadingTask.promise;
        if (pdf.numPages > 200) throw new Error("PDF lebih dari 200 halaman belum didukung di menu ini.");
        const pageSizes: Array<{ w: number; h: number }> = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const p = await pdf.getPage(i);
          const v = p.getViewport({ scale: 1 });
          pageSizes.push({ w: v.width, h: v.height });
        }
        pdfDocRef.current = pdf as unknown as typeof pdfDocRef.current;
        setDoc({ kind: "pdf", name: file.name, pageCount: pdf.numPages, pageSizes, imageUrl: "" });
      } else if (file.type.startsWith("image/")) {
        const url = URL.createObjectURL(file);
        const bitmap = await createImageBitmap(file);
        const size = { w: bitmap.width, h: bitmap.height };
        bitmap.close?.();
        pdfBytesRef.current = null;
        pdfDocRef.current = null;
        setDoc({ kind: "image", name: file.name, pageCount: 1, pageSizes: [size], imageUrl: url });
      } else {
        throw new Error("Format belum didukung. Gunakan PDF atau gambar (JPG/PNG). Dokumen Word ubah dulu ke PDF lewat menu Converter.");
      }
      setPage(1);
      setZoom(1);
      setPlacements([]);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedPlacementId("");
      setMessage("Dokumen siap. Ketuk halaman untuk menempel tanda tangan terpilih, lalu geser posisinya.");
    } catch (err) {
      const text = err instanceof Error ? err.message : "Dokumen gagal dibaca.";
      setError(/password|encrypted/i.test(text) ? "PDF ini terkunci kata sandi. Buka kuncinya dulu, lalu unggah lagi." : text);
    } finally {
      setDocBusy("");
    }
  };

  const recordUndo = useCallback(() => {
    setUndoStack((prev) => [...prev.slice(-29), placements]);
    setRedoStack([]);
  }, [placements]);

  const undoPlacements = () => {
    const prev = undoStack[undoStack.length - 1];
    if (!prev) return;
    setRedoStack((r) => [...r, placements]);
    setUndoStack((u) => u.slice(0, -1));
    setPlacements(prev);
    setSelectedPlacementId(prev[prev.length - 1]?.id ?? "");
  };
  const redoPlacements = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setUndoStack((u) => [...u, placements]);
    setRedoStack((r) => r.slice(0, -1));
    setPlacements(next);
    setSelectedPlacementId(next[next.length - 1]?.id ?? "");
  };

  const moveSelectedTo = (where: "kiri-bawah" | "tengah-bawah" | "kanan-bawah" | "tengah") => {
    if (!selectedPlacement) return;
    recordUndo();
    const w = selectedPlacement.w;
    const x = where === "kiri-bawah" ? 0.07 : where === "kanan-bawah" ? 1 - w - 0.07 : (1 - w) / 2;
    const y = where === "tengah" ? selectedPlacement.y : 0.74;
    updatePlacement(selectedPlacement.id, { x: clamp(x, 0, 1 - w), y });
  };

  const saveLayout = () => {
    if (placements.length === 0) return;
    try {
      localStorage.setItem("stared-sig-layout", JSON.stringify(placements.map(({ signatureId, page: pg, x, y, w, opacity, rotation }) => ({ signatureId, page: pg, x, y, w, opacity, rotation }))));
      setHasLayout(true);
      setMessage("Posisi tempelan disimpan sebagai posisi favorit di perangkat ini. Di dokumen berikutnya tinggal tekan Pakai posisi favorit.");
    } catch {
      setError("Posisi favorit gagal disimpan di perangkat ini.");
    }
  };
  const applyLayout = () => {
    if (!doc) return;
    try {
      const raw = localStorage.getItem("stared-sig-layout");
      if (!raw) return;
      const saved = JSON.parse(raw) as Array<Omit<Placement, "id">>;
      const items = saved
        .filter((it) => store.signatures.some((sg) => sg.id === it.signatureId))
        .map((it) => ({ ...it, id: uid(), page: clamp(it.page, 1, doc.pageCount) }));
      if (items.length === 0) { setError("Posisi favorit memakai tanda tangan yang sudah tidak ada di pustaka."); return; }
      recordUndo();
      setPlacements(items);
      setPage(items[0].page);
      setSelectedPlacementId(items[0].id);
      setMessage(`${items.length} tempelan dari posisi favorit diterapkan. Geser bila perlu, lalu unduh.`);
    } catch {
      setError("Posisi favorit gagal dibaca.");
    }
  };

  /** Cari kata penanda area tanda tangan pada teks PDF, lalu tempel di atasnya. */
  const findSignatureSpot = async () => {
    if (!doc || doc.kind !== "pdf") { setError("Pencarian posisi otomatis hanya untuk PDF yang teksnya bisa dibaca."); return; }
    if (!selectedSig) { setError("Simpan dan pilih tanda tangan dulu di langkah 1."); return; }
    const pdf = pdfDocRef.current as unknown as {
      getPage: (n: number) => Promise<{
        getViewport: (o: { scale: number }) => { width: number; height: number; convertToViewportPoint: (x: number, y: number) => [number, number] };
        getTextContent: () => Promise<{ items: Array<{ str?: string; transform?: number[]; width?: number; height?: number }> }>;
      }>;
    } | null;
    if (!pdf) return;
    setDocBusy("Mencari posisi tanda tangan…");
    const keywords = ["hormat kami", "tanda tangan", "nama terang", "materai", "mengetahui", "disetujui", "pemohon", "yang bertanda tangan"];
    try {
      const order = [page, ...Array.from({ length: doc.pageCount }, (_, i) => i + 1).filter((n) => n !== page)];
      for (const pageNumber of order) {
        const pdfPage = await pdf.getPage(pageNumber);
        const viewport = pdfPage.getViewport({ scale: 1 });
        const text = await pdfPage.getTextContent();
        const items = text.items.filter((it) => it.str && it.transform);
        for (const keyword of keywords) {
          const hit = items.find((it) => (it.str as string).toLowerCase().includes(keyword));
          if (!hit?.transform) continue;
          const [vx, vy] = viewport.convertToViewportPoint(hit.transform[4], hit.transform[5]);
          const w = selectedSig.kind === "paraf" ? 0.16 : selectedSig.kind === "cap" ? 0.24 : 0.3;
          const item: Placement = {
            id: uid(),
            signatureId: selectedSig.id,
            page: pageNumber,
            x: clamp(vx / viewport.width, 0, 1 - w),
            y: clamp(vy / viewport.height - 0.13, 0, 0.92),
            w, opacity: 1, rotation: 0,
          };
          recordUndo();
          setPlacements((prev) => [...prev, item]);
          setPage(pageNumber);
          setSelectedPlacementId(item.id);
          setMessage(`Ketemu kata "${keyword}" di halaman ${pageNumber} — tanda tangan ditempel di atasnya. Geser bila kurang pas.`);
          return;
        }
      }
      setError("Kata penanda tanda tangan tidak ditemukan di teks PDF ini (mungkin hasil scan). Ketuk halaman untuk menempel manual.");
    } catch {
      setError("Teks PDF gagal dibaca untuk pencarian posisi. Ketuk halaman untuk menempel manual.");
    } finally {
      setDocBusy("");
    }
  };

  const addPlacement = (atPage: number, x?: number, y?: number) => {
    if (!doc) { setError("Unggah dokumen dulu."); return; }
    if (!selectedSig) { setError("Simpan dan pilih tanda tangan dulu di langkah 1."); return; }
    const w = selectedSig.kind === "paraf" ? 0.16 : selectedSig.kind === "cap" ? 0.24 : 0.3;
    const item: Placement = {
      id: uid(),
      signatureId: selectedSig.id,
      page: atPage,
      x: clamp((x ?? 0.62) - w / 2, 0, 1 - w),
      y: clamp((y ?? 0.78) - 0.05, 0, 0.95),
      w,
      opacity: 1,
      rotation: 0,
    };
    recordUndo();
    setPlacements((prev) => [...prev, item]);
    setSelectedPlacementId(item.id);
    setError("");
  };

  const updatePlacement = (id: string, patch: Partial<Placement>) => {
    setPlacements((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const duplicateToAllPages = () => {
    if (!doc || !selectedPlacement) return;
    const copies: Placement[] = [];
    for (let i = 1; i <= doc.pageCount; i++) {
      if (i === selectedPlacement.page) continue;
      if (placements.some((p) => p.page === i && p.signatureId === selectedPlacement.signatureId && Math.abs(p.x - selectedPlacement.x) < 0.01 && Math.abs(p.y - selectedPlacement.y) < 0.01)) continue;
      copies.push({ ...selectedPlacement, id: uid(), page: i });
    }
    recordUndo();
    setPlacements((prev) => [...prev, ...copies]);
    setMessage(copies.length ? `Tanda tangan disalin ke ${copies.length} halaman lain (cocok untuk paraf tiap halaman).` : "Semua halaman sudah punya tanda tangan di posisi itu.");
  };

  const onPreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!target.closest("[data-placement]") && (target.tagName === "CANVAS" || target.tagName === "IMG" || target === e.currentTarget)) {
      const rect = e.currentTarget.getBoundingClientRect();
      addPlacement(page, (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
    }
  };

  const onPlacementDown = (e: React.PointerEvent<HTMLDivElement>, p: Placement) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedPlacementId(p.id);
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      // Cubit dua jari di tanda tangan = ubah ukuran tanda tangan,
      // bukan zoom layar.
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = { id: p.id, startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1, startW: p.w };
      dragRef.current = null;
      return;
    }
    const wrap = previewWrapRef.current;
    if (!wrap) return;
    recordUndo();
    const rect = wrap.getBoundingClientRect();
    dragRef.current = { id: p.id, startX: e.clientX, startY: e.clientY, origX: p.x, origY: p.y, rectW: rect.width, rectH: rect.height };
  };
  const onPlacementMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      e.preventDefault();
      const [a, b] = [...pointersRef.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      updatePlacement(pinch.id, { w: clamp(pinch.startW * (dist / pinch.startDist), 0.08, 0.6) });
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    e.preventDefault();
    const p = placements.find((x) => x.id === drag.id);
    if (!p) return;
    let nx = clamp(drag.origX + (e.clientX - drag.startX) / drag.rectW, 0, 1 - p.w);
    let ny = clamp(drag.origY + (e.clientY - drag.startY) / drag.rectH, 0, 0.97);
    // Menempel halus ke margin/tengah halaman, dengan garis bantu.
    const snapX = [0.07, (1 - p.w) / 2, 1 - p.w - 0.07];
    const snapY = [0.06, 0.74, 0.86];
    const gx = snapX.find((v) => Math.abs(v - nx) < 0.015);
    const gy = snapY.find((v) => Math.abs(v - ny) < 0.015);
    if (gx !== undefined) nx = gx;
    if (gy !== undefined) ny = gy;
    setGuides({ x: gx !== undefined ? gx + p.w / 2 : undefined, y: gy });
    updatePlacement(drag.id, { x: nx, y: ny });
  };
  const onPlacementUp = (e: React.PointerEvent<HTMLDivElement>) => {
    setGuides({});
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) dragRef.current = null;
  };
  const onResizeDown = (e: React.PointerEvent<HTMLButtonElement>, p: Placement) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedPlacementId(p.id);
    const wrap = previewWrapRef.current;
    if (!wrap) return;
    (e.currentTarget as HTMLButtonElement).setPointerCapture(e.pointerId);
    resizeRef.current = { id: p.id, startX: e.clientX, startW: p.w, rectW: wrap.getBoundingClientRect().width };
  };
  const onResizeMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const resize = resizeRef.current;
    if (!resize) return;
    e.preventDefault();
    updatePlacement(resize.id, { w: clamp(resize.startW + (e.clientX - resize.startX) / resize.rectW, 0.08, 0.6) });
  };

  const sigOf = (p: Placement) => store.signatures.find((s) => s.id === p.signatureId) ?? null;

  const deliverSigned = async (blob: Blob, fileName: string, mode: "download" | "share") => {
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    // Di iOS, unduhan blob sering senyap/tidak terlihat. Lembar bagikan
    // memberi pilihan jelas: Simpan ke File, WhatsApp, email, dll.
    if (mode === "share" || isIos) {
      const file = new File([blob], fileName, { type: blob.type });
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
      if (nav.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: fileName });
          showToast(mode === "share" ? "File siap dibagikan." : "Pilih “Simpan ke File” untuk menyimpan hasil unduhan.");
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return; // pengguna membatalkan
          // Selain dibatalkan: lanjut ke unduhan biasa di bawah.
        }
      } else if (mode === "share") {
        setMessage("Browser ini belum mendukung bagikan file, jadi dokumennya diunduh — kirim manual dari folder unduhan.");
      }
    }
    downloadBlob(blob, fileName);
    showToast(`Mengunduh ${fileName} — cek folder unduhan atau ikon unduhan di browser.`);
  };

  const recordHistory = async (fileName: string, resultBlob: Blob, resultName: string) => {
    const used = [...new Set(placements.map((p) => sigOf(p)?.label).filter(Boolean))].join(", ");
    const now = new Date().toISOString();
    const id = uid();
    let saved = true;
    try {
      await saveHistoryFile(id, resultBlob);
    } catch {
      saved = false;
    }
    const driveBackup = await backupMediaToDrive(resultBlob, resultName, "Hasil E-Sign");
    const nextHistory = [{
      id, fileName, signedAt: now, signatureLabel: used,
      pages: doc?.pageCount ?? 1, placements: placements.length,
      resultName, resultSize: resultBlob.size,
      ...(driveBackup.saved && driveBackup.url ? { driveUrl: driveBackup.url } : {}),
    }, ...store.history].slice(0, 30);
    const dropped = store.history.filter((h) => !nextHistory.some((n) => n.id === h.id)).map((h) => h.id);
    if (dropped.length) void deleteHistoryFiles(dropped).catch(() => undefined);
    const synced = await persist({
      ...storeRef.current,
      signatures: storeRef.current.signatures.map((s) => (placements.some((p) => p.signatureId === s.id) ? { ...s, lastUsedAt: now } : s)),
      history: nextHistory,
    });
    if (!saved) {
      setMessage("Dokumen selesai, tapi file hasilnya gagal disimpan ke riwayat di perangkat ini (penyimpanan browser penuh?). Simpan file unduhannya baik-baik.");
    } else if (driveBackup.saved && synced) {
      showToast("Hasil tersimpan di riwayat, tersinkron, dan dicadangkan ke Drive desiyenipardede@gmail.com — bisa diunduh di perangkat lain.");
      setDriveBackupStatus("Cadangan Drive hasil e-sign tersimpan di folder StarEd Studio/Hasil E-Sign (desiyenipardede@gmail.com).");
    } else if (!driveBackup.saved) {
      showToast(`Hasil tersimpan di riwayat perangkat ini, tapi cadangan Drive GAGAL: ${driveBackup.error ?? "alasan tidak diketahui."} File belum bisa dibuka di perangkat lain — pakai tombol “Cadangkan ke Drive” di baris riwayat untuk mencoba lagi.`);
      setDriveBackupStatus(`Cadangan Drive hasil e-sign belum tersimpan: ${driveBackup.error ?? "alasan tidak diketahui."}`);
    } else if (!synced) {
      showToast("Hasil dicadangkan ke Drive, tapi riwayatnya gagal tersinkron ke akun — coba lagi dari status sinkron di atas agar muncul di perangkat lain.");
    }
  };

  const downloadHistory = (h: SignHistory, mode: "download" | "share") => {
    setError("");
    const ready = historyFiles[h.id];
    if (!ready && h.driveUrl) {
      window.open(h.driveUrl, "_blank", "noopener,noreferrer");
      showToast("File dibuka dari cadangan Drive desiyenipardede@gmail.com.");
      return;
    }
    if (!ready) {
      const text = `File hasil "${h.fileName}" belum ada di perangkat ini dan belum punya cadangan Drive. File itu masih ada di perangkat asal tempat menandatangani: buka menu Tanda Tangan & E-Sign di perangkat asal, lalu tekan “Cadangkan ke Drive” pada baris riwayat ini. Setelah itu file bisa diunduh di perangkat mana pun.`;
      setError(text);
      showToast("File hasil tidak ada di perangkat ini — tandatangani ulang sekali, lalu hasilnya tersimpan di riwayat.");
      return;
    }
    // Sengaja tanpa await sebelum ini: lembar bagikan/unduhan harus dibuka
    // langsung dari ketukan pengguna agar tidak ditolak Safari.
    void deliverSigned(ready.file, h.resultName ?? h.fileName, mode);
  };

  const [backingUpId, setBackingUpId] = useState("");
  const retryDriveBackup = async (h: SignHistory) => {
    const ready = historyFiles[h.id];
    if (!ready) {
      setError(`File "${h.resultName ?? h.fileName}" tidak ada di perangkat ini, jadi tidak bisa dicadangkan dari sini. Buka menu ini di perangkat asal tempat menandatangani, lalu tekan “Cadangkan ke Drive” pada baris riwayat yang sama.`);
      return;
    }
    setBackingUpId(h.id);
    const result = await backupMediaToDrive(ready.file, h.resultName ?? h.fileName, "Hasil E-Sign");
    setBackingUpId("");
    if (result.saved && result.url) {
      const synced = await persist({
        ...storeRef.current,
        history: storeRef.current.history.map((x) => (x.id === h.id ? { ...x, driveUrl: result.url ?? undefined } : x)),
      });
      showToast(synced
        ? "Berhasil dicadangkan ke Drive dan tersinkron — sekarang bisa diunduh di perangkat lain."
        : "Berhasil dicadangkan ke Drive, tapi tautannya gagal tersinkron ke akun — coba sinkron lagi.");
      setDriveBackupStatus("Cadangan Drive hasil e-sign tersimpan di folder StarEd Studio/Hasil E-Sign (desiyenipardede@gmail.com).");
    } else {
      setError(`Cadangan Drive gagal: ${result.error ?? "alasan tidak diketahui."} File tetap aman di perangkat ini; coba lagi setelah Drive tujuan terhubung.`);
      setDriveBackupStatus(`Cadangan Drive hasil e-sign belum tersimpan: ${result.error ?? "alasan tidak diketahui."}`);
    }
  };

  const clearHistory = () => {
    void persist({ ...store, history: [], historyClearedAt: new Date().toISOString() });
    void deleteHistoryFiles().catch(() => undefined);
  };

  const exportSigned = async (mode: "download" | "share" = "download") => {
    if (!doc || placements.length === 0) { setError("Tempel minimal satu tanda tangan dulu."); return; }
    setError("");
    setDocBusy("Membuat dokumen bertanda tangan…");
    try {
      const baseName = doc.name.replace(/\.[^.]+$/, "");
      if (doc.kind === "pdf") {
        if (!pdfBytesRef.current) throw new Error("File PDF tidak ditemukan. Unggah ulang dokumennya.");
        const { PDFDocument, StandardFonts, degrees, rgb } = await import("pdf-lib");
        const pdf = await PDFDocument.load(pdfBytesRef.current.slice(0), { ignoreEncryption: false });
        const font = await pdf.embedFont(StandardFonts.Helvetica);
        const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
        const embedded = new Map<string, Awaited<ReturnType<typeof pdf.embedPng>>>();
        for (const p of placements) {
          const sig = sigOf(p);
          if (!sig) continue;
          if (!embedded.has(sig.id)) embedded.set(sig.id, await pdf.embedPng(dataUrlToBytes(sig.image)));
          const img = embedded.get(sig.id)!;
          const pdfPage = pdf.getPage(p.page - 1);
          const { width: pageW, height: pageH } = pdfPage.getSize();
          const w = p.w * pageW;
          const h = w * (sig.height / sig.width);
          const x = p.x * pageW;
          const yTop = p.y * pageH;
          const y = pageH - yTop - h;
          pdfPage.drawImage(img, { x, y, width: w, height: h, opacity: p.opacity, rotate: degrees(p.rotation) });
          const center = x + w / 2;
          const drawCentered = (text: string, yy: number, size: number, bold = false) => {
            const f = bold ? fontBold : font;
            const tw = f.widthOfTextAtSize(text, size);
            pdfPage.drawText(text, { x: clamp(center - tw / 2, 12, pageW - tw - 12), y: yy, size, font: f, color: rgb(0.07, 0.09, 0.15) });
          };
          if (includePlaceDate && (place.trim() || signDate.trim())) {
            drawCentered([place.trim(), signDate.trim()].filter(Boolean).join(", "), y + h + 10, 10);
          }
          let textY = y - 14;
          if (includeName && sig.name) { drawCentered(sig.name, textY, 10.5, true); textY -= 13; }
          if (includeRole && sig.role) { drawCentered(sig.role, textY, 9); textY -= 12; }
          if (includeNote) {
            const note = `Ditandatangani secara elektronik melalui StarEd Studio · ${formatTanggal(new Date().toISOString())}${docHash ? ` · SHA-256 dokumen asli ${docHash.slice(0, 16)}…` : ""}`;
            pdfPage.drawText(note, { x: 28, y: 22, size: 7, font, color: rgb(0.42, 0.45, 0.52) });
          }
        }
        pdf.setTitle(`${baseName} (bertanda tangan)`);
        if (selectedSig?.name) pdf.setAuthor(selectedSig.name);
        if (docHash) pdf.setSubject(`SHA-256 dokumen asli: ${docHash}`);
        pdf.setModificationDate(new Date());
        const bytes = await pdf.save();
        const resultBlob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
        await deliverSigned(resultBlob, `${baseName}-ditandatangani.pdf`, mode);
        await recordHistory(doc.name, resultBlob, `${baseName}-ditandatangani.pdf`);
      } else {
        const size = doc.pageSizes[0];
        const canvas = document.createElement("canvas");
        canvas.width = size.w;
        canvas.height = size.h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Browser tidak dapat membuat gambar hasil.");
        const baseImg = new Image();
        baseImg.src = doc.imageUrl;
        await baseImg.decode();
        ctx.drawImage(baseImg, 0, 0, size.w, size.h);
        for (const p of placements) {
          const sig = sigOf(p);
          if (!sig) continue;
          const img = new Image();
          img.src = sig.image;
          await img.decode();
          const w = p.w * size.w;
          const h = w * (sig.height / sig.width);
          const x = p.x * size.w;
          const y = p.y * size.h;
          ctx.save();
          ctx.globalAlpha = p.opacity;
          ctx.translate(x + w / 2, y + h / 2);
          ctx.rotate((p.rotation * Math.PI) / 180);
          ctx.drawImage(img, -w / 2, -h / 2, w, h);
          ctx.restore();
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#111827";
          ctx.textAlign = "center";
          const fontSize = Math.max(18, size.w * 0.018);
          if (includePlaceDate && (place.trim() || signDate.trim())) {
            ctx.font = `${fontSize}px sans-serif`;
            ctx.fillText([place.trim(), signDate.trim()].filter(Boolean).join(", "), x + w / 2, y - fontSize * 0.5);
          }
          let textY = y + h + fontSize * 1.2;
          if (includeName && sig.name) { ctx.font = `bold ${fontSize}px sans-serif`; ctx.fillText(sig.name, x + w / 2, textY); textY += fontSize * 1.25; }
          if (includeRole && sig.role) { ctx.font = `${fontSize * 0.88}px sans-serif`; ctx.fillText(sig.role, x + w / 2, textY); }
        }
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("Gambar hasil gagal dibuat.");
        await deliverSigned(blob, `${baseName}-ditandatangani.png`, mode);
        await recordHistory(doc.name, blob, `${baseName}-ditandatangani.png`);
      }
      setMessage(mode === "share" ? "Dokumen bertanda tangan siap dibagikan dan tersimpan di riwayat perangkat ini. Periksa hasilnya sebelum dikirim." : "Dokumen bertanda tangan sudah diunduh dan tersimpan di riwayat perangkat ini, jadi bisa diunduh lagi kapan pun. Periksa hasilnya sebelum dikirim.");
    } catch (err) {
      const text = err instanceof Error ? err.message : "Dokumen gagal ditandatangani.";
      setError(/encrypt|password/i.test(text) ? "PDF terkunci kata sandi, jadi belum bisa ditandatangani." : text);
    } finally {
      setDocBusy("");
    }
  };

  const pageSize = doc?.pageSizes[page - 1] ?? { w: 595, h: 842 };
  const pagePlacements = placements.filter((p) => p.page === page);

  return (
    <div className="mb-10 w-full space-y-5 px-4 sm:px-6 lg:px-8">
      {toast && (
        <div role="status" className="fixed inset-x-4 bottom-28 z-50 mx-auto max-w-md rounded-2xl bg-slate-900/95 px-4 py-3 text-center text-xs font-bold leading-5 text-white shadow-2xl lg:bottom-8">
          {toast}
        </div>
      )}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-bold"><Signature size={20} className="text-teal" /> Tanda Tangan &amp; E-Sign</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
              Buat tanda tangan sekali, simpan di pustaka, lalu tinggal tempel ke PDF atau gambar dokumen kapan pun dibutuhkan — termasuk paraf di semua halaman.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal/10 px-3 py-1.5 text-[11px] font-bold text-teal">
            <Lock size={12} /> Dokumen diproses di browser, tidak diunggah
          </span>
        </div>
        <div className="mt-4 grid gap-2 text-xs font-semibold text-muted sm:grid-cols-3">
          <span className="rounded-2xl bg-slate-50 px-3 py-2.5">1 · Buat &amp; simpan tanda tangan</span>
          <span className="rounded-2xl bg-slate-50 px-3 py-2.5">2 · Unggah dokumen, ketuk posisi tanda tangan</span>
          <span className="rounded-2xl bg-slate-50 px-3 py-2.5">3 · Geser/atur ukuran, lalu unduh hasil</span>
        </div>
        {message && <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold leading-5 text-emerald-800">{message}</p>}
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-semibold leading-5 text-rose-800">{error}</p>}
      </section>

      <section aria-label="Buat tanda tangan" className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
        <h3 className="text-base font-bold">{editingId ? "Edit tanda tangan" : "Langkah 1 · Buat tanda tangan"}</h3>
        <div className="mt-4 grid grid-cols-4 gap-2" role="tablist" aria-label="Cara membuat tanda tangan">
          {([
            { id: "gambar", label: "Gambar", icon: PenLine },
            { id: "ketik", label: "Ketik", icon: Type },
            { id: "unggah", label: "Unggah", icon: ImageUp },
            { id: "ktp", label: "Dari KTP", icon: IdCard },
          ] as const).map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-bold shadow-sm ${tab === t.id ? "accent-gradient border-transparent text-white" : "border-slate-200 bg-white text-ink"}`}>
              <t.icon size={16} /> {t.label}
            </button>
          ))}
        </div>

        {tab === "gambar" && (
          <div className="mt-4">
            <canvas ref={drawCanvasRef} width={900} height={360} aria-label="Area menggambar tanda tangan"
              className="h-44 w-full touch-none rounded-3xl border-2 border-dashed border-slate-300 bg-white sm:h-52"
              style={{ backgroundImage: "linear-gradient(transparent 78%,rgba(219,39,119,.25) 78%,rgba(219,39,119,.25) calc(78% + 1px),transparent calc(78% + 1px))" }}
              onPointerDown={onDrawDown} onPointerMove={onDrawMove} onPointerUp={onDrawUp} onPointerCancel={onDrawUp} />
            <p className="mt-2 text-xs text-muted">Gambar dengan jari, mouse, atau stylus. Garis merah muda hanya panduan, tidak ikut tersimpan.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {INK_COLORS.map((c) => (
                <button key={c.value} type="button" onClick={() => setInk(c.value)} aria-pressed={ink === c.value} title={`Tinta ${c.label}`}
                  className={`h-9 w-9 rounded-full border-2 shadow-sm ${ink === c.value ? "border-teal ring-2 ring-teal/30" : "border-white"}`} style={{ background: c.value }} />
              ))}
              <label className="flex items-center gap-2 text-xs font-semibold text-muted">
                Ketebalan
                <input type="range" min={2} max={9} step={0.5} value={penWidth} onChange={(e) => setPenWidth(Number(e.target.value))} className="w-28 accent-rose-600" />
              </label>
              <button type="button" onClick={undoStroke} disabled={strokeCount === 0} className={ghostClass}><Undo2 size={15} /> Urungkan</button>
              <button type="button" onClick={clearStrokes} disabled={strokeCount === 0} className={ghostClass}><Eraser size={15} /> Bersihkan</button>
            </div>
          </div>
        )}

        {tab === "ketik" && (
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
            <div>
              <label className={labelClass} htmlFor="sig-typed">Nama untuk tanda tangan ketik</label>
              <input id="sig-typed" value={typedText} onChange={(e) => setTypedText(e.target.value)} placeholder="mis. Budi Alwis Ginting" className={inputClass} />
              <div className="mt-3 flex flex-wrap gap-2">
                {TYPE_FONTS.map((f) => (
                  <button key={f.label} type="button" onClick={() => setTypedFont(f.value)} aria-pressed={typedFont === f.value}
                    className={`max-w-full truncate rounded-full border px-4 py-2 text-lg shadow-sm ${typedFont === f.value ? "accent-border bg-rose-50" : "border-slate-200 bg-white"}`}
                    style={{ fontFamily: f.value, color: ink }}>
                    {typedText.trim() || f.label}
                  </button>
                ))}
                {INK_COLORS.map((c) => (
                  <button key={c.value} type="button" onClick={() => setInk(c.value)} aria-pressed={ink === c.value} title={`Tinta ${c.label}`}
                    className={`h-9 w-9 rounded-full border-2 shadow-sm ${ink === c.value ? "border-teal ring-2 ring-teal/30" : "border-white"}`} style={{ background: c.value }} />
                ))}
              </div>
            </div>
            <button type="button" onClick={makeTyped} className={`${btnClass} self-end`}><Sparkles size={15} /> Buat dari ketikan</button>
          </div>
        )}

        {tab === "unggah" && (
          <div className="mt-4 rounded-3xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-4">
            <p className="text-sm font-semibold">Foto/scan tanda tangan di kertas putih</p>
            <p className="mt-1 text-xs leading-5 text-muted">Latar kertas dibersihkan otomatis jadi transparan dan gambar dipotong rapat, jadi hasil tempelannya rapi. Cocok juga untuk cap/stempel.</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className={`${btnClass} cursor-pointer`}>
                <ImageUp size={15} /> Pilih gambar
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => { void onUploadSignature(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <label className="flex min-h-11 items-center gap-2 text-xs font-semibold text-muted">
                <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} className="h-4 w-4 accent-rose-600" />
                Hapus latar putih otomatis
              </label>
            </div>
          </div>
        )}

        {tab === "ktp" && (
          <div className="mt-4 rounded-3xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold"><IdCard size={17} className="text-teal" /> Ekstrak tanda tangan dari foto KTP</p>
            <p className="mt-1 text-xs leading-5 text-muted">
              Unggah foto KTP, tanda tangannya langsung dicoba diambil dari posisi standar di bawah foto. Geser kotak merah muda bila posisinya meleset, lalu atur kepekaan tinta sampai goresannya bersih. Foto KTP hanya diproses di browser ini — tidak diunggah dan tidak disimpan; yang tersimpan hanya hasil ekstrak tanda tangannya bila kamu menekan simpan. Gunakan hanya tanda tangan milikmu atau dengan izin pemiliknya.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className={`${btnClass} cursor-pointer`}>
                <ImageUp size={15} /> {ktpUrl ? "Ganti foto KTP" : "Unggah foto KTP"}
                <input type="file" accept="image/*" className="sr-only"
                  onChange={(e) => { void onUploadKtp(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {ktpUrl && (
                <>
                  <button type="button" onClick={rotateKtp} className={ghostClass}><RotateCw size={15} /> Putar foto</button>
                  <button type="button" onClick={() => { setCrop(KTP_CROP); extractKtp(KTP_CROP); }} className={ghostClass}><Crop size={15} /> Posisi standar</button>
                  <button type="button" onClick={() => extractKtp()} className={btnClass}><WandSparkles size={15} /> Ekstrak tanda tangan</button>
                </>
              )}
            </div>
            {ktpUrl && (
              <>
                <div ref={ktpWrapRef} className="relative mx-auto mt-4 w-full max-w-xl select-none overflow-hidden rounded-2xl bg-white shadow-card"
                  style={{ aspectRatio: String(ktpAspect), touchAction: "manipulation" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- foto KTP user, hanya pratinjau lokal */}
                  <img src={ktpUrl} alt="Foto KTP untuk ekstrak tanda tangan" draggable={false} className="pointer-events-none block h-full w-full object-cover" />
                  <div role="button" tabIndex={0} aria-label="Kotak area tanda tangan. Seret untuk memindahkan, tarik pojok kanan bawah untuk mengubah ukuran."
                    onPointerDown={(e) => onCropDown(e, "move")}
                    onPointerMove={onCropMove}
                    onPointerUp={onCropUp}
                    onPointerCancel={onCropUp}
                    className="absolute touch-none rounded-lg border-2 border-rose-600"
                    style={{
                      left: `${crop.x * 100}%`, top: `${crop.y * 100}%`,
                      width: `${crop.w * 100}%`, height: `${crop.h * 100}%`,
                      boxShadow: "0 0 0 9999px rgba(30,8,24,.45)", cursor: "grab",
                    }}>
                    <span className="pointer-events-none absolute -top-6 left-0 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">Area tanda tangan</span>
                    <div aria-hidden="true"
                      onPointerDown={(e) => onCropDown(e, "resize")}
                      onPointerMove={onCropMove}
                      onPointerUp={onCropUp}
                      onPointerCancel={onCropUp}
                      className="absolute -bottom-3.5 -right-3.5 flex h-8 w-8 touch-none items-center justify-center rounded-full bg-rose-600 text-white shadow-lg ring-2 ring-white">
                      <MoveDiagonal2 size={15} />
                    </div>
                  </div>
                </div>
                <label className="mt-4 flex items-start gap-2 text-xs leading-5 text-muted">
                  <input type="checkbox" checked={ktpAutoClean}
                    onChange={(e) => { setKtpAutoClean(e.target.checked); extractKtp(crop, ktpThreshold, ktpInk, e.target.checked); }}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-rose-600" />
                  <span><strong className="text-slate-800">Perbaiki otomatis seperti scan bersih</strong> — pola latar KTP dibuang, goresan tinta dipekatkan dan dipotong pas. Matikan hanya bila goresan tipis ikut hilang.</span>
                </label>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-muted">
                    Kepekaan tinta {ktpThreshold} — naikkan bila goresan putus-putus, turunkan bila latar ikut terbawa
                    <input type="range" min={90} max={210} value={ktpThreshold} aria-label="Kepekaan tinta"
                      onChange={(e) => { const v = Number(e.target.value); setKtpThreshold(v); extractKtp(crop, v); }}
                      className="mt-1 w-full accent-rose-600" style={{ touchAction: "pan-x" }} />
                  </label>
                  <div>
                    <span className="mb-1 block text-xs font-semibold text-muted">Warna hasil</span>
                    <div className="flex flex-wrap gap-1.5">
                      {[...INK_COLORS.slice(0, 3), { label: "Warna asli", value: "asli" }].map((c) => (
                        <button key={c.value} type="button" aria-pressed={ktpInk === c.value}
                          onClick={() => { setKtpInk(c.value); extractKtp(crop, ktpThreshold, c.value); }}
                          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold shadow-sm ${ktpInk === c.value ? "accent-border bg-rose-50" : "border-slate-200 bg-white"}`}>
                          {c.value !== "asli" && <span className="h-3.5 w-3.5 rounded-full" style={{ background: c.value }} />}
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {draft && (
          <div className="mt-4 rounded-3xl border border-slate-200 p-4" style={checkerStyle}>
            <p className="mb-2 text-xs font-bold text-muted">Pratinjau hasil (latar transparan)</p>
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL tanda tangan */}
            <img src={draft.image} alt="Pratinjau tanda tangan" className="mx-auto max-h-32 w-auto max-w-full object-contain" />
          </div>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><label className={labelClass} htmlFor="sig-label">Label di pustaka</label>
            <input id="sig-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="mis. Tanda tangan utama" className={inputClass} /></div>
          <div><label className={labelClass} htmlFor="sig-name">Nama penandatangan</label>
            <input id="sig-name" value={signerName} onChange={(e) => setSignerName(e.target.value)} placeholder="Nama lengkap" className={inputClass} /></div>
          <div><label className={labelClass} htmlFor="sig-role">Jabatan (opsional)</label>
            <input id="sig-role" value={signerRole} onChange={(e) => setSignerRole(e.target.value)} placeholder="mis. Kepala Bimbel Star Ed" className={inputClass} /></div>
          <div><label className={labelClass} htmlFor="sig-kind">Jenis</label>
            <select id="sig-kind" value={kind} onChange={(e) => setKind(e.target.value as SigKind)} className={inputClass}>
              <option value="tanda-tangan">Tanda tangan</option>
              <option value="paraf">Paraf</option>
              <option value="cap">Cap / stempel</option>
            </select></div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void saveSignature()} className={btnClass}><Check size={15} /> {editingId ? "Simpan perubahan" : "Simpan ke pustaka"}</button>
          {editingId && <button type="button" onClick={resetForm} className={ghostClass}><X size={15} /> Batal edit</button>}
          <label className="flex min-h-11 items-center gap-2 text-xs font-semibold text-muted">
            <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} className="h-4 w-4 accent-rose-600" />
            Jadikan tanda tangan utama
          </label>
          <span className="text-xs text-muted">{store.signatures.length}/{MAX_SIGNATURES} tersimpan</span>
          <span role="status" className={`text-xs font-bold ${syncState === "gagal" ? "text-rose-700" : "text-teal"}`}>
            {syncState === "memuat" && "Memuat dari server…"}
            {syncState === "menyinkronkan" && "Menyinkronkan ke akunmu…"}
            {syncState === "tersinkron" && `Tersinkron ke akunmu${syncAt ? ` pukul ${syncAt}` : ""} — tersedia di perangkat lain`}
            {syncState === "gagal" && `Sinkronisasi gagal: ${syncError}`}
          </span>
          {syncState === "gagal" && (
            <button type="button" onClick={() => void refreshFromServer()} className={ghostClass}>Coba sinkron lagi</button>
          )}
          {driveBackupStatus && <span role="status" className="text-xs font-semibold text-muted">{driveBackupStatus}</span>}
        </div>
      </section>

      <section aria-label="Pustaka tanda tangan" className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold">Pustaka tanda tangan tersimpan</h3>
          <div className="flex flex-wrap gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari label/nama…" aria-label="Cari tanda tangan"
              className="min-h-11 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm outline-none focus:border-teal" />
            <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as "semua" | SigKind)} aria-label="Filter jenis"
              className="min-h-11 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm font-semibold outline-none focus:border-teal">
              <option value="semua">Semua jenis</option>
              <option value="tanda-tangan">Tanda tangan</option>
              <option value="paraf">Paraf</option>
              <option value="cap">Cap / stempel</option>
            </select>
          </div>
        </div>
        {!loaded ? (
          <p className="mt-4 text-sm text-muted">Memuat pustaka…</p>
        ) : visibleSignatures.length === 0 ? (
          <p className="mt-4 rounded-2xl bg-slate-50 px-4 py-5 text-center text-sm text-muted">
            Belum ada tanda tangan tersimpan. Buat satu di langkah 1, nanti tinggal pakai berulang kali.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleSignatures.map((s) => (
              <article key={s.id} className={`rounded-3xl border p-3 shadow-sm ${selectedSig?.id === s.id ? "accent-border ring-2 ring-rose-200" : "border-slate-200"}`}>
                <div className="flex h-28 items-center justify-center rounded-2xl p-3" style={checkerStyle}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- data URL tanda tangan */}
                  <img src={s.image} alt={s.label} className="max-h-full w-auto max-w-full object-contain" />
                </div>
                <div className="mt-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{s.label}</p>
                    <p className="truncate text-xs text-muted">{[s.name, s.role].filter(Boolean).join(" · ") || "Tanpa nama/jabatan"}</p>
                    <p className="mt-1 text-[11px] text-muted">
                      {KIND_LABELS[s.kind]}{s.isDefault ? " · utama" : ""}{s.lastUsedAt ? ` · terakhir dipakai ${formatTanggal(s.lastUsedAt)}` : ""}
                    </p>
                  </div>
                  {s.kind === "cap" ? <Stamp size={17} className="shrink-0 text-teal" /> : <PenLine size={17} className="shrink-0 text-teal" />}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => useSignature(s)} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-teal px-3.5 py-2 text-[11px] font-bold text-white shadow-sm">
                    <MousePointerClick size={13} /> Pakai e-sign
                  </button>
                  <button type="button" onClick={() => editSignature(s)} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold shadow-sm"><Pencil size={13} /> Edit</button>
                  {!s.isDefault && (
                    <button type="button" title="Jadikan utama" aria-label={`Jadikan ${s.label} utama`}
                      onClick={() => void persist({ ...store, signatures: store.signatures.map((x) => ({ ...x, isDefault: x.id === s.id, updatedAt: x.id === s.id ? new Date().toISOString() : x.updatedAt })) })}
                      className="inline-flex min-h-10 items-center rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold shadow-sm"><Star size={13} /></button>
                  )}
                  <button type="button" title="Perbaiki otomatis: buang pola latar, pekatkan goresan" aria-label={`Bersihkan ${s.label}`}
                    onClick={() => void cleanSavedSignature(s)}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white shadow-sm">
                    <WandSparkles size={16} />
                  </button>
                  <button type="button" title="Unduh PNG transparan" aria-label={`Unduh ${s.label}`}
                    onClick={() => downloadBlob(new Blob([dataUrlToBytes(s.image).buffer as ArrayBuffer], { type: "image/png" }), `${s.label.replace(/[^\w-]+/g, "-").toLowerCase()}.png`)}
                    className="inline-flex min-h-10 items-center rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold shadow-sm"><Download size={13} /></button>
                  <button type="button" title="Hapus" aria-label={`Hapus ${s.label}`} onClick={() => deleteSignature(s)}
                    className="inline-flex min-h-10 items-center rounded-full border border-rose-100 bg-white px-3 py-2 text-[11px] font-semibold text-rose-700 shadow-sm"><Trash2 size={13} /></button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section ref={signSectionRef} aria-label="Tandatangani dokumen" className="scroll-mt-24 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
        <h3 className="text-base font-bold">Langkah 2 · Tandatangani dokumen</h3>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <label className={`${btnClass} cursor-pointer`}>
                <FileUp size={15} /> {doc ? "Ganti dokumen" : "Unggah PDF / gambar"}
                <input type="file" accept="application/pdf,image/*" className="sr-only"
                  onChange={(e) => { void onUploadDocument(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {doc && <span className="min-w-0 truncate text-xs font-semibold text-muted">{doc.name} · {doc.pageCount} halaman</span>}
              {doc && docHash && (
                <span title={`SHA-256 dokumen asli: ${docHash}`} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-muted">
                  <Fingerprint size={12} /> {docHash.slice(0, 10)}…
                </span>
              )}
              {docBusy && <span role="status" className="text-xs font-bold text-teal">{docBusy}</span>}
            </div>

            {doc ? (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className={ghostClass} aria-label="Halaman sebelumnya"><ChevronLeft size={15} /></button>
                  <span className="text-xs font-bold">Halaman {page}/{doc.pageCount}</span>
                  <button type="button" disabled={page >= doc.pageCount} onClick={() => setPage(page + 1)} className={ghostClass} aria-label="Halaman berikutnya"><ChevronRight size={15} /></button>
                  <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" />
                  <button type="button" onClick={() => setZoom(clamp(zoom - 0.25, 0.6, 2.5))} className={ghostClass} aria-label="Perkecil pratinjau"><ZoomOut size={15} /></button>
                  <span className="text-xs font-bold">{Math.round(zoom * 100)}%</span>
                  <button type="button" onClick={() => setZoom(clamp(zoom + 0.25, 0.6, 2.5))} className={ghostClass} aria-label="Perbesar pratinjau"><ZoomIn size={15} /></button>
                  <button type="button" onClick={() => addPlacement(page)} className={btnClass}><Plus size={15} /> Tempel di halaman ini</button>
                  {doc.kind === "pdf" && (
                    <button type="button" onClick={() => void findSignatureSpot()} disabled={Boolean(docBusy)} className={ghostClass}><ScanSearch size={15} /> Cari posisi otomatis</button>
                  )}
                  <button type="button" onClick={undoPlacements} disabled={undoStack.length === 0} className={ghostClass} aria-label="Urungkan tempelan"><Undo2 size={15} /></button>
                  <button type="button" onClick={redoPlacements} disabled={redoStack.length === 0} className={ghostClass} aria-label="Ulangi tempelan"><Redo2 size={15} /></button>
                </div>
                <p className="mt-2 text-xs leading-5 text-muted">Ketuk halaman untuk menempel. Seret tanda tangan untuk menggeser — layar tidak ikut bergerak. Cubit dua jari pada tanda tangan atau tarik pojok kanan bawahnya untuk mengubah ukuran; zoom halaman pakai tombol +/− di atas.</p>
                {selectedPlacement && (
                  <div className="sticky top-[4.3rem] z-30 mt-3 flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-card backdrop-blur lg:hidden">
                    <span className="shrink-0 text-[11px] font-bold text-muted">Ukuran</span>
                    <button type="button" aria-label="Perkecil tanda tangan"
                      onClick={() => updatePlacement(selectedPlacement.id, { w: clamp(selectedPlacement.w - 0.02, 0.08, 0.6) })}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white shadow-sm"><Minus size={15} /></button>
                    <input type="range" min={8} max={60} value={Math.round(selectedPlacement.w * 100)} aria-label="Ukuran tanda tangan"
                      onChange={(e) => updatePlacement(selectedPlacement.id, { w: Number(e.target.value) / 100 })}
                      className="min-w-0 flex-1 accent-rose-600" style={{ touchAction: "pan-x" }} />
                    <button type="button" aria-label="Perbesar tanda tangan"
                      onClick={() => updatePlacement(selectedPlacement.id, { w: clamp(selectedPlacement.w + 0.02, 0.08, 0.6) })}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white shadow-sm"><Plus size={15} /></button>
                    <span className="w-10 shrink-0 text-right text-[11px] font-bold">{Math.round(selectedPlacement.w * 100)}%</span>
                    <span className="mx-0.5 h-6 w-px shrink-0 bg-slate-200" />
                    <button type="button" aria-label="Pindah ke kanan bawah" onClick={() => moveSelectedTo("kanan-bawah")}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white shadow-sm"><LocateFixed size={15} /></button>
                    <button type="button" aria-label="Duplikat tempelan" onClick={() => {
                      recordUndo();
                      const copy = { ...selectedPlacement, id: uid(), x: clamp(selectedPlacement.x + 0.04, 0, 0.9), y: clamp(selectedPlacement.y + 0.04, 0, 0.95) };
                      setPlacements((prev) => [...prev, copy]);
                      setSelectedPlacementId(copy.id);
                    }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white shadow-sm"><Copy size={15} /></button>
                    <button type="button" aria-label="Hapus tempelan" onClick={() => {
                      recordUndo();
                      setPlacements((prev) => prev.filter((p) => p.id !== selectedPlacement.id));
                      setSelectedPlacementId("");
                    }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-rose-100 bg-white text-rose-700 shadow-sm"><Trash2 size={15} /></button>
                  </div>
                )}
                <div className="mt-3 max-h-[62dvh] overflow-auto overscroll-contain rounded-3xl border border-slate-200 bg-slate-100/70 p-2 sm:p-3 lg:max-h-[75dvh]" style={{ touchAction: "manipulation" }}>
                  <div ref={previewWrapRef} onClick={onPreviewClick}
                    className="relative mx-auto cursor-crosshair bg-white shadow-card"
                    style={{ width: `${zoom * 100}%`, aspectRatio: `${pageSize.w} / ${pageSize.h}` }}>
                    {doc.kind === "pdf" ? (
                      <canvas ref={pdfCanvasRef} className="block h-full w-full" aria-label={`Pratinjau halaman ${page}`} />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- pratinjau dokumen user
                      <img src={doc.imageUrl} alt={`Pratinjau ${doc.name}`} className="block h-full w-full object-contain" draggable={false} />
                    )}
                    {guides.x !== undefined && (
                      <span aria-hidden="true" className="pointer-events-none absolute top-0 z-10 h-full w-px bg-rose-500/70" style={{ left: `${guides.x * 100}%` }} />
                    )}
                    {guides.y !== undefined && (
                      <span aria-hidden="true" className="pointer-events-none absolute left-0 z-10 h-px w-full bg-rose-500/70" style={{ top: `${guides.y * 100}%` }} />
                    )}
                    {pagePlacements.map((p) => {
                      const sig = sigOf(p);
                      if (!sig) return null;
                      return (
                        <div key={p.id} data-placement="true" role="button" tabIndex={0}
                          aria-label={`Tanda tangan ${sig.label} halaman ${p.page}. Seret untuk memindahkan.`}
                          onPointerDown={(e) => onPlacementDown(e, p)}
                          onPointerMove={onPlacementMove}
                          onPointerUp={onPlacementUp}
                          onPointerCancel={onPlacementUp}
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute touch-none select-none ${selectedPlacementId === p.id ? "rounded-lg outline-2 outline-dashed outline-rose-500" : ""}`}
                          style={{
                            left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`,
                            opacity: p.opacity, transform: `rotate(${p.rotation}deg)`, cursor: "grab",
                          }}>
                          {/* eslint-disable-next-line @next/next/no-img-element -- data URL tanda tangan */}
                          <img src={sig.image} alt="" draggable={false} className="pointer-events-none block w-full" />
                          {includeName && sig.name && (
                            <span className="pointer-events-none block truncate text-center font-bold text-slate-900" style={{ fontSize: "clamp(8px,1.6vw,13px)" }}>{sig.name}</span>
                          )}
                          {includeRole && sig.role && (
                            <span className="pointer-events-none block truncate text-center text-slate-700" style={{ fontSize: "clamp(7px,1.4vw,11px)" }}>{sig.role}</span>
                          )}
                          {selectedPlacementId === p.id && (
                            <button type="button" aria-label="Tarik untuk mengubah ukuran tanda tangan"
                              onPointerDown={(e) => onResizeDown(e, p)}
                              onPointerMove={onResizeMove}
                              onPointerUp={() => { resizeRef.current = null; }}
                              onPointerCancel={() => { resizeRef.current = null; }}
                              onClick={(e) => e.stopPropagation()}
                              className="absolute -bottom-3.5 -right-3.5 flex h-8 w-8 touch-none items-center justify-center rounded-full bg-rose-600 text-white shadow-lg ring-2 ring-white">
                              <MoveDiagonal2 size={15} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <div className="mt-3 rounded-3xl border-2 border-dashed border-slate-300 bg-slate-50/60 px-4 py-10 text-center">
                <FileCheck2 size={30} className="mx-auto text-teal" />
                <p className="mt-2 text-sm font-semibold">Belum ada dokumen</p>
                <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted">
                  Unggah PDF atau gambar dokumen (hasil scan/foto). Dokumen Word ubah dulu ke PDF lewat menu Converter Soal, lalu tandatangani di sini.
                </p>
              </div>
            )}
          </div>

          <aside className="space-y-4 rounded-3xl bg-slate-50/80 p-4">
            <div>
              <label className={labelClass} htmlFor="sig-active">Tanda tangan yang dipakai</label>
              <select id="sig-active" value={selectedSig?.id ?? ""} onChange={(e) => setSelectedSigId(e.target.value)} className={inputClass} disabled={store.signatures.length === 0}>
                {store.signatures.length === 0 && <option value="">Belum ada — simpan dulu</option>}
                {store.signatures.map((s) => <option key={s.id} value={s.id}>{s.label}{s.isDefault ? " (utama)" : ""}</option>)}
              </select>
            </div>

            {selectedPlacement ? (
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3">
                <p className="text-xs font-bold">Tanda tangan terpilih · halaman {selectedPlacement.page}</p>
                <label className="block text-xs font-semibold text-muted">Ukuran {Math.round(selectedPlacement.w * 100)}% lebar halaman
                  <input type="range" min={8} max={60} value={Math.round(selectedPlacement.w * 100)}
                    onChange={(e) => updatePlacement(selectedPlacement.id, { w: Number(e.target.value) / 100 })}
                    className="mt-1 w-full accent-rose-600" /></label>
                <label className="block text-xs font-semibold text-muted">Kepekatan {Math.round(selectedPlacement.opacity * 100)}%
                  <input type="range" min={30} max={100} value={Math.round(selectedPlacement.opacity * 100)}
                    onChange={(e) => updatePlacement(selectedPlacement.id, { opacity: Number(e.target.value) / 100 })}
                    className="mt-1 w-full accent-rose-600" /></label>
                <label className="block text-xs font-semibold text-muted">Kemiringan {selectedPlacement.rotation}°
                  <input type="range" min={-20} max={20} value={selectedPlacement.rotation}
                    onChange={(e) => updatePlacement(selectedPlacement.id, { rotation: Number(e.target.value) })}
                    className="mt-1 w-full accent-rose-600" /></label>
                <div>
                  <p className="mb-1.5 text-[11px] font-bold text-muted">Posisi cepat</p>
                  <div className="flex flex-wrap gap-1.5">
                    {([["kiri-bawah", "Kiri bawah"], ["tengah-bawah", "Tengah bawah"], ["kanan-bawah", "Kanan bawah"], ["tengah", "Rata tengah"]] as const).map(([where, label]) => (
                      <button key={where} type="button" onClick={() => moveSelectedTo(where)}
                        className="inline-flex min-h-9 items-center rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold shadow-sm">{label}</button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={duplicateToAllPages} disabled={!doc || doc.pageCount < 2} className={ghostClass}><Layers size={14} /> Salin ke semua halaman</button>
                  <button type="button" onClick={() => {
                    recordUndo();
                    const copy = { ...selectedPlacement, id: uid(), x: clamp(selectedPlacement.x + 0.04, 0, 0.9), y: clamp(selectedPlacement.y + 0.04, 0, 0.95) };
                    setPlacements((prev) => [...prev, copy]);
                    setSelectedPlacementId(copy.id);
                  }} className={ghostClass}><Copy size={14} /> Duplikat</button>
                  <button type="button" onClick={() => {
                    recordUndo();
                    setPlacements((prev) => prev.filter((p) => p.id !== selectedPlacement.id));
                    setSelectedPlacementId("");
                  }} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-rose-100 bg-white px-4 py-2 text-xs font-semibold text-rose-700 shadow-sm"><Trash2 size={14} /> Hapus tempelan</button>
                </div>
              </div>
            ) : (
              <p className="rounded-2xl border border-slate-200 bg-white px-3 py-3 text-xs leading-5 text-muted">
                Belum ada tempelan terpilih. Ketuk halaman dokumen untuk menempel, lalu atur ukuran dan posisinya di sini.
              </p>
            )}

            {placements.length > 0 && (
              <div>
                <p className="text-xs font-bold">Tempelan ({placements.length})</p>
                <ul className="mt-2 space-y-1.5">
                  {placements.map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => { setPage(p.page); setSelectedPlacementId(p.id); }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold shadow-sm ${selectedPlacementId === p.id ? "accent-border bg-rose-50" : "border-slate-200 bg-white"}`}>
                        <span className="truncate">{sigOf(p)?.label ?? "Tanda tangan"}</span>
                        <span className="shrink-0 text-muted">hal. {p.page}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={saveLayout} disabled={placements.length === 0} className={ghostClass}>
                <BookmarkPlus size={14} /> Simpan posisi favorit
              </button>
              <button type="button" onClick={applyLayout} disabled={!doc || !hasLayout} className={ghostClass}>
                <LayoutTemplate size={14} /> Pakai posisi favorit
              </button>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-bold">Teks pendamping</legend>
              {([
                { label: "Nama di bawah tanda tangan", value: includeName, set: setIncludeName },
                { label: "Jabatan di bawah nama", value: includeRole, set: setIncludeRole },
                { label: "Kota & tanggal di atas tanda tangan", value: includePlaceDate, set: setIncludePlaceDate },
                { label: "Catatan kecil e-sign di kaki halaman", value: includeNote, set: setIncludeNote },
              ] as const).map((opt) => (
                <label key={opt.label} className="flex min-h-9 items-center gap-2 text-xs font-semibold text-muted">
                  <input type="checkbox" checked={opt.value} onChange={(e) => opt.set(e.target.checked)} className="h-4 w-4 accent-rose-600" />
                  {opt.label}
                </label>
              ))}
              {includePlaceDate && (
                <div className="grid grid-cols-2 gap-2">
                  <input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="Kota" aria-label="Kota" className={inputClass} />
                  <input value={signDate} onChange={(e) => setSignDate(e.target.value)} placeholder="Tanggal" aria-label="Tanggal" className={inputClass} />
                </div>
              )}
            </fieldset>

            <button type="button" onClick={() => void exportSigned()} disabled={!doc || placements.length === 0 || Boolean(docBusy)}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-teal px-4 py-3 text-sm font-bold text-white shadow disabled:opacity-50">
              <Download size={16} /> Unduh dokumen bertanda tangan
            </button>
            <button type="button" onClick={() => void exportSigned("share")} disabled={!doc || placements.length === 0 || Boolean(docBusy)}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-3 text-sm font-bold shadow-sm disabled:opacity-50">
              <Share2 size={16} /> Bagikan hasil (WhatsApp, email, dll)
            </button>
            <p className="flex gap-2 text-[11px] leading-5 text-muted">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-teal" />
              Ini e-sign visual: gambar tanda tangan ditempel ke dokumen. Bukan sertifikat digital PSrE — untuk dokumen yang mewajibkan sertifikat resmi, gunakan penyedia tersertifikasi.
            </p>
          </aside>
        </div>
      </section>

      {store.history.length > 0 && (
        <section aria-label="Riwayat tanda tangan" className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-base font-bold"><History size={17} className="text-teal" /> Riwayat penandatanganan</h3>
            <button type="button" onClick={clearHistory} className={ghostClass}>Bersihkan</button>
          </div>
          <p className="mt-1 text-xs leading-5 text-muted">
            File hasil tersimpan di perangkat ini dan dicadangkan ke folder <strong>StarEd Studio/Hasil E-Sign</strong> di Google Drive <strong>desiyenipardede@gmail.com</strong>, jadi tidak hilang bila ganti perangkat. Riwayat lama sebelum perbaikan ini hanya mencatat nama file.
          </p>
          {driveStatus && !driveStatus.targetConnected && (
            <p className="mt-2 rounded-2xl bg-amber-50 px-3 py-2.5 text-xs font-semibold leading-5 text-amber-800">
              Drive tujuan {driveStatus.targetEmail} belum terhubung di server{driveStatus.email ? ` (yang terhubung: ${driveStatus.email})` : ""}, jadi cadangan Drive belum berjalan — file hasil sementara hanya ada di perangkat ini. Hubungkan OAuth Drive akun {driveStatus.targetEmail} di Vercel lalu redeploy.
            </p>
          )}
          {driveStatus?.targetConnected && (
            <p className="mt-2 rounded-2xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold leading-5 text-emerald-700">
              Drive terhubung sebagai {driveStatus.email} — semua file hasil otomatis dicadangkan ke sana.
            </p>
          )}
          <ul className="mt-3 divide-y divide-slate-100">
            {store.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-ink">{h.resultName ?? h.fileName}</span>
                  <span className="text-muted">
                    {h.signatureLabel} · {h.placements} tempelan · {h.pages} halaman · {formatTanggal(h.signedAt)}
                    {h.resultSize ? ` · ${Math.max(1, Math.round(h.resultSize / 1024))} KB` : ""}
                    {h.resultName ? (historyFiles[h.id] ? (h.driveUrl ? " · file di perangkat ini + cadangan Drive" : " · file hanya di perangkat ini, belum dicadangkan ke Drive") : h.driveUrl ? " · file ada di Drive, bisa diunduh di perangkat ini" : " · file hanya ada di perangkat asal — cadangkan ke Drive dari perangkat asal agar bisa dibuka di sini") : " · riwayat lama, file tidak tersimpan"}
                  </span>
                </span>
                <span className="flex shrink-0 gap-1.5">
                  {h.driveUrl && (
                    <a href={h.driveUrl} target="_blank" rel="noreferrer"
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-700 shadow-sm">
                      <Download size={13} /> Unduh dari Drive
                    </a>
                  )}
                  {!h.driveUrl && historyFiles[h.id] && (
                    <button type="button" disabled={backingUpId === h.id} onClick={() => void retryDriveBackup(h)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-800 shadow-sm disabled:opacity-50">
                      {backingUpId === h.id ? "Mencadangkan…" : "Cadangkan ke Drive"}
                    </button>
                  )}
                  <button type="button" onClick={() => downloadHistory(h, "download")}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold shadow-sm">
                    <Download size={13} /> Unduh
                  </button>
                  <button type="button" onClick={() => downloadHistory(h, "share")} aria-label={`Bagikan ${h.resultName ?? h.fileName}`}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold shadow-sm">
                    <Share2 size={13} /> Bagikan
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
