"use client";

import { Copy, Download, LayoutTemplate, Plus, Save, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { loadSynced, saveSynced } from "@/lib/sync-client";
import {
  FONT_LABELS,
  TEMPLATE_PRESETS,
  formatQuestionNumber,
  sanitizeTemplateConfig,
  type ExamTemplateConfig,
  type TemplateFontFamily,
  type TemplateNumbering,
} from "@/lib/template-config";
import { backupMediaQuietly } from "@/lib/drive-media-client";

export const TEMPLATES_STORAGE_KEY = "converter-exam-templates-v1";
export const ACTIVE_TEMPLATE_KEY = "converter-active-template-id";

export function useExamTemplates() {
  const [templates, setTemplates] = useState<ExamTemplateConfig[]>(TEMPLATE_PRESETS);
  const [activeTemplateId, setActiveTemplateId] = useState(TEMPLATE_PRESETS[0].id);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let local: { templates: ExamTemplateConfig[]; activeId: string } | null = null;
    try {
      const raw = localStorage.getItem(TEMPLATES_STORAGE_KEY);
      const active = localStorage.getItem(ACTIVE_TEMPLATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const list = parsed.map(sanitizeTemplateConfig);
          setTemplates(list);
          local = { templates: list, activeId: active ?? list[0].id };
        }
      }
      if (active) setActiveTemplateId(active);
    } catch {}
    // Sinkron antar perangkat; template lokal lama dimigrasi bila server kosong.
    void loadSynced<{ templates: unknown[]; activeId: string }>("templates", local).then((synced) => {
      if (synced && Array.isArray(synced.templates) && synced.templates.length > 0) {
        setTemplates(synced.templates.map(sanitizeTemplateConfig));
        if (synced.activeId) setActiveTemplateId(synced.activeId);
      }
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
      localStorage.setItem(ACTIVE_TEMPLATE_KEY, activeTemplateId);
    } catch {}
    saveSynced("templates", { templates, activeId: activeTemplateId });
  }, [templates, activeTemplateId, loaded]);

  const activeTemplate =
    templates.find((template) => template.id === activeTemplateId) ?? templates[0];

  return { templates, setTemplates, activeTemplate, activeTemplateId, setActiveTemplateId };
}

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-teal focus:ring-4 focus:ring-teal/10";
const labelClass = "mb-1 block text-xs font-semibold text-muted";

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        className={inputClass}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function Editable({
  value,
  onChange,
  className,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  placeholder: string;
}) {
  return (
    <span
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={placeholder}
      title="Klik untuk mengedit langsung"
      className={`rounded px-0.5 outline-none transition hover:bg-teal/10 focus:bg-teal/10 focus:ring-2 focus:ring-teal/40 ${className ?? ""}`}
      onBlur={(event) => onChange(event.currentTarget.textContent?.trim() ?? "")}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    >
      {value || placeholder}
    </span>
  );
}

const sampleQuestions = [
  {
    pertanyaan: "Hasil dari 2x + 6 = 14, nilai x adalah …",
    options: ["2", "3", "4", "5"],
  },
  {
    pertanyaan: "Satuan SI untuk gaya adalah …",
    options: ["Joule", "Newton", "Watt", "Pascal"],
  },
  {
    pertanyaan: "Unsur dengan lambang kimia Fe adalah …",
    options: ["Fluor", "Fosfor", "Besi", "Timbal"],
  },
  {
    pertanyaan: "Jika f(x) = x² − 3x, maka f(4) = …",
    options: ["2", "4", "6", "8"],
  },
];

