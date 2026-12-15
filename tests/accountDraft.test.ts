import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGE_CHARS,
  decideDraft,
  fromAccountDraft,
  parseDraftInput,
  sameDesign,
  toAccountParts,
  type AccountDraft,
} from '@/lib/accountDraft';
import type { DesignDraft } from '@/lib/draft';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const REV_A = '11111111-1111-4111-8111-111111111111';
const REV_B = '22222222-2222-4222-8222-222222222222';

const builtIn: DesignDraft = {
  savedAt: 1,
  templateDataUrl: null,
  templateId: 'elegant',
  renderedTemplateDataUrl: 'data:image/png;base64,CAPTURE',
  textConfig: { x: 50, y: 50, fontSize: 48, color: '#111827', fontFamily: 'helvetica' },
  content: { institutionName: 'Academia', logoDataUrl: PNG, logoX: 10 },
  extraFields: [{ id: 'a', value: 'Firma', x: 25, y: 85 }],
  emailConfig: { subject: 'Tu certificado', body: 'Hola {{name}}' },
};
const uploaded: DesignDraft = { ...builtIn, templateId: null, templateDataUrl: PNG, content: null };

function inAccount(draft: DesignDraft, revision = REV_A): AccountDraft {
  return { revision, savedAt: '2026-12-15T12:00:00Z', ...toAccountParts(draft) };
}
function edited(draft: DesignDraft): DesignDraft {
  return { ...draft, emailConfig: { subject: 'Otro asunto', body: 'Hola' } };
}

describe('toAccountParts / fromAccountDraft', () => {
  it('round-trips a built-in design, keeping its logo apart from the JSON', () => {
    const parts = toAccountParts(builtIn);
    expect(parts.image).toBe(PNG);
    expect(JSON.stringify(parts.design)).not.toContain('base64');
    expect(sameDesign(fromAccountDraft(parts), builtIn)).toBe(true);
    expect(fromAccountDraft(parts)).toMatchObject({ templateDataUrl: null, content: { logoDataUrl: PNG } });
  });

  it('round-trips an uploaded design', () => {
    const back = fromAccountDraft(toAccountParts(uploaded));
    expect(back).toMatchObject({ templateId: null, templateDataUrl: PNG, content: null });
    expect(sameDesign(back, uploaded)).toBe(true);
  });

  it('does not carry the captured render', () => {
    expect(fromAccountDraft(toAccountParts(builtIn)).renderedTemplateDataUrl).toBeNull();
  });
});

describe('sameDesign', () => {
  it('ignores key order (the database reorders keys), dates and captures', () => {
    const reordered = {
      ...builtIn,
      savedAt: 99,
      renderedTemplateDataUrl: null,
      emailConfig: { body: 'Hola {{name}}', subject: 'Tu certificado', replyTo: undefined },
    };
    expect(sameDesign(builtIn, reordered)).toBe(true);
  });

  it('sees changed texts, order of fields and images', () => {
    expect(sameDesign(builtIn, edited(builtIn))).toBe(false);
    expect(sameDesign(uploaded, { ...uploaded, templateDataUrl: `${PNG}=` })).toBe(false);
  });
});

describe('decideDraft', () => {
  const base = { baseRevision: null, clean: false, busy: false };

  it('uploads a design made before signing in', () => {
    expect(decideDraft({ ...base, onScreen: builtIn, account: null })).toBe('save');
  });

  it('does not bring back a design that was removed from another device', () => {
    expect(decideDraft({ ...base, onScreen: builtIn, account: null, baseRevision: REV_A, clean: true })).toBe('nothing');
    expect(decideDraft({ ...base, onScreen: null, account: null })).toBe('nothing');
  });

  it('opens the account design on a new device', () => {
    expect(decideDraft({ ...base, onScreen: null, account: inAccount(builtIn) })).toBe('open');
  });

  it('adopts an identical design', () => {
    expect(decideDraft({ ...base, onScreen: builtIn, account: inAccount(builtIn) })).toBe('adopt');
  });

  it('saves changes made on top of the account revision', () => {
    const account = inAccount(builtIn);
    expect(decideDraft({ ...base, onScreen: edited(builtIn), account, baseRevision: REV_A })).toBe('save');
  });

  it('moves to a newer account design when nothing changed here', () => {
    const account = inAccount(edited(builtIn), REV_B);
    const onScreen = builtIn;
    expect(decideDraft({ onScreen, account, baseRevision: REV_A, clean: true, busy: false })).toBe('open');
    // Not under someone who already loaded recipients.
    expect(decideDraft({ onScreen, account, baseRevision: REV_A, clean: true, busy: true })).toBe('ask');
  });

  it('asks when both changed, or when they are unrelated', () => {
    const account = inAccount(uploaded, REV_B);
    expect(decideDraft({ ...base, onScreen: edited(builtIn), account, baseRevision: REV_A })).toBe('ask');
    expect(decideDraft({ ...base, onScreen: builtIn, account })).toBe('ask');
  });
});

describe('parseDraftInput', () => {
  const valid = { locale: 'es', baseRevision: null, ...toAccountParts(uploaded) };

  it('accepts what the wizard sends', () => {
    expect(parseDraftInput(valid)).toMatchObject({ locale: 'es', image: PNG });
    expect(parseDraftInput({ ...valid, baseRevision: REV_A, image: undefined })).toMatchObject({ baseRevision: REV_A });
    expect(parseDraftInput({ ...valid, design: toAccountParts(builtIn).design, image: null })).toMatchObject({ image: null });
  });

  it('drops anything else, recipients included', () => {
    const parsed = parseDraftInput({
      ...valid,
      recipients: [{ name: 'Ana', email: 'ana@example.com' }],
      design: { ...valid.design, recipients: [{ name: 'Ana', email: 'ana@example.com' }] },
    });
    expect(JSON.stringify(parsed)).not.toContain('ana@example.com');
  });

  it('rejects malformed input', () => {
    expect(parseDraftInput(null)).toBe('invalid');
    expect(parseDraftInput({ ...valid, locale: 'fr' })).toBe('invalid');
    expect(parseDraftInput({ ...valid, baseRevision: 'x' })).toBe('invalid');
    expect(parseDraftInput({ ...valid, baseRevision: undefined })).toBe('invalid');
    expect(parseDraftInput({ ...valid, image: 'https://example.com/a.png' })).toBe('invalid');
    expect(parseDraftInput({ ...valid, image: 'data:text/html;base64,PGI+' })).toBe('invalid');
    // An uploaded design without its image.
    expect(parseDraftInput({ ...valid, image: null })).toBe('invalid');
    expect(parseDraftInput({ ...valid, design: { ...valid.design, extraFields: {} } })).toBe('invalid');
  });

  it('caps the size', () => {
    expect(parseDraftInput({ ...valid, image: `data:image/png;base64,${'A'.repeat(MAX_IMAGE_CHARS)}` })).toBe('too_large');
    expect(
      parseDraftInput({ ...valid, design: { ...valid.design, emailConfig: { body: 'x'.repeat(200_000) } } }),
    ).toBe('too_large');
  });
});
