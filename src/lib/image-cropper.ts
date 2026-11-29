import type { Canvas } from "@napi-rs/canvas";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import type {
  EssayQuestion,
  MultipleChoiceQuestion,
  QuestionImageBoundingBox,
} from "@/lib/types";

type ExamQuestion = MultipleChoiceQuestion | EssayQuestion;

const renderScale = 1.75;
const cropMarginRatio = 0.015;

export async function cropQuestionImages<T extends ExamQuestion>(
  pdfBuffer: Buffer,
  questions: T[],
): Promise<T[]> {
  const requests = questions.flatMap((question, index) =>
    question.gambar_bbox ? [{ index, box: question.gambar_bbox }] : [],
  );
  if (requests.length === 0) return questions;
  const result = questions.slice();

  let loadingTask: PDFDocumentLoadingTask | undefined;
  try {
    const [{ createCanvas }, { getDocument }] = await Promise.all([
      import("@napi-rs/canvas"),
      import("pdfjs-dist/legacy/build/pdf.mjs"),
    ]);
    loadingTask = getDocument({
      data: new Uint8Array(pdfBuffer),
      useSystemFonts: true,
    });
    const document: PDFDocumentProxy = await loadingTask.promise;

    const requestsByPage = new Map<number, typeof requests>();
    for (const request of requests) {
      const pageRequests = requestsByPage.get(request.box.page) ?? [];
      pageRequests.push(request);
      requestsByPage.set(request.box.page, pageRequests);
    }

    for (const [pageNumber, pageRequests] of requestsByPage) {
      try {
        const page = await document.getPage(pageNumber);
        const viewport = page.getViewport({ scale: renderScale });
        const pageCanvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const context = pageCanvas.getContext("2d");
        await page.render({
          canvas: null,
          canvasContext: context as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;

        for (const { index, box } of pageRequests) {
          const crop = cropCanvas(pageCanvas, box, createCanvas);
          if (!crop) {
            result[index] = withFallbackNote(result[index], pageNumber);
            continue;
          }
          result[index] = {
            ...result[index],
            gambar_crop: {
              buffer: crop.toBuffer("image/png"),
              width: crop.width,
              height: crop.height,
            },
          };
        }
      } catch {
        for (const { index } of pageRequests) {
          result[index] = withFallbackNote(result[index], pageNumber);
        }
      }
    }
  } catch {
    for (const { index, box } of requests) {
      result[index] = withFallbackNote(result[index], box.page);
    }
  } finally {
    if (loadingTask) await loadingTask.destroy();
  }

  return result;
}

function cropCanvas(
  pageCanvas: Canvas,
  box: QuestionImageBoundingBox,
  createCanvas: typeof import("@napi-rs/canvas").createCanvas,
) {
  if (
    !Number.isInteger(box.page) ||
    box.page < 1 ||
    ![box.xmin, box.ymin, box.xmax, box.ymax].every(
      (coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1000,
    ) ||
    box.xmin >= box.xmax ||
    box.ymin >= box.ymax
  ) {
    return null;
  }

  const marginX = pageCanvas.width * cropMarginRatio;
  const marginY = pageCanvas.height * cropMarginRatio;
  const left = Math.max(0, Math.floor((box.xmin / 1000) * pageCanvas.width - marginX));
  const top = Math.max(0, Math.floor((box.ymin / 1000) * pageCanvas.height - marginY));
  const right = Math.min(
    pageCanvas.width,
    Math.ceil((box.xmax / 1000) * pageCanvas.width + marginX),
  );
  const bottom = Math.min(
    pageCanvas.height,
    Math.ceil((box.ymax / 1000) * pageCanvas.height + marginY),
  );
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;

  const crop = createCanvas(width, height);
  const context = crop.getContext("2d");
  context.drawImage(pageCanvas, left, top, width, height, 0, 0, width, height);
  return crop;
}

function withFallbackNote<T extends ExamQuestion>(question: T, page: number): T {
  if (question.catatan_gambar?.trim()) return question;
  return {
    ...question,
    catatan_gambar: `Ilustrasi pada halaman ${page} tidak dapat dipotong otomatis; sisipkan secara manual.`,
  };
}
