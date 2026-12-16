import { dateLabel, timeRangeLabel, type InterviewEntryLike } from "./interview-schedule";

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** Link meeting efektif: link khusus slot, lalu default papan, lalu ruangan bila berupa URL. */
export function meetingLinkOf(entry: InterviewEntryLike, defaultMeetingLink = ""): string {
  if (entry.linkMeeting && isHttpUrl(entry.linkMeeting)) return entry.linkMeeting.trim();
  if (defaultMeetingLink && isHttpUrl(defaultMeetingLink)) return defaultMeetingLink.trim();
  if (entry.ruangan && isHttpUrl(entry.ruangan)) return entry.ruangan.trim();
  return "";
}

/** Nama layanan meeting dari URL, untuk label tombol yang tepat. */
export function meetingServiceLabel(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "zoom.us" || host.endsWith(".zoom.us") || host.endsWith(".zoom.com")) return "Zoom";
    if (host === "meet.google.com") return "Google Meet";
    if (host.endsWith("teams.microsoft.com") || host.endsWith("teams.live.com")) return "Microsoft Teams";
  } catch { /* bukan URL valid */ }
  return "meeting online";
}

export interface InviteEmail {
  subject: string;
  text: string;
  html: string;
}

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Template email undangan wawancara: salam netral nasional (tanpa salam
 * agama), struktur jelas — pembuka, detail jadwal, persiapan, konfirmasi,
 * penutup. Versi teks dan HTML isinya sama.
 */
