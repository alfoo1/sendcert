import { Inter, Playfair_Display } from 'next/font/google';
import localFont from 'next/font/local';

// Shared by the certificate templates (captured by html2canvas, which waits
// for document.fonts.ready) and the landing page. Kept outside any
// 'use client' module so server components can read `.className`.
export const sans = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
});

export const serif = Playfair_Display({
  subsets: ['latin'],
  weight: ['400', '600', '700'],
  style: ['normal', 'italic'],
  display: 'swap',
});

// Handwriting face for signature fields. Same file the PDF embeds
// (lib/signatureFont.ts), so the preview and the certificate match. Not
// preloaded: it is only fetched on pages that actually draw a signature.
export const signature = localFont({
  src: '../../assets/fonts/HerrVonMuellerhoff-Regular.ttf',
  weight: '400',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  fallback: ['cursive'],
});
