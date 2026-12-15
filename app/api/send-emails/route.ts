import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { generateCertificatePdf } from '@/lib/pdf';
import { PRESET_TEMPLATES } from '@/lib/templates';
import {
  buildMail,
  createTransporter,
  loadSmtpConfigFromEnv,
  renderTemplate,
  linkedInRedirectFor,
  sendMail,
  verifyUrlFor,
  type MailMessage,
  type ServerSmtpConfig,
} from '@/lib/mail';
import { cancelScheduledEmail, isSchedulingConfigured, scheduleEmail } from '@/lib/resendApi';
import {
  SCHEDULE_MAX_DAYS,
  SCHEDULE_MIN_LEAD_MINUTES,
  dateInTimeZone,
  parseScheduledAt,
  safeTimeZone,
} from '@/lib/schedule';
import { resolveCertificateName } from '@/lib/linkedin';
import { isValidEmail } from '@/lib/validation';
import { isLocale, tx, type Locale } from '@/lib/i18n';
import { getClientIp } from '@/lib/rateLimit';
import {
  createServiceSupabaseClient,
  isSupabaseServiceConfigured,
} from '@/lib/supabase';
import { generateVerifyId } from '@/lib/verifyId';
import { getLoggedInUserId } from '@/lib/session';
import { errorMessage, logEvent } from '@/lib/events';
import {
  GUEST_DAILY_GLOBAL_LIMIT,
  guestCapMessage,
  guestEmailsLast24h,
  guestPausedMessage,
  guestSendingPaused,
  reportBlocked,
  screenSend,
} from '@/lib/abuseGuard';
import {
  GUEST_LIMIT,
  USER_LIMIT,
  consumeGuestQuota,
  consumeUserQuota,
  hashIp,
  logSend,
} from '@/lib/quota';

export const runtime = 'nodejs';
export const maxDuration = 300;

type Recipient = { name: string; email: string };

type ExtraFieldPayload = {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  color: string;
  fontFamily?: 'helvetica' | 'times' | 'courier';
};

type SendEmailsBody = {
  templateDataUrl?: string;
  templateId?: string;
  recipients: Recipient[];
  textConfig: {
    x: number;
    y: number;
    fontSize: number;
    color: string;
    fontFamily?: 'helvetica' | 'times' | 'courier';
  };
  emailConfig: {
    subject: string;
    body: string;
    replyTo?: string;
    // Verification page per certificate (default on). Off = nothing stored.
    verification?: boolean;
    // Shown on the verification page and prefilled on LinkedIn.
    certificateName?: string;
    issuerName?: string;
  };
  extraFields?: ExtraFieldPayload[];
  // Optional override for the certificate's stored "course name" — falls
  // back to the email subject (with `{{name}}` stripped) when missing.
  courseName?: string;
  // 'custom' for an uploaded design, otherwise the built-in template id.
  templateKind?: string;
  // Language of the wizard: email card, verification page and share texts.
  locale?: string;
  // Scheduled send (accounts only): ISO instant to deliver at, and the
  // sender's time zone so the certificate carries that day's date.
  scheduledAt?: string | null;
  timeZone?: string;
};

type ResultEntry = {
  email: string;
  name: string;
  status: 'ok' | 'error';
  error?: string;
  // Present only when the cert was successfully saved to Supabase.
  verifyId?: string;
};

type ServerEvent =
  | { type: 'start'; total: number; loggedIn: boolean; scheduledFor?: string }
  | {
      type: 'progress';
      completed: number;
      total: number;
      result: ResultEntry;
    }
  | {
      type: 'done';
      sent: number;
      failed: number;
      usage: { used: number; limit: number; remaining: number };
      // Scheduled sends: when the emails go out, and the send to manage.
      scheduledFor?: string;
      batchId?: string;
    };

// Certificates don't expire unless CERTIFICATE_VALID_YEARS is set.
const CERTIFICATE_VALID_YEARS = Number(process.env.CERTIFICATE_VALID_YEARS ?? 0);

