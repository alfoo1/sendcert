// Abuse filter for the text people write into emails we send from our own
// domain (certificate emails, test emails).
//
// Background: on 2026-11-27 SendCert was used as a guest to send phishing
// ("Dear Poshmark Member ... one-time profile verification ... link"), with
// the text written in Unicode "bold" letters to dodge keyword filters. A
// certificate email doesn't need links (we add the verification link
// ourselves), so:
//   - guests: no links at all;
//   - accounts in their first week: only links to well-known sites (the
//     same attacker came back that evening with a throwaway account);
//   - everyone: no link shorteners, no links to bare IPs, no links whose
//     host pretends to be a known brand, and no classic phishing wording.
//
// 2026-12-23: a throwaway account got 207 emails out ("Your item #045394
// sold. Confirm here: posh@lyzo.io/GPEwp"). The link was written like an
// email address, which the link checks skipped. Now anything shaped like
// name@host/path is a link, brand names used as the mailbox of someone
// else's domain are lookalikes, and spelled-out links ("lyzo [.] io/x") are
// read as links too. The attacker was blocked seven times before finding
// that wording, so lib/abuseGuard.ts also locks out senders who keep
// getting blocked.
//
// The text is normalized before scanning (NFKC folds "𝗣𝗼𝘀𝗵𝗺𝗮𝗿𝗸" into
// "Poshmark", invisible characters are dropped, and keyword checks also
// read common digit swaps like "P0sh").

export type AbuseCode = 'link' | 'untrusted_link' | 'shortener' | 'ip_link' | 'lookalike' | 'phishing';

/** Which links the sender may include: none (guests), well-known sites only (new accounts), or any. */
export type LinkPolicy = 'none' | 'trusted' | 'any';

export type ContentCheck =
  | { ok: true }
  | { ok: false; code: AbuseCode; match: string };

