import { google, type drive_v3 } from "googleapis";
import { Readable } from "node:stream";
import type {
  DriveAuthMode,
  DriveOutputLinks,
  DriveOutputOptions,
} from "@/lib/types";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME = "application/pdf";

export const DRIVE_TARGET_EMAIL = "desiyenipardede@gmail.com";

export interface DriveUploadResult {
  links: DriveOutputLinks;
}

export async function getDriveFileStatuses(
  fileIds: string[],
): Promise<Map<string, boolean>> {
  const uniqueIds = [...new Set(fileIds)];
  const statuses = new Map<string, boolean>();
  if (uniqueIds.length === 0) return statuses;

  const drive = getDriveClient();
  const batchSize = 8;

  for (let index = 0; index < uniqueIds.length; index += batchSize) {
    const batch = uniqueIds.slice(index, index + batchSize);
    const results = await Promise.all(
      batch.map(async (fileId) => {
        try {
          const { data } = await drive.files.get({
            fileId,
            fields: "id,trashed",
            supportsAllDrives: true,
          });
          return [fileId, data.trashed !== true] as const;
        } catch (error) {
          if (getDriveErrorStatus(error) === 404) {
            return [fileId, false] as const;
          }
          throw error;
        }
      }),
    );
    for (const [fileId, isActive] of results) {
      statuses.set(fileId, isActive);
    }
  }

  return statuses;
}

export async function trashDriveFiles(fileIds: string[]): Promise<void> {
  const uniqueIds = [...new Set(fileIds)];
  if (uniqueIds.length === 0) return;

  const drive = getDriveClient();
  for (const fileId of uniqueIds) {
    try {
      const { data } = await drive.files.update({
        fileId,
        requestBody: { trashed: true },
        fields: "id,trashed",
        supportsAllDrives: true,
      });
      if (data.trashed !== true) {
        throw new Error(`Google Drive did not move file ${fileId} to Trash.`);
      }
    } catch (error) {
      if (getDriveErrorStatus(error) === 404) continue;
      throw error;
    }
  }
}

export function getDriveFileIdFromUrl(link: string): string | undefined {
  const match =
    /(?:[?&]id=|\/(?:file|document|spreadsheets|presentation)\/d\/)([A-Za-z0-9_-]+)/.exec(
      link,
    );
  return match?.[1];
}

export async function downloadDriveFile(fileId: string): Promise<Buffer> {
  const drive = getDriveClient();
  const { data } = await drive.files.get(
    { fileId, alt: "media", supportsAllDrives: true },
    { responseType: "stream" },
  );
  return readDriveStream(data);
}

export function isDriveFileNotFoundError(error: unknown): boolean {
  return getDriveErrorStatus(error) === 404;
}

export async function uploadExamOutputs(
  docxBuffer: Buffer,
  fileBaseName: string,
  options: DriveOutputOptions,
  pdfBuffer?: Buffer,
): Promise<DriveUploadResult> {
  const safeBaseName = sanitizeDriveFileName(fileBaseName);
  try {
    return await uploadExamOutputsToDrive(
      docxBuffer,
      safeBaseName,
      options,
      pdfBuffer,
    );
  } catch (error) {
    throw new Error(getUserFriendlyDriveError(error));
  }
}

