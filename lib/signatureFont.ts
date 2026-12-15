import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Handwriting typeface for signature fields: Herr Von Muellerhoff, SIL Open
// Font License (assets/fonts/HerrVonMuellerhoff-OFL.txt). The same file feeds
// the browser preview through next/font (components/landing/fonts.ts), so the
// editor, the verification page and the PDF all draw the same glyphs.
const SIGNATURE_FONT_PATH = path.join(
  process.cwd(),
  'assets',
  'fonts',
  'HerrVonMuellerhoff-Regular.ttf',
);

let cached: Promise<Buffer> | null = null;

/** Bytes of the signature font, read once per server instance. */
export function loadSignatureFont(): Promise<Buffer> {
  if (!cached) {
    cached = readFile(SIGNATURE_FONT_PATH);
    // A failed read must not stick: the next certificate tries again.
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}
