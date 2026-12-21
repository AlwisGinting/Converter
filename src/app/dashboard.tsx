"use client";

import {
  ArrowDownToLine,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  CloudUpload,
  Download,
  FileCheck2,
  FileText,
  FlaskConical,
  Eye,
  LoaderCircle,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  TriangleAlert,
  Trash2,
  X,
  LayoutDashboard,
  FileStack,
  History,
  ShieldCheck,
  Settings,
  Moon,
  Sun,
  Blocks,
  LayoutTemplate,
  ClipboardList as ClipboardListIcon,
  BarChart3 as BarChart3Icon,
  GraduationCap as GraduationCapIcon,
  CalendarClock,
  Megaphone,
  Users,
  ClipboardCheck,
  CalendarRange,
  Wallet,
  Trophy,
  BookOpen,
  UserPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  Signature,
  Palette,
  Star,
  NotebookPen,
  Files,
} from "lucide-react";
import {
  FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  ConversionBatchResult,
  ConversionDocumentResult,
  ConversionHistory,
  ConversionOutputMode,
  DriveAuthMode,
  PreviewDocumentResult,
  PreviewEssayQuestion,
  PreviewMultipleChoiceQuestion,
  PreviewParsedExam,
} from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import TemplateEditor, { useExamTemplates } from "@/app/template-editor";
import WordTemplate from "@/app/word-template";
import { formatTanggal } from "@/lib/format-date";
import { NotesAlarmWatcher } from "@/app/notes";
import Modules, { DashboardSummary, useQuestionBank } from "@/app/modules";
import SignatureStudio from "@/app/signature";
import MergeFiles from "@/app/merge-files";
import type { ExamTemplateConfig } from "@/lib/template-config";
import { canAccessMenu, ROLE_LABELS, type UserRole } from "@/lib/auth";
import { THEME_PRESETS, DEFAULT_THEME, applyTheme, readLocalTheme, type ThemeChoice } from "@/app/theme";
import { loadSynced, saveSynced, saveSyncedNow } from "@/lib/sync-client";
import { backupMediaQuietly } from "@/lib/drive-media-client";
import {
  DEFAULT_PROFILE,
  MAX_LOGO_DATA_URL_LENGTH,
  normalizeProfile,
  readLocalProfile,
  writeLocalProfile,
  type AppProfile,
} from "@/lib/profile";

type StepMessage = { type: "progress"; step: number; label: string };
type HistoryDownloadFormat = "docx" | "pdf";
type PendingAccount = { id: string; email: string; created_at: string; role?: string; status?: string };
type ApprovalAction = "approve" | "reject";
type StreamMessage =
  | StepMessage
  | { type: "complete"; result: ConversionBatchResult }
  | { type: "error"; message: string };

const steps = [
  "Mengunggah & membaca file",
  "Mengekstrak soal & rumus LaTeX",
  "Menyusun template perusahaan",
  "Menyimpan ke Google Drive",
];

/**
 * Kecilkan logo di client menjadi data URL maks ±200KB: resize bertahap
 * (maks 512px, turun bila masih besar) lalu kompres WebP (JPEG sebagai
 * cadangan bila WebP tidak didukung browser). Transparansi dipertahankan
 * selama format hasil mendukungnya.
 */
async function processLogoFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("File logo harus berupa gambar (PNG, JPG, WebP, atau sejenisnya).");
  }
  if (file.size > 15_000_000) {
    throw new Error("File logo terlalu besar (maks 15MB sebelum diperkecil).");
  }
  const bitmap = await loadLogoBitmap(file);
  try {
    // Cadangan terakhir untuk browser tanpa encode WebP (hasilnya PNG besar):
    // JPEG di atas latar putih pada ukuran terbesar yang muat. Transparansi
    // tetap diutamakan, jadi JPEG hanya dipakai bila semua ukuran gagal.
    let jpegFallback: string | null = null;
    for (const maxDimension of [512, 384, 256, 192, 128]) {
      const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Browser tidak dapat memproses gambar logo.");
      context.drawImage(bitmap.source, 0, 0, width, height);
      for (const quality of [0.85, 0.7, 0.55, 0.4]) {
        const dataUrl = canvas.toDataURL("image/webp", quality);
        if (dataUrl.length <= MAX_LOGO_DATA_URL_LENGTH) return dataUrl;
        // Bukan WebP berarti browser mengembalikan PNG dan quality diabaikan;
        // langsung turun ke ukuran berikutnya.
        if (!dataUrl.startsWith("data:image/webp")) break;
      }
      if (!jpegFallback) {
        const jpegCanvas = document.createElement("canvas");
        jpegCanvas.width = width;
        jpegCanvas.height = height;
        const jpegContext = jpegCanvas.getContext("2d");
        if (jpegContext) {
          jpegContext.fillStyle = "#ffffff";
          jpegContext.fillRect(0, 0, width, height);
          jpegContext.drawImage(bitmap.source, 0, 0, width, height);
          const jpeg = jpegCanvas.toDataURL("image/jpeg", 0.8);
          if (jpeg.length <= MAX_LOGO_DATA_URL_LENGTH) jpegFallback = jpeg;
        }
      }
    }
    if (jpegFallback) return jpegFallback;
  } finally {
    bitmap.close?.();
  }
  throw new Error("Logo tidak dapat diperkecil sampai ±200KB. Coba gambar yang lebih sederhana.");
}

