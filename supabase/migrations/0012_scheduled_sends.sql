-- SendCert 0012: scheduled sends ("send later").
--
-- Additive only: two nullable columns and one index. No new tables, no
-- backfills, no changes to existing data or policies. Existing rows keep
-- null in both columns, which means "sent right away".
--
-- How it works: a scheduled send is prepared at once (certificates and
-- verification records), and each email is handed to the email provider to
-- deliver at the chosen time. To cancel one before it goes out we need the
-- provider's id of that email.

-- When the send goes out. Null = it was sent immediately.
alter table public.certificate_batches
  add column if not exists scheduled_for timestamptz;

-- The email provider's id of the scheduled email (only for scheduled sends).
alter table public.certificates_issued
  add column if not exists provider_email_id text;

-- The dashboard looks up an account's sends that are still waiting.
create index if not exists certificate_batches_scheduled_idx
  on public.certificate_batches (user_id, scheduled_for)
  where scheduled_for is not null;
