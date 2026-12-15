// Scheduled sends: the certificates are prepared right away and handed to the
// email provider, which holds each email until the chosen time. Nothing runs
// on our side at delivery time, so there is no cron to miss.

/** Earliest a send can be scheduled: leaves time to prepare a full batch. */
export const SCHEDULE_MIN_LEAD_MINUTES = 10;
/** The email provider holds scheduled emails for up to 30 days; stay under it. */
export const SCHEDULE_MAX_DAYS = 29;

export type ScheduleError = 'invalid' | 'too_soon' | 'too_far';

/** Validates the time a sender picked. `raw` is an ISO 8601 instant. */
export function parseScheduledAt(
  raw: unknown,
  now: Date = new Date(),
): { ok: true; at: Date } | { ok: false; error: ScheduleError } {
  if (typeof raw !== 'string' || raw.length > 40) return { ok: false, error: 'invalid' };
  // Require a full instant with a zone, so the server never guesses one.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(raw)) {
    return { ok: false, error: 'invalid' };
  }
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return { ok: false, error: 'invalid' };
  const lead = at.getTime() - now.getTime();
  if (lead < SCHEDULE_MIN_LEAD_MINUTES * 60_000) return { ok: false, error: 'too_soon' };
  if (lead > SCHEDULE_MAX_DAYS * 86_400_000) return { ok: false, error: 'too_far' };
  return { ok: true, at };
}

/** A valid IANA time zone name, or null. */
export function safeTimeZone(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw });
    return raw;
  } catch {
    return null;
  }
}

/** Calendar date (YYYY-MM-DD) of an instant in a time zone (UTC by default). */
export function dateInTimeZone(at: Date, timeZone: string | null): string {
  if (!timeZone) return at.toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** True while a scheduled send has not gone out yet. */
export function isPendingSchedule(scheduledFor: string | null | undefined, now: Date = new Date()): boolean {
  if (!scheduledFor) return false;
  const at = new Date(scheduledFor);
  return !Number.isNaN(at.getTime()) && at.getTime() > now.getTime();
}
