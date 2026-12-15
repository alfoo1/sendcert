'use client';

import { useEffect, useState } from 'react';
import { LOCALE_TAG, type Locale } from '@/lib/i18n';

/** Date and time in the visitor's own time zone ("Dec 18, 7:00 PM"). */
export function formatLocalDateTime(iso: string, locale: Locale, withZone = false): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleString(LOCALE_TAG[locale], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    ...(withZone ? { timeZoneName: 'short' } : {}),
  });
}

/**
 * Renders a time in the browser's time zone. The server can't know that
 * zone, so the text is filled in after mount.
 */
export default function LocalDateTime({ iso, locale, withZone }: { iso: string; locale: Locale; withZone?: boolean }) {
  const [text, setText] = useState('');
  useEffect(() => setText(formatLocalDateTime(iso, locale, withZone)), [iso, locale, withZone]);
  return <time dateTime={iso}>{text || '…'}</time>;
}
