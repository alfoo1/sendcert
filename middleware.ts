import { NextResponse, type NextRequest } from 'next/server';
import {
  createMiddlewareSupabaseClient,
  isSupabaseConfigured,
} from '@/lib/supabase';
import { safeNextPath } from '@/lib/nextPath';

// Routes that require an authenticated user. Anything else falls through.
const PROTECTED_PREFIXES = ['/dashboard', '/es/panel', '/admin'];
// Pointless once signed in: go straight to where signing in would have led.
const LOGIN_PATHS = ['/login', '/es/login'];

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Gates the dashboard and /admin behind a Supabase session, and skips the
 * sign-in page for people who already have one. Everything else (landing, /app,
 * /blog, /verify, /faq) is public.
 *
 * If Supabase isn't configured we let every request through — the dashboard
 * page itself will render an empty state explaining setup.
 */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isLogin = LOGIN_PATHS.includes(pathname);
  if (!isLogin && !isProtectedPath(pathname)) return NextResponse.next();
  if (!isSupabaseConfigured()) return NextResponse.next();

  const res = NextResponse.next();
  const supabase = createMiddlewareSupabaseClient(req, res);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isLogin) {
    if (!user) return res;
    const home = pathname.startsWith('/es/') ? '/es/panel' : '/dashboard';
    const target = NextResponse.redirect(new URL(safeNextPath(req.nextUrl.searchParams.get('next')) ?? home, req.url));
    // Keep the session cookies if they were just renewed.
    for (const cookie of res.cookies.getAll()) target.cookies.set(cookie);
    return target;
  }

  if (!user) {
    const loginUrl = new URL(pathname.startsWith('/es/') ? '/es/login' : '/login', req.url);
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  return res;
}

// Limit the matcher to the protected prefixes for performance — Next runs
// middleware on every request that matches, so excluding static assets and
// public pages keeps things snappy.
export const config = {
  matcher: ['/dashboard/:path*', '/es/panel/:path*', '/admin/:path*', '/login', '/es/login'],
};
