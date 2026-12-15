import { describe, expect, it } from 'vitest';
import {
  SCHEDULE_MAX_DAYS,
  SCHEDULE_MIN_LEAD_MINUTES,
  dateInTimeZone,
  isPendingSchedule,
  parseScheduledAt,
  safeTimeZone,
} from '@/lib/schedule';

const now = new Date('2026-12-14T12:00:00Z');
const inMinutes = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();

describe('parseScheduledAt', () => {
  it('accepts an instant inside the window', () => {
    const result = parseScheduledAt('2026-12-18T22:00:00.000Z', now);
    expect(result).toEqual({ ok: true, at: new Date('2026-12-18T22:00:00.000Z') });
  });

  it('accepts an offset instead of Z', () => {
    const result = parseScheduledAt('2026-12-18T19:00:00-03:00', now);
    expect(result.ok && result.at.toISOString()).toBe('2026-12-18T22:00:00.000Z');
  });

  it('rejects a time with no zone, so the server never guesses one', () => {
    expect(parseScheduledAt('2026-12-18T19:00', now)).toEqual({ ok: false, error: 'invalid' });
  });

  it('rejects anything that is not a date', () => {
    for (const raw of ['tomorrow at 9am', '', 'in 1 hour', '2026-13-40T99:00:00Z', 42, null, undefined, {}]) {
      expect(parseScheduledAt(raw, now)).toEqual({ ok: false, error: 'invalid' });
    }
  });

  it('rejects a time in the past or too close to now', () => {
    expect(parseScheduledAt(inMinutes(-5), now)).toEqual({ ok: false, error: 'too_soon' });
    expect(parseScheduledAt(inMinutes(SCHEDULE_MIN_LEAD_MINUTES - 1), now)).toEqual({ ok: false, error: 'too_soon' });
    expect(parseScheduledAt(inMinutes(SCHEDULE_MIN_LEAD_MINUTES), now).ok).toBe(true);
  });

  it('rejects a time beyond what the email provider will hold', () => {
    expect(parseScheduledAt(inMinutes(SCHEDULE_MAX_DAYS * 24 * 60 + 1), now)).toEqual({ ok: false, error: 'too_far' });
    expect(parseScheduledAt(inMinutes(SCHEDULE_MAX_DAYS * 24 * 60), now).ok).toBe(true);
    // The provider's own limit is 30 days; ours must stay under it.
    expect(SCHEDULE_MAX_DAYS).toBeLessThan(30);
  });
});

describe('safeTimeZone', () => {
  it('keeps real zone names and drops the rest', () => {
    expect(safeTimeZone('America/Argentina/Buenos_Aires')).toBe('America/Argentina/Buenos_Aires');
    expect(safeTimeZone('Africa/Kigali')).toBe('Africa/Kigali');
    expect(safeTimeZone('Not/AZone')).toBeNull();
    expect(safeTimeZone('')).toBeNull();
    expect(safeTimeZone(undefined)).toBeNull();
    expect(safeTimeZone('x'.repeat(100))).toBeNull();
  });
});

describe('dateInTimeZone', () => {
  it("dates the certificate by the sender's day, not UTC's", () => {
    // 21:30 on 18 December in Buenos Aires is already the 19th in UTC.
    const at = new Date('2026-12-19T00:30:00Z');
    expect(dateInTimeZone(at, 'America/Argentina/Buenos_Aires')).toBe('2026-12-18');
    expect(dateInTimeZone(at, 'Africa/Kigali')).toBe('2026-12-19');
    expect(dateInTimeZone(at, null)).toBe('2026-12-19');
  });
});

describe('isPendingSchedule', () => {
  it('is true only while the time is still ahead', () => {
    expect(isPendingSchedule(inMinutes(30), now)).toBe(true);
    expect(isPendingSchedule(inMinutes(-1), now)).toBe(false);
    expect(isPendingSchedule(null, now)).toBe(false);
    expect(isPendingSchedule(undefined, now)).toBe(false);
    expect(isPendingSchedule('not a date', now)).toBe(false);
  });
});
