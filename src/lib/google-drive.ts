import { google, type drive_v3 } from "googleapis";
import { Readable } from "node:stream";
import type {
  DriveOutputLinks,
  DriveOutputOptions,
} from "@/lib/types";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const GOOGLE_DOCS_MIME = "application/vnd.google-apps.document";
const PDF_MIME = "application/pdf";

export async function uploadExamOutputs(
  docxBuffer: Buffer,
  fileBaseName: string,
  options: DriveOutputOptions,
): Promise<DriveOutputLinks> {
  if (!options.exportDocx && !options.exportGoogleDocs && !options.exportPdf) {
    throw new Error("Select at least one output format.");
  }

  const drive = createDriveClient();
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!folderId) throw new Error("GOOGLE_DRIVE_FOLDER_ID is not configured.");

  const links: DriveOutputLinks = {
    docxUrl: null,
    gdocsUrl: null,
    pdfUrl: null,
  };
  let googleDocId: string | undefined;

  if (options.exportDocx) {
    const file = await createDriveFile(drive, {
      name: `${fileBaseName}.docx`,
      mimeType: DOCX_MIME,
      parents: [folderId],
    }, docxBuffer, DOCX_MIME);
    links.docxUrl = getWebViewLink(file);
  }

  if (options.exportGoogleDocs || options.exportPdf) {
    const file = await createDriveFile(
      drive,
      {
        name: fileBaseName,
        mimeType: GOOGLE_DOCS_MIME,
        parents: [folderId],
      },
      docxBuffer,
      DOCX_MIME,
    );
    if (!file.id) throw new Error("Google Drive did not return the Google Docs file ID.");
    googleDocId = file.id;
    if (options.exportGoogleDocs) links.gdocsUrl = getWebViewLink(file);
  }

  if (options.exportPdf) {
    if (!googleDocId) throw new Error("Google Docs conversion did not return a file ID.");
    const exported = await drive.files.export(
      { fileId: googleDocId, mimeType: PDF_MIME },
      { responseType: "arraybuffer" },
    );
    const pdfBuffer = Buffer.from(exported.data as ArrayBuffer);
    const file = await createDriveFile(
      drive,
      {
        name: `${fileBaseName}.pdf`,
        mimeType: PDF_MIME,
        parents: [folderId],
      },
      pdfBuffer,
      PDF_MIME,
    );
    links.pdfUrl = getWebViewLink(file);

    if (!options.exportGoogleDocs) {
      await drive.files.delete({ fileId: googleDocId });
    }
  }

  return links;
}

function createDriveClient(): drive_v3.Drive {
  const email = process.env.GOOGLE_CLIENT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!email || !privateKey) {
    throw new Error("GOOGLE_CLIENT_EMAIL and GOOGLE_PRIVATE_KEY must be configured.");
  }

  const auth = new google.auth.JWT({
    email,
    key: privateKey,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });
  return google.drive({ version: "v3", auth });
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
  });
  return data;
}

function getWebViewLink(file: drive_v3.Schema$File): string {
  if (file.webViewLink) return file.webViewLink;
  if (file.id) return `https://drive.google.com/file/d/${file.id}/view`;
  throw new Error("Google Drive did not return a link or file ID.");
}