export function buildInviteEmail(
  entry: InterviewEntryLike,
  boardTitle: string,
  publicLink: string,
  defaultMeetingLink = "",
  appName = "Star Ed",
): InviteEmail {
  const brand = appName.trim() || "Star Ed";
  const meeting = meetingLinkOf(entry, defaultMeetingLink);
  const service = meeting ? meetingServiceLabel(meeting) : "";
  const tanggal = dateLabel(entry.tanggal);
  const jam = timeRangeLabel(entry);
  const judul = boardTitle.trim() || "Jadwal Wawancara";
  const subject = `[${brand}] Undangan Wawancara — ${entry.nama} · ${tanggal}, pukul ${jam} WIB`;

  const detailRows: Array<[string, string]> = [
    ["Nama peserta", entry.nama],
    ["Hari/Tanggal", tanggal],
    ["Waktu", `${jam} WIB`],
    ["Pewawancara", entry.pewawancara || "Akan diinformasikan menyusul"],
    meeting
      ? [`Link ${service}`, meeting]
      : ["Tempat", entry.ruangan || "Akan diinformasikan menyusul"],
  ];
  if (publicLink && isHttpUrl(publicLink)) detailRows.push(["Jadwal lengkap", publicLink]);

  const text = [
    `Halo Bapak/Ibu/Saudara ${entry.nama},`,
    "",
    `Dengan hormat, kami mengundang Bapak/Ibu/Saudara untuk mengikuti wawancara pada agenda "${judul}" dengan rincian sebagai berikut:`,
    "",
    "DETAIL JADWAL",
    ...detailRows.map(([label, value]) => `${label.padEnd(15)}: ${value}`),
    "",
    "PERSIAPAN",
    meeting
      ? `Mohon bergabung melalui link ${service} di atas 5–10 menit sebelum waktu mulai, dan pastikan koneksi internet serta perangkat yang digunakan dalam kondisi baik.`
      : "Mohon hadir 5–10 menit sebelum waktu mulai dan melapor kepada petugas/admin yang bertugas di lokasi.",
    "",
    "KONFIRMASI",
    "Mohon kesediaan Bapak/Ibu/Saudara untuk membalas email ini sebagai konfirmasi kehadiran. Apabila berhalangan hadir pada jadwal tersebut, silakan sampaikan melalui balasan email ini agar dapat kami bantu atur ulang jadwalnya.",
    "",
    "Demikian undangan ini kami sampaikan. Atas perhatian dan kerja sama Bapak/Ibu/Saudara, kami mengucapkan terima kasih.",
    "",
    "Hormat kami,",
    `Tim ${brand}`,
  ].join("\n");

  const rowsHtml = detailRows.map(([label, value]) => {
    const isLink = isHttpUrl(value);
    const cell = isLink
      ? `<a href="${esc(value)}" style="color:#be185d;text-decoration:none;word-break:break-all">${esc(value)}</a>`
      : esc(value);
    return `<tr><td style="padding:8px 14px 8px 0;color:#64748b;font-size:13px;white-space:nowrap;vertical-align:top">${esc(label)}</td><td style="padding:8px 0;color:#152735;font-size:14px;font-weight:600">${cell}</td></tr>`;
  }).join("\n");

  const html = [
    `<div style="margin:0;padding:24px 12px;background:#fdf4ff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">`,
    `<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #f5d0e6;border-radius:20px;overflow:hidden;box-shadow:0 12px 36px rgba(190,24,93,.10)">`,
    `<div style="background:linear-gradient(135deg,#db2777,#a855f7);padding:22px 28px">`,
    `<p style="margin:0;color:rgba(255,255,255,.85);font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">${esc(brand)} · Undangan Wawancara</p>`,
    `<h1 style="margin:6px 0 0;color:#ffffff;font-size:20px;line-height:1.35">${esc(judul)}</h1>`,
    `</div>`,
    `<div style="padding:24px 28px;color:#152735;font-size:14px;line-height:1.65">`,
    `<p style="margin:0 0 12px">Halo Bapak/Ibu/Saudara <b>${esc(entry.nama)}</b>,</p>`,
    `<p style="margin:0 0 18px">Dengan hormat, kami mengundang Bapak/Ibu/Saudara untuk mengikuti wawancara pada agenda <b>&ldquo;${esc(judul)}&rdquo;</b> dengan rincian sebagai berikut:</p>`,
    `<h2 style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#be185d">Detail Jadwal</h2>`,
    `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;border-top:1px solid #f1e4ee;border-bottom:1px solid #f1e4ee;margin-bottom:18px">${rowsHtml}</table>`,
    meeting
      ? `<p style="margin:0 0 18px;text-align:center"><a href="${esc(meeting)}" style="display:inline-block;background:linear-gradient(135deg,#db2777,#a855f7);color:#ffffff;padding:12px 26px;border-radius:999px;text-decoration:none;font-weight:700;font-size:14px">Gabung ${esc(service)} Wawancara</a></p>`
      : "",
    `<h2 style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#be185d">Persiapan</h2>`,
    `<p style="margin:0 0 18px">${meeting
      ? `Mohon bergabung melalui link ${esc(service)} di atas 5–10 menit sebelum waktu mulai, dan pastikan koneksi internet serta perangkat yang digunakan dalam kondisi baik.`
      : "Mohon hadir 5–10 menit sebelum waktu mulai dan melapor kepada petugas/admin yang bertugas di lokasi."}</p>`,
    `<h2 style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#be185d">Konfirmasi</h2>`,
    `<p style="margin:0 0 18px">Mohon kesediaan Bapak/Ibu/Saudara untuk membalas email ini sebagai konfirmasi kehadiran. Apabila berhalangan hadir pada jadwal tersebut, silakan sampaikan melalui balasan email ini agar dapat kami bantu atur ulang jadwalnya.</p>`,
    `<p style="margin:0 0 18px">Demikian undangan ini kami sampaikan. Atas perhatian dan kerja sama Bapak/Ibu/Saudara, kami mengucapkan terima kasih.</p>`,
    `<p style="margin:0">Hormat kami,<br/><b>Tim ${esc(brand)}</b></p>`,
    `</div>`,
    `<div style="padding:14px 28px;background:#fdf4ff;color:#64748b;font-size:12px">Email ini dikirim otomatis oleh ${esc(brand)}. Jadwal lengkap dapat dilihat melalui link jadwal pada detail di atas.</div>`,
    `</div>`,
    `</div>`,
  ].filter(Boolean).join("\n");
  return { subject, text, html };
}

