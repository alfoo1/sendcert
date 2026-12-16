import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextRequest } from 'next/server';

const logEvent = vi.hoisted(() => vi.fn());
vi.mock('@/lib/events', () => ({ logEvent }));
vi.mock('@/lib/session', () => ({ getLoggedInUserId: async () => null }));

import { POST } from '@/app/api/activity/route';
import {
  buildJourneys,
  cleanParams,
  deviceFrom,
  isAutomated,
  journeyFunnel,
  journeyOutcome,
  pageName,
  type ActivityRow,
} from '@/lib/activity';
import { ACTIVITY_ENDPOINT } from '@/lib/clientEvents';
import { hasSessionCookie } from '@/components/useSignedIn';
import { safeNextPath } from '@/lib/nextPath';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

function post(body: unknown, userAgent = CHROME) {
  return POST(
    new Request('http://localhost/api/activity', {
      method: 'POST',
      headers: { 'user-agent': userAgent },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }) as unknown as NextRequest,
  );
}

const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 20, minute)).toISOString();
const row = (minute: number, kind: string, detail: Record<string, unknown> = {}, user: string | null = null): ActivityRow => ({
  created_at: at(minute),
  kind,
  message: null,
  detail,
  user_id: user,
});

describe('/api/activity', () => {
  beforeEach(() => logEvent.mockClear());

  // Another feature once took over the address the browser reports to, and
  // every report was lost for weeks without anyone noticing.
  it('lives where the browser sends its reports', () => {
    expect(existsSync(fileURLToPath(new URL(`../app${ACTIVITY_ENDPOINT}/route.ts`, import.meta.url)))).toBe(true);
  });

  it('records steps and errors, and nothing else', async () => {
    expect((await post({ kind: 'step.wizard_step', detail: { step: 3 }, visit: 'abcdef12-3456' })).status).toBe(204);
    expect(logEvent).toHaveBeenCalledWith(
      'step.wizard_step',
      expect.objectContaining({ level: 'info', detail: { step: 3, device: 'Chrome on Windows', visit: 'abcdef12-3456' } }),
    );
    expect((await post({ kind: 'auth.link_requested' })).status).toBe(204);
    expect((await post({ kind: 'auth.signed_in' })).status).toBe(400);
    expect((await post({ kind: 'step.anything' })).status).toBe(400);
    expect((await post({ kind: 'constructor' })).status).toBe(400);
    expect((await post('null')).status).toBe(400);
    expect((await post('{')).status).toBe(400);
    expect((await post({ kind: 'client.error', message: 'x'.repeat(9000) })).status).toBe(413);
    expect(logEvent).toHaveBeenCalledTimes(2);
  });

  it('ignores the steps of crawlers', async () => {
    expect((await post({ kind: 'step.page', detail: { page: 'home' } }, 'Googlebot/2.1')).status).toBe(204);
    expect(logEvent).not.toHaveBeenCalled();
  });
});

describe('activity helpers', () => {
  it('names only the pages of the main flow', () => {
    expect(pageName('/')).toBe('home');
    expect(pageName('/es')).toBe('home');
    expect(pageName('/es/app')).toBe('wizard');
    expect(pageName('/es/panel')).toBe('panel');
    expect(pageName('/es/panel/envios/123')).toBe('send');
    expect(pageName('/verify/abc')).toBeNull();
    expect(pageName('/es/blog/x')).toBeNull();
  });

  it('keeps only short flat parameters', () => {
    expect(cleanParams({ step: 2, ok: true, reason: 'y'.repeat(100), nested: { a: 1 }, list: [1], 'bad key': 1, nan: NaN })).toEqual({
      step: 2,
      ok: true,
      reason: 'y'.repeat(60),
    });
    expect(cleanParams(null)).toEqual({});
  });

  it('reads the device and spots scripts', () => {
    expect(deviceFrom(CHROME)).toBe('Chrome on Windows');
    expect(deviceFrom('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18.0 Mobile/15E148 Safari/604.1')).toBe(
      'Safari on iPhone/iPad',
    );
    expect(isAutomated('curl/8.0')).toBe(true);
    expect(isAutomated(null)).toBe(true);
    expect(isAutomated(CHROME)).toBe(false);
  });
});

describe('buildJourneys', () => {
  it('joins the sign-in, which has no visit id, to the visit of that account', () => {
    const [journey, ...rest] = buildJourneys([
      row(30, 'step.page', { page: 'panel', visit: 'v1' }, 'u1'),
      row(21, 'auth.link_requested', { visit: 'v1' }),
      row(22, 'auth.signed_in', { device: 'Chrome on Windows' }, 'u1'),
      row(20, 'step.page', { page: 'login', visit: 'v1' }),
      row(29, 'auth.link_requested', { visit: 'v1' }),
    ]);
    expect(rest).toHaveLength(0);
    expect(journey.userId).toBe('u1');
    expect(journey.events.map((e) => e.text)).toEqual([
      'Sign-in page',
      'Asked for a sign-in link',
      'Opened the link and signed in (Chrome on Windows)',
      'Asked for a sign-in link',
      'Dashboard',
    ]);
    expect(journeyOutcome(journey)).toEqual({ text: 'Asked for the sign-in link 2 times', stuck: true });
  });

  it('tells how far each visit got', () => {
    const journeys = buildJourneys([
      row(1, 'step.wizard_step', { step: 1, visit: 'a' }),
      row(2, 'step.wizard_step', { step: 3, visit: 'a' }),
      row(1, 'step.wizard_step', { step: 5, visit: 'b' }),
      row(3, 'step.certificates_sent', { recipientCount: 12, visit: 'b' }),
      row(4, 'auth.link_requested', { visit: 'c' }),
      row(5, 'step.page', { page: 'home', visit: 'd' }),
    ]);
    const outcome = (key: string) => journeyOutcome(journeys.find((j) => j.key === key)!);
    expect(outcome('a')).toEqual({ text: 'Left at step 3: Recipients', stuck: true });
    expect(outcome('b')).toEqual({ text: 'Sent 12 certificates', stuck: false });
    expect(outcome('c')).toEqual({ text: 'Asked for a sign-in link, never came in', stuck: true });
    expect(outcome('d').stuck).toBe(false);
    expect(journeyFunnel(journeys).map((f) => f.visits)).toEqual([2, 2, 2, 1, 1, 1]);
  });
});

describe('navigation helpers', () => {
  it('recognizes a session cookie, not a pending sign-in', () => {
    expect(hasSessionCookie('a=1; sb-abc-auth-token=base64-xyz')).toBe(true);
    expect(hasSessionCookie('sb-abc-auth-token.0=base64-xyz; sb-abc-auth-token.1=q')).toBe(true);
    expect(hasSessionCookie('sb-abc-auth-token-code-verifier=base64-xyz')).toBe(false);
    expect(hasSessionCookie('sb-abc-auth-token=; a=1')).toBe(false);
    expect(hasSessionCookie('')).toBe(false);
  });

  it('only follows ?next= to this site', () => {
    expect(safeNextPath('/es/panel?x=1')).toBe('/es/panel?x=1');
    for (const bad of [null, '', 'panel', '//evil.com', '/\\evil.com', '/\t/evil.com', '/.//evil.com', 'https://evil.com']) {
      expect(safeNextPath(bad)).toBeNull();
    }
  });
});
