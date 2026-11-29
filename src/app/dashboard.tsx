"use client";

import {
  ArrowDownToLine,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  CloudUpload,
  FileCheck2,
  FileText,
  FlaskConical,
  LoaderCircle,
  LogOut,
  Plus,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  X,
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
} from "@/lib/types";
import { createClient } from "@/lib/supabase/client";

type StepMessage = { type: "progress"; step: number; label: string };
type StreamMessage =
  | StepMessage
  | { type: "complete"; result: ConversionBatchResult }
  | { type: "error"; message: string };

const steps = [
  "Mengunggah & membaca PDF",
  "Mengekstrak soal & rumus LaTeX",
  "Menyusun template perusahaan",
  "Menyimpan ke Google Drive",
];

export default function Dashboard({
  initialHistories,
}: {
  initialHistories: ConversionHistory[];
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [outputMode, setOutputMode] = useState<ConversionOutputMode>("separate");
  const [isDragging, setIsDragging] = useState(false);
  const [title, setTitle] = useState("");
  const [columns, setColumns] = useState<"1" | "2">("1");
  const [paperSize, setPaperSize] = useState<"A4" | "F4">("A4");
  const [exportDocx, setExportDocx] = useState(true);
  const [exportGoogleDocs, setExportGoogleDocs] = useState(true);
  const [exportPdf, setExportPdf] = useState(true);
  const [status, setStatus] = useState<"idle" | "converting" | "success" | "error">("idle");
  const [activeStep, setActiveStep] = useState(-1);
  const [activeLabel, setActiveLabel] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [results, setResults] = useState<ConversionDocumentResult[]>([]);
  const [histories, setHistories] = useState(initialHistories);
  const [historyError, setHistoryError] = useState("");
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [authError, setAuthError] = useState("");
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    void loadHistories();
  }, [loadHistories]);

  const addFiles = (candidates: FileList | File[]) => {
    const selected = Array.from(candidates);
    if (selected.length === 0) return;
    const validFiles = selected.filter(
      (candidate) =>
        candidate.type === "application/pdf" || candidate.name.toLowerCase().endsWith(".pdf"),
    );
    const invalidFiles = selected.filter((candidate) => !validFiles.includes(candidate));
    setFiles((current) => [...current, ...validFiles]);
    if (invalidFiles.length > 0) {
      setErrorMessage(`File bukan PDF: ${invalidFiles.map((item) => item.name).join(", ")}`);
    } else {
      setErrorMessage("");
    }
    setResults([]);
    setStatus("idle");
  };

  const removeFile = (indexToRemove: number) => {
    setFiles((current) => current.filter((_, index) => index !== indexToRemove));
    setErrorMessage("");
    setResults([]);
    setStatus("idle");
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (files.length === 0) {
      setErrorMessage("Pilih setidaknya satu PDF soal terlebih dahulu.");
      return;
    }
    if (!exportDocx && !exportGoogleDocs && !exportPdf) {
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
    formData.append("exportDocx", String(exportDocx));
    formData.append("exportGoogleDocs", String(exportGoogleDocs));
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
        error instanceof Error ? error.message : "Terjadi kesalahan saat mengonversi PDF.",
      );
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

  return (
    <main className="min-h-screen bg-canvas text-ink">
      <header className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
          <a className="flex items-center gap-3" href="#" aria-label="NusaDoc beranda">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal text-white shadow-sm">
              <FileCheck2 size={22} strokeWidth={2.2} />
            </span>
            <span>
              <span className="block text-base font-bold tracking-tight">NusaDoc</span>
              <span className="block text-xs text-muted">Exam Converter</span>
            </span>
          </a>
          <div className="flex items-center gap-3">
            <div className="max-w-[42vw] text-right sm:max-w-64">
              <span className="hidden text-[10px] font-semibold uppercase tracking-wide text-muted sm:block">
                Akun aktif
              </span>
              <span className="block truncate text-[10px] font-medium text-ink sm:text-xs">
                {userEmail || "Memuat akun..."}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              disabled={isLoggingOut}
              className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-muted transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60"
            >
              {isLoggingOut ? (
                <LoaderCircle className="animate-spin" size={15} />
              ) : (
                <LogOut size={15} />
              )}
              <span className="hidden sm:inline">{isLoggingOut ? "Keluar..." : "Logout"}</span>
            </button>
          </div>
        </div>
        {authError && (
          <p role="alert" className="mx-auto max-w-7xl px-5 pb-3 text-xs text-rose-700 sm:px-8">
            {authError}
          </p>
        )}
      </header>

      <div className="mx-auto max-w-7xl px-5 pb-16 pt-9 sm:px-8 sm:pt-12">
        <section className="mb-9 grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-teal/15 bg-white px-3 py-1.5 text-xs font-semibold text-teal">
              <Sparkles size={14} />
              Dokumen ujian, siap distandardisasi
            </div>
            <h1 className="max-w-3xl text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
              Ubah PDF soal menjadi dokumen yang{" "}
              <span className="text-teal">rapi dan siap dibagikan.</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted sm:text-base">
              Ekstrak soal dan rumus, pilih layout perusahaan, lalu simpan hasilnya ke Google Drive.
            </p>
          </div>
          <div className="hidden items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-muted shadow-sm lg:flex">
            <FlaskConical className="text-teal" size={19} />
            <span>Matematika · Fisika · Kimia</span>
          </div>
        </section>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
          <form onSubmit={onSubmit} className="space-y-6">
            <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">File sumber</h2>
                  <p className="mt-1 text-sm text-muted">Unggah naskah ujian dalam format PDF.</p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-muted">
                  PDF
                </span>
              </div>

              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,.pdf"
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
                      {files.length} PDF dipilih · klik untuk menambah file
                    </span>
                  </>
                ) : (
                  <>
                    <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-teal shadow-sm">
                      <CloudUpload size={23} />
                    </span>
                    <span className="text-sm font-semibold">Tarik PDF ke sini atau pilih file</span>
                    <span className="mt-1 text-xs text-muted">Hanya file PDF yang didukung</span>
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
                Tambah file PDF
              </button>
            </section>

            {files.length > 1 && (
              <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
                <fieldset>
                  <legend className="text-sm font-semibold">Mode keluaran</legend>
                  <p className="mt-1 text-xs leading-5 text-muted">
                    Pilih apakah setiap PDF dibuat sendiri atau digabung menjadi satu dokumen.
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
                <span className="mb-2 block text-sm font-semibold">Judul dokumen</span>
                <input
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Otomatis dari PDF jika dikosongkan"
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
                <legend className="mb-3 text-sm font-semibold">Format keluaran</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  <OutputCheckbox
                    checked={exportDocx}
                    onChange={setExportDocx}
                    title="Word"
                    detail=".docx"
                    icon={<FileText size={18} />}
                  />
                  <OutputCheckbox
                    checked={exportGoogleDocs}
                    onChange={setExportGoogleDocs}
                    title="Google Docs"
                    detail="Dokumen online"
                    icon={<FileCheck2 size={18} />}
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

            <button
              type="submit"
              disabled={status === "converting"}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal px-5 py-4 text-sm font-bold text-white shadow-lg shadow-teal/15 transition hover:bg-teal/90 disabled:cursor-not-allowed disabled:opacity-70"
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
                          {step}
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
                  Pilih PDF dan format keluaran untuk memulai.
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
                  Dokumen berhasil disimpan.
                </p>
              )}
            </section>

            {results.map((item, index) => (
              <ResultCard
                key={`${item.sourceFilename}-${index}`}
                result={item}
              />
            ))}

            <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-6">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-lg font-bold">Riwayat konversi</h2>
                  <p className="mt-1 text-sm text-muted">Dokumen terbaru dari workspace Anda.</p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadHistories()}
                  disabled={isLoadingHistory}
                  aria-label="Muat ulang riwayat"
                  className="rounded-xl border border-slate-200 p-2 text-muted transition hover:bg-slate-50 hover:text-teal disabled:opacity-50"
                >
                  <RefreshCw size={16} className={isLoadingHistory ? "animate-spin" : ""} />
                </button>
              </div>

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
                  {histories.slice(0, 6).map((item) => (
                    <HistoryItem key={item.id} item={item} />
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    </main>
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
            {result.links.gdocsUrl && (
              <ResultLink href={result.links.gdocsUrl} label="Buka Google Docs" />
            )}
            {result.links.docxUrl && (
              <ResultLink href={result.links.docxUrl} label="Buka / unduh DOCX" />
            )}
            {result.links.pdfUrl && <ResultLink href={result.links.pdfUrl} label="Buka PDF" />}
            {result.directDocx && (
              <a
                href={`data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${result.directDocx.base64}`}
                download={result.directDocx.filename}
                className="flex items-center justify-between rounded-xl border border-teal/30 bg-teal/[0.03] px-3 py-2.5 text-sm font-semibold text-teal transition hover:bg-teal/10"
              >
                Unduh DOCX langsung
                <ArrowDownToLine size={15} />
              </a>
            )}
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

function HistoryItem({ item }: { item: ConversionHistory }) {
  const links = [
    ["DOCX", item.docx_url],
    ["Docs", item.gdocs_url],
    ["PDF", item.pdf_url],
  ].filter((entry): entry is [string, string] => typeof entry[1] === "string");

  return (
    <article className="rounded-xl border border-slate-100 px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{item.document_title}</h3>
          <p className="mt-1 truncate text-xs text-muted">{item.original_filename}</p>
        </div>
        <span className="shrink-0 rounded-full bg-teal/5 px-2 py-1 text-[10px] font-semibold text-teal">
          {item.columns_layout} kolom · {item.paper_size}
        </span>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">
          {new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" }).format(
            new Date(item.created_at),
          )}
        </span>
        <div className="flex gap-2">
          {links.map(([label, href]) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-[11px] font-semibold text-teal hover:underline"
            >
              {label}
            </a>
          ))}
        </div>
      </div>
    </article>
  );
}
