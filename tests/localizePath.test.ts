import { describe, expect, it } from 'vitest';
import { localizePath } from '@/lib/i18n';

describe('localizePath', () => {
  it('maps translated pages and their sub-paths', () => {
    expect(localizePath('/dashboard', 'es')).toBe('/es/panel');
    expect(localizePath('/dashboard/123e4567', 'es')).toBe('/es/panel/123e4567');
    expect(localizePath('/for-organizations', 'es')).toBe('/es/para-organizaciones');
    expect(localizePath('/blog/some-post', 'es')).toBe('/es/blog/some-post');
    expect(localizePath('/', 'es')).toBe('/es');
    expect(localizePath('/dashboard', 'en')).toBe('/dashboard');
  });
});
