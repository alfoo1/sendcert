// Resend's HTTP API, used only for scheduled sends: SMTP can't schedule an
// email, and cancelling one needs an API key with full access. Immediate
// sends keep going through SMTP (lib/mail.ts).

const API = 'https://api.resend.com';

/**
 * Scheduling is on only when RESEND_API_KEY is set. It must be a key with
 * full access: the SMTP key ("sending access") can schedule but not cancel,
 * and a scheduled send nobody can cancel is not something to offer.
 */
export function isSchedulingConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

function apiKey(): string {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) throw new Error('Scheduled sends are not configured (RESEND_API_KEY).');
  return key;
}

export type ScheduledEmail = {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: { filename: string; content: Buffer }[];
  scheduledAt: Date;
};

export class ResendApiError extends Error {
  status: number;
  code: string | null;
  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One call with a short retry on rate limits and provider hiccups. */
async function call(method: 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
  let last: ResendApiError | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(600 * attempt);
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      last = new ResendApiError(0, 'network', err instanceof Error ? err.message : 'Network error');
      continue;
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) return json;
    last = new ResendApiError(
      res.status,
      typeof json.name === 'string' ? json.name : null,
      typeof json.message === 'string' ? json.message : `Email provider error (${res.status})`,
    );
    if (res.status !== 429 && res.status < 500) break;
  }
  throw last ?? new ResendApiError(0, null, 'Email provider error');
}

/** Hands one email to Resend to deliver at `scheduledAt`. Returns its id. */
export async function scheduleEmail(email: ScheduledEmail): Promise<string> {
  const json = await call('POST', '/emails', {
    from: email.from,
    to: [email.to],
    subject: email.subject,
    html: email.html,
    text: email.text,
    ...(email.replyTo ? { reply_to: email.replyTo } : {}),
    ...(email.headers ? { headers: email.headers } : {}),
    ...(email.attachments?.length
      ? {
          attachments: email.attachments.map((a) => ({
            filename: a.filename,
            content: a.content.toString('base64'),
          })),
        }
      : {}),
    scheduled_at: email.scheduledAt.toISOString(),
  });
  if (typeof json.id !== 'string' || !json.id) {
    throw new ResendApiError(0, null, 'The email provider did not return an id.');
  }
  return json.id;
}

/** Cancels a scheduled email. Throws if it already went out (or the key can't). */
export async function cancelScheduledEmail(id: string): Promise<void> {
  await call('POST', `/emails/${encodeURIComponent(id)}/cancel`);
}