/**
 * Streams per-recipient progress via Server-Sent Events so the UI can show a
 * real progress bar + ETA. Rate limiting and template resolution happen
 * before the stream opens — failures there return plain JSON with the right
 * status code (429 so the existing waitlist modal keeps working).
 *
 * Quotas: accounts count against USER_LIMIT (default 300), guests against
 * the hashed-IP GUEST_LIMIT (default 100).
 *
 * Verification (on unless the sender turns it off): every certificate gets
 * a certificates_issued row with a unique verify_id, guests included. The
 * template is stored once per batch. Guest rows never store the recipient's
 * email; account rows keep it for the sender's history. The verify_id is
 * streamed back so the success screen can list the /verify/<id> links.
 *
 * Scheduled sends (`scheduledAt`, accounts only): everything above happens
 * right away, but each email is handed to the provider to deliver at the
 * chosen time instead of going out now. The provider's id of each email is
 * kept on its certificate so the send can be cancelled from the dashboard.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as SendEmailsBody;
  const {
    templateDataUrl,
    templateId,
    recipients,
    textConfig,
    emailConfig,
    extraFields,
    courseName,
    templateKind,
  } = body;
  const locale: Locale = isLocale(body.locale) ? body.locale : 'en';

  if (!Array.isArray(recipients) || recipients.length === 0) {
    return NextResponse.json(
      { error: tx(locale, { en: 'Recipient list is empty.', es: 'La lista de destinatarios está vacía.' }) },
      { status: 400 },
    );
  }

  const validRecipients = recipients.filter(
    (r) => r?.name?.trim() && isValidEmail(r?.email ?? ''),
  );
  if (validRecipients.length === 0) {
    return NextResponse.json(
      { error: tx(locale, { en: 'No valid recipients to send to.', es: 'No hay destinatarios válidos para enviar.' }) },
      { status: 400 },
    );
  }

  // ---------- Abuse checks ----------
  // Before anything else: guests can be paused, every send's text goes
  // through the phishing filter, and guests share a global daily cap.
  const userId = await getLoggedInUserId();
  const ipHash = hashIp(getClientIp(req));
  if (!userId && guestSendingPaused()) {
    return NextResponse.json({ error: guestPausedMessage(locale), tier: 'guest' }, { status: 403 });
  }

  // ---------- Scheduled send (optional) ----------
  let scheduledAt: Date | null = null;
  const scheduleTimeZone = safeTimeZone(body.timeZone);
  if (body.scheduledAt !== undefined && body.scheduledAt !== null && body.scheduledAt !== '') {
    if (!userId) {
      return NextResponse.json(
        {
          error: tx(locale, {
            en: 'Create a free account to schedule a send.',
            es: 'Crea una cuenta gratis para programar un envío.',
          }),
          needsAccount: true,
        },
        { status: 401 },
      );
    }
    if (!isSchedulingConfigured() || !isSupabaseServiceConfigured()) {
      return NextResponse.json(
        {
          error: tx(locale, {
            en: 'Scheduling is not available right now. You can still send now.',
            es: 'La programación no está disponible en este momento. Puedes enviar ahora.',
          }),
        },
        { status: 503 },
      );
    }
    // The verification record is what lets a scheduled send be listed and cancelled.
    if (emailConfig?.verification === false) {
      return NextResponse.json(
        {
          error: tx(locale, {
            en: 'Turn the verification page on to schedule this send.',
            es: 'Activa la página de verificación para programar este envío.',
          }),
        },
        { status: 400 },
      );
    }
    const parsed = parseScheduledAt(body.scheduledAt);
    if (!parsed.ok) {
      const error =
        parsed.error === 'too_soon'
          ? tx(locale, {
              en: `Pick a time at least ${SCHEDULE_MIN_LEAD_MINUTES} minutes from now.`,
              es: `Elige una hora al menos ${SCHEDULE_MIN_LEAD_MINUTES} minutos después de ahora.`,
            })
          : parsed.error === 'too_far'
            ? tx(locale, {
                en: `A send can be scheduled up to ${SCHEDULE_MAX_DAYS} days ahead.`,
                es: `Un envío se puede programar hasta ${SCHEDULE_MAX_DAYS} días antes.`,
              })
            : tx(locale, { en: 'That date and time is not valid.', es: 'Esa fecha y hora no es válida.' });
      return NextResponse.json({ error }, { status: 400 });
    }
    scheduledAt = parsed.at;
  }
  const blocked = await screenSend({
    route: '/api/send-emails',
    userId,
    ipHash,
    locale,
    texts: [
      emailConfig?.subject,
      emailConfig?.body,
      emailConfig?.certificateName,
      emailConfig?.issuerName,
      courseName,
      ...(Array.isArray(extraFields) ? extraFields.map((f) => f?.text) : []),
    ],
    names: validRecipients.map((r) => r.name),
    recipients: validRecipients.length,
    subject: emailConfig?.subject,
  });
  if (blocked) return NextResponse.json({ error: blocked, blocked: true }, { status: 400 });
  if (!userId) {
    const guestsToday = await guestEmailsLast24h();
    if (guestsToday + validRecipients.length > GUEST_DAILY_GLOBAL_LIMIT) {
      await reportBlocked({
        route: '/api/send-emails',
        code: 'guest_cap',
        match: `${guestsToday} guest emails in 24h`,
        userId,
        ipHash,
        recipients: validRecipients.length,
        subject: emailConfig?.subject,
      });
      return NextResponse.json({ error: guestCapMessage(locale), tier: 'guest' }, { status: 429 });
    }
  }

  // ---------- Template image ----------
  let baseImage: Buffer;
  try {
    if (templateDataUrl) {
      const match = templateDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) {
        return NextResponse.json(
          { error: 'templateDataUrl is not a valid data URL.' },
          { status: 400 },
        );
      }
      baseImage = Buffer.from(match[2], 'base64');
    } else if (templateId) {
      const preset = PRESET_TEMPLATES.find((t) => t.id === templateId);
      if (!preset) {
        return NextResponse.json(
          { error: `Template preset "${templateId}" not found.` },
          { status: 404 },
        );
      }
      baseImage = await readFile(path.join(process.cwd(), 'public', preset.path));
    } else {
      return NextResponse.json(
        { error: 'You must provide either templateDataUrl or templateId.' },
        { status: 400 },
      );
    }
  } catch (err) {
    await logEvent('send.failed', { message: errorMessage(err), path: '/api/send-emails', detail: { stage: 'template' } });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Template load failed.' },
      { status: 500 },
    );
  }

  let smtpConfig: ServerSmtpConfig;
  try {
    smtpConfig = loadSmtpConfigFromEnv();
  } catch (err) {
    await logEvent('send.failed', { message: errorMessage(err), path: '/api/send-emails', detail: { stage: 'smtp_config' } });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'SMTP not configured.' },
      { status: 500 },
    );
  }
  const transporter = createTransporter(smtpConfig);
  // Optional sender address for replies; ignored unless it's a valid email.
  const senderReplyTo = isValidEmail(emailConfig.replyTo ?? '')
    ? emailConfig.replyTo!.trim()
    : undefined;

  // ---------- Monthly quota ----------
  // Reserved only after the template and SMTP checks pass, so a request
  // that can't be sent never consumes quota. Failed sends are refunded below.
  const quota = userId
    ? await consumeUserQuota(userId, validRecipients.length)
    : await consumeGuestQuota(ipHash, validRecipients.length);
  if (!quota.allowed) {
    await logEvent('send.limit_reached', {
      level: 'warn',
      message: `${userId ? 'Account' : 'Guest'} tried to send ${validRecipients.length} with ${quota.used}/${quota.limit} used`,
      path: '/api/send-emails',
      detail: { tier: userId ? 'user' : 'guest', requested: validRecipients.length, used: quota.used, limit: quota.limit },
      userId,
    });
    const error = userId
      ? tx(locale, {
          en: `You've reached the ${USER_LIMIT}-certificate limit for this month.`,
          es: `Llegaste al límite de ${USER_LIMIT} certificados de este mes.`,
        })
      : tx(locale, {
          en: `Guests can send up to ${GUEST_LIMIT} certificates per month. Create a free account to send up to ${USER_LIMIT}.`,
          es: `Sin cuenta puedes enviar hasta ${GUEST_LIMIT} certificados por mes. Crea una cuenta gratis para enviar hasta ${USER_LIMIT}.`,
        });
    return NextResponse.json(
      {
        error,
        tier: userId ? 'user' : 'guest',
        used: quota.used,
        limit: quota.limit,
        remaining: quota.remaining,
      },
      { status: 429 },
    );
  }

  // Name shown on the verification page and on LinkedIn. Prefer what the
  // sender typed; otherwise fall back to the subject without {{name}}.
  const certificateName = resolveCertificateName({
    certificateName: emailConfig.certificateName,
    courseName,
    subject: emailConfig.subject,
  });
  const issuerName = emailConfig.issuerName?.trim().slice(0, 150) || null;

  // Pre-build today / expiry dates once so all rows in this batch agree.
  // A scheduled certificate is dated the day it is delivered, in the
  // sender's time zone.
  const issuedDate = scheduledAt ?? new Date();
  const issuedDateIso = scheduledAt
    ? dateInTimeZone(scheduledAt, scheduleTimeZone)
    : issuedDate.toISOString().slice(0, 10);
  let expiryDateIso: string | null = null;
  if (CERTIFICATE_VALID_YEARS > 0) {
    const expiryDate = new Date(issuedDate);
    expiryDate.setFullYear(expiryDate.getFullYear() + CERTIFICATE_VALID_YEARS);
    expiryDateIso = expiryDate.toISOString().slice(0, 10);
  }

  // The template is stored once per batch; each certificate row references
  // it, and the verify page draws the recipient's name on top.
  const verificationOn = emailConfig.verification !== false;
  const supabaseService =
    verificationOn && isSupabaseServiceConfigured() ? createServiceSupabaseClient() : null;
  let batchId: string | null = null;
  if (supabaseService) {
    try {
      const meta = await sharp(baseImage).metadata();
      const width = meta.width ?? 1200;
      const height = meta.height ?? 900;
      // The stored copy is downscaled to keep rows small; the verify page
      // still uses the original width/height as its coordinate space.
      const preview = await sharp(baseImage)
        .resize({ width: Math.min(width, 1600) })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 85 })
        .toBuffer();
      const { data, error } = await supabaseService
        .from('certificate_batches')
        .insert({
          user_id: userId,
          ip_hash: userId ? null : ipHash,
          locale,
          template_image: `data:image/jpeg;base64,${preview.toString('base64')}`,
          width,
          height,
          text_config: textConfig,
          extra_fields: extraFields ?? [],
          ...(scheduledAt ? { scheduled_for: scheduledAt.toISOString() } : {}),
          // Accounts only: lets the dashboard resend with the same message.
          ...(userId
            ? {
                email_subject: emailConfig.subject.slice(0, 500),
                email_body: emailConfig.body.slice(0, 10000),
                reply_to: senderReplyTo ?? null,
              }
            : {}),
        })
        .select('id')
        .single();
      if (error) console.error('certificate_batches insert failed:', error);
      else batchId = data.id as string;
    } catch (err) {
      console.error('Preparing certificate batch failed:', err);
    }
  }
  // Without its record a scheduled send could not be cancelled: stop here,
  // before anything is handed to the provider.
  if (scheduledAt && (!supabaseService || !batchId)) {
    if (userId) await consumeUserQuota(userId, -validRecipients.length);
    await logEvent('send.failed', {
      message: 'Scheduled send could not be prepared (batch not saved)',
      path: '/api/send-emails',
      detail: { stage: 'schedule_batch' },
      userId,
    });
    return NextResponse.json(
      {
        error: tx(locale, {
          en: 'We could not prepare the scheduled send. Nothing was sent; please try again.',
          es: 'No pudimos preparar el envío programado. No se envió nada; inténtalo de nuevo.',
        }),
      },
      { status: 500 },
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      function sendEvent(event: ServerEvent) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      }

      sendEvent({
        type: 'start',
        total: validRecipients.length,
        loggedIn: Boolean(userId),
        ...(scheduledAt ? { scheduledFor: scheduledAt.toISOString() } : {}),
      });

      let sent = 0;
      let failed = 0;
      // Distinct delivery errors, for the event log (app_events).
      const failureReasons = new Set<string>();

      // Saves the verification record before the email goes out so the link
      // inside the email works immediately. Retries once on an ID collision.
      async function reserveVerifyId(name: string, email: string): Promise<string | null> {
        if (!supabaseService || !batchId) return null;
        for (let attempt = 0; attempt < 2; attempt++) {
          const candidateId = generateVerifyId(issuedDate);
          const { error } = await supabaseService.from('certificates_issued').insert({
            verify_id: candidateId,
            user_id: userId,
            batch_id: batchId,
            recipient_name: name,
            // Guests: never store the recipient's address.
            recipient_email: userId ? email : null,
            course_name: certificateName,
            issuer_name: issuerName,
            issued_date: issuedDateIso,
            expiry_date: expiryDateIso,
          });
          if (!error) return candidateId;
          if (error.code !== '23505') {
            console.error('certificates_issued insert failed:', error);
            return null;
          }
        }
        return null;
      }

      for (let i = 0; i < validRecipients.length; i++) {
        const recipient = validRecipients[i];
        const name = recipient.name.trim();
        const email = recipient.email.trim();
        let result: ResultEntry;
        let verifyId: string | null = null;

        try {
          const pdfBytes = await generateCertificatePdf({
            imageBuffer: baseImage,
            name,
            x: textConfig.x,
            y: textConfig.y,
            fontSize: textConfig.fontSize,
            color: textConfig.color,
            fontFamily: textConfig.fontFamily,
            extraFields,
          });

          verifyId = await reserveVerifyId(name, email);

          const message: MailMessage = {
            to: email,
            replyTo: senderReplyTo,
            subject: renderTemplate(emailConfig.subject, { name }),
            body: renderTemplate(emailConfig.body, { name }),
            attachments: [
              {
                filename: `certificate-${name.replace(/\s+/g, '-')}.pdf`,
                content: Buffer.from(pdfBytes),
                contentType: 'application/pdf',
              },
            ],
            verifyUrl: verifyId ? verifyUrlFor(verifyId) : undefined,
            linkedInUrl: verifyId ? linkedInRedirectFor(verifyId, 'add', 'email') : undefined,
            verifyId: verifyId ?? undefined,
            locale,
          };
          if (scheduledAt) {
            if (!verifyId || !supabaseService) throw new Error('Could not save the certificate record.');
            const built = buildMail(smtpConfig, message);
            const providerId = await scheduleEmail({
              from: built.from,
              to: built.to,
              subject: built.subject,
              html: built.html,
              text: built.text,
              replyTo: built.replyTo,
              attachments: built.attachments?.map((a) => ({ filename: a.filename, content: a.content })),
              scheduledAt,
            });
            // The provider's id is the only way to cancel this email later.
            const { error: idError } = await supabaseService
              .from('certificates_issued')
              .update({ provider_email_id: providerId })
              .eq('verify_id', verifyId);
            if (idError) {
              await cancelScheduledEmail(providerId).catch((err) =>
                console.error('Cancelling an untracked scheduled email failed:', err),
              );
              throw new Error('Could not save the scheduled email.');
            }
          } else {
            await sendMail(transporter, smtpConfig, message);
          }
          sent += 1;
          result = { email, name, status: 'ok', verifyId: verifyId ?? undefined };
        } catch (err) {
          failed += 1;
          failureReasons.add(err instanceof Error ? err.message : 'Unknown error');
          // The certificate was never delivered, so its verify record must go.
          if (verifyId && supabaseService) {
            await supabaseService.from('certificates_issued').delete().eq('verify_id', verifyId);
          }
          result = {
            email,
            name,
            status: 'error',
            error: err instanceof Error ? err.message : 'Unknown error',
          };
        }

        sendEvent({
          type: 'progress',
          completed: i + 1,
          total: validRecipients.length,
          result,
        });
      }

      if (failed > 0) {
        const reasons = Array.from(failureReasons).slice(0, 3);
        await logEvent('send.recipients_failed', {
          level: sent === 0 ? 'error' : 'warn',
          message: `${failed} of ${validRecipients.length} certificates failed: ${reasons.join(' | ')}`,
          path: '/api/send-emails',
          detail: { sent, failed, total: validRecipients.length },
          userId,
        });
      }

      let usage = quota;
      if (failed > 0) {
        usage = userId
          ? await consumeUserQuota(userId, -failed)
          : await consumeGuestQuota(ipHash, -failed);
      }
      await logSend({
        userId,
        ipHash,
        template: typeof templateKind === 'string' ? templateKind.slice(0, 40) : null,
        recipients: validRecipients.length,
        sent,
        failed,
        batchId,
      });

      sendEvent({
        type: 'done',
        sent,
        failed,
        usage: { used: usage.used, limit: usage.limit, remaining: usage.remaining },
        ...(scheduledAt && batchId ? { scheduledFor: scheduledAt.toISOString(), batchId } : {}),
      });

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
