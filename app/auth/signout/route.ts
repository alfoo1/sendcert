import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import {
  createServerSupabaseClient,
  isSupabaseConfigured,
} from '@/lib/supabase';

export const runtime = 'nodejs';

/**
 * Signs the current user out by clearing the Supabase session cookie, then
 * redirects to the landing in their language. Safe to call when not signed in
 * (no-op). 303 so the browser follows with a GET: the default 307 repeats the
 * POST against the landing, which answers 405.
 */
export async function POST(req: NextRequest) {
  const url = new URL(req.url);
  const spanish = url.searchParams.get('lang') === 'es';
  const home = () => NextResponse.redirect(new URL(spanish ? '/es' : '/', url), 303);
  if (!isSupabaseConfigured()) {
    return home();
  }
  const cookieStore = cookies();
  const supabase = createServerSupabaseClient({
    getAll: () => cookieStore.getAll(),
    setAll: (toSet) => {
      for (const c of toSet) {
        cookieStore.set({ name: c.name, value: c.value, ...c.options });
      }
    },
  });
  await supabase.auth.signOut();
  return home();
}
