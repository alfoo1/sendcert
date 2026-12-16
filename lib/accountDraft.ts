import type { DesignDraft } from '@/lib/draft';
import type { Locale } from '@/lib/i18n';

// The design in progress, saved to a signed-in user's account. Shared by the
// wizard and /api/account/draft; nothing here touches the network or storage.
//
// Which copy wins when the browser and the account both have one: what is on
// screen stays, unless it has no changes of its own since it was last synced.
// When both changed, the user decides. Clocks are never compared, and neither
// copy is overwritten without asking.

export type AccountDesign = {
  templateId: string | null;
  textConfig: unknown;
  content: unknown;
  extraFields: unknown;
  emailConfig: unknown;
};

export type AccountDraft = {
  /** Changes on every save; see `baseRevision` in DraftInput. */
  revision: string;
  savedAt: string;
  design: AccountDesign;
  /** The uploaded design, or the logo on a built-in one. Never both exist. */
  image: string | null;
};

export type DraftInput = {
  locale: Locale;
  /** The revision this browser started from; null when it has seen none. */
  baseRevision: string | null;
  design: AccountDesign;
  /** undefined: same image as in `baseRevision`. */
  image?: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Splits a browser draft into what the account stores. */
export function toAccountParts(draft: DesignDraft): { design: AccountDesign; image: string | null } {
  const { templateId, textConfig, extraFields, emailConfig } = draft;
  let { content } = draft;
  let image = draft.templateDataUrl;
  if (!image && isRecord(content) && typeof content.logoDataUrl === 'string') {
    image = content.logoDataUrl;
    content = { ...content, logoDataUrl: null };
  }
  return { design: { templateId, textConfig, content, extraFields, emailConfig }, image: image || null };
}

/** The inverse of toAccountParts. The captured render is redone on the way to step 3. */
export function fromAccountDraft({ design, image }: Pick<AccountDraft, 'design' | 'image'>): DesignDraft {
  const builtIn = Boolean(design.templateId);
  return {
    savedAt: 0,
    templateId: design.templateId,
    templateDataUrl: builtIn ? null : image,
    renderedTemplateDataUrl: null,
    textConfig: design.textConfig,
    content:
      builtIn && image && isRecord(design.content)
        ? { ...design.content, logoDataUrl: image }
        : design.content,
    extraFields: design.extraFields,
    emailConfig: design.emailConfig,
  };
}

// The database returns JSON keys in its own order, so compare with sorted keys.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, canonical(value[key])]),
  );
}

export function sameDesign(a: DesignDraft, b: DesignDraft): boolean {
  if (a === b) return true;
  const [one, two] = [toAccountParts(a), toAccountParts(b)];
  return (
    one.image === two.image &&
    JSON.stringify(canonical(one.design)) === JSON.stringify(canonical(two.design))
  );
}

/**
 * - `nothing`: leave both as they are.
 * - `save`: the design on screen goes to the account.
 * - `adopt`: both are already the same.
 * - `open`: show the account's design.
 * - `ask`: both changed; the user picks.
 */
export type DraftDecision = 'nothing' | 'save' | 'adopt' | 'open' | 'ask';

export function decideDraft({
  onScreen,
  account,
  baseRevision,
  clean,
  busy,
}: {
  onScreen: DesignDraft | null;
  account: AccountDraft | null;
  /** The account revision the design on screen comes from, if any. */
  baseRevision: string | null;
  /** The design on screen has no changes since it was last synced. */
  clean: boolean;
  /** Past the design step or with recipients loaded: don't swap the design unasked. */
  busy: boolean;
}): DraftDecision {
  if (!account) return onScreen && !clean ? 'save' : 'nothing';
  if (!onScreen) return 'open';
  if (sameDesign(onScreen, fromAccountDraft(account))) return 'adopt';
  if (baseRevision === account.revision) return 'save';
  return clean && !busy ? 'open' : 'ask';
}

// ---------- Validation of what the browser sends ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE = /^data:image\/(png|jpe?g|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;
const MAX_DESIGN_CHARS = 100_000;
// A request can't exceed about 4.5 MB, so an image this size always fits.
export const MAX_IMAGE_CHARS = 3_500_000;

export function isDraftLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'es';
}

export function isRevision(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export type DraftProblem = 'invalid' | 'too_large';

/** Keeps the known keys only, so a recipient list can't be stored even by mistake. */
export function parseDraftInput(body: unknown): DraftInput | DraftProblem {
  if (!isRecord(body) || !isDraftLocale(body.locale) || !isRecord(body.design)) return 'invalid';
  const { locale, baseRevision, image } = body;
  if (baseRevision !== null && !isRevision(baseRevision)) return 'invalid';

  const { templateId, textConfig, content, extraFields, emailConfig } = body.design;
  if (templateId !== null && (typeof templateId !== 'string' || !/^[\w-]{1,64}$/.test(templateId))) return 'invalid';
  if (!isRecord(textConfig) || !isRecord(emailConfig) || !Array.isArray(extraFields)) return 'invalid';
  if (content !== null && !isRecord(content)) return 'invalid';

  const design: AccountDesign = { templateId, textConfig, content, extraFields, emailConfig };
  if (JSON.stringify(design).length > MAX_DESIGN_CHARS) return 'too_large';

  if (image === undefined) return { locale, baseRevision, design };
  if (image !== null) {
    if (typeof image !== 'string') return 'invalid';
    if (image.length > MAX_IMAGE_CHARS) return 'too_large';
    if (!IMAGE.test(image)) return 'invalid';
  }
  // An uploaded design is nothing without its image.
  if (templateId === null && image === null) return 'invalid';
  return { locale, baseRevision, design, image };
}
