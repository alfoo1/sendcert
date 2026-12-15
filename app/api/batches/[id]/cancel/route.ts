import { NextResponse, type NextRequest } from 'next/server';
import { createServiceSupabaseClient, isSupabaseServiceConfigured } from '@/lib/supabase';
import { getLoggedInUser } from '@/lib/session';
import { consumeUserQuota } from '@/lib/quota';
import { logEvent } from '@/lib/events';
import { cancelScheduledEmail, isSchedulingConfigured } from '@/lib/resendApi';
import { isPendingSchedule } from '@/lib/schedule';
import { isLocale, tx, type Locale } from '@/lib/i18n';

export const runtime = 'nodejs';
export const maxDuration = 300;

type Body = { verifyId?: unknown };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Cancels a scheduled send before it goes out: the whole send, or one
 * recipient when `verifyId` is given (someone who did not attend, a typo).
 * Each email is cancelled at the provider first; only then its certificate
 * record is deleted and its place in the monthly allowance returned.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const user = await getLoggedInUser();
  if (!user) return NextResponse.json({ error: 'Sign in to manage your sends.' }, { status: 401 });
  if (!isSupabaseServiceConfigured() || !isSchedulingConfigured()) {
    return NextResponse.json({ error: 'Not available.' }, { status: 503 });
  }
  const batchId = params.id;
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) return NextResponse.json({ error: 'Send not found.' }, { status: 404 });

  const body = (await req.json().catch(() => ({}))) as Body;
  const onlyVerifyId = typeof body.verifyId === 'string' && body.verifyId ? body.verifyId : null;

  const supabase = createServiceSupabaseClient();
  const { data: batch } = await supabase
    .from('certificate_batches')
    .select('id, locale, scheduled_for')
    .eq('id', batchId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!batch) return NextResponse.json({ error: 'Send not found.' }, { status: 404 });
  const locale: Locale = isLocale(batch.locale) ? batch.locale : 'en';
  const t = (en: string, es: string) => tx(locale, { en, es });

  if (!isPendingSchedule(batch.scheduled_for as string | null)) {
    return NextResponse.json(
      { error: t('This send already went out, so it can no longer be cancelled.', 'Este envío ya salió, así que no se puede cancelar.') },
      { status: 409 },
    );
  }

  let query = supabase
    .from('certificates_issued')
    .select('verify_id, provider_email_id')
    .eq('batch_id', batchId)
    .eq('user_id', user.id)
    .limit(5000);
  if (onlyVerifyId) query = query.eq('verify_id', onlyVerifyId);
  const { data: rows } = await query;
  if (!rows || rows.length === 0) {
    return NextResponse.json({ error: t('Nothing to cancel.', 'No hay nada para cancelar.') }, { status: 404 });
  }

  // A few at a time, with a pause, to stay under the provider's rate limit.
  const cancelled: string[] = [];
  let failed = 0;
  const reasons = new Set<string>();
  for (let i = 0; i < rows.length; i += 5) {
    if (i > 0) await sleep(600);
    await Promise.all(
      rows.slice(i, i + 5).map(async (row) => {
        const providerId = row.provider_email_id as string | null;
        if (!providerId) {
          failed += 1;
          reasons.add('missing provider id');
          return;
        }
        try {
          await cancelScheduledEmail(providerId);
          cancelled.push(row.verify_id as string);
        } catch (err) {
          failed += 1;
          reasons.add(err instanceof Error ? err.message : 'Unknown error');
        }
      }),
    );
  }

  for (let i = 0; i < cancelled.length; i += 100) {
    const { error } = await supabase
      .from('certificates_issued')
      .delete()
      .in('verify_id', cancelled.slice(i, i + 100))
      .eq('user_id', user.id);
    if (error) console.error('Deleting cancelled certificates failed:', error);
  }

  if (cancelled.length > 0) {
    await consumeUserQuota(user.id, -cancelled.length);
    // Keep the usage log honest: these were never delivered.
    const { data: log } = await supabase
      .from('send_log')
      .select('id, sent')
      .eq('batch_id', batchId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (log) {
      await supabase
        .from('send_log')
        .update({ sent: Math.max(0, ((log.sent as number) ?? 0) - cancelled.length) })
        .eq('id', log.id);
    }
  }

  const { count } = await supabase
    .from('certificates_issued')
    .select('verify_id', { count: 'exact', head: true })
    .eq('batch_id', batchId);
  const remaining = count ?? 0;
  // Nothing left to deliver: drop the stored design too.
  if (remaining === 0 && failed === 0) {
    await supabase.from('certificate_batches').delete().eq('id', batchId).eq('user_id', user.id);
  }

  if (failed > 0) {
    await logEvent('send.schedule_cancel_failed', {
      level: cancelled.length === 0 ? 'error' : 'warn',
      message: `${failed} of ${rows.length} scheduled emails could not be cancelled: ${Array.from(reasons).slice(0, 3).join(' | ')}`,
      path: '/api/batches/[id]/cancel',
      detail: { cancelled: cancelled.length, failed },
      userId: user.id,
    });
  } else {
    await logEvent('send.schedule_cancelled', {
      level: 'info',
      message: `Scheduled send cancelled (${cancelled.length} certificates)`,
      path: '/api/batches/[id]/cancel',
      detail: { cancelled: cancelled.length, single: Boolean(onlyVerifyId) },
      userId: user.id,
    });
  }

  if (cancelled.length === 0) {
    return NextResponse.json(
      {
        error: t(
          'We could not cancel it. It may have just gone out; check again in a minute.',
          'No pudimos cancelarlo. Puede que acabe de salir; vuelve a revisar en un minuto.',
        ),
      },
      { status: 502 },
    );
  }
  return NextResponse.json({ ok: true, cancelled: cancelled.length, failed, remaining });
}
