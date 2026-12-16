'use client';

import { useEffect, useState } from 'react';

// The session cookie Supabase sets on sign-in ("sb-<project>-auth-token", split
// in ".0", ".1"... when long). "-auth-token-code-verifier" is not a session: it
// only means a sign-in link was requested.
const SESSION_COOKIE = /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=[^;\s]/;

export function hasSessionCookie(cookies: string): boolean {
  return SESSION_COOKIE.test(cookies);
}

/**
 * Whether this browser looks signed in, to choose which links to show on
 * static pages without asking the server. Only a hint: the pages it leads to
 * check the session themselves.
 */
export function useSignedIn(): boolean {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    const check = () => setSignedIn(hasSessionCookie(document.cookie));
    check();
    // Signing in or out happens in another tab too.
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  return signedIn;
}
