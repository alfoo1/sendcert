'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { loadDraft } from '@/lib/draft';
import { LOCALE_TAG, localizePath, tx, type Locale } from '@/lib/i18n';

const BUTTON =
  'inline-block whitespace-nowrap rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700';

/**
 * What to do next, at the top of the dashboard: continue the design in
 * progress or, for a new account, create the first certificate.
 */
export default function NextStep({
  locale,
  hasSends,
  accountDraft,
}: {
  locale: Locale;
  hasSends: boolean;
  /** The design saved in the account, when it is newer than the last send. */
  accountDraft: { locale: Locale; savedAt: string } | null;
}) {
  const t = (en: string, es: string) => tx(locale, { en, es });
  // Someone who designed as a guest and just signed in has it only in this
  // browser. Skipped once they have sent something: the browser also keeps
  // designs that were already sent.
  const [browserDraft, setBrowserDraft] = useState(false);
  useEffect(() => {
    if (accountDraft || hasSends) return;
    let cancelled = false;
    loadDraft(locale).then((draft) => {
      if (!cancelled && draft) setBrowserDraft(true);
    });
    return () => {
      cancelled = true;
    };
  }, [accountDraft, hasSends, locale]);

  if (accountDraft || browserDraft) {
    return (
      <section className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-200 bg-brand-50 p-5">
        <div>
          <h2 className="font-semibold text-gray-900">
            {t('You have a certificate in progress', 'Tienes un certificado a medio hacer')}
          </h2>
          <p className="mt-0.5 text-sm text-gray-600">
            {accountDraft
              ? t(
                  `Saved on ${new Date(accountDraft.savedAt).toLocaleDateString(LOCALE_TAG[locale], { month: 'long', day: 'numeric' })}. Pick up where you left off.`,
                  `Guardado el ${new Date(accountDraft.savedAt).toLocaleDateString(LOCALE_TAG[locale], { month: 'long', day: 'numeric' })}. Sigue donde lo dejaste.`,
                )
              : t('It is saved in this browser. Pick up where you left off.', 'Está guardado en este navegador. Sigue donde lo dejaste.')}
          </p>
        </div>
        <Link href={localizePath('/app', accountDraft?.locale ?? locale)} className={BUTTON}>
          {t('Continue →', 'Seguir →')}
        </Link>
      </section>
    );
  }

  if (hasSends) return null;

  const steps = [
    t('Choose a design or upload yours', 'Elige un diseño o sube el tuyo'),
    t('Add names and emails', 'Agrega nombres y correos'),
    t('Review and send', 'Revisa y envía'),
  ];
  return (
    <section className="mt-8 rounded-2xl border border-brand-200 bg-brand-50 p-6 sm:p-8">
      <h2 className="text-xl font-bold text-gray-900">
        {t('Create your first certificate', 'Crea tu primer certificado')}
      </h2>
      <ol className="mt-4 grid gap-3 text-sm text-gray-700 sm:grid-cols-3">
        {steps.map((step, i) => (
          <li key={step} className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-semibold text-brand-700">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <Link href={localizePath('/app', locale)} className={`mt-6 ${BUTTON}`}>
        {t('Start →', 'Empezar →')}
      </Link>
    </section>
  );
}
