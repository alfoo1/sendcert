import { describe, expect, it } from 'vitest';
import type nodemailer from 'nodemailer';
import { sampleVerifyUrl, sendMail, type MailMessage } from '@/lib/mail';
import { SAMPLE_VERIFY_ID, sampleLinkedInAddUrl } from '@/lib/linkedin';

const cfg = { host: 'h', port: 587, user: 'u', pass: 'p', fromName: 'SendCert', fromEmail: 'certificates@example.com' };

/** Renders the email through sendMail with a transporter that only captures it. */
async function render(message: Partial<MailMessage>): Promise<string> {
  let html = '';
  const transporter = {
    sendMail: async (mail: { html: string }) => {
      html = mail.html;
    },
  } as unknown as nodemailer.Transporter;
  await sendMail(transporter, cfg as never, {
    to: 'someone@example.com',
    subject: 'Your certificate',
    body: 'Hi',
    attachments: [{ filename: 'certificate.pdf', content: Buffer.from('pdf') }],
    ...message,
  });
  return html;
}

describe('LinkedIn button in test emails', () => {
  it('opens the prefilled LinkedIn form instead of the SendCert site', async () => {
    const linkedInUrl = sampleLinkedInAddUrl({
      certificateName: 'Leadership 101',
      issuerName: 'Example Org',
      sampleUrl: sampleVerifyUrl('en'),
    });
    const html = await render({ previewVerification: true, linkedInUrl });

    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    const linkedIn = hrefs.find((h) => h.startsWith('https://www.linkedin.com/profile/add'));
    expect(linkedIn).toBeDefined();
    expect(new URL(linkedIn!).searchParams.get('name')).toBe('Leadership 101');
    expect(new URL(linkedIn!).searchParams.get('organizationName')).toBe('Example Org');
    expect(html).toContain(SAMPLE_VERIFY_ID);
    expect(html).toContain('This is a test');
  });

  it('still falls back to the sample page when no LinkedIn link is given', async () => {
    const html = await render({ previewVerification: true });
    expect(html).not.toContain('linkedin.com/profile/add');
    expect(html).toContain('Add to LinkedIn');
  });

  it('leaves real certificate emails untouched', async () => {
    const html = await render({
      verifyUrl: 'https://www.sendcert.org/verify/CERT-2026-ABCD-EFGH',
      verifyId: 'CERT-2026-ABCD-EFGH',
      linkedInUrl: 'https://www.sendcert.org/verify/CERT-2026-ABCD-EFGH/linkedin?type=add&from=email',
    });
    expect(html).toContain('/verify/CERT-2026-ABCD-EFGH/linkedin?type=add&amp;from=email');
    expect(html).not.toContain(SAMPLE_VERIFY_ID);
    expect(html).not.toContain('This is a test');
  });
});
