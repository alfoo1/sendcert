import { STEP_PREFIX, isStep } from '@/lib/activity';

// Browser side of the event log: sends problems and steps to /api/activity
// (stored in app_events). Fire-and-forget: reporting must never affect what the
// user is doing. Never pass names, emails or other personal data.

export type ClientEventKind =
  | 'client.error'
  | 'client.request_failed'
  | 'auth.link_requested'
  | 'auth.link_request_failed';

export const ACTIVITY_ENDPOINT = '/api/activity';

const MAX_REPORTS_PER_PAGE = 10;
let sent = 0;
const seen = new Set<string>();

const MAX_STEPS_PER_PAGE = 100;
let steps = 0;
let lastStep = { key: '', at: 0 };

// A random id that ties together the steps of one visit, across tabs (the
// sign-in link opens in a new one). Renewed after 30 minutes without activity.
const VISIT_KEY = 'sendcert.visit';
const VISIT_IDLE_MS = 30 * 60_000;
let memoryVisit: string | null = null;

function newId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function visitId(): string {
  try {
    const stored = JSON.parse(window.localStorage.getItem(VISIT_KEY) ?? 'null') as { id?: string; at?: number } | null;
    const id = stored?.id && Date.now() - (stored.at ?? 0) < VISIT_IDLE_MS ? stored.id : newId();
    window.localStorage.setItem(VISIT_KEY, JSON.stringify({ id, at: Date.now() }));
    return id;
  } catch {
    // Blocked storage: one id per page load.
    return (memoryVisit ??= newId());
  }
}

/** The browser asks sites not to follow what people do: errors only. */
function optedOut(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1';
}

function post(body: Record<string, unknown>): void {
  const payload = JSON.stringify({ ...body, path: window.location.pathname });
  try {
    if (navigator.sendBeacon?.(ACTIVITY_ENDPOINT, new Blob([payload], { type: 'application/json' }))) return;
  } catch {
    // fall through to fetch
  }
  fetch(ACTIVITY_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => {});
}

export function reportEvent(kind: ClientEventKind, message?: string, detail?: Record<string, unknown>): void {
  if (typeof window === 'undefined' || sent >= MAX_REPORTS_PER_PAGE) return;
  // The same error in a loop counts once; asking for another link doesn't.
  const key = `${kind}|${message ?? ''}`;
  if (kind.startsWith('client.') && seen.has(key)) return;
  seen.add(key);
  sent += 1;
  post({ kind, message: message?.slice(0, 1000), detail, ...(optedOut() ? {} : { visit: visitId() }) });
}

/** Reports a failed request the user saw (status and the API's error text). */
export function reportRequestFailure(endpoint: string, status: number | null, message: string): void {
  reportEvent('client.request_failed', message, { endpoint, status });
}

/** Records a step of the visit (see lib/activity.ts). Other names are ignored. */
export function reportStep(name: string, params?: Record<string, unknown>): void {
  if (typeof window === 'undefined' || !isStep(name) || steps >= MAX_STEPS_PER_PAGE || optedOut()) return;
  // The same step twice in a row is a component mounting again, not the person.
  const key = JSON.stringify([name, params]);
  if (key === lastStep.key && Date.now() - lastStep.at < 1000) return;
  lastStep = { key, at: Date.now() };
  steps += 1;
  post({ kind: `${STEP_PREFIX}${name}`, detail: params, visit: visitId() });
}
