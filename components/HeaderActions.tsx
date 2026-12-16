'use client';

import Link from 'next/link';
import { useSignedIn } from '@/components/useSignedIn';
import { localizePath, tx, type Locale } from '@/lib/i18n';

const BUTTON = 'whitespace-nowrap rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700';
const LINK = 'whitespace-nowrap text-gray-600 hover:text-gray-900';

/**
 * The right end of the header on public pages. Visitors get "Sign in" and the
 * way into the editor; people with an account get their dashboard.
 */
export default function HeaderActions({
  locale,
  signInOnMobile = false,
}: {
  locale: Locale;
  /** Headers with other links have no room for "Sign in" on a phone. */
  signInOnMobile?: boolean;
}) {
  const t = (en: string, es: string) => tx(locale, { en, es });
  const signedIn = useSignedIn();

  if (signedIn) {
    return (
      <>
        <Link href={localizePath('/app', locale)} className={`${LINK} hidden sm:inline`}>
          {t('New certificate', 'Nuevo certificado')}
        </Link>
        <Link href={localizePath('/dashboard', locale)} className={BUTTON}>
          {t('My dashboard', 'Mi panel')}
        </Link>
      </>
    );
  }
  return (
    <>
      <Link href={localizePath('/login', locale)} className={`${LINK} ${signInOnMobile ? '' : 'hidden sm:inline'}`}>
        <span className="sm:hidden">{t('Sign in', 'Entrar')}</span>
        <span className="hidden sm:inline">{t('Sign in', 'Iniciar sesión')}</span>
      </Link>
      <Link href={localizePath('/app', locale)} className={BUTTON}>
        <span className="sm:hidden">{t('Start', 'Empezar')}</span>
        <span className="hidden sm:inline">{t('Create certificates', 'Crear certificados')}</span>
      </Link>
    </>
  );
}
