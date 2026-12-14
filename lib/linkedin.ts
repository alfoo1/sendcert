import type { Locale } from '@/lib/i18n';

// LinkedIn deep links for a verified certificate. Kept in one place so a
// change on LinkedIn's side only needs one fix (every button goes through
// /verify/[id]/linkedin, which builds these URLs on the server).

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.sendcert.org').replace(/\/$/, '');


export type CredentialForLinkedIn = {
  verifyId: string;
  certificateName: string;
  issuerName: string | null;
  issuedDate: string; // YYYY-MM-DD
  expiryDate: string | null;
  locale?: Locale;
  // Overrides the credential URL (test emails have no verification page yet).
  certUrl?: string;
};

/** ID shown in test emails, where no real certificate exists yet. */
export const SAMPLE_VERIFY_ID = 'CERT-2026-XXXX-XXXX';

/**
 * Name shown on the verification page and on LinkedIn. Prefers what the
 * sender typed; otherwise falls back to the subject without {{name}}.
 * Shared by the real send and the test send so both prefill the same text.
 */
export function resolveCertificateName(input: {
  certificateName?: string;
  courseName?: string;
  subject?: string;
}): string {
  return (
    input.certificateName?.trim() ||
    input.courseName?.trim() ||
    input.subject?.replace(/\{\{\s*name\s*\}\}/g, '').replace(/[—–-]\s*$/, '').trim() ||
    'Certificate'
  ).slice(0, 150);
}

export function publicVerifyUrl(verifyId: string): string {
  return `${SITE_URL}/verify/${verifyId}`;
}

/** Opens LinkedIn's "Add license or certification" form, prefilled. */
export function linkedInAddToProfileUrl(c: CredentialForLinkedIn): string {
  const [year, month] = c.issuedDate.split('-');
  const params = new URLSearchParams({
    startTask: 'CERTIFICATION_NAME',
    name: c.certificateName,
    issueYear: year,
    issueMonth: String(Number(month)),
    certUrl: c.certUrl ?? publicVerifyUrl(c.verifyId),
    certId: c.verifyId,
  });
  if (c.issuerName) params.set('organizationName', c.issuerName);
  if (c.expiryDate) {
    const [ey, em] = c.expiryDate.split('-');
    params.set('expirationYear', ey);
    params.set('expirationMonth', String(Number(em)));
  }
  return `https://www.linkedin.com/profile/add?${params.toString()}`;
}

/**
 * Test emails: the same prefilled LinkedIn form the real send will open, with
 * a sample ID, so the sender can try the button before sending to everyone.
 */
export function sampleLinkedInAddUrl(input: {
  certificateName: string;
  issuerName: string | null;
  sampleUrl: string;
}): string {
  return linkedInAddToProfileUrl({
    verifyId: SAMPLE_VERIFY_ID,
    certificateName: input.certificateName,
    issuerName: input.issuerName,
    issuedDate: new Date().toISOString().slice(0, 10),
    expiryDate: null,
    certUrl: input.sampleUrl,
  });
}

/** Opens the LinkedIn post composer with a short default text and the link. */
export function linkedInShareUrl(c: CredentialForLinkedIn): string {
  const url = publicVerifyUrl(c.verifyId);
  const text =
    c.locale === 'es'
      ? `Acabo de obtener mi certificado "${c.certificateName}"${c.issuerName ? ` de ${c.issuerName}` : ''}. Puedes verificarlo aquí: ${url}`
      : `I just earned my "${c.certificateName}" certificate${c.issuerName ? ` from ${c.issuerName}` : ''}. You can verify it here: ${url}`;
  return `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text)}`;
}
