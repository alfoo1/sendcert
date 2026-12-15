// Browser-only: keeps the image of an uploaded design within what one request
// to the server can carry (about 4.5 MB in total). Heavier ones used to fail
// when sending.

// Long side of the images we produce: the resolution of the built-in designs
// (1200 px wide, captured at 2x).
export const TEMPLATE_LONG_SIDE = 2400;
// Uploads up to this many characters (about 2.4 MB) are used exactly as they are.
const UNTOUCHED_CHARS = 3_200_000;
// Target for the images we encode ourselves.
const BUDGET_CHARS = 2_500_000;

/** PNG keeps text crisp; photo-heavy designs fall back to JPEG to stay sendable. */
export function encodeTemplateCanvas(canvas: {
  toDataURL: (type?: string, quality?: number) => string;
}): string {
  const png = canvas.toDataURL('image/png');
  if (png.length <= BUDGET_CHARS) return png;
  const jpeg = canvas.toDataURL('image/jpeg', 0.92);
  return jpeg.length <= BUDGET_CHARS ? jpeg : canvas.toDataURL('image/jpeg', 0.8);
}

/** Returns the image untouched unless it is too heavy. Rejects if it can't be read. */
export async function fitTemplateImage(dataUrl: string): Promise<string> {
  if (dataUrl.length <= UNTOUCHED_CHARS) return dataUrl;
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const scale = Math.min(1, TEMPLATE_LONG_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  // JPEG has no transparency: without this, see-through areas turn black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return encodeTemplateCanvas(canvas);
}
