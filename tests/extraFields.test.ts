import { describe, expect, it } from 'vitest';
import {
  defaultExtraFields,
  fieldKind,
  freeSpotFor,
  newExtraField,
  snapToGuides,
} from '@/lib/extraFields';

describe('newExtraField', () => {
  it('starts a signature empty, in the handwriting face', () => {
    const f = newExtraField('signature', 'es', { x: 30, y: 80 });
    expect(f).toMatchObject({ kind: 'signature', label: 'Firma', value: '', fontFamily: 'signature', x: 30, y: 80 });
  });

  it('prefills a date with today in the page language', () => {
    const f = newExtraField('date', 'en');
    expect(f.kind).toBe('date');
    expect(f.value).toMatch(String(new Date().getFullYear()));
    expect(f.fontFamily).toBe('helvetica');
  });

  it('gives every field its own id', () => {
    expect(newExtraField('text').id).not.toBe(newExtraField('text').id);
  });
});

describe('defaultExtraFields', () => {
  it('seeds a signature on the left line and a date on the right one', () => {
    const [signature, date] = defaultExtraFields('en');
    expect(signature).toMatchObject({ kind: 'signature', x: 25, y: 85 });
    expect(date).toMatchObject({ kind: 'date', x: 75, y: 85 });
  });
});

describe('fieldKind', () => {
  it('reads the stored kind', () => {
    expect(fieldKind({ kind: 'date', fontFamily: 'helvetica' })).toBe('date');
  });

  it('infers it for designs saved before kinds existed', () => {
    expect(fieldKind({ fontFamily: 'signature' })).toBe('signature');
    expect(fieldKind({ fontFamily: 'times' })).toBe('text');
  });
});

describe('freeSpotFor', () => {
  it('uses the usual spot when it is free', () => {
    expect(freeSpotFor('signature', [{ x: 50, y: 50 }])).toEqual({ x: 25, y: 85 });
    expect(freeSpotFor('date', [])).toEqual({ x: 75, y: 85 });
  });

  it('moves up when another element already sits there', () => {
    expect(freeSpotFor('signature', [{ x: 25, y: 85 }])).toEqual({ x: 25, y: 78 });
    expect(freeSpotFor('signature', [{ x: 25, y: 85 }, { x: 25, y: 78 }])).toEqual({ x: 25, y: 71 });
  });

  it('never leaves the certificate', () => {
    const column = Array.from({ length: 20 }, (_, i) => ({ x: 50, y: 70 - i * 7 }));
    expect(freeSpotFor('text', column).y).toBeGreaterThanOrEqual(5);
  });
});

describe('snapToGuides', () => {
  it('snaps to the vertical center', () => {
    expect(snapToGuides({ x: 50.5, y: 30 }, [])).toEqual({ x: 50, y: 30, guideX: 50, guideY: null });
  });

  it('lines up with another element', () => {
    const snapped = snapToGuides({ x: 74.6, y: 84.5 }, [{ x: 25, y: 85 }]);
    expect(snapped).toEqual({ x: 74.6, y: 85, guideX: null, guideY: 85 });
  });

  it('picks the closest guide when two are in reach', () => {
    expect(snapToGuides({ x: 50.6, y: 10 }, [{ x: 51, y: 90 }]).x).toBe(51);
  });

  it('leaves the point alone when nothing is near', () => {
    expect(snapToGuides({ x: 40, y: 40 }, [{ x: 25, y: 85 }])).toEqual({ x: 40, y: 40, guideX: null, guideY: null });
  });
});
