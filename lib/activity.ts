// The steps people take through SendCert, stored in app_events as "step.*" so
// the owner can see in /admin how far each visit got and where it stopped.
// Never names, emails, addresses or anything people write: only which step, a
// few counts, the device type, a random visit id and the account if signed in.

export const STEP_PREFIX = 'step.';

/** Steps accepted by /api/activity. Same names as the analytics events. */
export const STEPS = [
  'page',
  'login_error',
  'wizard_step',
  'template_selected',
  'template_upload_failed',
  'recipients_added',
  'design_reused',
  'assistant_draft_opened',
  'account_offer_shown',
  'account_offer_clicked',
  'account_offer_dismissed',
  'account_offer_signed_in',
  'test_email_sent',
  'certificates_sent',
] as const;
export type Step = (typeof STEPS)[number];

export function isStep(name: string): name is Step {
  return (STEPS as readonly string[]).includes(name);
}

/** The page names we record; null for every other page (blog, /verify, /admin...). */
export function pageName(pathname: string): string | null {
  const path = pathname.replace(/^\/es(?=\/|$)/, '') || '/';
  if (path === '/') return 'home';
  if (path === '/app') return 'wizard';
  if (path === '/login') return 'login';
  if (path === '/dashboard' || path === '/panel') return 'panel';
  if (path.startsWith('/dashboard/') || path.startsWith('/panel/')) return 'send';
  return null;
}

/** Keeps only short, flat values: counts, ids of our templates, reasons. */
export function cleanParams(params: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!params || typeof params !== 'object' || Array.isArray(params)) return out;
  for (const [key, value] of Object.entries(params).slice(0, 8)) {
    if (!/^[a-z][a-z0-9_]{0,30}$/i.test(key)) continue;
    if (typeof value === 'string') out[key] = value.slice(0, 60);
    else if (typeof value === 'boolean' || Number.isFinite(value)) out[key] = value as number | boolean;
  }
  return out;
}

export function isVisitId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{8,40}$/i.test(value);
}

/** Crawlers, uptime checks and scripts. */
export function isAutomated(userAgent: string | null | undefined): boolean {
  return !userAgent || /bot|crawl|spider|slurp|headless|lighthouse|monitor|curl|wget|python|^node/i.test(userAgent);
}

/** "Chrome on Windows". Enough to tell two devices apart, not to identify one. */
export function deviceFrom(userAgent: string | null | undefined): string {
  const ua = userAgent ?? '';
  const browser = /edg(e|a|ios)?\//i.test(ua)
    ? 'Edge'
    : /opr\/|opera/i.test(ua)
      ? 'Opera'
      : /firefox|fxios/i.test(ua)
        ? 'Firefox'
        : /chrome|crios/i.test(ua)
          ? 'Chrome'
          : /safari/i.test(ua)
            ? 'Safari'
            : 'Other browser';
  const os = /iphone|ipad/i.test(ua)
    ? 'iPhone/iPad'
    : /android/i.test(ua)
      ? 'Android'
      : /windows/i.test(ua)
        ? 'Windows'
        : /mac os/i.test(ua)
          ? 'Mac'
          : /linux|cros/i.test(ua)
            ? 'Linux'
            : 'unknown system';
  return `${browser} on ${os}`;
}

// ---------- Reading them back ----------

export type ActivityRow = {
  created_at: string;
  kind: string;
  message: string | null;
  detail: Record<string, unknown> | null;
  user_id: string | null;
};

export type Journey = {
  key: string;
  userId: string | null;
  device: string | null;
  startedAt: string;
  endedAt: string;
  events: { at: string; text: string; problem: boolean }[];
  /** Furthest wizard step reached, 0 if the wizard was never opened. */
  maxStep: number;
  linksRequested: number;
  signedIn: boolean;
  /** Certificates sent during the visit. */
  sent: number;
  problems: number;
};

export const WIZARD_STEPS = ['', 'Template', 'Design', 'Recipients', 'Email', 'Review and send'];
const PAGE_LABELS: Record<string, string> = {
  home: 'Home page',
  wizard: 'Opened the certificate editor',
  login: 'Sign-in page',
  panel: 'Dashboard',
  send: 'Details of a send',
};

