import { describe, expect, it } from 'vitest';
import { PdfTemplateError, isPdfFile, pdfRenderSize } from '@/lib/pdfTemplate';
import { encodeTemplateCanvas } from '@/lib/templateImage';

describe('isPdfFile', () => {
  it('accepts by type or by extension', () => {
    expect(isPdfFile({ name: 'design', type: 'application/pdf' })).toBe(true);
    // Some systems report no type at all.
    expect(isPdfFile({ name: 'Certificado.PDF', type: '' })).toBe(true);
    expect(isPdfFile({ name: 'design.png', type: 'image/png' })).toBe(false);
  });
});

describe('pdfRenderSize', () => {
  it('renders a landscape A4 page at the resolution of the built-in designs', () => {
    expect(pdfRenderSize(841.89, 595.28)).toMatchObject({ width: 2400, height: 1697 });
  });

  it('uses the long side for portrait pages', () => {
    expect(pdfRenderSize(595.28, 841.89)).toMatchObject({ width: 1697, height: 2400 });
  });

  it('shrinks poster-size pages and does not blow up tiny ones', () => {
    expect(pdfRenderSize(4800, 3600)).toEqual({ scale: 0.5, width: 2400, height: 1800 });
    expect(pdfRenderSize(100, 50)).toEqual({ scale: 8, width: 800, height: 400 });
  });

  it('rejects pages without a usable size', () => {
    expect(() => pdfRenderSize(0, 0)).toThrow(PdfTemplateError);
    expect(() => pdfRenderSize(Number.NaN, 100)).toThrow(PdfTemplateError);
    expect(() => pdfRenderSize(600, 0)).toThrow(PdfTemplateError);
  });
});

describe('encodeTemplateCanvas', () => {
  const canvas = (pngChars: number, jpegChars: number) => ({
    toDataURL: (type = 'image/png', quality = 1) =>
      `${type}@${quality}:`.padEnd(type === 'image/png' ? pngChars : Math.round(jpegChars * quality), 'x'),
  });

  it('keeps PNG when it is light enough to send', () => {
    expect(encodeTemplateCanvas(canvas(900_000, 400_000))).toMatch(/^image\/png/);
  });

  it('switches to JPEG for photo-heavy designs', () => {
    expect(encodeTemplateCanvas(canvas(6_000_000, 1_000_000))).toMatch(/^image\/jpeg@0\.92/);
  });

  it('lowers the quality when the first JPEG is still too heavy', () => {
    expect(encodeTemplateCanvas(canvas(9_000_000, 3_000_000))).toMatch(/^image\/jpeg@0\.8:/);
  });
});