export function inviteMailto(
  entry: InterviewEntryLike,
  boardTitle: string,
  publicLink: string,
  defaultMeetingLink = "",
): string {
  const { subject, text } = buildInviteEmail(entry, boardTitle, publicLink, defaultMeetingLink);
  return `mailto:${encodeURIComponent((entry.email ?? "").trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

/* ---------------- Undangan WhatsApp ---------------- */

/**
 * Template pesan WhatsApp bawaan. Placeholder yang didukung:
 * {nama} {tanggal} {jam} {pewawancara} {link_meeting} {link_jadwal} {judul}
 */
export const DEFAULT_INVITE_WHATSAPP_TEMPLATE = [
  "Halo Bapak/Ibu/Saudara {nama},",
  "",
  "Kami mengundang Bapak/Ibu/Saudara untuk mengikuti wawancara pada agenda *{judul}* dengan rincian sebagai berikut:",
  "",
  "*Detail jadwal*",
  "• Hari/Tanggal: {tanggal}",
  "• Waktu: {jam} WIB",
  "• Pewawancara: {pewawancara}",
  "• Link meeting / ruangan: {link_meeting}",
  "• Jadwal lengkap: {link_jadwal}",
  "",
  "Mohon bergabung/hadir 5–10 menit sebelum waktu mulai. Apabila berhalangan, mohon sampaikan melalui pesan ini agar jadwalnya dapat kami bantu atur ulang.",
  "",
  "Mohon balas pesan ini untuk konfirmasi kehadiran. Terima kasih atas perhatian Bapak/Ibu/Saudara.",
  "",
  "Hormat kami,",
  "Tim Star Ed",
].join("\n");

/**
 * Susun pesan WhatsApp undangan wawancara dari template (bawaan bila
 * `template` kosong). Placeholder diganti nilai slot; nilai yang belum ada
 * ditampilkan sebagai "-".
 */
export function buildInviteWhatsApp(
  entry: InterviewEntryLike,
  boardTitle: string,
  publicLink: string,
  defaultMeetingLink = "",
  template?: string,
): string {
  const meeting = meetingLinkOf(entry, defaultMeetingLink);
  const values: Record<string, string> = {
    nama: entry.nama || "-",
    tanggal: dateLabel(entry.tanggal),
    jam: timeRangeLabel(entry),
    pewawancara: entry.pewawancara || "-",
    // Tanpa link meeting, tampilkan ruangan fisiknya bila ada.
    link_meeting: meeting || entry.ruangan || "-",
    link_jadwal: publicLink && isHttpUrl(publicLink) ? publicLink.trim() : "-",
    judul: boardTitle.trim() || "Jadwal Wawancara",
  };
  const source = template && template.trim() ? template : DEFAULT_INVITE_WHATSAPP_TEMPLATE;
  return source
    .replace(/\{(nama|tanggal|jam|pewawancara|link_meeting|link_jadwal|judul)\}/g,
      (_match, key: string) => values[key] ?? "-")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Normalisasi nomor Indonesia ke format wa.me (62…); "" bila tidak valid. */
export function normalizeWhatsAppNumber(raw: string): string {
  let digits = (raw ?? "").replace(/\D/g, "");
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith("8")) digits = `62${digits}`;
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
}

/** URL wa.me berisi pesan undangan; tanpa nomor valid membuka wa.me/?text=… */
export function inviteWhatsAppUrl(
  entry: InterviewEntryLike,
  boardTitle: string,
  publicLink: string,
  defaultMeetingLink = "",
  phone = "",
  template?: string,
): string {
  const text = encodeURIComponent(
    buildInviteWhatsApp(entry, boardTitle, publicLink, defaultMeetingLink, template),
  );
  const number = normalizeWhatsAppNumber(phone);
  return number ? `https://wa.me/${number}?text=${text}` : `https://wa.me/?text=${text}`;
}