export default function TemplateEditor({
  templates,
  setTemplates,
  activeTemplate,
  setActiveTemplateId,
  onUseTemplate,
}: {
  templates: ExamTemplateConfig[];
  setTemplates: (templates: ExamTemplateConfig[]) => void;
  activeTemplate: ExamTemplateConfig;
  setActiveTemplateId: (id: string) => void;
  onUseTemplate: (template: ExamTemplateConfig) => void;
}) {
  const [savedNote, setSavedNote] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  const template = activeTemplate;

  const update = (patch: Partial<ExamTemplateConfig>) => {
    setTemplates(
      templates.map((item) => (item.id === template.id ? { ...item, ...patch } : item)),
    );
    setSavedNote("Tersimpan otomatis di browser ini.");
  };

  const createTemplate = (base: ExamTemplateConfig, suffix: string) => {
    const created = {
      ...base,
      id: `template-${Date.now()}`,
      name: `${base.name} ${suffix}`.trim(),
    };
    setTemplates([...templates, created]);
    setActiveTemplateId(created.id);
  };

  const deleteTemplate = () => {
    if (templates.length <= 1) return;
    if (!window.confirm(`Hapus template "${template.name}"?`)) return;
    const remaining = templates.filter((item) => item.id !== template.id);
    setTemplates(remaining);
    setActiveTemplateId(remaining[0].id);
  };

  const exportTemplate = () => {
    const blob = new Blob([JSON.stringify(template, null, 2)], { type: "application/json" });
    backupMediaQuietly(blob, `${template.name.replace(/[^\w-]+/g, "-").toLowerCase() || "template"}.json`, "Template");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${template.name.replace(/[^\w-]+/g, "-").toLowerCase() || "template"}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const importTemplate = async (file: File) => {
    try {
      const parsed = sanitizeTemplateConfig(JSON.parse(await file.text()));
      createTemplate({ ...parsed, name: parsed.name }, "(impor)");
    } catch {
      window.alert("File template tidak valid. Gunakan file JSON hasil ekspor template.");
    }
  };

  const fontCss =
    template.fontFamily === "arial"
      ? "Arial, sans-serif"
      : template.fontFamily === "calibri"
        ? "Calibri, sans-serif"
        : template.fontFamily === "georgia"
          ? "Georgia, serif"
          : template.fontFamily === "courier"
            ? "'Courier New', monospace"
            : "'Times New Roman', serif";
  const marginPx = template.marginCm * 28;

  return (
    <section id="template" className="scroll-mt-24 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-7">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <LayoutTemplate className="text-teal" size={20} /> Template Dokumen
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Atur header, identitas, instruksi, footer, watermark, dan layout. Area bertanda di
            pratinjau bisa diklik dan diedit langsung. Template tersimpan di browser ini dan
            dipakai saat konversi.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onUseTemplate(template)}
          className="flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-teal/90"
        >
          <Save size={15} /> Pakai template ini
        </button>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <select
          aria-label="Pilih template"
          className="min-w-56 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold outline-none focus:border-teal"
          value={template.id}
          onChange={(event) => setActiveTemplateId(event.target.value)}
        >
          {templates.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => createTemplate(template, "(baru)")} className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-muted transition hover:border-teal/35 hover:text-teal">
          <Plus size={14} /> Baru
        </button>
        <button type="button" onClick={() => createTemplate(template, "(salinan)")} className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-muted transition hover:border-teal/35 hover:text-teal">
          <Copy size={14} /> Duplikat
        </button>
        <button type="button" onClick={exportTemplate} className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-muted transition hover:border-teal/35 hover:text-teal">
          <Download size={14} /> Ekspor
        </button>
        <button type="button" onClick={() => importRef.current?.click()} className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-muted transition hover:border-teal/35 hover:text-teal">
          <Upload size={14} /> Impor
        </button>
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importTemplate(file);
            event.target.value = "";
          }}
        />
        <button type="button" onClick={deleteTemplate} disabled={templates.length <= 1} className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-muted transition hover:border-rose-200 hover:text-rose-700 disabled:opacity-50">
          <Trash2 size={14} /> Hapus
        </button>
        {savedNote && <span className="text-xs text-teal">{savedNote}</span>}
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(320px,0.9fr)_minmax(0,1.1fr)]">
        <div className="space-y-5">
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-bold">Nama &amp; header</legend>
            <Field label="Nama template" value={template.name} onChange={(name) => update({ name })} />
            <Field label="Header kiri (nama lembaga/logo teks)" value={template.headerLeft} onChange={(headerLeft) => update({ headerLeft })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Header kanan baris 1" value={template.headerRightTop} onChange={(headerRightTop) => update({ headerRightTop })} />
              <Field label="Header kanan baris 2" value={template.headerRightBottom} onChange={(headerRightBottom) => update({ headerRightBottom })} />
            </div>
            <Field label="Label paket" value={template.packageLabel} onChange={(packageLabel) => update({ packageLabel })} placeholder="PAKET 2" />
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-bold">Judul &amp; identitas</legend>
            <Field label="Judul dokumen (kosong = otomatis dari file)" value={template.title} onChange={(title) => update({ title })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Sekolah / lembaga" value={template.school} onChange={(school) => update({ school })} />
              <Field label="Mata pelajaran" value={template.subject} onChange={(subject) => update({ subject })} placeholder="Kosong = dari file" />
              <Field label="Kelas" value={template.className} onChange={(className) => update({ className })} placeholder="XII IPA 1" />
              <Field label="Waktu" value={template.duration} onChange={(duration) => update({ duration })} placeholder="90 menit" />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-teal" checked={template.showIdentity} onChange={(e) => update({ showIdentity: e.target.checked })} />
              Tampilkan identitas (mapel/kelas/waktu)
            </label>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-bold">Instruksi</legend>
            <textarea
              className={`${inputClass} min-h-20`}
              value={template.instructions}
              onChange={(event) => update({ instructions: event.target.value })}
            />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-teal" checked={template.showInstructions} onChange={(e) => update({ showInstructions: e.target.checked })} />
              Tampilkan instruksi
            </label>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-bold">Footer &amp; watermark</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Footer kiri" value={template.footerLeft} onChange={(footerLeft) => update({ footerLeft })} />
              <Field label="Footer kanan" value={template.footerRight} onChange={(footerRight) => update({ footerRight })} />
            </div>
            <Field label="Kutipan footer" value={template.footerQuote} onChange={(footerQuote) => update({ footerQuote })} />
            <Field label="Teks watermark" value={template.watermarkText} onChange={(watermarkText) => update({ watermarkText })} />
            <label className="block">
              <span className={labelClass}>Ketebalan watermark: {template.watermarkOpacity}%</span>
              <input type="range" min={0} max={40} value={template.watermarkOpacity} onChange={(e) => update({ watermarkOpacity: Number(e.target.value) })} className="w-full accent-teal" />
            </label>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-teal" checked={template.showWatermark} onChange={(e) => update({ showWatermark: e.target.checked })} />
                Watermark
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-teal" checked={template.showPageNumber} onChange={(e) => update({ showPageNumber: e.target.checked })} />
                Nomor halaman
              </label>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-bold">Layout &amp; tipografi</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={labelClass}>Layout kolom</span>
                <select className={inputClass} value={template.columns} onChange={(e) => update({ columns: e.target.value as "1" | "2" })}>
                  <option value="1">1 Kolom</option>
                  <option value="2">2 Kolom</option>
                </select>
              </label>
              <label className="block">
                <span className={labelClass}>Ukuran kertas</span>
                <select className={inputClass} value={template.paperSize} onChange={(e) => update({ paperSize: e.target.value as "A4" | "F4" })}>
                  <option value="A4">A4</option>
                  <option value="F4">F4</option>
                </select>
              </label>
              <label className="block">
                <span className={labelClass}>Font</span>
                <select className={inputClass} value={template.fontFamily} onChange={(e) => update({ fontFamily: e.target.value as TemplateFontFamily })}>
                  {(Object.keys(FONT_LABELS) as TemplateFontFamily[]).map((font) => (
                    <option key={font} value={font}>{FONT_LABELS[font]}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className={labelClass}>Penomoran soal</span>
                <select className={inputClass} value={template.numbering} onChange={(e) => update({ numbering: e.target.value as TemplateNumbering })}>
                  <option value="dot">1. Soal</option>
                  <option value="paren">1) Soal</option>
                  <option value="bracket">(1) Soal</option>
                </select>
              </label>
            </div>
            <label className="block">
              <span className={labelClass}>Ukuran font soal: {template.fontSize} pt</span>
              <input type="range" min={8} max={16} step={0.5} value={template.fontSize} onChange={(e) => update({ fontSize: Number(e.target.value) })} className="w-full accent-teal" />
            </label>
            <label className="block">
              <span className={labelClass}>Margin: {template.marginCm} cm</span>
              <input type="range" min={0.8} max={3} step={0.1} value={template.marginCm} onChange={(e) => update({ marginCm: Number(e.target.value) })} className="w-full accent-teal" />
            </label>
            <label className="block">
              <span className={labelClass}>Spasi baris: {template.lineSpacing}</span>
              <input type="range" min={1} max={2} step={0.05} value={template.lineSpacing} onChange={(e) => update({ lineSpacing: Number(e.target.value) })} className="w-full accent-teal" />
            </label>
          </fieldset>
        </div>

        <div className="xl:sticky xl:top-24">
          <p className="mb-2 text-xs font-semibold text-muted">
            Pratinjau langsung {template.paperSize} · {template.columns} kolom — klik teks untuk mengedit
          </p>
          <div className="overflow-auto rounded-2xl bg-slate-200/70 p-3 dark:bg-slate-800/60">
            <div
              className="relative mx-auto bg-white text-black shadow-lg"
              style={{
                width: template.paperSize === "A4" ? 595 : 612,
                minHeight: template.paperSize === "A4" ? 760 : 840,
                padding: marginPx,
                fontFamily: fontCss,
                fontSize: template.fontSize,
                lineHeight: template.lineSpacing,
              }}
            >
              {template.showWatermark && template.watermarkText && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <span
                    className="whitespace-nowrap font-bold"
                    style={{
                      transform: "rotate(-35deg)",
                      fontSize: 34,
                      opacity: template.watermarkOpacity / 100,
                      color: "#64748b",
                    }}
                  >
                    {template.watermarkText}
                  </span>
                </div>
              )}
              <div className="relative flex items-stretch justify-between gap-3">
                <div className="flex min-h-12 flex-1 items-center justify-center rounded-lg bg-sky-100 px-3 text-center font-bold">
                  <Editable value={template.headerLeft} placeholder="Header kiri" onChange={(headerLeft) => update({ headerLeft })} />
                </div>
                <div className="flex min-h-12 flex-1 flex-col items-center justify-center rounded-lg bg-slate-500 px-3 text-center font-bold text-white">
                  <Editable value={template.headerRightTop} placeholder="Header kanan" onChange={(headerRightTop) => update({ headerRightTop })} />
                  <Editable value={template.headerRightBottom} placeholder="Baris kedua" className="text-[0.85em]" onChange={(headerRightBottom) => update({ headerRightBottom })} />
                </div>
              </div>
              <div className="relative mt-4 flex items-stretch gap-2">
                {template.packageLabel && (
                  <div className="flex w-24 items-center justify-center border-2 border-black px-2 py-2 text-center font-bold">
                    <Editable value={template.packageLabel} placeholder="PAKET" onChange={(packageLabel) => update({ packageLabel })} />
                  </div>
                )}
                <div className="flex flex-1 flex-col items-center justify-center border-2 border-black px-3 py-2 text-center">
                  <Editable value={template.title} placeholder="JUDUL DOKUMEN" className="font-bold uppercase" onChange={(title) => update({ title })} />
                  {template.subject && <span className="text-[0.85em]">{template.subject}</span>}
                </div>
                {template.school && (
                  <div className="flex w-24 items-center justify-center rounded-full border border-black px-2 py-2 text-center text-[0.8em] font-bold">
                    <Editable value={template.school} placeholder="Sekolah" onChange={(school) => update({ school })} />
                  </div>
                )}
              </div>
              <div className="relative mt-2 border-t-4 border-double border-black" />
              {template.showIdentity && (template.subject || template.className || template.duration) && (
                <div className="relative mt-3 grid grid-cols-3 gap-2 text-[0.9em]">
                  <span>Mata Pelajaran: <Editable value={template.subject} placeholder="-" onChange={(subject) => update({ subject })} /></span>
                  <span>Kelas: <Editable value={template.className} placeholder="-" onChange={(className) => update({ className })} /></span>
                  <span>Waktu: <Editable value={template.duration} placeholder="-" onChange={(duration) => update({ duration })} /></span>
                </div>
              )}
              {template.showInstructions && template.instructions && (
                <p className="relative mt-3 rounded border border-slate-300 bg-slate-50 px-3 py-2 text-[0.9em] italic">
                  <Editable value={template.instructions} placeholder="Instruksi" onChange={(instructions) => update({ instructions })} />
                </p>
              )}
              <h3 className="relative mb-2 mt-5 text-center font-bold tracking-wide">PILIHAN GANDA</h3>
              <div
                className="relative"
                style={{
                  columnCount: template.columns === "2" ? 2 : 1,
                  columnGap: 28,
                }}
              >
                {sampleQuestions.map((question, index) => (
                  <div key={index} className="mb-4 break-inside-avoid">
                    <p>
                      <strong>{formatQuestionNumber(index + 1, template.numbering)}</strong>
                      {question.pertanyaan}
                    </p>
                    {question.options.map((option, optionIndex) => (
                      <p key={optionIndex} className="pl-6">
                        <strong>{String.fromCharCode(65 + optionIndex)}.</strong> {option}
                      </p>
                    ))}
                  </div>
                ))}
              </div>
              <div className="relative mt-8 border-t border-slate-300 pt-2 text-[0.75em] text-slate-600">
                <div className="flex justify-between gap-3">
                  <Editable value={template.footerLeft} placeholder="Footer kiri" onChange={(footerLeft) => update({ footerLeft })} />
                  <Editable value={template.footerRight} placeholder="Footer kanan" onChange={(footerRight) => update({ footerRight })} />
                </div>
                {template.footerQuote && (
                  <p className="mt-1 text-center italic">
                    <Editable value={template.footerQuote} placeholder="Kutipan" onChange={(footerQuote) => update({ footerQuote })} />
                  </p>
                )}
                {template.showPageNumber && <p className="mt-1 text-center">1</p>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