async function uploadExamOutputsToDrive(
  docxBuffer: Buffer,
  fileBaseName: string,
  options: DriveOutputOptions,
  pdfBuffer?: Buffer,
): Promise<DriveUploadResult> {
  if (!options.exportDocx && !options.exportPdf) {
    throw new Error("Select at least one output format.");
  }
  if (options.exportPdf && !pdfBuffer) {
    throw new Error("A generated PDF buffer is required when PDF export is selected.");
  }

  const drive = getDriveClient();
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim();
  const parents = folderId ? [folderId] : undefined;

  const links: DriveOutputLinks = {
    docxUrl: null,
    gdocsUrl: null,
    pdfUrl: null,
  };
  const docxUpload = options.exportDocx
    ? captureUpload(
        createDriveFile(
          drive,
          {
            name: `${fileBaseName}.docx`,
            mimeType: DOCX_MIME,
            ...(parents ? { parents } : {}),
          },
          docxBuffer,
          DOCX_MIME,
        ),
      )
    : Promise.resolve({ file: null, error: null });
  const pdfUpload =
    options.exportPdf && pdfBuffer
      ? captureUpload(
          createDriveFile(
            drive,
            {
              name: `${fileBaseName}.pdf`,
              mimeType: PDF_MIME,
              ...(parents ? { parents } : {}),
            },
            pdfBuffer,
            PDF_MIME,
          ),
        )
      : Promise.resolve({ file: null, error: null });

  const [docxResult, pdfResult] = await Promise.all([
    docxUpload,
    pdfUpload,
  ]);
  const failedUpload = [docxResult, pdfResult].find(
    (result) => result.error !== null,
  );
  if (failedUpload) throw failedUpload.error;
  if (docxResult.file) links.docxUrl = getWebViewLink(docxResult.file);
  if (pdfResult.file) links.pdfUrl = getWebViewLink(pdfResult.file);
  return { links };
}

function captureUpload(
  upload: Promise<drive_v3.Schema$File>,
): Promise<{ file: drive_v3.Schema$File | null; error: unknown | null }> {
  return upload.then(
    (file) => ({ file, error: null }),
    (error: unknown) => ({ file: null, error }),
  );
}

const folderCache = new Map<string, string>();

