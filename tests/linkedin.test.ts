import { describe, expect, it } from 'vitest';
import {
  SAMPLE_VERIFY_ID,
  linkedInAddToProfileUrl,
  resolveCertificateName,
  sampleLinkedInAddUrl,
} from '@/lib/linkedin';

describe('resolveCertificateName', () => {
  it('prefers the name the sender typed', () => {
    expect(
      resolveCertificateName({ certificateName: ' Leadership 101 ', courseName: 'Other', subject: 'Hi {{name}}' }),
    ).toBe('Leadership 101');
  });

  it('falls back to the course name, then to the subject without {{name}}', () => {
    expect(resolveCertificateName({ courseName: 'Course A', subject: 'Subject' })).toBe('Course A');
    expect(resolveCertificateName({ subject: 'Your certificate — {{ name }}' })).toBe('Your certificate');
  });

  it('never returns an empty name and caps the length', () => {
    expect(resolveCertificateName({ subject: '{{name}}' })).toBe('Certificate');
    expect(resolveCertificateName({ certificateName: 'x'.repeat(300) })).toHaveLength(150);
  });
});

describe('LinkedIn add-to-profile links', () => {
  it('points a real certificate at its verification page', () => {
    const url = new URL(
      linkedInAddToProfileUrl({
        verifyId: 'CERT-2026-ABCD-EFGH',
        certificateName: 'Leadership 101',
        issuerName: 'Example Org',
        issuedDate: '2026-12-11',
        expiryDate: null,
      }),
    );
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/profile/add');
    expect(url.searchParams.get('startTask')).toBe('CERTIFICATION_NAME');
    expect(url.searchParams.get('name')).toBe('Leadership 101');
    expect(url.searchParams.get('organizationName')).toBe('Example Org');
    expect(url.searchParams.get('issueYear')).toBe('2026');
    expect(url.searchParams.get('issueMonth')).toBe('12');
    expect(url.searchParams.get('certUrl')).toMatch(/\/verify\/CERT-2026-ABCD-EFGH$/);
  });

  it('gives test emails the same form with a sample ID and URL', () => {
    const url = new URL(
      sampleLinkedInAddUrl({
        certificateName: 'Leadership 101',
        issuerName: null,
        sampleUrl: 'https://www.sendcert.org/#verification',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/profile/add');
    expect(url.searchParams.get('name')).toBe('Leadership 101');
    expect(url.searchParams.get('certId')).toBe(SAMPLE_VERIFY_ID);
    expect(url.searchParams.get('certUrl')).toBe('https://www.sendcert.org/#verification');
    expect(url.searchParams.has('organizationName')).toBe(false);
  });
});
