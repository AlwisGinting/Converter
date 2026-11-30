import { google, type drive_v3 } from "googleapis";
import { Readable } from "node:stream";
import type {
  DriveAuthMode,
  DriveOutputLinks,
  DriveOutputOptions,
} from "@/lib/types";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const GOOGLE_DOCS_MIME = "application/vnd.google-apps.document";
const PDF_MIME = "application/pdf";
const RTF_MIME = "application/rtf";

type GoogleDocsExportMimeType = typeof DOCX_MIME | typeof RTF_MIME;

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

export async function exportGoogleDocFile(
  fileId: string,
  mimeType: GoogleDocsExportMimeType,
): Promise<Buffer> {
  const drive = getDriveClient();
  const { data } = await drive.files.export(
    { fileId, mimeType },
    { responseType: "stream" },
  );
  return readDriveStream(data);
}

export async function convertDriveDocxToRtf(fileId: string): Promise<Buffer> {
  const drive = getDriveClient();
  const docxBuffer = await downloadDriveFile(fileId);
  const { data: temporaryDocument } = await drive.files.create({
    requestBody: {
      name: "NusaDoc temporary RTF export",
      mimeType: GOOGLE_DOCS_MIME,
    },
    media: {
      mimeType: DOCX_MIME,
      body: Readable.from([docxBuffer]),
    },
    fields: "id",
    supportsAllDrives: true,
  });
  const temporaryId = temporaryDocument.id;
  if (!temporaryId) {
    throw new Error("Google Drive did not return an ID for the temporary document.");
  }

  try {
    return await exportGoogleDocFile(temporaryId, RTF_MIME);
  } finally {
    try {
      await drive.files.delete({
        fileId: temporaryId,
        supportsAllDrives: true,
      });
    } catch (error) {
      if (getDriveErrorStatus(error) !== 404) throw error;
    }
  }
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
  if (
    !options.exportDocx &&
    !options.exportGoogleDocs &&
    !options.exportPdf
  ) {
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
  const googleDocsUpload = options.exportGoogleDocs
    ? captureUpload(
        createDriveFile(
          drive,
          {
            name: fileBaseName,
            mimeType: GOOGLE_DOCS_MIME,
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

  const [docxResult, googleDocsResult, pdfResult] = await Promise.all([
    docxUpload,
    googleDocsUpload,
    pdfUpload,
  ]);
  const failedUpload = [docxResult, googleDocsResult, pdfResult].find(
    (result) => result.error !== null,
  );
  if (failedUpload) throw failedUpload.error;
  if (docxResult.file) links.docxUrl = getWebViewLink(docxResult.file);
  if (googleDocsResult.file) links.gdocsUrl = getWebViewLink(googleDocsResult.file);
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
      .slice(0, 120) || "NusaDoc Exam"
  );
}

function getUserFriendlyDriveError(error: unknown): string {
  const details = collectDriveErrorText(error).join(" ");
  if (/storagequotaexceeded|storage quota|quota exceeded/i.test(details)) {
    return "Kuota Google Drive telah habis. DOCX tetap tersedia untuk diunduh langsung.";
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
    : "Google Drive gagal menyimpan file. DOCX tetap tersedia untuk diunduh langsung.";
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
