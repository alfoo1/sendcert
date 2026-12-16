/**
 * A ?next= value as a path on this site, or null when it isn't one. Parsing
 * with URL catches the spellings browsers read as another host ("//evil.com",
 * "/\evil.com"), so sign-in can't become an open redirect.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith('/')) return null;
  try {
    const base = 'http://site.invalid';
    const url = new URL(raw, base);
    if (url.origin !== base || url.pathname.startsWith('//')) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}
