import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isDraftLocale, isRevision, parseDraftInput, type AccountDraft } from '@/lib/accountDraft';
import { getLoggedInUserId } from '@/lib/session';
import { createServiceSupabaseClient, isSupabaseServiceConfigured } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The signed-in user's design in progress: one per language. Every query is
// limited to the user of the session; the table has no client access at all.

const TABLE = 'design_drafts';

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function unavailable(action: string, error: { code?: string; message?: string }) {
  console.error(`design draft ${action} failed:`, error.code, error.message);
  return reply({ error: 'unavailable' }, 503);
}

export async function GET(req: NextRequest) {
  const userId = await getLoggedInUserId();
  if (!userId) return reply({ error: 'signed_out' }, 401);
  if (!isSupabaseServiceConfigured()) return reply({ error: 'unavailable' }, 503);
  const locale = req.nextUrl.searchParams.get('locale');
  if (!isDraftLocale(locale)) return reply({ error: 'invalid' }, 400);

  const { data, error } = await createServiceSupabaseClient()
    .from(TABLE)
    .select('revision, saved_at, design, image')
    .eq('user_id', userId)
    .eq('locale', locale)
    .maybeSingle();
  if (error) return unavailable('read', error);
  const draft: AccountDraft | null = data && {
    revision: data.revision,
    savedAt: data.saved_at,
    design: data.design,
    image: data.image,
  };
  return reply({ draft });
}

/**
 * Saves on top of `baseRevision`. 409 `conflict` when the account has another
 * revision (saved from another device); 409 `image_needed` when the draft is
 * gone and the request relied on its image.
 */
export async function PUT(req: NextRequest) {
  const userId = await getLoggedInUserId();
  if (!userId) return reply({ error: 'signed_out' }, 401);
  if (!isSupabaseServiceConfigured()) return reply({ error: 'unavailable' }, 503);
  const input = parseDraftInput(await req.json().catch(() => null));
  if (input === 'too_large') return reply({ error: 'too_large' }, 413);
  if (input === 'invalid') return reply({ error: 'invalid' }, 400);

  const db = createServiceSupabaseClient();
  const { locale, baseRevision, design, image } = input;
  const revision = randomUUID();
  const row = { revision, design, saved_at: new Date().toISOString(), ...(image === undefined ? {} : { image }) };

  if (baseRevision) {
    const { data, error } = await db
      .from(TABLE)
      .update(row)
      .eq('user_id', userId)
      .eq('locale', locale)
      .eq('revision', baseRevision)
      .select('revision');
    if (error) return unavailable('update', error);
    if (data.length > 0) return reply({ revision });
    // Changed or deleted elsewhere: the insert below tells which.
  }

  // Without its image this can't become a new draft; a null says "no image".
  if (image === undefined) {
    const { data, error } = await db
      .from(TABLE)
      .select('revision')
      .eq('user_id', userId)
      .eq('locale', locale)
      .maybeSingle();
    if (error) return unavailable('read', error);
    return reply({ error: data ? 'conflict' : 'image_needed' }, 409);
  }

  const { error } = await db.from(TABLE).insert({ user_id: userId, locale, ...row });
  if (error?.code === '23505') return reply({ error: 'conflict' }, 409);
  if (error) return unavailable('insert', error);
  return reply({ revision });
}

/** Deletes the draft only if it is still the revision the caller knows. */
export async function DELETE(req: NextRequest) {
  const userId = await getLoggedInUserId();
  if (!userId) return reply({ error: 'signed_out' }, 401);
  if (!isSupabaseServiceConfigured()) return reply({ error: 'unavailable' }, 503);
  const locale = req.nextUrl.searchParams.get('locale');
  const revision = req.nextUrl.searchParams.get('revision');
  if (!isDraftLocale(locale) || !isRevision(revision)) return reply({ error: 'invalid' }, 400);

  const { error } = await createServiceSupabaseClient()
    .from(TABLE)
    .delete()
    .eq('user_id', userId)
    .eq('locale', locale)
    .eq('revision', revision);
  if (error) return unavailable('delete', error);
  return reply({ ok: true });
}
