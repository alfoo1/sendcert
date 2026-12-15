import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResendApiError, cancelScheduledEmail, isSchedulingConfigured, scheduleEmail } from '@/lib/resendApi';
import { buildMail } from '@/lib/mail';

type Call = { url: string; init: RequestInit };

function mockFetch(responses: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses[Math.min(i++, responses.length - 1)];
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  });
  return calls;
}

const email = {
  from: '"SendCert" <certificates@example.com>',
  to: 'ana@example.com',
  subject: 'Your certificate',
  html: '<p>Hi</p>',
  text: 'Hi',
  replyTo: 'organizer@example.com',
  attachments: [{ filename: 'certificate-Ana.pdf', content: Buffer.from('%PDF-test') }],
  scheduledAt: new Date('2026-12-18T22:00:00.000Z'),
};

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test_key');
  vi.useFakeTimers({ toFake: ['setTimeout'] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Runs a call to the end, fast-forwarding the pauses between retries. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  const guarded = promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );
  await vi.runAllTimersAsync();
  const result = await guarded;
  if (!result.ok) throw result.error;
  return result.value;
}

describe('isSchedulingConfigured', () => {
  it('is on only when the full-access key is set', () => {
    expect(isSchedulingConfigured()).toBe(true);
    vi.stubEnv('RESEND_API_KEY', '  ');
    expect(isSchedulingConfigured()).toBe(false);
  });
});

describe('scheduleEmail', () => {
  it('hands the email to the provider with the time and the PDF, and returns its id', async () => {
    const calls = mockFetch([{ status: 200, body: { id: 'email_123' } }]);
    const id = await settle(scheduleEmail(email));

    expect(id).toBe('email_123');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key');
    const sent = JSON.parse(calls[0].init.body as string);
    expect(sent).toMatchObject({
      from: email.from,
      to: ['ana@example.com'],
      subject: 'Your certificate',
      html: '<p>Hi</p>',
      text: 'Hi',
      reply_to: 'organizer@example.com',
      scheduled_at: '2026-12-18T22:00:00.000Z',
    });
    expect(sent.attachments).toEqual([
      { filename: 'certificate-Ana.pdf', content: Buffer.from('%PDF-test').toString('base64') },
    ]);
  });

  it('retries when the provider is rate limiting', async () => {
    const calls = mockFetch([
      { status: 429, body: { name: 'rate_limit_exceeded', message: 'Too many requests' } },
      { status: 200, body: { id: 'email_456' } },
    ]);
    expect(await settle(scheduleEmail(email))).toBe('email_456');
    expect(calls).toHaveLength(2);
  });

  it('does not retry a rejection, and reports why', async () => {
    const calls = mockFetch([{ status: 422, body: { name: 'validation_error', message: 'Invalid `to` field' } }]);
    const error = await settle(scheduleEmail(email)).catch((e) => e);
    expect(error).toBeInstanceOf(ResendApiError);
    expect(error.status).toBe(422);
    expect(error.code).toBe('validation_error');
    expect(calls).toHaveLength(1);
  });

  it('fails if the provider answers without an id (the email could not be cancelled later)', async () => {
    mockFetch([{ status: 200, body: {} }]);
    await expect(settle(scheduleEmail(email))).rejects.toBeInstanceOf(ResendApiError);
  });
});

describe('cancelScheduledEmail', () => {
  it('cancels that email at the provider', async () => {
    const calls = mockFetch([{ status: 200, body: { object: 'email', id: 'email_123' } }]);
    await settle(cancelScheduledEmail('email_123'));
    expect(calls[0].url).toBe('https://api.resend.com/emails/email_123/cancel');
    expect(calls[0].init.method).toBe('POST');
  });

  it('throws when the key is only allowed to send', async () => {
    mockFetch([{ status: 401, body: { name: 'restricted_api_key', message: 'This API key is restricted to only send emails' } }]);
    const error = await settle(cancelScheduledEmail('email_123')).catch((e) => e);
    expect(error).toBeInstanceOf(ResendApiError);
    expect(error.code).toBe('restricted_api_key');
  });
});

describe('buildMail', () => {
  const cfg = { host: 'h', port: 587, user: 'u', pass: 'p', fromName: 'SendCert', fromEmail: 'certificates@example.com', replyTo: 'fallback@example.com' };

  it('renders the same certificate email for both send paths', () => {
    const built = buildMail(cfg, {
      to: 'ana@example.com',
      subject: 'Your certificate',
      body: 'Hi Ana',
      attachments: [{ filename: 'certificate-Ana.pdf', content: Buffer.from('pdf') }],
      verifyUrl: 'https://www.sendcert.org/verify/CERT-2026-AAAA-BBBB',
      verifyId: 'CERT-2026-AAAA-BBBB',
      linkedInUrl: 'https://www.sendcert.org/verify/CERT-2026-AAAA-BBBB/linkedin?type=add&from=email',
    });
    expect(built.from).toBe('"SendCert" <certificates@example.com>');
    expect(built.replyTo).toBe('fallback@example.com');
    expect(built.html).toContain('CERT-2026-AAAA-BBBB');
    expect(built.html).toContain('Add to LinkedIn');
    expect(built.text).toContain('https://www.sendcert.org/verify/CERT-2026-AAAA-BBBB');
    expect(built.attachments?.[0].filename).toBe('certificate-Ana.pdf');
  });

  it("prefers the sender's own reply address", () => {
    const built = buildMail(cfg, { to: 'a@example.com', subject: 's', body: 'b', replyTo: 'organizer@example.com' });
    expect(built.replyTo).toBe('organizer@example.com');
  });
});
