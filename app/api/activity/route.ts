import { NextResponse, type NextRequest } from 'next/server';
import { STEP_PREFIX, cleanParams, deviceFrom, isAutomated, isStep, isVisitId } from '@/lib/activity';
import { logEvent, type EventLevel } from '@/lib/events';
import { getClientIp } from '@/lib/rateLimit';
import { getLoggedInUserId } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// What the browser reports (lib/clientEvents.ts): JavaScript errors, failed
// requests the user saw, sign-in steps that only happen in the browser, and
// the steps of lib/activity.ts. Nothing else is accepted.
const ALLOWED: Record<string, EventLevel> = {
  'client.error': 'error',
  'client.request_failed': 'error',
  'auth.link_requested': 'info',
  'auth.link_request_failed': 'error',
};

// Best-effort flood guard per server instance.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 120;
const hits = new Map<string, { start: number; n: number }>();

function allow(ip: string): boolean {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) {
    if (hits.size > 5000) hits.clear();
    hits.set(ip, { start: now, n: 1 });
    return true;
  }
  entry.n += 1;
  return entry.n <= MAX_PER_WINDOW;
}

export async function POST(req: NextRequest) {
  if (!allow(getClientIp(req))) return new NextResponse(null, { status: 429 });
  let body: { kind?: unknown; message?: unknown; path?: unknown; detail?: unknown; visit?: unknown };
  try {
    const text = await req.text();
    if (text.length > 8000) return new NextResponse(null, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (!body || typeof body !== 'object') return new NextResponse(null, { status: 400 });
  const kind = typeof body.kind === 'string' ? body.kind : '';
  const step = kind.startsWith(STEP_PREFIX) && isStep(kind.slice(STEP_PREFIX.length));
  const level = step ? 'info' : Object.hasOwn(ALLOWED, kind) ? ALLOWED[kind] : undefined;
  if (!level) return new NextResponse(null, { status: 400 });

  const userAgent = req.headers.get('user-agent');
  if (step && isAutomated(userAgent)) return new NextResponse(null, { status: 204 });

  const detail =
    body.detail && typeof body.detail === 'object' && !Array.isArray(body.detail)
      ? (body.detail as Record<string, unknown>)
      : {};
  await logEvent(kind, {
    level,
    message: !step && typeof body.message === 'string' ? body.message : undefined,
    path: typeof body.path === 'string' ? body.path : undefined,
    detail: {
      ...(step ? cleanParams(detail) : detail),
      device: deviceFrom(userAgent),
      ...(isVisitId(body.visit) ? { visit: body.visit } : {}),
      ...(level === 'error' ? { userAgent: userAgent?.slice(0, 200) } : {}),
    },
    userId: await getLoggedInUserId(),
  });
  return new NextResponse(null, { status: 204 });
}