function describe(row: ActivityRow): { text: string; problem: boolean } | null {
  const d = row.detail ?? {};
  const n = (value: unknown) => Number(value) || 0;
  const ok = (text: string) => ({ text, problem: false });
  const bad = (text: string) => ({ text, problem: true });
  switch (row.kind) {
    case 'step.page':
      return ok(PAGE_LABELS[String(d.page)] ?? String(d.page));
    case 'step.login_error':
      return bad(`Sign-in link didn't work (${String(d.reason ?? 'unknown')})`);
    case 'step.wizard_step':
      return ok(`Step ${n(d.step)}: ${WIZARD_STEPS[n(d.step)] ?? ''}`);
    case 'step.template_selected':
      return ok(d.source === 'upload' ? `Uploaded their own design (${String(d.format ?? 'image')})` : `Chose the template "${String(d.templateId ?? '')}"`);
    case 'step.template_upload_failed':
      return bad(`Their design was rejected (${String(d.reason ?? 'unknown')})`);
    case 'step.recipients_added':
      return ok(`Added ${n(d.count)} recipients (${String(d.method ?? '')})`);
    case 'step.design_reused':
      return ok('Reused the design of a previous send');
    case 'step.assistant_draft_opened':
      return ok('Opened a draft from their AI assistant');
    case 'step.account_offer_shown':
      return ok('Saw the free account offer');
    case 'step.account_offer_clicked':
      return ok('Clicked "Create a free account"');
    case 'step.account_offer_dismissed':
      return ok('Said "Not now" to the account offer');
    case 'step.account_offer_signed_in':
      return ok('Signed in while designing');
    case 'step.test_email_sent':
      return ok('Sent a test email');
    case 'step.certificates_sent':
      return ok(`Sent ${n(d.recipientCount)} certificates`);
    case 'auth.link_requested':
      return ok(d.resend ? 'Asked for the sign-in link again' : 'Asked for a sign-in link');
    case 'auth.link_request_failed':
      return bad(`Couldn't get a sign-in link: ${row.message ?? ''}`);
    case 'auth.signed_in':
      return ok(`Opened the link and signed in${d.device ? ` (${String(d.device)})` : ''}`);
    case 'send.limit_reached':
      return bad('Reached the monthly limit');
    default:
      if (row.kind.startsWith('client.') || row.kind.startsWith('send.')) {
        return bad(`Error: ${(row.message ?? row.kind).slice(0, 160)}`);
      }
      return null;
  }
}

// Server events (signing in, a failed send) know the account but not the
// visit: they join the account's visit closest in time.
const JOIN_MS = 30 * 60_000;

/** Groups raw events into visits, most recent first. */
export function buildJourneys(rows: ActivityRow[]): Journey[] {
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const groups = new Map<string, ActivityRow[]>();
  const loose: ActivityRow[] = [];
  for (const row of sorted) {
    const visit = row.detail?.visit;
    if (typeof visit === 'string') groups.set(visit, [...(groups.get(visit) ?? []), row]);
    else if (row.user_id) loose.push(row);
  }
  for (const row of loose) {
    const at = Date.parse(row.created_at);
    let best: { key: string; distance: number } | null = null;
    for (const [key, events] of Array.from(groups)) {
      for (const e of events) {
        if (e.user_id !== row.user_id) continue;
        const distance = Math.abs(Date.parse(e.created_at) - at);
        if (distance <= JOIN_MS && (!best || distance < best.distance)) best = { key, distance };
      }
    }
    const key = best?.key ?? `account-${row.user_id}-${row.created_at}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const journeys: Journey[] = [];
  for (const [key, unsorted] of Array.from(groups)) {
    const events = [...unsorted].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const described = events.flatMap((row) => {
      const d = describe(row);
      return d ? [{ at: row.created_at, ...d }] : [];
    });
    if (described.length === 0) continue;
    const of = (kind: string) => events.filter((e) => e.kind === kind);
    journeys.push({
      key,
      userId: events.find((e) => e.user_id)?.user_id ?? null,
      device: (events.find((e) => typeof e.detail?.device === 'string')?.detail?.device as string) ?? null,
      startedAt: events[0].created_at,
      endedAt: events[events.length - 1].created_at,
      events: described,
      maxStep: Math.max(0, ...of('step.wizard_step').map((e) => Number(e.detail?.step) || 0)),
      linksRequested: of('auth.link_requested').length,
      signedIn: events.some((e) => e.user_id),
      sent: of('step.certificates_sent').reduce((sum, e) => sum + (Number(e.detail?.recipientCount) || 0), 0),
      problems: described.filter((e) => e.problem).length,
    });
  }
  return journeys.sort((a, b) => b.endedAt.localeCompare(a.endedAt));
}

/** How the visit ended, in a few words. `stuck` marks the ones worth a look. */
export function journeyOutcome(j: Journey): { text: string; stuck: boolean } {
  if (j.sent > 0) return { text: `Sent ${j.sent} certificate${j.sent === 1 ? '' : 's'}`, stuck: false };
  if (j.linksRequested > 0 && !j.signedIn) return { text: 'Asked for a sign-in link, never came in', stuck: true };
  if (j.problems > 0) {
    const where = j.maxStep >= 2 ? `Left at step ${j.maxStep} (${WIZARD_STEPS[j.maxStep] ?? ''})` : 'Left';
    return { text: `${where} after a problem`, stuck: true };
  }
  if (j.linksRequested > 1) return { text: `Asked for the sign-in link ${j.linksRequested} times`, stuck: true };
  if (j.maxStep >= 2) return { text: `Left at step ${j.maxStep}: ${WIZARD_STEPS[j.maxStep] ?? ''}`, stuck: j.maxStep >= 3 };
  if (j.maxStep === 1) return { text: 'Looked at the templates and left', stuck: false };
  if (j.signedIn) return { text: 'Signed in, did not start a certificate', stuck: false };
  return { text: 'Only looked around', stuck: false };
}

/** Visits that reached each point, for the funnel in /admin and the daily email. */
export function journeyFunnel(journeys: Journey[]): { label: string; visits: number }[] {
  const at = (step: number) => journeys.filter((j) => j.maxStep >= step).length;
  return [
    { label: 'Opened the editor', visits: at(1) },
    { label: 'Chose a design', visits: at(2) },
    { label: 'Got to recipients', visits: at(3) },
    { label: 'Got to the email', visits: at(4) },
    { label: 'Got to review', visits: at(5) },
    { label: 'Sent', visits: journeys.filter((j) => j.sent > 0).length },
  ];
}
