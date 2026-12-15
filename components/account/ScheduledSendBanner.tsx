'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import LocalDateTime from '@/components/account/LocalDateTime';
import { localizePath, tx, type Locale } from '@/lib/i18n';
import { reportRequestFailure } from '@/lib/clientEvents';

/** Shown on a send that is scheduled and has not gone out yet. */
export default function ScheduledSendBanner({
  locale,
  batchId,
  scheduledFor,
  recipients,
}: {
  locale: Locale;
  batchId: string;
  scheduledFor: string;
  recipients: number;
}) {
  const t = (en: string, es: string) => tx(locale, { en, es });
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'confirm' | 'working'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function cancelAll() {
    setState('working');
    setError(null);
    try {
      const res = await fetch(`/api/batches/${batchId}/cancel`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = data.error ?? t('Could not cancel the send.', 'No se pudo cancelar el envío.');
        if (res.status >= 500) reportRequestFailure('/api/batches/cancel', res.status, message);
        setError(message);
        setState('idle');
        return;
      }
      if (data.failed > 0) {
        setError(
          t(
            `${data.cancelled} cancelled, but ${data.failed} could not be cancelled and will still go out.`,
            `Se cancelaron ${data.cancelled}, pero ${data.failed} no se pudieron cancelar y saldrán igual.`,
          ),
        );
        setState('idle');
        router.refresh();
        return;
      }
      router.push(localizePath('/dashboard', locale));
      router.refresh();
    } catch (err) {
      reportRequestFailure('/api/batches/cancel', null, err instanceof Error ? err.message : String(err));
      setError(t('Network error. Try again.', 'Error de conexión. Inténtalo de nuevo.'));
      setState('idle');
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          <span className="font-semibold">{t('Scheduled', 'Programado')}:</span>{' '}
          {t('goes out', 'sale el')} <LocalDateTime iso={scheduledFor} locale={locale} withZone />.{' '}
          <span className="text-gray-600">
            {t(
              'Nothing has been emailed yet. You can remove people below or cancel the whole send.',
              'Todavía no se envió ningún correo. Puedes quitar personas abajo o cancelar todo el envío.',
            )}
          </span>
        </p>
        {state === 'idle' && (
          <button
            type="button"
            onClick={() => setState('confirm')}
            className="shrink-0 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50"
          >
            {t('Cancel send', 'Cancelar envío')}
          </button>
        )}
        {state === 'confirm' && (
          <span className="flex shrink-0 items-center gap-3">
            <button type="button" onClick={cancelAll} className="font-semibold text-red-700 hover:underline">
              {recipients === 1
                ? t('Yes, cancel it', 'Sí, cancelarlo')
                : t(`Yes, cancel all ${recipients}`, `Sí, cancelar los ${recipients}`)}
            </button>
            <button type="button" onClick={() => setState('idle')} className="text-gray-600 hover:text-gray-900">
              {t('Keep it', 'Mantenerlo')}
            </button>
          </span>
        )}
        {state === 'working' && <span className="shrink-0 text-gray-600">{t('Cancelling…', 'Cancelando…')}</span>}
      </div>
      {error && <p className="mt-2 text-red-700">{error}</p>}
    </div>
  );
}
