-- SendCert 0013: the certificate design in progress, saved to the account.
--
-- Guests keep their draft in the browser only. A signed-in user's draft is
-- also saved here, so it can be continued from another browser or device.
-- One draft per user and language, like the browser copy. The recipient list
-- is never part of it.
--
-- Additive only: one new table, no changes to existing data.

create table if not exists public.design_drafts (
  user_id uuid not null references public.users(id) on delete cascade,
  locale text not null check (locale in ('en', 'es')),
  -- Changes on every save. A browser must name the revision it started from,
  -- so one device never silently overwrites what another one saved.
  revision uuid not null default gen_random_uuid(),
  -- { templateId, textConfig, content, extraFields, emailConfig }
  design jsonb not null,
  -- The only image a draft has, as a data URL: the uploaded design, or the
  -- logo placed on a built-in one. Apart from the JSON so that editing a text
  -- doesn't upload the image again.
  image text,
  saved_at timestamptz not null default now(),
  primary key (user_id, locale)
);

-- Server only (service role, after checking the session): RLS on, no policies.
alter table public.design_drafts enable row level security;
