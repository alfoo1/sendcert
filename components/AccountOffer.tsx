'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { trackEvent } from '@/components/Analytics';
import { localizePath, tx, type Locale } from '@/lib/i18n';

export type WizardSession = {
  loggedIn: boolean;
  email: string | null;
  guestLimit: number;
  userLimit: number;
};

const DISMISSED_KEY = 'sendcert.accountOffer.dismissedAt';
// "Not now" hides the offer on this browser for two weeks.
const DISMISS_MS = 14 * 24 * 60 * 60 * 1000;
const RECHECK_MS = 5000;

/**
 * Whether the person using the wizard is signed in. The wizard page is static,
 * so this asks /api/session after loading. Signing in happens in another tab
 * (so nothing typed here is lost): while the visitor is a guest, the answer is
 * refreshed every time this tab is looked at again.
 */
export function useWizardSession(): {
  session: WizardSession | null;
  /** True when the visitor signed in while this wizard was open. */
  signedInHere: boolean;
} {
  const [session, setSession] = useState<WizardSession | null>(null);
  const [signedInHere, setSignedInHere] = useState(false);
  const latest = useRef<WizardSession | null>(null);
  const lastCheck = useRef(0);

  const check = useCallback(async () => {
    lastCheck.current = Date.now();
    const info = await fetch('/api/session', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<WizardSession>) : null))
      .catch(() => null);
    if (!info) return;
    if (latest.current && !latest.current.loggedIn && info.loggedIn) {
      setSignedInHere(true);
      trackEvent('account_offer_signed_in');
    }
    latest.current = info;
    setSession(info);
  }, []);

  useEffect(() => {
    check();
    const recheck = () => {
      if (document.visibilityState !== 'visible') return;
      if (latest.current?.loggedIn) return;
      if (Date.now() - lastCheck.current < RECHECK_MS) return;
      check();
    };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    return () => {
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
    };
  }, [check]);

  return { session, signedInHere };
}

function readDismissed(): boolean {
  try {
    const at = Number(window.localStorage.getItem(DISMISSED_KEY) ?? 0);
    return at > 0 && Date.now() - at < DISMISS_MS;
  } catch {
    return false;
  }
}

/**
 * Invitation to create a free account, shown to guests once they have a
 * design under way. The link opens in a new tab so the wizard keeps its state
 * (the recipient list is never stored, so leaving the page would lose it).
 */
export default function AccountOffer({
  locale,
  session,
  signedInHere,
}: {
  locale: Locale;
  session: WizardSession | null;
  signedInHere: boolean;
}) {
  const t = (en: string, es: string) => tx(locale, { en, es });
  // Hidden until storage has been read, so it never flashes for someone who said "not now".
  const [dismissed, setDismissed] = useState(true);
  const [confirmationClosed, setConfirmationClosed] = useState(false);
  const shown = useRef(false);

  useEffect(() => {
    setDismissed(readDismissed());
  }, []);

  const offer = Boolean(session && !session.loggedIn && !dismissed);
  useEffect(() => {
    if (offer && !shown.current) {
      shown.current = true;
      trackEvent('account_offer_shown');
    }
  }, [offer]);

  if (!session) return null;

  if (session.loggedIn) {
    if (!signedInHere || confirmationClosed) return null;
    return (
      <div
        role="status"
        className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-2.5 text-sm text-green-900"
      >
        <span>
          {session.email
            ? t(`Signed in as ${session.email}.`, `Sesión iniciada como ${session.email}.`)
            : t('You are signed in.', 'Ya iniciaste sesión.')}{' '}
          {t(
            'This send will be saved to your dashboard.',
            'Este envío quedará guardado en tu panel.',
          )}
        </span>
        <button
          type="button"
          onClick={() => setConfirmationClosed(true)}
          className="font-medium underline hover:text-green-950"
        >
          {t('OK', 'Entendido')}
        </button>
      </div>
    );
  }

  if (dismissed) return null;

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    } catch {
      // Private mode: it simply comes back on the next visit.
    }
    setDismissed(true);
    trackEvent('account_offer_dismissed');
  }

  return (
    <div className="mb-4 rounded-lg border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-gray-700">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <p className="font-medium text-gray-900">
            {t(
              'Create a free account and keep your designs and sends',
              'Crea una cuenta gratis y conserva tus diseños y envíos',
            )}
          </p>
          <p className="mt-0.5">
            {t(
              `Right now your design is saved only in this browser. With an account you can continue it on any device, see the history of every send, resend or fix a certificate, and send up to ${session.userLimit} certificates a month (guests: ${session.guestLimit}).`,
              `Ahora tu diseño se guarda solo en este navegador. Con una cuenta puedes seguirlo desde cualquier dispositivo, ver el historial de cada envío, reenviar o corregir un certificado y enviar hasta ${session.userLimit} certificados por mes (sin cuenta: ${session.guestLimit}).`,
            )}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            {t(
              "Just your email, no password. It opens in a new tab, so you don't lose what you're doing here.",
              'Solo tu correo, sin contraseña. Se abre en otra pestaña, así no pierdes lo que estás haciendo aquí.',
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          <a
            href={localizePath('/login', locale)}
            target="_blank"
            rel="noopener"
            onClick={() => trackEvent('account_offer_clicked')}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            {t('Create a free account', 'Crear cuenta gratis')}
          </a>
          <button
            type="button"
            onClick={dismiss}
            className="text-sm text-gray-500 underline hover:text-gray-700"
          >
            {t('Not now', 'Ahora no')}
          </button>
        </div>
      </div>
    </div>
  );
}
