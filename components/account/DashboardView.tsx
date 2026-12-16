import Link from 'next/link';
import { redirect } from 'next/navigation';
import AccountShell from '@/components/account/AccountShell';
import NextStep from '@/components/account/NextStep';
import { getAccountUser, getDraftSummary, getSends, sendDetailPath } from '@/lib/account';
import { LOCALE_TAG, localizePath, tx, type Locale } from '@/lib/i18n';
import { USER_LIMIT } from '@/lib/quota';
import { getLoggedInUser } from '@/lib/session';
import { isSupabaseServiceConfigured } from '@/lib/supabase';

function formatDate(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleDateString(LOCALE_TAG[locale], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires',
  });
}

/** First day of next month, when the monthly counter resets. */
function resetDate(locale: Locale): string {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toLocaleDateString(LOCALE_TAG[locale], { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

/** The signed-in dashboard (/dashboard and /es/panel). */
export default async function DashboardView({ locale }: { locale: Locale }) {
  const t = (en: string, es: string) => tx(locale, { en, es });
  const user = await getLoggedInUser();
  if (!user) redirect(`${localizePath('/login', locale)}?next=${encodeURIComponent(localizePath('/dashboard', locale))}`);
  if (!isSupabaseServiceConfigured()) {
    return (
      <AccountShell locale={locale} enPath="/dashboard" email={user.email ?? ''}>
        <p className="text-gray-600">{t('The dashboard is not available right now.', 'El panel no está disponible en este momento.')}</p>
      </AccountShell>
    );
  }

  const [account, sends, draft] = await Promise.all([
    getAccountUser(user.id, user.email),
    getSends(user.id),
    getDraftSummary(user.id),
  ]);
  // The editor keeps the last design after sending it; only offer newer ones.
  const pendingDraft =
    draft && (!sends[0] || Date.parse(draft.savedAt) > Date.parse(sends[0].createdAt)) ? draft : null;
  const pct = Math.min(100, Math.round((account.sendsThisMonth / USER_LIMIT) * 100));
  const appPath = localizePath('/app', locale);

  return (
    <AccountShell locale={locale} enPath="/dashboard" email={account.email}>
      <h1 className="text-3xl font-bold tracking-tight text-gray-900">{t('My dashboard', 'Mi panel')}</h1>

      <NextStep locale={locale} hasSends={sends.length > 0} accountDraft={pendingDraft} />

      {sends.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold text-gray-900">{t('Your sends', 'Tus envíos')}</h2>
          <div className="mt-3 overflow-x-auto rounded-xl border border-gray-200">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-gray-600">
                <tr>
                  <th className="px-4 py-2 font-medium">{t('Date', 'Fecha')}</th>
                  <th className="px-4 py-2 font-medium">{t('Certificate', 'Certificado')}</th>
                  <th className="px-4 py-2 text-right font-medium">{t('Recipients', 'Destinatarios')}</th>
                  <th className="px-4 py-2 font-medium">
                    <span className="sr-only">{t('Actions', 'Acciones')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {sends.map((send) => (
                  <tr key={send.batchId ?? `${send.createdAt}-${send.credential}`}>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-700">{formatDate(send.createdAt, locale)}</td>
                    <td className="px-4 py-3">
                      {send.batchId ? (
                        <Link href={sendDetailPath(locale, send.batchId)} className="font-medium text-gray-900 hover:text-brand-700">
                          {send.credential || '—'}
                        </Link>
                      ) : (
                        send.credential || '—'
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-medium">{send.recipients}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right text-xs">
                      {send.batchId && (
                        <span className="flex justify-end gap-3">
                          <Link href={sendDetailPath(locale, send.batchId)} className="font-medium text-brand-600 hover:underline">
                            {t('View', 'Ver')}
                          </Link>
                          <Link href={`${appPath}?batch=${send.batchId}`} className="text-gray-600 hover:text-gray-900 hover:underline">
                            {t('Reuse design', 'Reusar diseño')}
                          </Link>
                          <a href={`/api/batches/${send.batchId}/csv`} className="text-gray-600 hover:text-gray-900 hover:underline">
                            CSV
                          </a>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="mt-10 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-5 sm:col-span-2">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
            {t('Certificates sent this month', 'Certificados enviados este mes')}
          </p>
          <p className="mt-2 text-3xl font-semibold text-gray-900">
            {account.sendsThisMonth}
            <span className="text-lg font-normal text-gray-400"> / {USER_LIMIT}</span>
          </p>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-gray-100">
            <div className={`h-full ${pct >= 90 ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-gray-500">
            {t('Free plan.', 'Plan gratuito.')} {t(`Resets on ${resetDate(locale)}.`, `Se reinicia el ${resetDate(locale)}.`)}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
            {t('From your AI assistant', 'Desde tu asistente de IA')}
          </p>
          <p className="mt-2 text-sm text-gray-700">
            {t(
              'Connect SendCert to Claude, ChatGPT or Gemini and prepare certificates from a chat.',
              'Conecta SendCert a Claude, ChatGPT o Gemini y prepara certificados desde un chat.',
            )}
          </p>
          <Link href={localizePath('/ai-assistants', locale)} className="mt-2 inline-block text-sm font-medium text-brand-600 hover:underline">
            {t('How to connect →', 'Cómo conectarlo →')}
          </Link>
        </div>
      </section>
    </AccountShell>
  );
}
