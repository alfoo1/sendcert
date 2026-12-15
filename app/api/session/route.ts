import { NextResponse } from 'next/server';
import { getLoggedInUser } from '@/lib/session';
import { GUEST_LIMIT, USER_LIMIT } from '@/lib/quota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Who is using the wizard: a guest or a signed-in account, plus the monthly
 * limits of each so the page can state them without hardcoding numbers. The
 * wizard page is static, so it asks here after it loads. Only reports on the
 * caller's own session.
 */
export async function GET() {
  const user = await getLoggedInUser();
  return NextResponse.json(
    {
      loggedIn: Boolean(user),
      email: user?.email ?? null,
      guestLimit: GUEST_LIMIT,
      userLimit: USER_LIMIT,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