async function loadLogoBitmap(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; close?: () => void }> {
  try {
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    // Cadangan untuk format yang tidak didukung createImageBitmap (mis. SVG di sebagian browser).
    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Gambar logo tidak dapat dibaca."));
        img.src = url;
      });
      return {
        source: image,
        width: image.naturalWidth || 512,
        height: image.naturalHeight || 512,
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export default function Dashboard({
  initialHistories,
  initialUserEmail,
  isAdmin,
  role = "admin",
}: {
  initialHistories: ConversionHistory[];
  initialUserEmail: string;
  isAdmin: boolean;
  role?: UserRole;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [outputMode, setOutputMode] = useState<ConversionOutputMode>("separate");
  const [isDragging, setIsDragging] = useState(false);
  const [title, setTitle] = useState("");
  const [columns, setColumns] = useState<"1" | "2">("1");
  const [paperSize, setPaperSize] = useState<"A4" | "F4">("A4");
  const [saveToGoogleDrive, setSaveToGoogleDrive] = useState(true);
  const [downloadDirect, setDownloadDirect] = useState(true);
  const [exportDocx, setExportDocx] = useState(true);
  const [exportPdf, setExportPdf] = useState(true);
  const [status, setStatus] = useState<"idle" | "converting" | "success" | "error">("idle");
  const [activeStep, setActiveStep] = useState(-1);
  const [activeLabel, setActiveLabel] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [results, setResults] = useState<ConversionDocumentResult[]>([]);
  const [previewResults, setPreviewResults] = useState<PreviewDocumentResult[]>([]);
  const [previewError, setPreviewError] = useState("");
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [renderingIndex, setRenderingIndex] = useState<number | null>(null);
  const [histories, setHistories] = useState(initialHistories);
  const [historyError, setHistoryError] = useState("");
  const [historyActionError, setHistoryActionError] = useState("");
  const [deletingHistoryId, setDeletingHistoryId] = useState<string | null>(null);
  const [downloadingHistoryKey, setDownloadingHistoryKey] = useState<string | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [userEmail, setUserEmail] = useState(initialUserEmail);
  const [pendingUsers, setPendingUsers] = useState<PendingAccount[]>([]);
  const [pendingUsersError, setPendingUsersError] = useState("");
  const [isLoadingPendingUsers, setIsLoadingPendingUsers] = useState(false);
  const [updatingPendingUserId, setUpdatingPendingUserId] = useState<string | null>(null);
  const [driveAuthMode, setDriveAuthMode] = useState<DriveAuthMode>("not_configured");
  const [driveStatusError, setDriveStatusError] = useState("");
  const [authError, setAuthError] = useState("");
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dark, setDark] = useState(false);
  const [menuQuery, setMenuQuery] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(DEFAULT_THEME);
  const [profile, setProfile] = useState<AppProfile>(DEFAULT_PROFILE);
  const [profileStatus, setProfileStatus] = useState("");
  const [profileError, setProfileError] = useState("");
  const [isProcessingLogo, setIsProcessingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const profileSaveTimer = useRef<number | null>(null);
  const profileEditedRef = useRef(false);
  useEffect(() => {
    try { setSidebarCollapsed(localStorage.getItem("stared-sidebar") === "collapsed"); } catch {}
    const local = readLocalTheme();
    if (local) { setThemeChoice(local); applyTheme(local); setDark(local.dark); }
    void loadSynced<ThemeChoice>("tema", local).then((saved) => {
      if (saved && saved.accent) { setThemeChoice(saved); applyTheme(saved); setDark(saved.dark); }
    });
    const localProfile = readLocalProfile();
    if (localProfile) setProfile(localProfile);
    void loadSynced<AppProfile>("profil", localProfile).then((saved) => {
      // Jangan timpa perubahan yang sudah dibuat user sebelum sync selesai.
      if (!saved || profileEditedRef.current) return;
      const normalized = normalizeProfile(saved);
      setProfile(normalized);
      writeLocalProfile(normalized);
    });
  }, []);
  const persistProfile = useCallback((next: AppProfile, immediate = false) => {
    profileEditedRef.current = true;
    setProfile(next);
    setProfileError("");
    const normalized = normalizeProfile(next);
    writeLocalProfile(normalized);
    if (profileSaveTimer.current) window.clearTimeout(profileSaveTimer.current);
    const save = () => {
      setProfileStatus("Menyimpan profil…");
      void saveSyncedNow("profil", normalized).then((ok) => {
        setProfileStatus(
          ok
            ? "Profil tersimpan dan tersinkron antar perangkat."
            : "Profil tersimpan di browser ini; sinkronisasi gagal, periksa koneksi lalu ubah lagi untuk mencoba ulang.",
        );
      });
    };
    if (immediate) save();
    else profileSaveTimer.current = window.setTimeout(save, 800);
  }, []);
  const onLogoFile = async (file: File | undefined) => {
    if (!file) return;
    setIsProcessingLogo(true);
    setProfileError("");
    try {
      const logo = await processLogoFile(file);
      persistProfile({ ...profile, logo }, true);
      backupMediaQuietly(file, file.name || "logo.png", "Logo");
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "Logo gagal diproses.");
    } finally {
      setIsProcessingLogo(false);
    }
  };
  const profileName = profile.name.trim() || DEFAULT_PROFILE.name;
  const profileDescription = profile.description.trim();
  const chooseTheme = (choice: ThemeChoice) => {
    setThemeChoice(choice); applyTheme(choice); setDark(choice.dark); saveSynced("tema", choice);
  };
  const toggleSidebar = () => {
    setSidebarCollapsed((v) => { try { localStorage.setItem("stared-sidebar", v ? "expanded" : "collapsed"); } catch {} return !v; });
  };
  const [approveRoles, setApproveRoles] = useState<Record<string, "guru" | "staf">>({});
  const [view, setView] = useState("dashboard");
  const go = (next: string) => {
    setMobileNavOpen(false);
    setView(next);
    try { window.history.replaceState(null, "", `#${next}`); } catch {}
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "");
    if (fromHash) setView(fromHash);
    const onHash = () => setView(window.location.hash.replace("#", "") || "dashboard");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMobileNavOpen(false); };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileNavOpen]);
  const { templates, setTemplates, activeTemplate, setActiveTemplateId } = useExamTemplates();
  const { bank, setBank } = useQuestionBank();
  const applyTemplate = (template: ExamTemplateConfig) => {
    setActiveTemplateId(template.id);
    setColumns(template.columns);
    setPaperSize(template.paperSize);
    if (template.title) setTitle(template.title);
  };
  useEffect(() => { setDark(document.documentElement.classList.contains("dark")); }, []);
  const toggleTheme = () => { const next = !dark; chooseTheme({ ...themeChoice, dark: next }); };

  useEffect(() => {
    let active = true;
    void createClient()
      .auth.getUser()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setAuthError(`Tidak dapat memuat akun aktif: ${error.message}`);
          return;
        }
        setUserEmail(data.user?.email ?? "");
      })
      .catch((error: unknown) => {
        if (active) {
          setAuthError(
            error instanceof Error ? error.message : "Tidak dapat memuat akun aktif.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/drive-status", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { mode?: DriveAuthMode; error?: string };
        if (!response.ok || !data.mode) {
          throw new Error(data.error || "Status Google Drive tidak dapat dimuat.");
        }
        if (active) {
          setDriveAuthMode(data.mode);
          setDriveStatusError("");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setDriveStatusError(
            error instanceof Error ? error.message : "Status Google Drive tidak dapat dimuat.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const loadHistories = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const response = await fetch("/api/history", { cache: "no-store" });
      const data = (await response.json()) as {
        histories?: ConversionHistory[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Riwayat tidak dapat dimuat.");
      setHistories(data.histories ?? []);
      setHistoryError("");
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : "Riwayat tidak dapat dimuat.",
      );
    } finally {
      setIsLoadingHistory(false);
    }
  }, []);

  const loadPendingUsers = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingPendingUsers(true);
    try {
      const response = await fetch("/api/admin/users", { cache: "no-store" });
      const data = (await response.json()) as {
        users?: PendingAccount[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Inbox persetujuan tidak dapat dimuat.");
      setPendingUsers(data.users ?? []);
      setPendingUsersError("");
    } catch (error) {
      setPendingUsersError(
        error instanceof Error ? error.message : "Inbox persetujuan tidak dapat dimuat.",
      );
    } finally {
      setIsLoadingPendingUsers(false);
    }
  }, [isAdmin]);

  const updatePendingUser = useCallback(
    async (user: PendingAccount, action: ApprovalAction | "setRole") => {
      if (
        action === "reject" &&
        !window.confirm(`Tolak akses akun ${user.email}?`)
      ) {
        return;
      }

      setUpdatingPendingUserId(user.id);
      setPendingUsersError("");
      try {
        const chosenRole = approveRoles[user.id] ?? (user.role === "staf" ? "staf" : "guru");
        const response = await fetch("/api/admin/users", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: user.id, action, role: chosenRole }),
        });
        const data = (await response.json()) as { error?: string; status?: string; role?: string };
        if (!response.ok) throw new Error(data.error || "Status akun tidak dapat diperbarui.");
        setPendingUsers((current) => current.map((entry) =>
          entry.id === user.id ? { ...entry, status: data.status ?? entry.status, role: data.role ?? chosenRole } : entry));
      } catch (error) {
        setPendingUsersError(
          error instanceof Error ? error.message : "Status akun tidak dapat diperbarui.",
        );
        await loadPendingUsers();
      } finally {
        setUpdatingPendingUserId(null);
      }
    },
    [loadPendingUsers, approveRoles],
  );

  const deleteHistory = useCallback(
    async (item: ConversionHistory) => {
      if (
        !window.confirm(
          `Hapus riwayat "${item.document_title}" dan pindahkan file terkait ke Sampah Google Drive?`,
        )
      ) {
        return;
      }

      setDeletingHistoryId(item.id);
      setHistoryActionError("");
      try {
        const response = await fetch("/api/history", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: item.id }),
        });
        const data = (await response.json()) as {
          deleted?: boolean;
          error?: string;
        };
        if (!response.ok || !data.deleted) {
          throw new Error(data.error || "Riwayat tidak dapat dihapus.");
        }

        setHistories((current) => current.filter((history) => history.id !== item.id));
        await loadHistories();
      } catch (error) {
        setHistoryActionError(
          error instanceof Error ? error.message : "Riwayat tidak dapat dihapus.",
        );
      } finally {
        setDeletingHistoryId(null);
      }
    },
    [loadHistories],
  );

  const downloadHistoryFile = useCallback(
    async (item: ConversionHistory, format: HistoryDownloadFormat) => {
      const requestKey = `${item.id}:${format}`;
      setDownloadingHistoryKey(requestKey);
      setHistoryActionError("");
      try {
        const query = new URLSearchParams({ id: item.id, format });
        const response = await fetch(`/api/history/download?${query}`, {
          cache: "no-store",
        });
        const contentType = response.headers.get("content-type") ?? "";
        if (!response.ok || contentType.includes("application/json")) {
          const data = (await response.json()) as { error?: string };
          if (response.status === 404) await loadHistories();
          throw new Error(data.error || "File tidak dapat diunduh.");
        }

        const contentDisposition = response.headers.get("content-disposition") ?? "";
        const encodedFilename = /filename\*=UTF-8''([^;]+)/i.exec(contentDisposition)?.[1];
        const filename = encodedFilename
          ? decodeURIComponent(encodedFilename)
          : `${item.document_title}.${format}`;
        const downloadUrl = URL.createObjectURL(await response.blob());
        const anchor = document.createElement("a");
        anchor.href = downloadUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      } catch (error) {
        setHistoryActionError(
          error instanceof Error ? error.message : "File tidak dapat diunduh.",
        );
      } finally {
        setDownloadingHistoryKey(null);
      }
    },
    [loadHistories],
  );

  useEffect(() => {
    void loadHistories();
  }, [loadHistories]);

  useEffect(() => {
    if (isAdmin) void loadPendingUsers();
  }, [isAdmin, loadPendingUsers]);

  const addFiles = (candidates: FileList | File[]) => {
    const selected = Array.from(candidates);
    if (selected.length === 0) return;
    const validFiles = selected.filter((candidate) => isSupportedInputFilename(candidate.name));
    const invalidFiles = selected.filter((candidate) => !validFiles.includes(candidate));
    setFiles((current) => [...current, ...validFiles]);
    if (invalidFiles.length > 0) {
      setErrorMessage(`Format file tidak didukung: ${invalidFiles.map((item) => item.name).join(", ")}`);
    } else {
      setErrorMessage("");
    }
    setResults([]);
    setPreviewResults([]);
    setPreviewError("");
    setStatus("idle");
  };

  const removeFile = (indexToRemove: number) => {
    setFiles((current) => current.filter((_, index) => index !== indexToRemove));
    setErrorMessage("");
    setResults([]);
    setPreviewResults([]);
    setPreviewError("");
    setStatus("idle");
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (files.length === 0) {
      setErrorMessage("Pilih setidaknya satu file soal terlebih dahulu.");
      return;
    }
    const hasDriveOutput = exportDocx || exportPdf;
    if (!downloadDirect && (!saveToGoogleDrive || !hasDriveOutput)) {
      setErrorMessage("Pilih setidaknya satu format keluaran.");
      return;
    }

    setStatus("converting");
    setActiveStep(0);
    setActiveLabel(steps[0]);
    setErrorMessage("");
    setResults([]);

    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));
    formData.append("outputMode", files.length > 1 ? outputMode : "separate");
    formData.append("title", title);
    formData.append("columns", columns);
    formData.append("paperSize", paperSize);
    formData.append("template", JSON.stringify({ ...activeTemplate, columns, paperSize, title: title || activeTemplate.title }));
    formData.append("saveToGoogleDrive", String(saveToGoogleDrive));
    formData.append("downloadDirect", String(downloadDirect));
    formData.append("exportDocx", String(exportDocx));
    formData.append("exportPdf", String(exportPdf));

    try {
      const response = await fetch("/api/convert", { method: "POST", body: formData });
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error || "Konversi tidak dapat dimulai.");
      }
      if (!response.body) throw new Error("Server tidak mengirimkan status konversi.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let completed = false;

      const handleLine = (line: string) => {
        if (!line.trim()) return;
        const message = JSON.parse(line) as StreamMessage;
        if (message.type === "progress") {
          setActiveStep(message.step);
          setActiveLabel(message.label);
        } else if (message.type === "error") {
          throw new Error(message.message);
        } else {
          setResults(message.result.results);
          const allFailed = message.result.results.every((item) => item.error);
          setStatus(allFailed ? "error" : "success");
          if (allFailed) {
            setErrorMessage("Tidak ada file yang berhasil dikonversi. Periksa pesan pada setiap file.");
          }
          completed = true;
          void loadHistories();
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
        if (done) break;
      }
      if (pending.trim()) handleLine(pending);
      if (!completed) throw new Error("Konversi berakhir tanpa hasil.");
    } catch (error) {
      setStatus("error");
      setErrorMessage(
        error instanceof Error ? error.message : "Terjadi kesalahan saat mengonversi file.",
      );
    }
  };

  const onPreview = async () => {
    if (files.length === 0) {
      setPreviewError("Pilih setidaknya satu file soal terlebih dahulu.");
      return;
    }

    setIsPreviewing(true);
    setPreviewError("");
    setPreviewResults([]);
    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));
    formData.append("outputMode", files.length > 1 ? outputMode : "separate");
    formData.append("title", title);

    try {
      const response = await fetch("/api/preview", { method: "POST", body: formData });
      const data = (await response.json()) as {
        results?: PreviewDocumentResult[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Pratinjau tidak dapat dibuat.");
      if (!Array.isArray(data.results)) {
        throw new Error("Server tidak mengembalikan hasil pratinjau yang valid.");
      }
      setPreviewResults(data.results);
    } catch (error) {
      setPreviewError(
        error instanceof Error ? error.message : "Terjadi kesalahan saat membuat pratinjau.",
      );
    } finally {
      setIsPreviewing(false);
    }
  };

  const updatePreviewExam = (
    index: number,
    update: (exam: PreviewParsedExam) => PreviewParsedExam,
  ) => {
    setPreviewResults((current) =>
      current.map((result, resultIndex) =>
        resultIndex === index && result.exam
          ? { ...result, exam: update(result.exam) }
          : result,
      ),
    );
  };

  const savePreviewResult = async (index: number) => {
    const preview = previewResults[index];
    if (!preview?.exam) return;
    const hasDriveOutput = exportDocx || exportPdf;
    if (!downloadDirect && (!saveToGoogleDrive || !hasDriveOutput)) {
      setPreviewError("Pilih setidaknya satu format keluaran.");
      return;
    }

    setRenderingIndex(index);
    setPreviewError("");
    try {
      const response = await fetch("/api/render-docx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exam: preview.exam,
          columns,
          paperSize,
          outputFormats: {
            docx: exportDocx,
            pdf: exportPdf,
          },
          saveToGoogleDrive,
          downloadDirect,
          title: preview.exam.judul_dokumen,
          template: { ...activeTemplate, columns, paperSize },
          sourceFilename: preview.sourceFilename,
        }),
      });
      const data = (await response.json()) as {
        result?: ConversionDocumentResult;
        error?: string;
      };
      const savedResult = data.result;
      if (!response.ok || !savedResult) {
        throw new Error(data.error || "Dokumen tidak dapat dibuat.");
      }
      setResults((current) => [savedResult, ...current]);
      setStatus("success");
      void loadHistories();
    } catch (error) {
      setPreviewError(
        error instanceof Error ? error.message : "Gagal menyimpan dokumen pratinjau.",
      );
    } finally {
      setRenderingIndex(null);
    }
  };

  const logout = async () => {
    setIsLoggingOut(true);
    setAuthError("");
    try {
      const { error } = await createClient().auth.signOut();
      if (error) throw error;
      window.location.assign("/login");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Logout gagal.");
      setIsLoggingOut(false);
    }
  };

  const isBusy = status === "converting" || isPreviewing || renderingIndex !== null;
  const shouldUploadToDrive =
    saveToGoogleDrive && (exportDocx || exportPdf);

  return (
    <main className="app-shell bg-canvas text-ink">
      {mobileNavOpen && (
        <button type="button" aria-label="Tutup menu" className="mobile-backdrop" onClick={() => setMobileNavOpen(false)} />
      )}
      <aside className={`app-sidebar ${sidebarCollapsed ? "collapsed" : ""} ${mobileNavOpen ? "mobile-open" : ""}`} aria-label="Navigasi utama">
      <header className="border-b border-slate-200/80 bg-white">
        <div className="flex w-full items-center justify-between gap-2 px-3 py-3.5">
          <button type="button" onClick={() => go("dashboard")} aria-label={`${profileName} — ke Dashboard`} title={profileName}
            className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-teal text-white shadow-sm">
            {profile.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- logo data URL hasil upload user
              <img src={profile.logo} alt="" className="h-full w-full object-cover" />
            ) : (
              <Star size={22} strokeWidth={2.2} />
            )}
          </button>
          <span className="sidebar-brand-name min-w-0 flex-1 truncate text-base font-bold tracking-tight lg:hidden">{profileName}</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setMobileNavOpen(false)} aria-label="Tutup menu" className="mobile-close-button">
              <X size={18} />
            </button>
            <span className="sidebar-account flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal/15 text-sm font-bold text-teal"
              title={userEmail || "Memuat akun..."} aria-label={userEmail || "Akun"}>
              {(userEmail || "?").trim().charAt(0).toUpperCase()}
            </span>
            <button
              type="button"
              onClick={() => void logout()}
              disabled={isLoggingOut}
              title="Logout"
              aria-label="Logout"
              className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 p-2.5 text-muted transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60"
            >
              {isLoggingOut ? (
                <LoaderCircle className="animate-spin" size={15} />
              ) : (
                <LogOut size={15} />
              )}
            </button>
          </div>
        </div>
      </header>

      <nav aria-label="Modul aplikasi" className="w-full space-y-4 px-3 pb-6 pt-4">
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => go("dashboard")} title="Dashboard" aria-current={view === "dashboard" ? "page" : undefined}
            className={`nav-item flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold shadow-sm ${view === "dashboard" ? "accent-gradient border-transparent text-white" : "border-white/50 bg-white text-ink"}`}>
            <LayoutDashboard size={17} className="shrink-0" /> <span className="nav-label">Dashboard</span>
          </button>
          <label className="menu-search relative w-full">
            <span className="sr-only">Cari menu</span>
            <input value={menuQuery} onChange={(e) => setMenuQuery(e.target.value)} placeholder="Cari menu…"
              className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-ink shadow-sm outline-none focus:border-teal" />
          </label>
          <span className="role-chip accent-soft accent-text rounded-full px-3 py-1.5 text-xs font-bold">Peran: {ROLE_LABELS[role]}</span>
          <div className="flex gap-2">
            <button type="button" onClick={toggleTheme} aria-pressed={dark} title={dark ? "Tema terang" : "Tema gelap"} className="nav-item flex flex-1 items-center gap-2.5 rounded-2xl border border-white/50 bg-white px-4 py-2.5 text-sm font-semibold text-ink shadow-sm">
              {dark ? <Sun size={17} className="shrink-0" /> : <Moon size={17} className="shrink-0" />} <span className="nav-label">{dark ? "Terang" : "Gelap"}</span>
            </button>
            <button type="button" onClick={toggleSidebar} aria-pressed={sidebarCollapsed} title={sidebarCollapsed ? "Perluas menu" : "Ciutkan menu"} className="collapse-toggle flex items-center justify-center rounded-2xl border border-white/50 bg-white px-3 py-2.5 text-ink shadow-sm">
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          </div>
        </div>
        {[
          { group: "Akademik", items: [
            { href: "#converter", label: "Converter Soal", icon: FileStack },
            { href: "#bank-soal", label: "Bank Soal", icon: Blocks },
            { href: "#paket-ujian", label: "Paket Ujian", icon: ClipboardListIcon },
            { href: "#tryout", label: "Try Out & Hasil", icon: Trophy },
            { href: "#koreksi", label: "Koreksi & Nilai", icon: GraduationCapIcon },
            { href: "#generator", label: "Generator Dokumen", icon: FileText },
            { href: "#tanda-tangan", label: "Tanda Tangan & E-Sign", icon: Signature },
            { href: "#gabung-berkas", label: "Gabung Berkas", icon: Files },
          ]},
          { group: "Star Ed", items: [
            { href: "#data-siswa", label: "Data Siswa & Kelas", icon: Users },
            { href: "#presensi", label: "Presensi", icon: ClipboardCheck },
            { href: "#jadwal-kelas", label: "Jadwal Kelas", icon: CalendarRange },
            { href: "#jadwal-wawancara", label: "Jadwal Wawancara", icon: CalendarClock },
            { href: "#spp", label: "Pembayaran SPP", icon: Wallet },
            { href: "#materi", label: "Materi & Tugas", icon: BookOpen },
            { href: "#pendaftaran", label: "Pendaftaran Siswa", icon: UserPlus },
            { href: "#pengumuman", label: "Pengumuman & Email", icon: Megaphone },
          ]},
          { group: "Sistem", items: [
            { href: "#template", label: "Template", icon: LayoutTemplate },
            { href: "#riwayat", label: "Riwayat", icon: History },
            { href: "#analitik", label: "Laporan & Analitik", icon: BarChart3Icon },
            ...(isAdmin ? [{ href: "#admin", label: "Kelola User", icon: ShieldCheck }] : []),
            { href: "#catatan", label: "Catatan & Alarm", icon: NotebookPen },
            { href: "#pengaturan", label: "Pengaturan", icon: Settings },
          ]},
        ].map(({ group, items }) => {
          const visible = items.filter((m) =>
            canAccessMenu(role, m.href.slice(1)) &&
            (!menuQuery.trim() || m.label.toLowerCase().includes(menuQuery.trim().toLowerCase())));
          if (visible.length === 0) return null;
          return (
            <div key={group} className="nav-group flex flex-col gap-1.5">
              <span className="group-label px-2 pt-1 text-[11px] font-bold uppercase tracking-widest text-muted">{group}</span>
              {visible.map((m) => (
                <button key={m.href} type="button" title={m.label} onClick={() => go(m.href.slice(1))}
                  aria-current={view === m.href.slice(1) ? "page" : undefined}
                  className={`nav-item flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold shadow-sm ${view === m.href.slice(1) ? "accent-gradient border-transparent text-white" : "border-white/50 bg-white text-ink"}`}>
                  <m.icon size={17} className="shrink-0" /> <span className="nav-label">{m.label}</span>
                </button>
              ))}
            </div>
          );
        })}
      </nav>
      </aside>
      <div className="app-content">
      <header className="content-topbar">
        <div className="flex min-w-0 items-center gap-2.5">
          <button type="button" onClick={() => setMobileNavOpen(true)} aria-label="Buka menu" aria-expanded={mobileNavOpen} className="mobile-menu-button">
            <Menu size={20} />
          </button>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-teal text-white shadow-sm sm:h-11 sm:w-11">
            {profile.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- logo data URL hasil upload user
              <img src={profile.logo} alt={`Logo ${profileName}`} className="h-full w-full object-cover" />
            ) : (
              <Star size={22} strokeWidth={2.2} />
            )}
          </span>
          <span className="min-w-0">
            <span className="block max-w-[52vw] truncate text-lg font-bold leading-tight tracking-tight sm:max-w-80" title={profileName}>{profileName}</span>
            {profileDescription && (
              <span className="hidden max-w-80 truncate text-xs text-muted sm:block" title={profileDescription}>{profileDescription}</span>
            )}
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0 text-right">
            <span className="hidden text-[10px] font-semibold uppercase tracking-wide text-muted sm:block">Akun aktif</span>
            <span className="hidden max-w-72 truncate text-xs font-medium text-ink sm:block" title={userEmail || "Memuat akun..."}>
              {userEmail || "Memuat akun..."}
            </span>
          </div>
          <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal/15 text-sm font-bold text-teal sm:flex" aria-hidden="true">
            {(userEmail || "?").trim().charAt(0).toUpperCase()}
          </span>
          <button type="button" onClick={() => void logout()} disabled={isLoggingOut}
            className="flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-muted shadow-sm transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60">
            {isLoggingOut ? <LoaderCircle className="animate-spin" size={15} /> : <LogOut size={15} />}
            <span className="hidden sm:inline">{isLoggingOut ? "Keluar..." : "Logout"}</span>
          </button>
        </div>
      </header>
      <NotesAlarmWatcher />
      {authError && (
        <p role="alert" className="mx-4 mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 sm:mx-6 lg:mx-8">{authError}</p>
      )}
      <div id="dashboard" className="w-full px-4 pb-6 pt-5 sm:px-6 sm:pb-10 sm:pt-6 lg:px-8">
        {view === "dashboard" && (<>
        <section className="mb-6 grid gap-5 sm:mb-9 lg:grid-cols-[1fr_auto] lg:items-end">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-teal/15 bg-white px-3 py-1.5 text-xs font-semibold text-teal">
              <Sparkles size={14} className="shrink-0" />
              <span className="max-w-[78vw] truncate sm:max-w-xl">{profileName}{profileDescription ? ` · ${profileDescription}` : ""}</span>
            </div>
            <h1 className="max-w-3xl text-[26px] font-bold leading-tight tracking-tight sm:text-4xl">
              Selamat datang di {profileName} —{" "}
              <span className="text-teal">satu ruang kerja untuk soal, siswa, dan jadwal.</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted sm:text-base">
              Konversi naskah soal menjadi dokumen rapi, kelola data siswa dan kelas, atur jadwal wawancara, dan pantau pembayaran SPP — semuanya dari dashboard ini.
            </p>
          </div>
          <div className="hidden items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-muted shadow-sm lg:flex">
            <FlaskConical className="text-teal" size={19} />
            <span>Converter Soal · Data Siswa · Jadwal · SPP</span>
          </div>
        </section>

        <DashboardSummary histories={histories} bank={bank} pendingCount={pendingUsers.filter((u) => u.status === "pending").length} isAdmin={isAdmin} role={role} />
        </>)}
        {view === "converter" && canAccessMenu(role, "converter") && (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
          <form id="converter" onSubmit={onSubmit} className="space-y-6 scroll-mt-24">
            <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">File sumber</h2>
                  <p className="mt-1 text-sm text-muted">
                    Unggah naskah ujian dalam format PDF, Word, teks, atau gambar.
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-muted">
                  MULTI-FORMAT
                </span>
              </div>

              <input
                ref={inputRef}
                type="file"
                accept=".pdf,.docx,.doc,.txt,.jpg,.jpeg,.png,.webp"
                multiple
                className="sr-only"
                onChange={(event) => {
                  if (event.target.files) addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                  addFiles(event.dataTransfer.files);
                }}
                className={`flex min-h-44 w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 text-center transition ${
                  isDragging
                    ? "border-teal bg-teal/5"
                    : files.length > 0
                      ? "border-teal/35 bg-teal/[0.03]"
                      : "border-slate-200 bg-slate-50/70 hover:border-teal/45 hover:bg-teal/[0.02]"
                }`}
              >
                {files.length > 0 ? (
                  <>
                    <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-teal/10 text-teal">
                      <FileText size={23} />
                    </span>
                    <span className="text-sm font-semibold">
                      {files.length} file dipilih · klik untuk menambah file
                    </span>
                  </>
                ) : (
                  <>
                    <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-teal shadow-sm">
                      <CloudUpload size={23} />
                    </span>
                    <span className="text-sm font-semibold">Tarik file soal ke sini atau pilih file</span>
                    <span className="mt-1 text-xs text-muted">
                      PDF, DOCX, DOC, TXT, JPG, PNG, atau WEBP
                    </span>
                  </>
                )}
              </button>
              {files.length > 0 && (
                <ul className="mt-4 space-y-2">
                  {files.map((file, index) => (
                    <li
                      key={`${file.name}-${file.lastModified}-${file.size}-${index}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2.5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="shrink-0 text-teal" size={16} />
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold">{file.name}</span>
                          <span className="block text-[11px] text-muted">
                            {(file.size / (1024 * 1024)).toFixed(2)} MB
                          </span>
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removeFile(index)}
                        aria-label={`Hapus ${file.name}`}
                        className="rounded-lg p-2 text-muted transition hover:bg-rose-50 hover:text-rose-700"
                      >
                        <X size={15} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="mt-3 inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-muted transition hover:border-teal/35 hover:text-teal"
              >
                <Plus size={14} />
                Tambah file
              </button>
            </section>

            {files.length > 1 && (
              <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
                <fieldset>
                  <legend className="text-sm font-semibold">Mode keluaran</legend>
                  <p className="mt-1 text-xs leading-5 text-muted">
                    Pilih apakah setiap file dibuat sendiri atau digabung menjadi satu dokumen.
                  </p>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <ChoiceButton
                      selected={outputMode === "separate"}
                      onClick={() => setOutputMode("separate")}
                    >
                      Hasil terpisah per file
                    </ChoiceButton>
                    <ChoiceButton
                      selected={outputMode === "merged"}
                      onClick={() => setOutputMode("merged")}
                    >
                      Gabungkan dalam satu file
                    </ChoiceButton>
                  </div>
                </fieldset>
              </section>
            )}

            <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
              <div className="mb-5">
                <h2 className="text-lg font-bold">Konfigurasi dokumen</h2>
                <p className="mt-1 text-sm text-muted">Atur identitas dan format halaman hasil.</p>
              </div>

              <label className="mb-5 block">
                <span className="mb-2 block text-sm font-semibold">Template dokumen</span>
                <span className="flex flex-wrap gap-2">
                  <select
                    value={activeTemplate.id}
                    onChange={(event) => {
                      const selected = templates.find((item) => item.id === event.target.value);
                      if (selected) applyTemplate(selected);
                    }}
                    className="min-w-56 flex-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold outline-none transition focus:border-teal focus:ring-4 focus:ring-teal/10"
                  >
                    {templates.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                  <a href="#template" className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-muted transition hover:border-teal/35 hover:text-teal">
                    <LayoutTemplate size={16} /> Edit template
                  </a>
                </span>
                <span className="mt-1 block text-xs text-muted">Header, identitas, footer, watermark, font, dan margin mengikuti template ini.</span>
              </label>

              <label className="mb-5 block">
                <span className="mb-2 block text-sm font-semibold">Judul dokumen</span>
                <input
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Otomatis dari file jika dikosongkan"
                  maxLength={180}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition placeholder:text-slate-400 focus:border-teal focus:ring-4 focus:ring-teal/10"
                />
              </label>

              <div className="grid gap-5 sm:grid-cols-2">
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold">Layout kolom</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(["1", "2"] as const).map((value) => (
                      <ChoiceButton
                        key={value}
                        selected={columns === value}
                        onClick={() => setColumns(value)}
                      >
                        {value} Kolom
                      </ChoiceButton>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold">Ukuran kertas</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(["A4", "F4"] as const).map((value) => (
                      <ChoiceButton
                        key={value}
                        selected={paperSize === value}
                        onClick={() => setPaperSize(value)}
                      >
                        {value}
                      </ChoiceButton>
                    ))}
                  </div>
                </fieldset>
              </div>

              <fieldset className="mt-6">
                <legend className="mb-2 text-sm font-semibold">Tujuan penyimpanan</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 transition hover:border-teal/35">
                    <input
                      type="checkbox"
                      checked={downloadDirect}
                      onChange={(event) => setDownloadDirect(event.target.checked)}
                      className="mt-1 accent-teal"
                    />
                    <span>
                      <span className="block text-sm font-semibold">Unduh Langsung (Word &amp; PDF)</span>
                      <span className="mt-1 block text-xs leading-5 text-muted">
                        Buat file siap unduh di browser.
                      </span>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 transition hover:border-teal/35">
                    <input
                      type="checkbox"
                      checked={saveToGoogleDrive}
                      onChange={(event) => setSaveToGoogleDrive(event.target.checked)}
                      className="mt-1 accent-teal"
                    />
                    <span>
                      <span className="block text-sm font-semibold">Simpan ke Google Drive</span>
                      <span className="mt-1 block text-xs leading-5 text-muted">
                        Simpan file Word dan PDF asli di Drive sesuai pilihan format.
                      </span>
                    </span>
                  </label>
                </div>
                {saveToGoogleDrive && (
                  <p className="mt-2 text-xs leading-5 text-muted">
                    {driveStatusError
                      ? driveStatusError
                      : driveAuthMode === "oauth2"
                        ? "OAuth2 akun Google terhubung."
                        : driveAuthMode === "service_account"
                          ? "Menggunakan Service Account Google Drive."
                          : "Google Drive belum dikonfigurasi di server."}
                  </p>
                )}
              </fieldset>

              {saveToGoogleDrive && (
                <fieldset className="mt-6">
                  <legend className="mb-3 text-sm font-semibold">Format Google Drive</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <OutputCheckbox
                      checked={exportDocx}
                      onChange={setExportDocx}
                      title="Word (.docx)"
                      detail="Microsoft Word / WPS"
                      icon={<FileText size={18} />}
                    />
                    <OutputCheckbox
                      checked={exportPdf}
                      onChange={setExportPdf}
                      title="PDF"
                      detail="Siap dicetak"
                      icon={<ArrowDownToLine size={18} />}
                    />
                  </div>
                </fieldset>
              )}
            </section>

            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                <TriangleAlert className="mt-0.5 shrink-0" size={18} />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="submit"
                disabled={isBusy}
                className="flex items-center justify-center gap-2 rounded-2xl bg-teal px-5 py-4 text-sm font-bold text-white shadow-lg shadow-teal/15 transition hover:bg-teal/90 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {status === "converting" ? (
                  <>
                    <LoaderCircle className="animate-spin" size={18} />
                    Sedang mengonversi...
                  </>
                ) : (
                  <>
                    <Sparkles size={18} />
                    Konversi soal
                    <ArrowRight size={17} />
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void onPreview()}
                disabled={isBusy}
                className="flex items-center justify-center gap-2 rounded-2xl border border-teal/30 bg-white px-5 py-4 text-sm font-bold text-teal shadow-sm transition hover:bg-teal/[0.04] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {isPreviewing ? (
                  <>
                    <LoaderCircle className="animate-spin" size={18} />
                    Menyiapkan pratinjau...
                  </>
                ) : (
                  <>
                    <Eye size={18} />
                    Pratinjau &amp; Edit Soal
                  </>
                )}
              </button>
            </div>
            {previewError && (
              <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
                {previewError}
              </p>
            )}
          </form>

          <aside className="space-y-6">
            <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
              <div className="mb-6">
                <h2 className="text-lg font-bold">Proses konversi</h2>
                <p className="mt-1 text-sm text-muted">Status pipeline dokumen Anda.</p>
              </div>
              <ol className="space-y-5">
                {steps.map((step, index) => {
                  const done = status === "success" || (status === "converting" && index < activeStep);
                  const active = status === "converting" && index === activeStep;
                  return (
                    <li key={step} className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                          done
                            ? "bg-teal text-white"
                            : active
                              ? "bg-teal/10 text-teal"
                              : "bg-slate-100 text-slate-400"
                        }`}
                      >
                        {done ? (
                          <Check size={15} />
                        ) : active ? (
                          <LoaderCircle className="animate-spin" size={16} />
                        ) : (
                          <Circle size={15} />
                        )}
                      </span>
                      <span>
                        <span
                          className={`block text-sm font-semibold ${done || active ? "text-ink" : "text-slate-400"}`}
                        >
                          {index === 3
                            ? shouldUploadToDrive
                              ? downloadDirect
                                ? "Membuat unduhan & menyimpan ke Google Drive"
                                : step
                              : "Menyiapkan file untuk diunduh"
                            : step}
                        </span>
                        {active && activeLabel && (
                          <span className="mt-1 block text-xs text-muted">{activeLabel}</span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
              {status === "idle" && (
                <p className="mt-6 rounded-xl bg-slate-50 px-3 py-2.5 text-xs leading-5 text-muted">
                  Pilih file soal dan format keluaran untuk memulai.
                </p>
              )}
              {status === "error" && (
                <p className="mt-6 rounded-xl bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-700">
                  Proses belum selesai. Periksa konfigurasi layanan dan coba lagi.
                </p>
              )}
              {status === "success" && (
                <p className="mt-6 flex items-center gap-2 rounded-xl bg-teal/5 px-3 py-2.5 text-xs font-medium text-teal">
                  <CheckCircle2 size={16} />
                  {downloadDirect && shouldUploadToDrive
                    ? "Konversi selesai; unduhan dan status Drive tersedia di hasil."
                    : downloadDirect
                      ? "Dokumen siap diunduh."
                      : "Dokumen berhasil disimpan."}
                </p>
              )}
            </section>

            {results.map((item, index) => (
              <ResultCard
                key={`${item.sourceFilename}-${index}`}
                result={item}
              />
            ))}

          </aside>
        </div>
        )}
        {view === "converter" && previewResults.length > 0 && canAccessMenu(role, "converter") && (
          <PreviewEditor
            results={previewResults}
            updateExam={updatePreviewExam}
            onSave={savePreviewResult}
            savingIndex={renderingIndex}
          />
        )}
      </div>
        {view === "template" && canAccessMenu(role, "template") && (
        <div className="mb-10 w-full space-y-6 px-4 sm:px-6 lg:px-8">
          <WordTemplate />
          <TemplateEditor
            templates={templates}
            setTemplates={setTemplates}
            activeTemplate={activeTemplate}
            setActiveTemplateId={setActiveTemplateId}
            onUseTemplate={(template) => { applyTemplate(template); go("converter"); }}
          />
        </div>
        )}
        <Modules histories={histories} bank={bank} setBank={setBank} previewResults={previewResults} template={{ ...activeTemplate, columns, paperSize }} role={role} view={view} />
        {view === "tanda-tangan" && canAccessMenu(role, "tanda-tangan") && <SignatureStudio />}
        {view === "gabung-berkas" && canAccessMenu(role, "gabung-berkas") && <MergeFiles />}
        {view === "riwayat" && canAccessMenu(role, "riwayat") && (
          <div className="mb-10 w-full px-4 sm:px-6 lg:px-8">
          <section id="riwayat" className="rounded-3xl scroll-mt-24 border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold">Riwayat konversi</h2>
                <p className="mt-1 text-sm text-muted">Dokumen terbaru dari workspace Anda.</p>
              </div>
              <button
                type="button"
                onClick={() => void loadHistories()}
                disabled={
                  isLoadingHistory ||
                  deletingHistoryId !== null ||
                  downloadingHistoryKey !== null
                }
                aria-label="Muat ulang riwayat"
                className="rounded-xl border border-slate-200 p-2 text-muted transition hover:bg-slate-50 hover:text-teal disabled:opacity-50"
              >
                <RefreshCw size={16} className={isLoadingHistory ? "animate-spin" : ""} />
              </button>
            </div>

            {historyActionError && (
              <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                {historyActionError}
              </p>
            )}

            {historyError ? (
              <p role="status" className="mt-5 rounded-xl bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-800">
                {historyError}
              </p>
            ) : histories.length === 0 ? (
              <div className="mt-5 rounded-2xl bg-slate-50 px-4 py-6 text-center">
                <FileText className="mx-auto mb-2 text-slate-400" size={22} />
                <p className="text-sm font-medium text-muted">Belum ada riwayat</p>
                <p className="mt-1 text-xs text-slate-400">Hasil konversi akan tampil di sini.</p>
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {histories.map((item) => (
                  <HistoryItem
                    key={item.id}
                    item={item}
                    onDelete={() => void deleteHistory(item)}
                    onDownload={(format) => void downloadHistoryFile(item, format)}
                    isDeleting={deletingHistoryId === item.id}
                    isDeleteDisabled={
                      deletingHistoryId !== null || downloadingHistoryKey !== null
                    }
                    downloadingFormat={
                      downloadingHistoryKey === `${item.id}:docx`
                        ? "docx"
                        : downloadingHistoryKey === `${item.id}:pdf`
                          ? "pdf"
                          : null
                    }
                    isDownloadDisabled={
                      downloadingHistoryKey !== null || deletingHistoryId !== null
                    }
                  />
                ))}
              </div>
            )}
          </section>
          </div>
        )}
        {view === "admin" && isAdmin && (
          <div className="mb-10 w-full px-4 sm:px-6 lg:px-8">
          {isAdmin && (
            <section id="admin" className="rounded-3xl border border-amber-200 bg-white p-5 shadow-card sm:p-6 scroll-mt-24">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">Kelola User</h2>
                  <p className="mt-1 text-sm text-muted">
                    Setujui akun baru dan atur perannya: Guru (akademik, presensi, jadwal, materi) atau Staf (siswa, SPP, pendaftaran, pengumuman). Admin penuh.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadPendingUsers()}
                  disabled={isLoadingPendingUsers || updatingPendingUserId !== null}
                  aria-label="Muat ulang inbox persetujuan"
                  className="rounded-xl border border-slate-200 p-2 text-muted transition hover:bg-slate-50 hover:text-teal disabled:opacity-50"
                >
                  <RefreshCw
                    size={16}
                    className={isLoadingPendingUsers ? "animate-spin" : ""}
                  />
                </button>
              </div>
              {pendingUsersError && (
                <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                  {pendingUsersError}
                </p>
              )}
              {pendingUsers.length === 0 ? (
                <p className="mt-5 rounded-2xl bg-slate-50 px-4 py-5 text-center text-sm text-muted">
                  {isLoadingPendingUsers ? "Memuat akun..." : "Belum ada akun lain yang terdaftar."}
                </p>
              ) : (
                <ul className="mt-5 space-y-3">
                  {pendingUsers.map((pendingUser) => (
                    <li key={pendingUser.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-100 p-3">
                      <span className="min-w-0">
                        <span className="block break-all text-sm font-medium text-slate-800">{pendingUser.email}</span>
                        <span className="text-xs text-muted">
                          Status: {pendingUser.status ?? "pending"} · Peran: {pendingUser.role === "staf" ? "Staf" : pendingUser.role === "guru" ? "Guru" : "Belum ditentukan"}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-wrap items-center gap-2">
                        <label className="sr-only" htmlFor={`role-${pendingUser.id}`}>Peran {pendingUser.email}</label>
                        <select id={`role-${pendingUser.id}`}
                          value={approveRoles[pendingUser.id] ?? (pendingUser.role === "staf" ? "staf" : "guru")}
                          onChange={(e) => setApproveRoles((cur) => ({ ...cur, [pendingUser.id]: e.target.value as "guru" | "staf" }))}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-semibold">
                          <option value="guru">Guru</option>
                          <option value="staf">Staf</option>
                        </select>
                        {pendingUser.status === "pending" ? (
                          <>
                            <button type="button" onClick={() => void updatePendingUser(pendingUser, "approve")}
                              disabled={updatingPendingUserId !== null}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                              {updatingPendingUserId === pendingUser.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check size={14} />}
                              Approve
                            </button>
                            <button type="button" onClick={() => void updatePendingUser(pendingUser, "reject")}
                              disabled={updatingPendingUserId !== null}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50">
                              <X size={14} /> Tolak
                            </button>
                          </>
                        ) : (
                          <button type="button" onClick={() => void updatePendingUser(pendingUser, "setRole")}
                            disabled={updatingPendingUserId !== null}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-teal px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                            {updatingPendingUserId === pendingUser.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check size={14} />}
                            Simpan peran
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          </div>
        )}
        {view === "pengaturan" && canAccessMenu(role, "pengaturan") && (
        <section id="pengaturan" className="mb-16 mt-2 w-full rounded-3xl border border-white/60 bg-white p-5 shadow-card sm:p-7">
          <div className="flex items-center gap-3"><Settings className="text-rose-500" size={20} /><h2 className="text-lg font-bold">Pengaturan</h2></div>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div className="rounded-3xl bg-white/50 p-4 md:col-span-2">
              <h3 className="flex items-center gap-2 text-sm font-bold"><Star size={16} className="accent-text" /> Profil aplikasi</h3>
              <p className="mt-1 text-sm leading-6 text-muted">Logo, nama, dan deskripsi aplikasi yang tampil di header dashboard dan halaman login (di browser ini). Perubahan langsung diterapkan, tersimpan untuk akunmu, dan tersinkron antar perangkat.</p>
              <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="flex items-center gap-3">
                  <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-3xl bg-teal text-white shadow-sm">
                    {profile.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element -- logo data URL hasil upload user
                      <img src={profile.logo} alt={`Logo ${profileName}`} className="h-full w-full object-cover" />
                    ) : (
                      <Star size={36} strokeWidth={2.2} />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block max-w-56 truncate text-base font-bold leading-tight" title={profileName}>{profileName}</span>
                    {profileDescription && <span className="block max-w-56 truncate text-xs text-muted" title={profileDescription}>{profileDescription}</span>}
                    <span className="mt-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">Pratinjau header</span>
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 sm:ml-auto">
                  <input ref={logoInputRef} type="file" accept="image/*" className="sr-only" aria-label="Pilih file logo"
                    onChange={(event) => { void onLogoFile(event.target.files?.[0]); event.target.value = ""; }} />
                  <button type="button" disabled={isProcessingLogo} onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm transition disabled:opacity-60">
                    {isProcessingLogo ? <LoaderCircle className="animate-spin" size={15} /> : <CloudUpload size={15} />}
                    {isProcessingLogo ? "Memproses logo…" : profile.logo ? "Ganti logo" : "Upload logo"}
                  </button>
                  {profile.logo && (
                    <button type="button" disabled={isProcessingLogo} onClick={() => persistProfile({ ...profile, logo: null }, true)}
                      className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-700 shadow-sm transition disabled:opacity-60">
                      <Trash2 size={15} /> Hapus logo
                    </button>
                  )}
                  <button type="button" disabled={isProcessingLogo} onClick={() => persistProfile({ ...DEFAULT_PROFILE }, true)}
                    className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm transition disabled:opacity-60">
                    <RefreshCw size={15} /> Kembalikan ke default
                  </button>
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-muted">Nama aplikasi</span>
                  <input value={profile.name} maxLength={60} placeholder={DEFAULT_PROFILE.name}
                    onChange={(event) => persistProfile({ ...profile, name: event.target.value })}
                    className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-ink shadow-sm outline-none focus:border-teal" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-muted">Deskripsi</span>
                  <input value={profile.description} maxLength={160} placeholder={DEFAULT_PROFILE.description}
                    onChange={(event) => persistProfile({ ...profile, description: event.target.value })}
                    className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-ink shadow-sm outline-none focus:border-teal" />
                </label>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted">Logo gambar (PNG/JPG/WebP) otomatis diperkecil dan dikompres di browser menjadi maks ±200KB sebelum disimpan. Nama kosong kembali ke “{DEFAULT_PROFILE.name}”; deskripsi boleh dikosongkan.</p>
              {profileError && <p role="alert" className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{profileError}</p>}
              {profileStatus && <p role="status" className="mt-2 text-xs font-semibold text-teal">{profileStatus}</p>}
            </div>
            <div className="rounded-3xl bg-rose-50/60 p-4">
              <h3 className="text-sm font-bold">Tampilan</h3>
              <p className="mt-1 text-sm leading-6 text-muted">Tema iOS glass dengan nuansa yang mengikuti background pilihanmu. Atur preset dan warna custom di panel Aturan tema di bawah.</p>
              <button type="button" onClick={toggleTheme} className="mt-3 inline-flex items-center gap-2 rounded-full border border-rose-100 bg-white px-4 py-2 text-xs font-semibold text-ink shadow-sm">
                {dark ? <Sun size={15} /> : <Moon size={15} />} Ganti ke tema {dark ? "terang" : "gelap"}
              </button>
            </div>
            <div className="rounded-3xl bg-white/50 p-4 md:col-span-2">
              <h3 className="flex items-center gap-2 text-sm font-bold"><Palette size={16} className="accent-text" /> Aturan tema &amp; background</h3>
              <p className="mt-1 text-sm leading-6 text-muted">Pilih preset nuansa tema, atau tentukan background sendiri — warna aksen, gradien, dan nuansa kaca akan menyesuaikan background pilihanmu. Tersimpan untuk akunmu dan tersinkron antar perangkat.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {THEME_PRESETS.map((preset) => (
                  <button key={preset.id} type="button" onClick={() => chooseTheme(preset)} aria-pressed={themeChoice.preset === preset.id}
                    className={`rounded-3xl border p-3 text-left shadow-sm transition ${themeChoice.preset === preset.id ? "accent-border ring-2 ring-offset-1" : "border-white/60"}`}
                    style={{ background: `linear-gradient(150deg, ${preset.background}, ${preset.accent2}33)` }}>
                    <span className="flex items-center gap-1.5">
                      <span className="h-5 w-5 rounded-full shadow" style={{ background: preset.accent }} />
                      <span className="h-5 w-5 rounded-full shadow" style={{ background: preset.accent2 }} />
                      <span className="h-5 w-5 rounded-full border border-black/10 shadow" style={{ background: preset.background }} />
                    </span>
                    <span className={`mt-2 block text-sm font-bold ${preset.dark ? "text-white" : "text-slate-800"}`}>{preset.label}</span>
                    <span className={`block text-xs leading-5 ${preset.dark ? "text-white/70" : "text-slate-500"}`}>{preset.description}</span>
                  </button>
                ))}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <label className="block"><span className="mb-1 block text-xs font-semibold text-muted">Background custom</span>
                  <span className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2">
                    <input type="color" value={themeChoice.background} aria-label="Warna background custom"
                      onChange={(e) => chooseTheme({ ...themeChoice, preset: "custom", background: e.target.value })} className="h-8 w-10 cursor-pointer rounded-lg border-0 bg-transparent p-0" />
                    <span className="text-xs font-semibold uppercase">{themeChoice.background}</span>
                  </span></label>
                <label className="block"><span className="mb-1 block text-xs font-semibold text-muted">Warna aksen</span>
                  <span className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2">
                    <input type="color" value={themeChoice.accent} aria-label="Warna aksen custom"
                      onChange={(e) => chooseTheme({ ...themeChoice, preset: "custom", accent: e.target.value })} className="h-8 w-10 cursor-pointer rounded-lg border-0 bg-transparent p-0" />
                    <span className="text-xs font-semibold uppercase">{themeChoice.accent}</span>
                  </span></label>
                <label className="block"><span className="mb-1 block text-xs font-semibold text-muted">Warna aksen kedua</span>
                  <span className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2">
                    <input type="color" value={themeChoice.accent2} aria-label="Warna aksen kedua custom"
                      onChange={(e) => chooseTheme({ ...themeChoice, preset: "custom", accent2: e.target.value })} className="h-8 w-10 cursor-pointer rounded-lg border-0 bg-transparent p-0" />
                    <span className="text-xs font-semibold uppercase">{themeChoice.accent2}</span>
                  </span></label>
              </div>
              <p className="mt-3 text-xs text-muted">Tema aktif: <b>{THEME_PRESETS.find((t) => t.id === themeChoice.preset)?.label ?? "Custom"}</b> · mode {themeChoice.dark ? "gelap" : "terang"}. Untuk background gelap, aktifkan juga mode gelap agar teks tetap terbaca.</p>
            </div>
            <div className="rounded-3xl bg-fuchsia-50/60 p-4">
              <h3 className="text-sm font-bold">Akun & peran</h3>
              <p className="mt-1 text-sm leading-6 text-muted">Akun aktif: <b>{userEmail}</b> · Peran: <b>{ROLE_LABELS[role]}</b>.{isAdmin ? " Kelola persetujuan dan peran guru/staf di menu Kelola User." : ""}</p>
              {isAdmin && <button type="button" onClick={() => go("admin")} className="mt-3 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-rose-500 to-fuchsia-500 px-4 py-2 text-xs font-bold text-white shadow">Buka Kelola User</button>}
            </div>
            <div className="rounded-3xl bg-violet-50/60 p-4">
              <h3 className="text-sm font-bold">Google Drive hasil dokumen</h3>
              <p className="mt-1 text-sm leading-6 text-muted">
                Status koneksi: <b>{driveAuthMode === "oauth2" ? "OAuth terhubung" : driveAuthMode === "service_account" ? "Service account" : "Belum terhubung"}</b>.
                Template Word menyimpan otomatis hanya bila Drive terhubung sebagai desiyenipardede@gmail.com — status akunnya tampil di menu Template.
              </p>
              <button type="button" onClick={() => go("template")} className="mt-3 inline-flex items-center gap-2 rounded-full border border-violet-100 bg-white px-4 py-2 text-xs font-semibold shadow-sm">Cek di Template Word</button>
            </div>
            <div className="rounded-3xl bg-pink-50/60 p-4">
              <h3 className="text-sm font-bold">Data & sinkronisasi</h3>
              <p className="mt-1 text-sm leading-6 text-muted">Bank Soal, template, dan rekap nilai tersinkron antar perangkat lewat Supabase, dengan cache browser untuk offline. Data Star Ed tersimpan di Supabase per akun pemilik.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => go("riwayat")} className="rounded-full border border-pink-100 bg-white px-4 py-2 text-xs font-semibold shadow-sm">Riwayat konversi</button>
                <button type="button" onClick={() => go("analitik")} className="rounded-full border border-pink-100 bg-white px-4 py-2 text-xs font-semibold shadow-sm">Laporan & Analitik</button>
              </div>
            </div>
            <div className="rounded-3xl bg-rose-50/60 p-4 md:col-span-2">
              <h3 className="text-sm font-bold">Format & kebiasaan</h3>
              <p className="mt-1 text-sm leading-6 text-muted">Tanggal ditampilkan format tanggal bulan tahun (mis. {formatTanggal(new Date())}), jam dipilih dengan roda jam seperti set alarm, siswa wawancara dipilih dari Data Siswa terdaftar, dan pewawancara dipilih dari daftar yang bisa ditambah.</p>
            </div>
          </div>
        </section>
        )}
      </div>
      <nav aria-label="Navigasi cepat" className="mobile-bottom-nav">
        {([
          { id: "dashboard", label: "Beranda", icon: LayoutDashboard },
          { id: "converter", label: "Converter", icon: FileStack },
          { id: "data-siswa", label: "Siswa", icon: Users },
          { id: "jadwal-wawancara", label: "Wawancara", icon: CalendarClock },
          { id: "tanda-tangan", label: "E-Sign", icon: Signature },
          { id: "spp", label: "SPP", icon: Wallet },
          { id: "catatan", label: "Catatan", icon: NotebookPen },
        ] as const).filter((item) => canAccessMenu(role, item.id)).slice(0, 4).map((item) => (
          <button key={item.id} type="button" onClick={() => go(item.id)}
            aria-current={view === item.id ? "page" : undefined}
            className={view === item.id ? "active" : ""}>
            <item.icon size={20} />
            <span>{item.label}</span>
          </button>
        ))}
        <button type="button" onClick={() => setMobileNavOpen(true)} aria-label="Buka semua menu"
          className={mobileNavOpen ? "active" : ""}>
          <Menu size={20} />
          <span>Menu</span>
        </button>
      </nav>
    </main>
  );
}

interface PreviewEditorProps {
  results: PreviewDocumentResult[];
  updateExam: (
    index: number,
    update: (exam: PreviewParsedExam) => PreviewParsedExam,
  ) => void;
  onSave: (index: number) => void;
  savingIndex: number | null;
}

function PreviewEditor({
  results,
  updateExam,
  onSave,
  savingIndex,
}: PreviewEditorProps) {
  const [expandedQuestionKeys, setExpandedQuestionKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const questionKey = (resultIndex: number, kind: "pg" | "essay", index: number) =>
    `${resultIndex}:${kind}:${index}`;
  const toggleQuestion = (key: string) => {
    setExpandedQuestionKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const editMultipleChoice = (
    resultIndex: number,
    questionIndex: number,
    update: (question: PreviewMultipleChoiceQuestion) => PreviewMultipleChoiceQuestion,
  ) =>
    updateExam(resultIndex, (exam) => ({
      ...exam,
      pilihan_ganda: exam.pilihan_ganda.map((question, index) =>
        index === questionIndex ? update(question) : question,
      ),
    }));
  const editEssay = (
    resultIndex: number,
    questionIndex: number,
    update: (question: PreviewEssayQuestion) => PreviewEssayQuestion,
  ) =>
    updateExam(resultIndex, (exam) => ({
      ...exam,
      essay: exam.essay.map((question, index) =>
        index === questionIndex ? update(question) : question,
      ),
    }));
  const updateQuestionAnswerKey = (
    resultIndex: number,
    nomor: number,
    field: "jawaban" | "pembahasan",
    value: string,
  ) =>
    updateExam(resultIndex, (exam) => {
      const answerKeys = [...(exam.kunci_jawaban ?? [])];
      const existingIndex = answerKeys.findIndex((entry) => entry.nomor === nomor);
      if (existingIndex < 0) {
        answerKeys.push({
          nomor,
          jawaban: field === "jawaban" ? value : "",
          ...(field === "pembahasan" && value ? { pembahasan: value } : {}),
        });
      } else {
        const existing = answerKeys[existingIndex];
        answerKeys[existingIndex] =
          field === "jawaban"
            ? { ...existing, jawaban: value }
            : { ...existing, pembahasan: value || undefined };
      }
      return { ...exam, kunci_jawaban: answerKeys };
    });

  return (
    <section className="mt-8 space-y-5">
      <div>
        <h2 className="text-xl font-bold">Pratinjau &amp; edit soal</h2>
        <p className="mt-1 text-sm text-muted">
          Periksa hasil ekstraksi dan koreksi sebelum menyimpan dokumen.
        </p>
      </div>
      {results.map((result, resultIndex) => {
        const exam = result.exam;
        if (!exam) {
          return (
            <article
              key={`${result.sourceFilename}-${resultIndex}`}
              className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              <h3 className="font-semibold">{result.sourceFilename}</h3>
              <p className="mt-1">{result.error || "Ekstraksi tidak menghasilkan dokumen."}</p>
            </article>
          );
        }

        return (
          <article
            key={`${result.sourceFilename}-${resultIndex}`}
            className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-card sm:p-6"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <EditorTextarea
                label="Judul dokumen"
                value={exam.judul_dokumen}
                rows={2}
                onChange={(value) =>
                  updateExam(resultIndex, (current) => ({ ...current, judul_dokumen: value }))
                }
              />
              <EditorTextarea
                label="Mata pelajaran"
                value={exam.mata_pelajaran}
                rows={2}
                onChange={(value) =>
                  updateExam(resultIndex, (current) => ({ ...current, mata_pelajaran: value }))
                }
              />
            </div>

            {(() => {
              const questionKeys = [
                ...exam.pilihan_ganda.map((_, index) =>
                  questionKey(resultIndex, "pg", index),
                ),
                ...exam.essay.map((_, index) =>
                  questionKey(resultIndex, "essay", index),
                ),
              ];
              const allExpanded =
                questionKeys.length > 0 &&
                questionKeys.every((key) => expandedQuestionKeys.has(key));
              const setQuestionExpansion = (expanded: boolean) => {
                setExpandedQuestionKeys((current) => {
                  const next = new Set(current);
                  questionKeys.forEach((key) => {
                    if (expanded) next.add(key);
                    else next.delete(key);
                  });
                  return next;
                });
              };

              return (
                <div className="static flex w-full flex-col flex-wrap items-stretch gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm sm:sticky sm:top-2 sm:z-20 sm:flex-row sm:items-center sm:bg-white/95 sm:backdrop-blur">
                  <div className="min-w-0 px-2 sm:mr-auto">
                    <h3 className="truncate text-sm font-bold">{result.sourceFilename}</h3>
                    <p className="text-[11px] text-muted">
                      {exam.pilihan_ganda.length} PG · {exam.essay.length} esai ·{" "}
                      {exam.pilihan_ganda.length + exam.essay.length} soal
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setQuestionExpansion(!allExpanded)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-muted hover:bg-slate-50 sm:w-auto"
                  >
                    {allExpanded ? "Ciutkan Semua" : "Buka Semua"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateExam(resultIndex, (current) => {
                        const nomor =
                          Math.max(
                            0,
                            ...current.pilihan_ganda.map((question) => question.nomor),
                            ...current.essay.map((question) => question.nomor),
                          ) + 1;
                        return {
                          ...current,
                          pilihan_ganda: [
                            ...current.pilihan_ganda,
                            {
                              nomor,
                              pertanyaan: "",
                              opsi_a: "",
                              opsi_b: "",
                              opsi_c: "",
                              opsi_d: "",
                              opsi_e: "",
                            },
                          ],
                        };
                      })
                    }
                    className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-teal/25 px-3 py-2 text-xs font-semibold text-teal hover:bg-teal/[0.04] sm:w-auto"
                  >
                    <Plus size={14} />
                    Tambah PG
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateExam(resultIndex, (current) => ({
                        ...current,
                        essay: [
                          ...current.essay,
                          {
                            nomor:
                              Math.max(
                                0,
                                ...current.pilihan_ganda.map((question) => question.nomor),
                                ...current.essay.map((question) => question.nomor),
                              ) + 1,
                            pertanyaan: "",
                          },
                        ],
                      }))
                    }
                    className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-teal/25 px-3 py-2 text-xs font-semibold text-teal hover:bg-teal/[0.04] sm:w-auto"
                  >
                    <Plus size={14} />
                    Tambah Esai
                  </button>
                  <button
                    type="button"
                    onClick={() => onSave(resultIndex)}
                    disabled={savingIndex !== null}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal px-3 py-2 text-xs font-bold text-white transition hover:bg-teal/90 disabled:opacity-60 sm:w-auto"
                  >
                    {savingIndex === resultIndex ? (
                      <LoaderCircle className="animate-spin" size={15} />
                    ) : (
                      <Save size={15} />
                    )}
                    {savingIndex === resultIndex
                      ? "Membuat file..."
                      : "Simpan & Generate File"}
                  </button>
                </div>
              );
            })()}

            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h4 className="font-bold">Pilihan ganda</h4>
              </div>
              {exam.pilihan_ganda.length === 0 && (
                <p className="rounded-xl bg-slate-50 p-3 text-xs text-muted">
                  Belum ada soal pilihan ganda.
                </p>
              )}
              {exam.pilihan_ganda.map((question, questionIndex) => (
                <section
                  key={`pg-${questionIndex}`}
                  className="rounded-2xl border border-slate-200"
                >
                  <button
                    type="button"
                    aria-expanded={expandedQuestionKeys.has(
                      questionKey(resultIndex, "pg", questionIndex),
                    )}
                    onClick={() =>
                      toggleQuestion(questionKey(resultIndex, "pg", questionIndex))
                    }
                    className="grid w-full grid-cols-1 gap-2 p-2.5 text-left transition hover:bg-slate-50 md:grid-cols-2"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="shrink-0 text-xs font-bold sm:text-sm">Soal {question.nomor}</span>
                      <span className="shrink-0 rounded-full bg-teal/10 px-1.5 py-1 text-[9px] font-semibold text-teal sm:px-2 sm:text-[10px]">
                        {question.tipe_soal === "pilihan_ganda_kompleks"
                          ? "PG Kompleks"
                          : question.tipe_soal === "benar_salah"
                            ? "Benar/Salah"
                            : "PG"}
                      </span>
                      {question.passage?.trim() && (
                        <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-1 text-[9px] font-medium text-muted sm:px-2 sm:text-[10px]">
                          <span className="hidden sm:inline">Ada Bacaan</span>
                          <span className="sm:hidden">Bacaan</span>
                        </span>
                      )}
                      {(question.gambar_crop || question.catatan_gambar) && (
                        <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-1 text-[9px] font-medium text-amber-800 sm:px-2 sm:text-[10px]">
                          <span className="hidden sm:inline">Ada Gambar</span>
                          <span className="sm:hidden">Gambar</span>
                        </span>
                      )}
                    </span>
                    <span className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs text-muted">
                        {question.pertanyaan || "Pertanyaan baru"}
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-teal">
                      {expandedQuestionKeys.has(questionKey(resultIndex, "pg", questionIndex))
                        ? "Tutup"
                        : "Buka"}
                      </span>
                    </span>
                  </button>
                  {expandedQuestionKeys.has(questionKey(resultIndex, "pg", questionIndex)) && (
                    <div className="space-y-4 border-t border-slate-100 p-4">
                      <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        updateExam(resultIndex, (current) => ({
                          ...current,
                          pilihan_ganda: current.pilihan_ganda.filter(
                            (_, index) => index !== questionIndex,
                          ),
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 size={14} />
                      Hapus soal
                    </button>
                  </div>
                  {question.gambar_crop && (
                    <img
                      src={`data:image/png;base64,${question.gambar_crop.base64}`}
                      alt={`Gambar soal ${question.nomor}`}
                      className="max-w-full rounded-xl border border-slate-200 object-contain"
                    />
                  )}
                  <EditorTextarea
                    label="Bacaan / passage"
                    value={question.passage ?? ""}
                    rows={3}
                    onChange={(value) =>
                      editMultipleChoice(resultIndex, questionIndex, (current) => ({
                        ...current,
                        passage: value,
                      }))
                    }
                  />
                  <EditorTextarea
                    label="Pertanyaan"
                    value={question.pertanyaan}
                    rows={2}
                    onChange={(value) =>
                      editMultipleChoice(resultIndex, questionIndex, (current) => ({
                        ...current,
                        pertanyaan: value,
                      }))
                    }
                  />
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {(
                      [
                        ["A", "opsi_a"],
                        ["B", "opsi_b"],
                        ["C", "opsi_c"],
                        ["D", "opsi_d"],
                        ["E", "opsi_e"],
                      ] as const
                    ).map(([label, key]) => (
                      <OptionEditor
                        key={key}
                        value={question[key] ?? ""}
                        label={label}
                        isAnswer={isCorrectOption(
                          exam.kunci_jawaban?.find(
                            (answer) => answer.nomor === question.nomor,
                          )?.jawaban ?? "",
                          label,
                          question[key] ?? "",
                        )}
                        onSetAnswer={() =>
                          updateQuestionAnswerKey(
                            resultIndex,
                            question.nomor,
                            "jawaban",
                            label,
                          )
                        }
                        onChange={(value) =>
                          editMultipleChoice(resultIndex, questionIndex, (current) => ({
                            ...current,
                            [key]: value || (key === "opsi_e" ? undefined : ""),
                          }))
                        }
                      />
                    ))}
                  </div>
                  <StatementEditor
                    statements={question.pernyataan_bs ?? []}
                    onChange={(statements) =>
                      editMultipleChoice(resultIndex, questionIndex, (current) => ({
                        ...current,
                        pernyataan_bs: statements,
                      }))
                    }
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <EditorTextarea
                      label="Kunci jawaban"
                      value={
                        exam.kunci_jawaban?.find((answer) => answer.nomor === question.nomor)
                          ?.jawaban ?? ""
                      }
                      rows={2}
                      onChange={(value) =>
                        updateQuestionAnswerKey(
                          resultIndex,
                          question.nomor,
                          "jawaban",
                          value,
                        )
                      }
                    />
                    <EditorTextarea
                      label="Pembahasan"
                      value={
                        exam.kunci_jawaban?.find((answer) => answer.nomor === question.nomor)
                          ?.pembahasan ?? ""
                      }
                      rows={1}
                      onChange={(value) =>
                        updateQuestionAnswerKey(
                          resultIndex,
                          question.nomor,
                          "pembahasan",
                          value,
                        )
                      }
                    />
                  </div>
                  {question.catatan_gambar && (
                    <EditorTextarea
                      label="Catatan gambar"
                      value={question.catatan_gambar}
                      rows={2}
                      onChange={(value) =>
                        editMultipleChoice(resultIndex, questionIndex, (current) => ({
                          ...current,
                          catatan_gambar: value,
                        }))
                      }
                    />
                  )}
                    </div>
                  )}
                </section>
              ))}
            </section>

            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h4 className="font-bold">Esai</h4>
              </div>
              {exam.essay.map((question, questionIndex) => (
                <section
                  key={`essay-${questionIndex}`}
                  className="rounded-2xl border border-slate-200"
                >
                  <button
                    type="button"
                    aria-expanded={expandedQuestionKeys.has(
                      questionKey(resultIndex, "essay", questionIndex),
                    )}
                    onClick={() =>
                      toggleQuestion(questionKey(resultIndex, "essay", questionIndex))
                    }
                    className="grid w-full grid-cols-1 gap-2 p-2.5 text-left transition hover:bg-slate-50 md:grid-cols-2"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="shrink-0 text-xs font-bold sm:text-sm">Soal {question.nomor}</span>
                      <span className="shrink-0 rounded-full bg-violet-50 px-1.5 py-1 text-[9px] font-semibold text-violet-700 sm:px-2 sm:text-[10px]">
                        {question.tipe_soal === "benar_salah" ? "Benar/Salah" : "Esai"}
                      </span>
                      {question.passage?.trim() && (
                        <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-1 text-[9px] font-medium text-muted sm:px-2 sm:text-[10px]">
                          <span className="hidden sm:inline">Ada Bacaan</span>
                          <span className="sm:hidden">Bacaan</span>
                        </span>
                      )}
                      {(question.gambar_crop || question.catatan_gambar) && (
                        <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-1 text-[9px] font-medium text-amber-800 sm:px-2 sm:text-[10px]">
                          <span className="hidden sm:inline">Ada Gambar</span>
                          <span className="sm:hidden">Gambar</span>
                        </span>
                      )}
                    </span>
                    <span className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs text-muted">
                        {question.pertanyaan || "Pertanyaan baru"}
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-teal">
                      {expandedQuestionKeys.has(questionKey(resultIndex, "essay", questionIndex))
                        ? "Tutup"
                        : "Buka"}
                      </span>
                    </span>
                  </button>
                  {expandedQuestionKeys.has(questionKey(resultIndex, "essay", questionIndex)) && (
                    <div className="space-y-4 border-t border-slate-100 p-4">
                      <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        updateExam(resultIndex, (current) => ({
                          ...current,
                          essay: current.essay.filter((_, index) => index !== questionIndex),
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 size={14} />
                      Hapus soal
                    </button>
                  </div>
                  {question.gambar_crop && (
                    <img
                      src={`data:image/png;base64,${question.gambar_crop.base64}`}
                      alt={`Gambar soal esai ${question.nomor}`}
                      className="max-w-full rounded-xl border border-slate-200 object-contain"
                    />
                  )}
                  <EditorTextarea
                    label="Bacaan / passage"
                    value={question.passage ?? ""}
                    rows={3}
                    onChange={(value) =>
                      editEssay(resultIndex, questionIndex, (current) => ({
                        ...current,
                        passage: value,
                      }))
                    }
                  />
                  <EditorTextarea
                    label="Pertanyaan"
                    value={question.pertanyaan}
                    rows={2}
                    onChange={(value) =>
                      editEssay(resultIndex, questionIndex, (current) => ({
                        ...current,
                        pertanyaan: value,
                      }))
                    }
                  />
                  <StatementEditor
                    statements={question.pernyataan_bs ?? []}
                    onChange={(statements) =>
                      editEssay(resultIndex, questionIndex, (current) => ({
                        ...current,
                        pernyataan_bs: statements,
                      }))
                    }
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <EditorTextarea
                      label="Kunci jawaban"
                      value={
                        exam.kunci_jawaban?.find((answer) => answer.nomor === question.nomor)
                          ?.jawaban ?? ""
                      }
                      rows={2}
                      onChange={(value) =>
                        updateQuestionAnswerKey(
                          resultIndex,
                          question.nomor,
                          "jawaban",
                          value,
                        )
                      }
                    />
                    <EditorTextarea
                      label="Pembahasan"
                      value={
                        exam.kunci_jawaban?.find((answer) => answer.nomor === question.nomor)
                          ?.pembahasan ?? ""
                      }
                      rows={1}
                      onChange={(value) =>
                        updateQuestionAnswerKey(
                          resultIndex,
                          question.nomor,
                          "pembahasan",
                          value,
                        )
                      }
                    />
                  </div>
                  {question.catatan_gambar && (
                    <EditorTextarea
                      label="Catatan gambar"
                      value={question.catatan_gambar}
                      rows={2}
                      onChange={(value) =>
                        editEssay(resultIndex, questionIndex, (current) => ({
                          ...current,
                          catatan_gambar: value,
                        }))
                      }
                    />
                  )}
                    </div>
                  )}
                </section>
              ))}
            </section>

            <details className="space-y-3 rounded-2xl bg-slate-50 p-4">
              <summary className="cursor-pointer font-bold">
                Kunci jawaban &amp; pembahasan ({(exam.kunci_jawaban ?? []).length})
              </summary>
              <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() =>
                    updateExam(resultIndex, (current) => ({
                      ...current,
                      kunci_jawaban: [
                        ...(current.kunci_jawaban ?? []),
                        { nomor: 1, jawaban: "", pembahasan: "" },
                      ],
                    }))
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal/25 bg-white px-3 py-2 text-xs font-semibold text-teal hover:bg-teal/[0.04]"
                >
                  <Plus size={14} />
                  Tambah kunci
                </button>
              </div>
              {(exam.kunci_jawaban ?? []).map((answer, answerIndex) => (
                <div
                  key={`answer-${answerIndex}`}
                  className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[90px_1fr_1fr_auto]"
                >
                  <label className="text-xs font-semibold text-muted">
                    Nomor
                    <input
                      type="number"
                      min={1}
                      value={answer.nomor}
                      onChange={(event) =>
                        updateExam(resultIndex, (current) => ({
                          ...current,
                          kunci_jawaban: current.kunci_jawaban?.map((item, index) =>
                            index === answerIndex
                              ? { ...item, nomor: Number(event.target.value) || 1 }
                              : item,
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm text-ink outline-none focus:border-teal"
                    />
                  </label>
                  <EditorTextarea
                    label="Jawaban"
                    value={answer.jawaban}
                    rows={2}
                    onChange={(value) =>
                      updateExam(resultIndex, (current) => ({
                        ...current,
                        kunci_jawaban: current.kunci_jawaban?.map((item, index) =>
                          index === answerIndex ? { ...item, jawaban: value } : item,
                        ),
                      }))
                    }
                  />
                  <EditorTextarea
                    label="Pembahasan"
                    value={answer.pembahasan ?? ""}
                    rows={1}
                    onChange={(value) =>
                      updateExam(resultIndex, (current) => ({
                        ...current,
                        kunci_jawaban: current.kunci_jawaban?.map((item, index) =>
                          index === answerIndex
                            ? { ...item, pembahasan: value || undefined }
                            : item,
                        ),
                      }))
                    }
                  />
                  <button
                    type="button"
                    aria-label={`Hapus kunci nomor ${answer.nomor}`}
                    onClick={() =>
                      updateExam(resultIndex, (current) => ({
                        ...current,
                        kunci_jawaban: current.kunci_jawaban?.filter(
                          (_, index) => index !== answerIndex,
                        ),
                      }))
                    }
                    className="self-end rounded-lg p-2 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
              {(exam.kunci_jawaban ?? []).length === 0 && (
                <p className="text-xs text-muted">Belum ada kunci jawaban.</p>
              )}
              </div>
            </details>
          </article>
        );
      })}
    </section>
  );
}

function EditorTextarea({
  label,
  value,
  onChange,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
}) {
  return (
    <label className="block text-xs font-semibold text-muted">
      {label}
      <AutoResizeTextarea
        label={label}
        rows={rows}
        value={value}
        onChange={onChange}
        className="mt-1.5 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal leading-5 text-ink outline-none transition focus:border-teal focus:ring-4 focus:ring-teal/10"
      />
    </label>
  );
}

type OptionLabel = "A" | "B" | "C" | "D" | "E";

const optionColors: Record<
  OptionLabel,
  { card: string; badge: string; focus: string }
> = {
  A: {
    card: "border-emerald-200 bg-emerald-50/40",
    badge: "bg-emerald-600",
    focus: "focus-within:ring-emerald-300",
  },
  B: {
    card: "border-sky-200 bg-sky-50/40",
    badge: "bg-sky-600",
    focus: "focus-within:ring-sky-300",
  },
  C: {
    card: "border-indigo-200 bg-indigo-50/40",
    badge: "bg-indigo-600",
    focus: "focus-within:ring-indigo-300",
  },
  D: {
    card: "border-amber-200 bg-amber-50/40",
    badge: "bg-amber-600",
    focus: "focus-within:ring-amber-300",
  },
  E: {
    card: "border-rose-200 bg-rose-50/40",
    badge: "bg-rose-600",
    focus: "focus-within:ring-rose-300",
  },
};

function OptionEditor({
  label,
  value,
  isAnswer,
  onChange,
  onSetAnswer,
}: {
  label: OptionLabel;
  value: string;
  isAnswer: boolean;
  onChange: (value: string) => void;
  onSetAnswer: () => void;
}) {
  const colors = optionColors[label];
  return (
    <div
      className={`rounded-xl border p-3 transition focus-within:ring-2 ${
        isAnswer
          ? "border-emerald-500 bg-emerald-50/80 focus-within:ring-emerald-300"
          : `${colors.card} ${colors.focus}`
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white ${isAnswer ? "bg-emerald-600" : colors.badge}`}
          >
            {label}
          </span>
          <span className="text-xs font-semibold text-ink">Opsi {label}</span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {isAnswer && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white">
              <Check size={11} />
              Kunci Jawaban
            </span>
          )}
          <button
            type="button"
            onClick={onSetAnswer}
            className="rounded-lg px-2 py-1 text-[10px] font-semibold text-teal transition hover:bg-white/80 hover:text-teal-800"
          >
            Jadikan Kunci
          </button>
        </div>
      </div>
      <AutoResizeTextarea
        label={`Opsi ${label}`}
        value={value}
        onChange={onChange}
        rows={1}
        className="rounded-lg border border-white/80 bg-white/80 px-2.5 py-2 text-sm leading-5 text-ink outline-none transition focus:border-teal"
      />
    </div>
  );
}

function AutoResizeTextarea({
  label,
  value,
  onChange,
  rows,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows: number;
  className: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const resize = (textarea: HTMLTextAreaElement) => {
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  };

  useEffect(() => {
    if (textareaRef.current) resize(textareaRef.current);
  }, [value, rows]);

  return (
    <textarea
      ref={textareaRef}
      aria-label={label}
      rows={rows}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onInput={(event) => resize(event.currentTarget)}
      className={`min-h-[42px] w-full overflow-hidden resize-none ${className}`}
    />
  );
}

function isSupportedInputFilename(filename: string): boolean {
  return /\.(?:pdf|docx|doc|txt|jpe?g|png|webp)$/i.test(filename);
}

function isCorrectOption(
  answer: string,
  option: OptionLabel,
  optionValue: string,
): boolean {
  const normalized = answer.trim().toUpperCase();
  const match = /^(?:JAWABAN\s*[:.-]\s*)?(?:OPSI\s*)?([A-E])(?:[.)\s:,-]|$)/.exec(
    normalized,
  );
  return (
    match?.[1] === option ||
    (optionValue.trim() !== "" &&
      normalized === optionValue.trim().toUpperCase())
  );
}

function StatementEditor({
  statements,
  onChange,
}: {
  statements: NonNullable<PreviewMultipleChoiceQuestion["pernyataan_bs"]>;
  onChange: (
    statements: NonNullable<PreviewMultipleChoiceQuestion["pernyataan_bs"]>,
  ) => void;
}) {
  return (
    <section className="space-y-3 rounded-xl bg-slate-50 p-3">
      <div className="flex items-center justify-between">
        <h6 className="text-xs font-bold">Pernyataan Benar / Salah</h6>
        <button
          type="button"
          onClick={() => onChange([...statements, { teks: "" }])}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-teal hover:bg-white"
        >
          <Plus size={13} />
          Tambah pernyataan
        </button>
      </div>
      {statements.map((statement, index) => (
        <div
          key={`statement-${index}`}
          className="grid gap-2 sm:grid-cols-[1fr_130px_auto]"
        >
          <textarea
            rows={2}
            aria-label={`Teks pernyataan ${index + 1}`}
            value={statement.teks}
            onChange={(event) =>
              onChange(
                statements.map((item, itemIndex) =>
                  itemIndex === index ? { ...item, teks: event.target.value } : item,
                ),
              )
            }
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal"
          />
          <select
            aria-label={`Kunci pernyataan ${index + 1}`}
            value={statement.kunci ?? ""}
            onChange={(event) =>
              onChange(
                statements.map((item, itemIndex) =>
                  itemIndex === index
                    ? {
                        ...item,
                        kunci: event.target.value
                          ? (event.target.value as "Benar" | "Salah")
                          : undefined,
                      }
                    : item,
                ),
              )
            }
            className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs outline-none focus:border-teal"
          >
            <option value="">Benar / Salah</option>
            <option value="Benar">Benar</option>
            <option value="Salah">Salah</option>
          </select>
          <button
            type="button"
            aria-label={`Hapus pernyataan ${index + 1}`}
            onClick={() => onChange(statements.filter((_, itemIndex) => itemIndex !== index))}
            className="rounded-lg p-2 text-rose-700 hover:bg-rose-50"
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </section>
  );
}

function ChoiceButton({
  children,
  selected,
  onClick,
}: {
  children: ReactNode;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
        selected
          ? "border-teal bg-teal/5 text-teal ring-2 ring-teal/10"
          : "border-slate-200 text-muted hover:border-slate-300"
      }`}
    >
      {children}
    </button>
  );
}

function OutputCheckbox({
  checked,
  onChange,
  title,
  detail,
  icon,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  detail: string;
  icon: ReactNode;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 transition ${
        checked ? "border-teal/35 bg-teal/[0.035]" : "border-slate-200 hover:bg-slate-50"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-teal"
      />
      <span className={checked ? "text-teal" : "text-muted"}>{icon}</span>
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold text-ink">{title}</span>
        <span className="block truncate text-[11px] text-muted">{detail}</span>
      </span>
    </label>
  );
}

function ResultCard({ result }: { result: ConversionDocumentResult }) {
  return (
    <section
      className={`rounded-3xl border bg-white p-5 shadow-card sm:p-6 ${
        result.error ? "border-rose-200" : "border-teal/15"
      }`}
    >
      <div className="mb-4 flex items-start gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            result.error ? "bg-rose-50 text-rose-700" : "bg-teal/10 text-teal"
          }`}
        >
          {result.error ? <TriangleAlert size={20} /> : <CheckCircle2 size={21} />}
        </span>
        <div className="min-w-0">
          <p
            className={`text-xs font-semibold uppercase tracking-wide ${
              result.error ? "text-rose-700" : "text-teal"
            }`}
          >
            {result.error ? "Gagal" : "Berhasil"}
          </p>
          <h2 className="mt-0.5 break-words text-base font-bold">{result.title}</h2>
          <p className="mt-1 break-words text-xs text-muted">{result.sourceFilename}</p>
        </div>
      </div>
      {result.error ? (
        <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-800">
          {result.error}
        </p>
      ) : (
        <>
          <p className="mb-4 text-xs text-muted">
            {result.totalPg} pilihan ganda · {result.totalEssay} esai
          </p>
          {result.warning && (
            <p
              role="status"
              className="mb-4 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800"
            >
              <TriangleAlert className="mt-0.5 shrink-0" size={15} />
              {result.warning}
            </p>
          )}
          <div className="space-y-2">
            {result.docxBase64 ? (
              <a
                href={`data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${result.docxBase64}`}
                download={result.docxFilename ?? `${result.title}.docx`}
                className="flex items-center justify-between rounded-xl border border-teal/30 bg-teal/[0.03] px-3 py-2.5 text-sm font-semibold text-teal transition hover:bg-teal/10"
              >
                Unduh Word
                <ArrowDownToLine size={15} />
              </a>
            ) : result.links.docxUrl ? (
              <ResultLink href={result.links.docxUrl} label="Unduh Word" />
            ) : null}
            {result.pdfBase64 ? (
              <a
                href={`data:application/pdf;base64,${result.pdfBase64}`}
                download={result.pdfFilename ?? `${result.title}.pdf`}
                className="flex items-center justify-between rounded-xl border border-teal/30 bg-teal/[0.03] px-3 py-2.5 text-sm font-semibold text-teal transition hover:bg-teal/10"
              >
                Unduh PDF
                <ArrowDownToLine size={15} />
              </a>
            ) : result.links.pdfUrl ? (
              <ResultLink href={result.links.pdfUrl} label="Unduh PDF" />
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

function ResultLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold transition hover:border-teal/35 hover:bg-teal/[0.03]"
    >
      {label}
      <ArrowRight size={15} className="text-teal" />
    </a>
  );
}

function HistoryItem({
  item,
  onDelete,
  onDownload,
  isDeleting,
  isDeleteDisabled,
  downloadingFormat,
  isDownloadDisabled,
}: {
  item: ConversionHistory;
  onDelete: () => void;
  onDownload: (format: HistoryDownloadFormat) => void;
  isDeleting: boolean;
  isDeleteDisabled: boolean;
  downloadingFormat: HistoryDownloadFormat | null;
  isDownloadDisabled: boolean;
}) {
  const downloadFormats: {
    format: HistoryDownloadFormat;
    label: string;
    available: boolean;
  }[] = [
    {
      format: "docx",
      label: "Unduh Word",
      available: Boolean(item.docx_url),
    },
    {
      format: "pdf",
      label: "Unduh PDF",
      available: Boolean(item.pdf_url),
    },
  ];

  return (
    <article className="rounded-xl border border-slate-100 px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{item.document_title}</h3>
          <p className="mt-1 truncate text-xs text-muted">{item.original_filename}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="rounded-full bg-teal/5 px-2 py-1 text-[10px] font-semibold text-teal">
            {item.columns_layout} kolom · {item.paper_size}
          </span>
          <button
            type="button"
            onClick={onDelete}
            disabled={isDeleteDisabled || isDeleting}
            aria-label={`Hapus riwayat ${item.document_title}`}
            title="Hapus riwayat dan pindahkan file ke Sampah"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isDeleting ? (
              <LoaderCircle className="animate-spin" size={14} />
            ) : (
              <Trash2 size={14} />
            )}
          </button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">
{formatTanggal(item.created_at)}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {downloadFormats.map(({ format, label, available }) => (
            <button
              key={format}
              type="button"
              onClick={() => onDownload(format)}
              disabled={!available || isDownloadDisabled}
              aria-label={label}
              title={available ? label : `${label}: file tidak tersedia`}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[10px] font-semibold text-teal transition hover:border-teal/30 hover:bg-teal/[0.03] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {downloadingFormat === format ? (
                <LoaderCircle className="animate-spin" size={13} />
              ) : (
                <Download size={13} />
              )}
              {label}
            </button>
          ))}
        </div>
      </div>
    </article>
  );
}
