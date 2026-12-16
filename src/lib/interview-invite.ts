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

export interface InviteEmail {
  subject: string;
  text: string;
  html: string;
}

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildInviteEmail(
  entry: InterviewEntryLike,
  boardTitle: string,
  publicLink: string,
  defaultMeetingLink = "",
): InviteEmail {
  const meeting = meetingLinkOf(entry, defaultMeetingLink);
  const tanggal = dateLabel(entry.tanggal);
  const jam = timeRangeLabel(entry);
  const subject = `Undangan Wawancara ${boardTitle} — ${entry.nama} (${tanggal}, ${jam} WIB)`;
  const lines = [
    `Halo ${entry.nama},`,
    "",
    `Kamu dijadwalkan mengikuti wawancara persiapan ujian pada:`,
    "",
    `Hari/Tanggal : ${tanggal}`,
    `Jam          : ${jam} WIB`,
    entry.pewawancara ? `Pewawancara  : ${entry.pewawancara}` : "",
    meeting ? `Link Zoom    : ${meeting}` : entry.ruangan ? `Ruangan      : ${entry.ruangan}` : "",
    publicLink ? `Jadwal lengkap (publik, read-only): ${publicLink}` : "",
    "",
    "Mohon bergabung 5 menit sebelum jam mulai dan siapkan koneksi internet yang stabil.",
    "Jika berhalangan, balas email ini untuk mengatur ulang jadwal.",
    "",
    "Salam,",
    "Tim Star Ed",
  ].filter((l, i, arr) => l !== "" || arr[i - 1] !== "");
  const text = lines.join("\n");
  const html = [
    `<p>Halo <b>${esc(entry.nama)}</b>,</p>`,
    `<p>Kamu dijadwalkan mengikuti wawancara persiapan ujian pada:</p>`,
    `<ul>`,
    `<li><b>Hari/Tanggal:</b> ${esc(tanggal)}</li>`,
    `<li><b>Jam:</b> ${esc(jam)} WIB</li>`,
    entry.pewawancara ? `<li><b>Pewawancara:</b> ${esc(entry.pewawancara)}</li>` : "",
    meeting
      ? `<li><b>Link Zoom:</b> <a href="${esc(meeting)}">${esc(meeting)}</a></li>`
      : entry.ruangan ? `<li><b>Ruangan:</b> ${esc(entry.ruangan)}</li>` : "",
    publicLink ? `<li><b>Jadwal lengkap:</b> <a href="${esc(publicLink)}">${esc(publicLink)}</a></li>` : "",
    `</ul>`,
    meeting ? `<p><a href="${esc(meeting)}" style="display:inline-block;background:#0f766e;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Gabung Zoom Wawancara</a></p>` : "",
    `<p>Mohon bergabung 5 menit sebelum jam mulai dan siapkan koneksi internet yang stabil. Jika berhalangan, balas email ini untuk mengatur ulang jadwal.</p>`,
    `<p>Salam,<br/>Tim Star Ed</p>`,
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
