import { LOCALE_TAG, type Locale } from '@/lib/i18n';

// Extra text overlays drawn on the certificate, alongside the recipient name.
// Each field is a free-floating piece of vector text (drawn by pdf-lib, not
// baked into the html2canvas capture) so it stays crisp at any zoom.
// 'signature' is a handwriting typeface, meant for the signer's name.
export type FontFamily = 'helvetica' | 'times' | 'courier' | 'signature';

// What the editor's palette offers. It only decides the starting values and
// the icon: on the certificate every kind is plain text.
export type FieldKind = 'signature' | 'date' | 'text';

export type ExtraField = {
  id: string;
  // Missing on designs saved before the palette existed; see fieldKind().
  kind?: FieldKind;
  // Short name for the field in the editor's list. Not printed.
  label: string;
  // `value` is the literal string drawn on the certificate. No `{{name}}`
  // substitution — these are static per-batch. An empty value prints nothing.
  value: string;
  x: number; // percent — center of text
  y: number;
  fontSize: number;
  color: string;
  fontFamily: FontFamily;
};

function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `f_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

const KIND_LABEL: Record<FieldKind, { en: string; es: string }> = {
  signature: { en: 'Signature', es: 'Firma' },
  date: { en: 'Date', es: 'Fecha' },
  text: { en: 'Text', es: 'Texto' },
};

export function fieldKindLabel(kind: FieldKind, locale: Locale): string {
  return KIND_LABEL[kind][locale === 'es' ? 'es' : 'en'];
}

/** Kind of a field, inferred for designs saved before kinds existed. */
export function fieldKind(field: Pick<ExtraField, 'kind' | 'fontFamily'>): FieldKind {
  return field.kind ?? (field.fontFamily === 'signature' ? 'signature' : 'text');
}

function todayText(locale: Locale): string {
  // Locale is explicit to keep the default stable across machines.
  return new Date().toLocaleDateString(LOCALE_TAG[locale], {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * A new field of the given kind, centered at `at` (percent). Signatures start
 * empty in the handwriting face: the organizer types the signer's name.
 */
export function newExtraField(
  kind: FieldKind,
  locale: Locale = 'en',
  at: { x: number; y: number } = { x: 50, y: 50 },
): ExtraField {
  const base = {
    id: makeId(),
    kind,
    label: fieldKindLabel(kind, locale),
    x: at.x,
    y: at.y,
    color: '#1f2937',
  };
  if (kind === 'signature') {
    // The handwriting face runs small for its point size, so it starts bigger.
    return { ...base, value: '', fontSize: 34, fontFamily: 'signature' };
  }
  if (kind === 'date') {
    return { ...base, value: todayText(locale), fontSize: 22, fontFamily: 'helvetica' };
  }
  return { ...base, value: '', fontSize: 20, fontFamily: 'helvetica' };
}

/**
 * Two fields present by default: signature (bottom-left) and date (bottom-right).
 * Matches the signature / date lines drawn by the built-in templates.
 */
export function defaultExtraFields(locale: Locale = 'en'): ExtraField[] {
  return [
    newExtraField('signature', locale, { x: 25, y: 85 }),
    newExtraField('date', locale, { x: 75, y: 85 }),
  ];
}

/** Blank text field near the center. */
export function emptyExtraField(locale: Locale = 'en'): ExtraField {
  return newExtraField('text', locale);
}

/**
 * Where a field added with a click (not dropped at a point) should land: the
 * kind's usual spot, moved up until it doesn't sit on top of another element.
 */
export function freeSpotFor(
  kind: FieldKind,
  taken: { x: number; y: number }[],
): { x: number; y: number } {
  const start =
    kind === 'signature' ? { x: 25, y: 85 } : kind === 'date' ? { x: 75, y: 85 } : { x: 50, y: 70 };
  let { x, y } = start;
  for (let i = 0; i < 8; i += 1) {
    const clash = taken.some((p) => Math.abs(p.x - x) < 12 && Math.abs(p.y - y) < 4);
    if (!clash) break;
    y -= 7;
  }
  return { x, y: Math.max(5, y) };
}

/**
 * Snaps a dragged point to nearby guides: the vertical center and the x / y
 * of the other elements. Returns the snapped point and which guides caught it.
 */
export function snapToGuides(
  point: { x: number; y: number },
  others: { x: number; y: number }[],
  threshold = 0.8,
): { x: number; y: number; guideX: number | null; guideY: number | null } {
  const nearest = (value: number, candidates: number[]): number | null => {
    let best: number | null = null;
    for (const c of candidates) {
      if (Math.abs(c - value) <= threshold && (best === null || Math.abs(c - value) < Math.abs(best - value))) {
        best = c;
      }
    }
    return best;
  };
  const guideX = nearest(point.x, [50, ...others.map((o) => o.x)]);
  const guideY = nearest(point.y, others.map((o) => o.y));
  return { x: guideX ?? point.x, y: guideY ?? point.y, guideX, guideY };
}
