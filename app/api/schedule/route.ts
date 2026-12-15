import { NextResponse } from 'next/server';
import { getLoggedInUserId } from '@/lib/session';
import { isSchedulingConfigured } from '@/lib/resendApi';
import { isSupabaseServiceConfigured } from '@/lib/supabase';
import { SCHEDULE_MAX_DAYS, SCHEDULE_MIN_LEAD_MINUTES } from '@/lib/schedule';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Tells the wizard whether to offer "schedule for later" and to whom. */
export async function GET() {
  const enabled = isSchedulingConfigured() && isSupabaseServiceConfigured();
  return NextResponse.json(
    {
      enabled,
      loggedIn: enabled ? Boolean(await getLoggedInUserId()) : false,
      minLeadMinutes: SCHEDULE_MIN_LEAD_MINUTES,
      maxDays: SCHEDULE_MAX_DAYS,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
