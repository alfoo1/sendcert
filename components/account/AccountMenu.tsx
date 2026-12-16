'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { localizePath, tx, type Locale } from '@/lib/i18n';

/** Who is signed in, language and sign out, behind the account's initial. */
export default function AccountMenu({ locale, email, enPath }: { locale: Locale; email: string; enPath: string }) {
  const t = (en: string, es: string) => tx(locale, { en, es });
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const other: Locale = locale === 'en' ? 'es' : 'en';

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item = 'block w-full px-4 py-2 text-left text-gray-700 hover:bg-gray-50';
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={t('Your account', 'Tu cuenta')}
        title={email}
        className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-gray-50 text-sm font-semibold uppercase text-gray-700 hover:bg-gray-100"
      >
        {email.charAt(0) || '?'}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-64 rounded-xl border border-gray-200 bg-white py-1 text-sm shadow-lg">
          <p className="border-b border-gray-100 px-4 py-2.5 text-xs text-gray-500">
            {t('Signed in as', 'Sesión iniciada como')}
            <span className="mt-0.5 block truncate text-sm font-medium text-gray-900">{email}</span>
          </p>
          <Link href={localizePath('/dashboard', locale)} onClick={() => setOpen(false)} className={item}>
            {t('My dashboard', 'Mi panel')}
          </Link>
          <Link href={localizePath('/', locale)} className={item}>
            {t('SendCert home page', 'Página de inicio de SendCert')}
          </Link>
          <Link href={localizePath(enPath, other)} hrefLang={other} className={item}>
            {other === 'es' ? 'Ver en español' : 'View in English'}
          </Link>
          <form action={`/auth/signout?lang=${locale}`} method="post" className="border-t border-gray-100">
            <button type="submit" className={item}>
              {t('Sign out', 'Cerrar sesión')}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
