import { localizePath, type Locale } from '@/lib/i18n';

// Dashboard paths, safe to import from browser components (lib/account.ts
// itself talks to the database and must stay on the server).

/** /dashboard in the right language. */
export function dashboardPath(locale: Locale): string {
  return localizePath('/dashboard', locale);
}

/** The page of one send. */
export function sendDetailPath(locale: Locale, batchId: string): string {
  return locale === 'es' ? `/es/panel/envios/${batchId}` : `/dashboard/sends/${batchId}`;
}
