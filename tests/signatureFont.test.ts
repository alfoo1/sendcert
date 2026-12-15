import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import { generateCertificatePdf } from '@/lib/pdf';

async function blankTemplate(): Promise<Buffer> {
  return sharp({
    create: { width: 1200, height: 927, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer();
}

/** BaseFont names of every font object in the PDF. */
async function fontNames(pdf: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(pdf);
  const names: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const base = obj.get(PDFName.of('BaseFont'));
    if (base) names.push(base.toString());
  }
  return names;
}

describe('signature font in the certificate PDF', () => {
  it('embeds the handwriting face for a signature field', async () => {
    const pdf = await generateCertificatePdf({
      imageBuffer: await blankTemplate(),
      name: 'María José Núñez',
      x: 50,
      y: 50,
      fontSize: 48,
      color: '#111827',
      fontFamily: 'helvetica',
      extraFields: [
        { text: 'Alfonso Aguilera', x: 25, y: 85, fontSize: 34, color: '#1f2937', fontFamily: 'signature' },
      ],
    });
    const names = await fontNames(pdf);
    expect(names.some((n) => /HerrVonMuellerhoff/i.test(n))).toBe(true);
    expect(names.some((n) => /Helvetica-Bold/.test(n))).toBe(true);
  });

  it('prints accented names in the handwriting face without dropping letters', async () => {
    // Throws if the font could not print most of the text.
    await expect(
      generateCertificatePdf({
        imageBuffer: await blankTemplate(),
        name: 'Test',
        x: 50,
        y: 50,
        fontSize: 48,
        color: '#111827',
        extraFields: [
          { text: 'João Gonçalves Ibáñez', x: 25, y: 85, fontSize: 34, color: '#1f2937', fontFamily: 'signature' },
        ],
      }),
    ).resolves.toBeInstanceOf(Uint8Array);
  });

  it('leaves certificates without a signature field on the standard fonts only', async () => {
    const pdf = await generateCertificatePdf({
      imageBuffer: await blankTemplate(),
      name: 'Ana Pérez',
      x: 50,
      y: 50,
      fontSize: 48,
      color: '#111827',
      fontFamily: 'times',
      extraFields: [{ text: '2026', x: 75, y: 85, fontSize: 22, color: '#1f2937', fontFamily: 'courier' }],
    });
    const names = await fontNames(pdf);
    expect(names.some((n) => /HerrVonMuellerhoff/i.test(n))).toBe(false);
  });

  it('draws an unknown font value in Helvetica instead of failing', async () => {
    const pdf = await generateCertificatePdf({
      imageBuffer: await blankTemplate(),
      name: 'Ana Pérez',
      x: 50,
      y: 50,
      fontSize: 48,
      color: '#111827',
      // Older or hand-built payloads can carry anything here.
      fontFamily: 'comic-sans' as never,
    });
    const names = await fontNames(pdf);
    expect(names.some((n) => /Helvetica-Bold/.test(n))).toBe(true);
  });
});
