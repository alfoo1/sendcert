// Browser-only: turns the first page of a PDF into the image the rest of the
// wizard works with, so the preview, the server and the verification page need
// no changes. The PDF itself is never uploaded.

// Long side of the rendered image: the resolution of the built-in designs
// (1200 px wide, captured at 2x).
const LONG_SIDE = 2400;
// Very small pages (a badge, a business card) are not enlarged beyond this.
const MAX_SCALE = 8;
const MAX_PDF_BYTES = 25 * 1024 * 1024;
// The image travels inside a JSON request to the server, which accepts about
// 4.5 MB in total. Past this many characters a PNG is re-encoded as JPEG.
const PNG_BUDGET_CHARS = 2_500_000;

export type PdfTemplateProblem = 'too_large' | 'password' | 'unreadable';

export class PdfTemplateError extends Error {
  constructor(readonly problem: PdfTemplateProblem) {
    super(`PDF template: ${problem}`);
    this.name = 'PdfTemplateError';
  }
}

export function isPdfFile(file: { name: string; type: string }): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/** Pixel size to render a page at, given its size in PDF points. */
export function pdfRenderSize(
  pageWidth: number,
  pageHeight: number,
): { scale: number; width: number; height: number } {
  const longSide = Math.max(pageWidth, pageHeight);
  if (!Number.isFinite(longSide) || Math.min(pageWidth, pageHeight) <= 0) {
    throw new PdfTemplateError('unreadable');
  }
  const scale = Math.min(LONG_SIDE / longSide, MAX_SCALE);
  return {
    scale,
    width: Math.max(1, Math.round(pageWidth * scale)),
    height: Math.max(1, Math.round(pageHeight * scale)),
  };
}

/** PNG keeps text crisp; photo-heavy designs fall back to JPEG to stay sendable. */
export function encodeTemplateCanvas(canvas: {
  toDataURL: (type?: string, quality?: number) => string;
}): string {
  const png = canvas.toDataURL('image/png');
  if (png.length <= PNG_BUDGET_CHARS) return png;
  const jpeg = canvas.toDataURL('image/jpeg', 0.92);
  return jpeg.length <= PNG_BUDGET_CHARS ? jpeg : canvas.toDataURL('image/jpeg', 0.8);
}

export async function pdfFirstPageToImage(
  file: File,
): Promise<{ dataUrl: string; pages: number }> {
  if (file.size > MAX_PDF_BYTES) throw new PdfTemplateError('too_large');

  // Loaded on demand: it is a large library and few visitors upload a PDF. The
  // legacy build also covers browsers a few years old.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Written this way so the bundler compiles the worker as a chunk of its own.
  // Pointing workerSrc at the published .mjs file breaks `next build`.
  const port = new Worker(new URL('pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url));
  // Without this, a worker that fails to load would leave the page waiting forever.
  const workerFailed = new Promise<never>((_, reject) => {
    port.addEventListener('error', () => reject(new PdfTemplateError('unreadable')), { once: true });
  });
  workerFailed.catch(() => {});
  const worker = pdfjs.PDFWorker.fromPort({ port });
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), worker });
  try {
    const pdf = await Promise.race([task.promise, workerFailed]);
    const page = await pdf.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const { scale, width, height } = pdfRenderSize(natural.width, natural.height);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const canvasContext = canvas.getContext('2d');
    if (!canvasContext) throw new PdfTemplateError('unreadable');
    await page.render({ canvasContext, viewport: page.getViewport({ scale }) }).promise;

    return { dataUrl: encodeTemplateCanvas(canvas), pages: pdf.numPages };
  } catch (err) {
    if (err instanceof PdfTemplateError) throw err;
    const isPassword = (err as { name?: string } | null)?.name === 'PasswordException';
    throw new PdfTemplateError(isPassword ? 'password' : 'unreadable');
  } finally {
    await task.destroy().catch(() => {});
    worker.destroy();
    port.terminate();
  }
}