/** NFKC + lowercase + no invisible characters. Keeps URLs intact. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁤⁪-⁯﻿]/g, '')
    .toLowerCase();
}

/** For keyword checks only: undoes common digit/symbol swaps and squeezes spaces. */
function deLeet(s: string): string {
  return s
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[’`´]/g, "'")
    .replace(/[^\S\n]+/g, ' ');
}

const SHORTENERS = [
  'tr.ee', 'linktr.ee', 'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly',
  'rebrand.ly', 'cutt.ly', 'shorturl.at', 'rb.gy', 'tiny.cc', 'bl.ink', 'short.io', 'shorte.st', 'adf.ly',
  'v.gd', 'x.gd', 'qrco.de', 'lnkd.in', 's.id', 'u.to', 'clck.ru', 'surl.li', 'urlz.fr', 't.ly', 'shorturl.com',
  'tiny.one', 'snip.ly', 'gg.gg', 'han.gl', 'beacons.ai', 'linkin.bio', 'lnk.bio', 'taplink.cc', 'msha.ke',
  'lyzo.io', 'share.google', 'search.app', 'goo.su', 'page.link', 'app.link',
];

// Brands phishers like to impersonate. Only used against link hosts
// ("poshmark.example.com") and in "Dear <Brand> member" greetings, never on
// their own: "Amazon Web Services course" is a perfectly normal certificate.
const BRANDS = [
  'poshmark', 'paypal', 'venmo', 'cashapp', 'zelle', 'stripe', 'coinbase', 'binance', 'metamask', 'apple',
  'icloud', 'microsoft', 'outlook', 'office365', 'google', 'gmail', 'amazon', 'netflix', 'facebook',
  'instagram', 'whatsapp', 'ebay', 'etsy', 'mercari', 'depop', 'vinted', 'wallapop', 'mercadolibre',
  'mercadopago', 'fedex', 'docusign', 'dropbox', 'wellsfargo', 'bankofamerica', 'citibank', 'hsbc',
  'santander', 'shopify', 'linkedin', 'telegram', 'roblox', 'usps', 'dhl',
];

// Other domains a brand legitimately sends from (outlook.office.com,
// fonts.googleapis.com...). A host whose own name starts with the brand
// ("googleapis", "poshmarkapp") is also left alone.
const BRAND_OWNERS: Record<string, string[]> = {
  outlook: ['office', 'live', 'microsoft', 'office365', 'microsoftonline'],
  microsoft: ['office', 'live', 'azure', 'windows', 'sharepoint', 'office365', 'bing'],
  office365: ['office', 'microsoft'],
  google: ['youtube', 'gstatic', 'withgoogle', 'blogger', 'blogspot', 'gle'],
  gmail: ['google'],
  apple: ['icloud'],
  icloud: ['apple'],
  facebook: ['fb', 'meta', 'messenger'],
  instagram: ['facebook', 'cdninstagram', 'meta'],
  whatsapp: ['facebook', 'meta', 'wa'],
  amazon: ['aws', 'amazonaws', 'amzn', 'a2z'],
  linkedin: ['licdn'],
  mercadopago: ['mercadolibre', 'mercadolivre'],
  mercadolibre: ['mercadopago', 'mercadolivre'],
};

const BRAND_GREETING = new RegExp(`\\bdear\\s+(${BRANDS.join('|')}|posh)\\s+(member|customer|user|seller|buyer|client|account\\s+holder)\\b`);

// Wording typical of credential / payment phishing and fake parcel scams.
// Matched on normalized, de-leeted text. Kept to phrases, because normal
// certificate emails talk about "verification" all the time.
const PHISHING_PATTERNS: RegExp[] = [
  BRAND_GREETING,
  /\b(verify|confirm|validate|unlock|restore|reactivate|secure)\s+(your\s+)?(account|identity|wallet|login|credentials|billing)\b/,
  /\bupdate\s+(your\s+)?(billing|payment|card|bank)\s+(info|information|details|method)\b/,
  /\b(account|identity|profile|one-time|kyc)\s+(verification|validation)\b/,
  /\b(receive|release|claim|unlock)\s+(your\s+)?(payments?|funds|money|refund|prize|reward|earnings)\b/,
  /\baccount\s+(has\s+been\s+|will\s+be\s+|is\s+)?(suspended|locked|limited|restricted|disabled|deactivated|on\s+hold|frozen)\b/,
  /\b(full|continued|uninterrupted)\s+access\s+to\s+your\s+account\b/,
  /\b(unusual|suspicious)\s+(sign-?in|login|activity)\b/,
  /\b(enter|confirm|provide|update)\s+(your\s+)?(password|passcode|card\s+(number|details)|bank\s+details|seed\s+phrase|recovery\s+phrase|ssn)\b/,
  /\b(seed|recovery)\s+phrase\b/,
  /\byour\s+recent\s+(sale|order|purchase)\b/,
  /\b(sale|order)\s+has\s+been\s+(successfully\s+)?(completed|sold|confirmed|shipped)\b/,
  /\bshipping\s+(info|information|label|details|fee)\b/,
  /\b(tracking|parcel|package|shipment)\s+(number|on\s+hold|delivery\s+failed|could\s+not\s+be\s+delivered)\b/,
  /\b(customs|delivery|redelivery)\s+fee\b/,
  /\bdear\s+(valued\s+)?(customer|user|seller|buyer|account\s+holder)\b/,
  /\b(support|security|billing|verification|trust\s+and\s+safety)\s+team\s+20\d\d\b/,
  /\b(you\s+have\s+won|lottery|inheritance|gift\s+card\s+code|wire\s+transfer)\b/,
  // Marketplace scams ("Hello PM User! Your item #045394 sold. Confirm here:").
  /\byour\s+(item|listing|product|parcel|package)\b[^.\n]{0,40}\b(sold|has\s+an\s+update|on\s+hold|ready\s+to\s+ship)\b/,
  /\bitem\s*#\s*\d{3,}/,
  /\b(confirm|claim|proceed)\s+(now\s+)?here\b/,
  /\b(pm|posh|poshmark)\s+(user|seller|member|buyer|team|support|info)\b/,
  /\b(hello|hi|hey|dear)\s+(\w+\s+)?(seller|buyer|user)\b/,
  /\b(follow|click|tap|open|use)\s+(on\s+)?the\s+link\s+below\s+to\s+(verify|confirm|finish|complete|continue|unlock|claim)\b/,
  /\bverify\s+(your\s+)?(details|information|info|profile)\b/,
];

// Things that look like domains but are names of technologies people put in
// course certificates.
const NOT_DOMAINS = new Set(['asp.net', 'ado.net', 'vb.net', 'node.js', 'vue.js', 'next.js', 'react.js', 'nuxt.js', 'd3.js', 'three.js']);

const COMMON_TLDS =
  'com|net|org|info|biz|xyz|top|site|online|store|shop|app|dev|io|ly|ee|cc|tk|ml|ga|cf|gq|ru|cn|uk|fr|nl|br|ar|mx|cl|pe|uy|ca|au|link|click|live|life|pro|club|vip|icu|buzz|work|fun|space|website|page|ai|gg|tv|ws|su|pw|cyou|rest|sbs|cfd|bond|lol|mobi|asia|ink|world|today|news|email|help|support|services|center|digital|tech|cloud|host|ltd|group|zip|mov|edu|gov';
// Also real TLDs, but common words too ("great.So happy", "Saludos.Es"):
// only treated as a link when followed by a path.
const WORDLIKE_TLDS = 'in|it|me|to|so|us|co|es|de|be|at|no|is|am|on|go|do|my|la|ma|one|inc';

// http(s)://… or www.…
const URL_RE = /\b(?:https?:\/\/|hxxps?:\/\/|www\.)[^\s<>"')\]]+/gi;
const LABEL = '(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+';
// Bare domains: "keningjiaju.com/123", "example.top".
const BARE_DOMAIN_RE = new RegExp(`(?<![@\\w.-])(${LABEL}(?:${COMMON_TLDS}))(?![a-z0-9-])`, 'gi');
const BARE_WORDLIKE_RE = new RegExp(`(?<![@\\w.-])(${LABEL}(?:${WORDLIKE_TLDS}))\\/`, 'gi');
// Anything shaped like host/path is a link, whatever it ends in: the
// 2026-12-23 attacker's next try was "share.google/Upoq0M1…", and ".google"
// is one of hundreds of endings no list will keep up with.
const BARE_ANY_TLD_PATH_RE = new RegExp(`(?<![@\\w.-])(${LABEL}[a-z]{2,24})\\/(?=[\\w?#-])`, 'gi');

// "posh@lyzo.io/GPEwp": shaped like an email address, read (and opened) as
// lyzo.io/GPEwp. A real email address never continues with a path.
const USERINFO_LINK_RE = new RegExp(`(?<![\\w.+-])[a-z0-9._%+-]+@(${LABEL}[a-z]{2,24})(?=[/?#][^\\s])`, 'gi');
const EMAIL_RE = new RegExp(`(?<![\\w.+-])([a-z0-9._%+-]+)@(${LABEL}[a-z]{2,24})(?![a-z0-9-])`, 'gi');

/**
 * Undoes the usual ways of spelling a link so filters miss it:
 * "lyzo[.]io/x", "lyzo dot io/x", "lyzo . io / x". Only used to look for
 * links, and spaces are only closed up when a path follows, so
 * "Thank you. Top marks" stays two sentences.
 */
export function unspellLinks(normalized: string): string {
  const tld = `(?:${COMMON_TLDS}|${WORDLIKE_TLDS})`;
  return normalized
    .replace(/\s*[\[({]\s*(?:\.|dot|punto)\s*[\])}]\s*/g, '.')
    .replace(new RegExp(`([a-z0-9])\\s+(?:dot|punto)\\s+(?=${tld}\\b)`, 'g'), '$1.')
    .replace(new RegExp(`([a-z0-9-]{2,})\\s*\\.\\s*(${tld})\\s*\\/\\s*(?=[\\w?#])`, 'g'), '$1.$2/')
    .replace(/\s*[\[(]\s*(?:at|arroba)\s*[\])]\s*/g, '@');
}

/** Hosts of every link-ish thing in the (normalized) text. */
export function findLinkHosts(normalized: string): string[] {
  const hosts: string[] = [];
  for (const m of normalized.matchAll(URL_RE)) {
    const raw = m[0].replace(/^hxxp/, 'http');
    const withScheme = raw.startsWith('www.') ? `http://${raw}` : raw;
    try {
      hosts.push(new URL(withScheme).hostname.replace(/^www\./, ''));
    } catch {
      hosts.push(raw);
    }
  }
  for (const m of normalized.matchAll(USERINFO_LINK_RE)) hosts.push(m[1].replace(/^www\./, ''));
  // Drop email addresses first so "info@school.edu" isn't a link.
  const rest = normalized.replace(/[^\s@]+@[^\s@]+/g, ' ').replace(URL_RE, ' ');
  for (const re of [BARE_DOMAIN_RE, BARE_WORDLIKE_RE, BARE_ANY_TLD_PATH_RE]) {
    for (const m of rest.matchAll(re)) {
      const host = m[1].replace(/^www\./, '');
      if (NOT_DOMAINS.has(host)) continue;
      hosts.push(host);
    }
  }
  return hosts;
}

// Links on a well-known site that only bounce to another one: the first
// 2026-12-23 attempt was "google.com/goto?url=…", which passes any list of
// trusted sites. Checked on the text itself because the host looks fine.
const REDIRECTOR_RE = new RegExp(
  [
    '\\bgoogle\\.[a-z.]{2,8}\\/(?:url|goto|amp\\/s)\\b',
    '\\b(?:l|lm)\\.(?:facebook|instagram|messenger)\\.com\\/',
    '\\byoutube\\.com\\/redirect\\b',
    '\\blinkedin\\.com\\/(?:redir|safety\\/go)\\b',
    '\\b(?:slack-redir\\.net|href\\.li|away\\.vk\\.com|deref-[a-z]+\\.[a-z]+)\\b',
    '[?&](?:url|u|q|to|redirect|redirect_uri|redirect_url|redir|rurl|target|dest|destination|goto|link|out|next|continue|return|returnurl)=(?:https?(?:%3a|:)|www\\.|[a-z0-9-]+(?:\\.|%2e)[a-z])',
  ].join('|'),
  'i',
);

/** A link that only forwards to another address ("google.com/url?q=…", "…?redirect=https://…"). */
export function findRedirector(normalized: string): string | null {
  const m = normalized.match(REDIRECTOR_RE);
  return m ? m[0].slice(0, 60) : null;
}

function isShortener(host: string): boolean {
  return SHORTENERS.some((s) => host === s || host.endsWith(`.${s}`));
}

function isIpHost(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
}

// Brands also caught inside a hyphenated name ("mypaypal-login.top"). Only
// long, distinctive ones: "stripe" would hit "pinstripe-design.com".
const EMBEDDED_BRANDS = new Set(['paypal', 'poshmark', 'coinbase', 'binance', 'metamask', 'netflix', 'mercadopago', 'mercadolibre', 'docusign', 'wellsfargo', 'bankofamerica', 'icloud', 'microsoft', 'office365']);

// "example.com.ar", "example.co.uk": the site's own name is one label further left.
const SECOND_LEVEL = new Set(['com', 'co', 'org', 'net', 'gov', 'edu', 'ac', 'gob', 'mil']);

/** Index of the label that is the site's own name ("keningjiaju" in poshmark.keningjiaju.com). */
function siteIndex(labels: string[]): number {
  let siteIdx = labels.length - 2;
  if (labels.length >= 3 && SECOND_LEVEL.has(labels[siteIdx]) && labels[labels.length - 1].length === 2) siteIdx -= 1;
  return siteIdx;
}

/** Their own site (paypal.com, mail.google.com, poshmark.ca, googleapis.com). */
function ownsSite(brand: string, site: string): boolean {
  if (site === brand || (site.startsWith(brand) && !site.includes('-'))) return true;
  return Boolean(BRAND_OWNERS[brand]?.includes(site));
}

/** "poshmark.keningjiaju.com" or "paypal-secure.top": a brand in a host it doesn't own. */
export function lookalikeBrand(host: string): string | null {
  const labels = host.toLowerCase().split('.').filter(Boolean);
  if (labels.length < 2) return null;
  const siteIdx = siteIndex(labels);
  const site = labels[siteIdx];
  const tokens = labels.slice(0, siteIdx + 1).flatMap((l) => l.split('-'));
  for (const brand of BRANDS) {
    const inSite = EMBEDDED_BRANDS.has(brand) && site.includes(brand) && site.includes('-');
    if (!tokens.includes(brand) && !inSite) continue;
    if (ownsSite(brand, site)) continue;
    return `${brand} @ ${labels.slice(siteIdx).join('.')}`;
  }
  return null;
}

// Words that go with a brand in a mailbox name: "paypal.support@", "posh-team@".
const MAILBOX_WORDS = new Set([
  'support', 'team', 'help', 'helpdesk', 'service', 'services', 'security', 'secure', 'info', 'billing', 'verify',
  'verification', 'account', 'accounts', 'payments', 'payment', 'pay', 'care', 'customer', 'customers', 'seller',
  'sellers', 'buyer', 'shipping', 'delivery', 'orders', 'order', 'alert', 'alerts', 'notice', 'noreply', 'no', 'reply',
  'official', 'app', 'mail', 'admin', 'center', 'us', 'usa',
]);
// "posh" is how Poshmark users call it; too short and common to use against hosts.
const MAILBOX_BRANDS = new Map<string, string>([...BRANDS.map((b) => [b, b] as const), ['posh', 'poshmark']]);

/**
 * "poshmark@lyzo.io", "paypal.support@gmail.com": an address that names a
 * brand on a domain the brand doesn't own. "apple.smith@gmail.com" is a
 * person and passes.
 */
export function lookalikeMailbox(local: string, host: string): string | null {
  const tokens = local.toLowerCase().split(/[._+-]+/).filter(Boolean);
  const named = tokens.find((t) => MAILBOX_BRANDS.has(t));
  if (!named || !tokens.every((t) => MAILBOX_BRANDS.has(t) || MAILBOX_WORDS.has(t) || /^\d+$/.test(t))) return null;
  const brand = MAILBOX_BRANDS.get(named)!;
  const labels = host.toLowerCase().split('.').filter(Boolean);
  if (labels.length < 2) return null;
  const siteIdx = siteIndex(labels);
  if (ownsSite(brand, labels[siteIdx])) return null;
  return `${named}@ on ${labels.slice(siteIdx).join('.')}`;
}

// Sites a new account may link to: what teachers and event organizers
// actually share (forms, video calls, recordings, slides, profiles).
// Subdomains count too (docs.google.com, us02web.zoom.us).
const TRUSTED_LINK_SITES = new Set([
  'sendcert.org',
  'google.com', 'forms.gle', 'youtube.com', 'youtu.be', 'g.co',
  'zoom.us', 'zoom.com', 'meet.jit.si', 'webex.com', 'gotomeeting.com',
  'microsoft.com', 'office.com', 'live.com', 'microsoftstream.com',
  'linkedin.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'tiktok.com', 'wa.me', 'whatsapp.com',
  'canva.com', 'canva.site', 'notion.so', 'notion.site', 'eventbrite.com', 'meetup.com', 'lu.ma', 'luma.com', 'calendly.com',
  'github.com', 'gitlab.com', 'wikipedia.org', 'coursera.org', 'udemy.com', 'edx.org', 'khanacademy.org', 'kahoot.it', 'kahoot.com',
  'mentimeter.com', 'menti.com', 'slido.com', 'typeform.com', 'surveymonkey.com', 'vimeo.com', 'spotify.com', 'medium.com',
  'substack.com', 'moodle.org', 'classroom.google.com', 'credly.com', 'figma.com', 'miro.com', 'padlet.com', 'genial.ly',
]);
// Education and government domains (.edu, .edu.ar, .gob.mx, .ac.uk...)
// can't be registered by just anyone.
const TRUSTED_SUFFIXES = new Set(['edu', 'gov', 'gob', 'mil', 'ac']);

export function isTrustedLinkHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  const labels = h.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    if (TRUSTED_LINK_SITES.has(labels.slice(i).join('.'))) return true;
  }
  const tld = labels[labels.length - 1];
  const second = labels[labels.length - 2];
  if (labels.length >= 2 && ['edu', 'gov', 'mil'].includes(tld)) return true;
  if (labels.length >= 3 && tld.length === 2 && TRUSTED_SUFFIXES.has(second)) return true;
  return false;
}

/**
 * Checks the subject and body someone wrote for an email we'll send.
 * `links` is 'none' for guests and 'trusted' for accounts in their first week.
 */
export function checkMessageContent(parts: (string | null | undefined)[], opts: { links: LinkPolicy }): ContentCheck {
  const text = normalizeText(parts.filter(Boolean).join('\n'));
  if (!text.trim()) return { ok: true };

  const unspelled = unspellLinks(text);
  const hosts = [...new Set([...findLinkHosts(text), ...findLinkHosts(unspelled)])];
  for (const m of unspelled.matchAll(EMAIL_RE)) {
    const mailbox = lookalikeMailbox(m[1], m[2]);
    if (mailbox) return { ok: false, code: 'lookalike', match: mailbox };
  }
  const redirector = findRedirector(unspelled);
  if (redirector) return { ok: false, code: 'shortener', match: redirector };
  for (const host of hosts) {
    if (isShortener(host)) return { ok: false, code: 'shortener', match: host };
    if (isIpHost(host)) return { ok: false, code: 'ip_link', match: host };
    const brand = lookalikeBrand(host);
    if (brand) return { ok: false, code: 'lookalike', match: brand };
  }
  if (opts.links === 'none' && hosts.length > 0) return { ok: false, code: 'link', match: hosts[0] };
  if (opts.links === 'trusted') {
    const untrusted = hosts.find((h) => !isTrustedLinkHost(h));
    if (untrusted) return { ok: false, code: 'untrusted_link', match: untrusted };
  }

  const plain = deLeet(text);
  for (const re of PHISHING_PATTERNS) {
    const m = text.match(re) ?? plain.match(re);
    if (m) return { ok: false, code: 'phishing', match: m[0].slice(0, 80) };
  }
  return { ok: true };
}

/** What we tell the sender. Vague about phishing rules, specific about plain links so people can fix them. */
export function blockedMessage(check: { code: AbuseCode; match: string }, locale: 'en' | 'es'): string {
  if (check.code === 'link') {
    return locale === 'es'
      ? `Sin cuenta no se pueden incluir links en el correo ni en los nombres (encontramos "${check.match}"). El link de verificación del certificado lo agregamos nosotros. Crea una cuenta gratis si necesitas incluir un link.`
      : `Links aren't allowed in the email or the names when sending without an account (we found "${check.match}"). We add the certificate's verification link for you. Create a free account if you need to include a link.`;
  }
  if (check.code === 'untrusted_link') {
    return locale === 'es'
      ? `Para evitar estafas, durante su primera semana las cuentas nuevas solo pueden incluir links a sitios conocidos (Google, Zoom, YouTube, Microsoft, LinkedIn, Canva, sitios .edu o .gob…). Quita el link a "${check.match}" o compártelo desde Google Drive. Si lo necesitas ya, escríbenos desde la página de contacto.`
      : `To prevent scams, during their first week new accounts can only include links to well-known sites (Google, Zoom, YouTube, Microsoft, LinkedIn, Canva, .edu or .gov sites…). Remove the link to "${check.match}" or share it through Google Drive. If you need it now, contact us.`;
  }
  return locale === 'es'
    ? 'No podemos enviar este mensaje: se parece a un correo de phishing o usa links que no permitimos (acortadores, direcciones IP o sitios que imitan a otra marca). Si es un error, escríbenos desde la página de contacto.'
    : "We can't send this message: it looks like a phishing email or uses links we don't allow (shorteners, IP addresses or sites imitating another brand). If this is a mistake, contact us.";
}