async function ensureDriveFolder(
  drive: drive_v3.Drive,
  name: string,
  parentId?: string,
): Promise<string> {
  const cacheKey = `${parentId ?? "root"}:${name}`;
  const cached = folderCache.get(cacheKey);
  if (cached) return cached;
  const escaped = name.replace(/'/g, "\\'");
  const query = [
    `name = '${escaped}'`,
    "mimeType = 'application/vnd.google-apps.folder'",
    "trashed = false",
    parentId ? `'${parentId}' in parents` : "'root' in parents",
  ].join(" and ");
  const { data } = await drive.files.list({
    q: query,
    fields: "files(id,name)",
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  let id = data.files?.[0]?.id ?? undefined;
  if (!id) {
    const created = await drive.files.create({
      requestBody: {
        name,
        mimeType: "application/vnd.google-apps.folder",
        ...(parentId ? { parents: [parentId] } : {}),
      },
      fields: "id",
      supportsAllDrives: true,
    });
    id = created.data.id ?? undefined;
  }
  if (!id) throw new Error(`Folder Google Drive "${name}" gagal dibuat.`);
  folderCache.set(cacheKey, id);
  return id;
}

/**
 * Simpan media/file hasil StarEd Studio ke Drive akun tujuan
 * (desiyenipardede@gmail.com), folder "StarEd Studio/<kategori>".
 * Menolak menyimpan bila akun Drive yang terhubung bukan akun tujuan,
 * supaya file tidak pernah masuk ke akun yang salah.
 */
export async function uploadMediaToDrive(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  category: string,
): Promise<{ url: string; id: string }> {
  if (getDriveAuthMode() === "not_configured") {
    throw new Error(
      `Google Drive ${DRIVE_TARGET_EMAIL} belum terhubung di server. Hubungkan OAuth Drive akun itu di Vercel (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN) lalu redeploy.`,
    );
  }
  const connected = await getDriveAccountEmail();
  if (connected !== DRIVE_TARGET_EMAIL) {
    throw new Error(
      connected
        ? `Drive yang terhubung adalah ${connected}, bukan ${DRIVE_TARGET_EMAIL}, jadi file tidak disimpan ke akun yang salah. Ganti refresh token Drive di Vercel ke akun ${DRIVE_TARGET_EMAIL} lalu redeploy.`
        : `Akun Google Drive yang terhubung tidak bisa diverifikasi sebagai ${DRIVE_TARGET_EMAIL}, jadi file belum disimpan. Periksa kredensial Drive di Vercel lalu redeploy.`,
    );
  }
  const drive = getDriveClient();
  const baseFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim() || undefined;
  const rootId = await ensureDriveFolder(drive, "StarEd Studio", baseFolderId);
  const folderId = await ensureDriveFolder(drive, category, rootId);
  const safeName = sanitizeDriveFileName(fileName);

  // Hindari duplikat persis (nama + ukuran sama di folder yang sama).
  const escaped = safeName.replace(/'/g, "\\'");
  const { data: existing } = await drive.files.list({
    q: `name = '${escaped}' and '${folderId}' in parents and trashed = false`,
    fields: "files(id,name,size,webViewLink)",
    pageSize: 5,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const duplicate = existing.files?.find((f) => Number(f.size ?? -1) === buffer.length);
  if (duplicate?.id) {
    return { url: getWebViewLink(duplicate), id: duplicate.id };
  }

  try {
    const file = await createDriveFile(
      drive,
      { name: safeName, mimeType, parents: [folderId] },
      buffer,
      mimeType,
    );
    if (!file.id) throw new Error("Google Drive tidak mengembalikan ID file.");
    return { url: getWebViewLink(file), id: file.id };
  } catch (error) {
    throw new Error(getUserFriendlyDriveError(error));
  }
}

export function getDriveClient(): drive_v3.Drive {
  const authMode = getDriveAuthMode();
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;
  if (authMode === "oauth2" && clientId && clientSecret && refreshToken) {
    const auth = new google.auth.OAuth2(clientId, clientSecret);
    auth.setCredentials({ refresh_token: refreshToken });
    return google.drive({ version: "v3", auth });
  }

  const serviceAccountJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (authMode === "service_account" && serviceAccountJson) {
    let credentials: Record<string, unknown>;
    try {
      credentials = JSON.parse(serviceAccountJson) as Record<string, unknown>;
    } catch (error) {
      throw new Error(
        `GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON: ${
          error instanceof Error ? error.message : "invalid JSON"
        }`,
      );
    }
    const email = credentials.client_email;
    const privateKey =
      typeof credentials.private_key === "string"
        ? credentials.private_key.replace(/\\n/g, "\n")
        : "";
    if (typeof email !== "string" || !privateKey) {
      throw new Error(
        "GOOGLE_SERVICE_ACCOUNT_JSON must contain client_email and private_key.",
      );
    }
    const auth = new google.auth.JWT({
      email,
      key: privateKey,
      scopes: ["https://www.googleapis.com/auth/drive"],
    });
    return google.drive({ version: "v3", auth });
  }

  const email = process.env.GOOGLE_CLIENT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!email || !privateKey) {
    throw new Error(
      "Configure Google Drive OAuth2 credentials or a service account (GOOGLE_SERVICE_ACCOUNT_JSON or legacy GOOGLE_CLIENT_EMAIL/GOOGLE_PRIVATE_KEY).",
    );
  }

  const auth = new google.auth.JWT({
    email,
    key: privateKey,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });
  return google.drive({ version: "v3", auth });
}


/** Email akun Google yang benar-benar terhubung ke Drive (null bila belum terhubung/gagal). */
export async function getDriveAccountEmail(): Promise<string | null> {
  if (getDriveAuthMode() === "not_configured") return null;
  try {
    const drive = getDriveClient();
    const { data } = await drive.about.get({ fields: "user(emailAddress,displayName)" });
    return data.user?.emailAddress?.toLowerCase() ?? null;
  } catch { return null; }
}

export function getDriveAuthMode(): DriveAuthMode {
  if (
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN
  ) {
    return "oauth2";
  }
  if (
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON ||
    (process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY)
  ) {
    return "service_account";
  }
  return "not_configured";
}

async function createDriveFile(
  drive: drive_v3.Drive,
  metadata: drive_v3.Schema$File,
  buffer: Buffer,
  mimeType: string,
): Promise<drive_v3.Schema$File> {
  const { data } = await drive.files.create({
    requestBody: metadata,
    media: {
      mimeType,
      body: Readable.from([buffer]),
    },
    fields: "id,webViewLink,name",
    supportsAllDrives: true,
  });
  return data;
}

function getWebViewLink(file: drive_v3.Schema$File): string {
  if (file.webViewLink) return file.webViewLink;
  if (file.id) return `https://drive.google.com/file/d/${file.id}/view`;
  throw new Error("Google Drive did not return a link or file ID.");
}

function sanitizeDriveFileName(fileName: string): string {
  return (
    fileName
      .replace(/[\/\\:*?"<>|\u0000-\u001f]/g, "")
      .replace(/[. ]+$/g, "")
      .trim()
      .slice(0, 120) || "StarEd Studio"
  );
}

function getUserFriendlyDriveError(error: unknown): string {
  const details = collectDriveErrorText(error).join(" ");
  if (/storagequotaexceeded|storage quota|quota exceeded/i.test(details)) {
    return "Kuota Google Drive telah habis. File Word (.docx) tetap tersedia untuk diunduh langsung.";
  }
  if (/\binvalid_grant\b/i.test(details)) {
    return "Autentikasi Google Drive gagal. Periksa refresh token OAuth2 atau kredensial Service Account.";
  }
  if (/\bnotfound\b|not found|404/i.test(details)) {
    return "Folder Google Drive tidak ditemukan atau akun autentikasi tidak memiliki akses. Periksa GOOGLE_DRIVE_FOLDER_ID dan izinnya.";
  }
  if (/permission|forbidden|403/i.test(details)) {
    return "Akun autentikasi tidak memiliki izin untuk menyimpan file di folder Google Drive.";
  }
  const message = error instanceof Error ? error.message : "";
  return message
    ? `Google Drive gagal menyimpan file: ${message}`
    : "Google Drive gagal menyimpan file. File Word (.docx) tetap tersedia untuk diunduh langsung.";
}

function collectDriveErrorText(error: unknown): string[] {
  const texts: string[] = [];
  const visited = new Set<object>();
  const visit = (value: unknown, depth: number) => {
    if (!value || depth > 4) return;
    if (typeof value === "string" || typeof value === "number") {
      texts.push(String(value));
      return;
    }
    if (typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }

    const record = value as Record<string, unknown>;
    for (const key of ["code", "status", "message", "reason", "error_description"]) {
      if (typeof record[key] === "string" || typeof record[key] === "number") {
        texts.push(String(record[key]));
      }
    }
    for (const key of ["response", "data", "error", "errors", "cause"]) {
      visit(record[key], depth + 1);
    }
  };
  visit(error, 0);
  return texts;
}

function getDriveErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as Record<string, unknown>;
  const response =
    record.response && typeof record.response === "object"
      ? (record.response as Record<string, unknown>)
      : undefined;
  for (const value of [record.code, record.status, response?.status]) {
    if (typeof value === "number") return value;
    if (typeof value === "string" && /^\d{3}$/.test(value)) {
      return Number(value);
    }
  }
  return undefined;
}

async function readDriveStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    if (Buffer.isBuffer(chunk)) {
      chunks.push(chunk);
    } else if (typeof chunk === "string" || chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk));
    } else {
      throw new Error("Google Drive returned an unsupported download stream chunk.");
    }
  }
  return Buffer.concat(chunks);
}

/**
 * Konversi file .doc lama menjadi .docx lewat Google Drive (upload sebagai
 * Google Docs lalu ekspor .docx), supaya header/footer dan gambar template
 * lama tetap utuh. File sementara di Drive langsung dihapus setelah ekspor.
 */
export async function convertDocToDocxViaDrive(buffer: Buffer, fileName: string): Promise<Buffer> {
  const drive = getDriveClient();
  const { data: created } = await drive.files.create({
    requestBody: { name: fileName.replace(/\.doc$/i, ""), mimeType: "application/vnd.google-apps.document" },
    media: { mimeType: "application/msword", body: Readable.from(buffer) },
    fields: "id",
  });
  if (!created.id) throw new Error("Konversi .doc via Drive gagal.");
  try {
    const { data } = await drive.files.export(
      { fileId: created.id, mimeType: DOCX_MIME },
      { responseType: "stream" },
    );
    return await readDriveStream(data);
  } finally {
    await drive.files.delete({ fileId: created.id }).catch(() => {});
  }
}
