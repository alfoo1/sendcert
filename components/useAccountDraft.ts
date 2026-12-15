'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { trackEvent } from '@/components/Analytics';
import {
  decideDraft,
  fromAccountDraft,
  sameDesign,
  toAccountParts,
  type AccountDraft,
  type DraftInput,
} from '@/lib/accountDraft';
import type { DesignDraft, DraftLink } from '@/lib/draft';
import type { Locale } from '@/lib/i18n';

// Waits for a pause in the editing: each save is a request.
const SAVE_DELAY_MS = 2500;
const ENDPOINT = '/api/account/draft';

export type AccountDraftStatus = 'off' | 'saving' | 'saved' | 'failed';

type SaveResult =
  | { revision: string }
  | { problem: 'conflict' | 'image_needed' | 'signed_out' | 'failed' };

async function fetchAccountDraft(locale: Locale): Promise<AccountDraft | null | 'unavailable'> {
  try {
    const res = await fetch(`${ENDPOINT}?locale=${locale}`, { cache: 'no-store' });
    if (!res.ok) return 'unavailable';
    return ((await res.json()) as { draft: AccountDraft | null }).draft;
  } catch {
    return 'unavailable';
  }
}

async function putAccountDraft(input: DraftInput): Promise<SaveResult> {
  try {
    const res = await fetch(ENDPOINT, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      // Lets a save started while leaving the page finish. Browsers cap these
      // requests at 64 KB, so only for the ones without an image.
      keepalive: input.image === undefined,
    });
    if (res.status === 401) return { problem: 'signed_out' };
    const body = (await res.json().catch(() => ({}))) as { revision?: string; error?: string };
    if (res.ok && body.revision) return { revision: body.revision };
    if (body.error === 'conflict' || body.error === 'image_needed') return { problem: body.error };
    return { problem: 'failed' };
  } catch {
    return { problem: 'failed' };
  }
}

/**
 * Keeps a signed-in user's design in progress in their account, next to the
 * browser autosave (which keeps working on its own if any of this fails).
 * lib/accountDraft.ts has the rules for when both copies exist.
 */
export function useAccountDraft({
  locale,
  active,
  design,
  busy,
  onOpen,
}: {
  locale: Locale;
  /** Signed in, and the browser's own draft has been read. */
  active: boolean;
  /** What is on screen; null until a template is chosen. */
  design: DesignDraft | null;
  busy: boolean;
  onOpen: (draft: DesignDraft) => void;
}) {
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<AccountDraftStatus>('off');
  // A different design in the account, waiting for the user to choose. Nothing
  // is saved to the account meanwhile.
  const [other, setOther] = useState<AccountDraft | null>(null);
  // Bumped when the link changes, so the browser copy is saved with it.
  const [linkVersion, setLinkVersion] = useState(0);

  // The account revision the design on screen comes from, the design as it was
  // then, and the image stored with it (undefined: unknown, send it again).
  const revision = useRef<string | null>(null);
  const baseline = useRef<DesignDraft | null>(null);
  const storedImage = useRef<string | null | undefined>(undefined);
  // Saves and deletes run one at a time, in order.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const latest = useRef({ design, busy, ready, onOpen });
  latest.current = { design, busy, ready, onOpen };

  const isClean = useCallback(
    (draft: DesignDraft | null) =>
      Boolean(draft && baseline.current && sameDesign(draft, baseline.current)),
    [],
  );

  const setSynced = useCallback((draft: DesignDraft | null, rev: string | null, image: string | null | undefined) => {
    baseline.current = draft;
    revision.current = rev;
    storedImage.current = image;
    setLinkVersion((v) => v + 1);
  }, []);

  const openAccountDraft = useCallback(
    (account: AccountDraft) => {
      const draft = fromAccountDraft(account);
      setSynced(draft, account.revision, account.image);
      latest.current.onOpen(draft);
      setStatus('saved');
    },
    [setSynced],
  );

  const settle = useCallback(
    (account: AccountDraft | null) => {
      const { design: onScreen, busy: isBusy } = latest.current;
      const decision = decideDraft({
        onScreen,
        account,
        baseRevision: revision.current,
        clean: isClean(onScreen),
        busy: isBusy,
      });
      if (decision === 'ask') {
        setReady(false);
        setOther(account);
        trackEvent('account_draft_conflict');
        return;
      }
      if (decision === 'open' && account) {
        openAccountDraft(account);
        trackEvent('account_draft_opened');
      } else if (decision === 'adopt' && account) {
        setSynced(onScreen, account.revision, account.image);
        setStatus('saved');
      } else {
        revision.current = account?.revision ?? null;
        storedImage.current = account ? account.image : undefined;
      }
      setOther(null);
      setReady(true);
    },
    [isClean, openAccountDraft, setSynced],
  );

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    fetchAccountDraft(locale).then((account) => {
      if (!cancelled && account !== 'unavailable') settle(account);
    });
    return () => {
      cancelled = true;
    };
  }, [active, locale, settle]);

  const save = useCallback(() => {
    queue.current = queue.current.then(async () => {
      // Twice at most: the second time with the image the account was missing.
      for (let attempt = 0; attempt < 2; attempt++) {
        const { design: draft, ready: canSave } = latest.current;
        if (!canSave || !draft || isClean(draft)) return;
        setStatus('saving');
        const { design: parts, image } = toAccountParts(draft);
        const result = await putAccountDraft({
          locale,
          baseRevision: revision.current,
          design: parts,
          ...(image === storedImage.current ? {} : { image }),
        });
        if ('revision' in result) {
          setSynced(draft, result.revision, image);
          setStatus('saved');
          return;
        }
        if (result.problem === 'image_needed') {
          revision.current = null;
          storedImage.current = undefined;
          continue;
        }
        if (result.problem === 'signed_out') {
          setReady(false);
          setStatus('off');
          return;
        }
        if (result.problem === 'conflict') {
          const account = await fetchAccountDraft(locale);
          if (account !== 'unavailable') {
            settle(account);
            return;
          }
        }
        setStatus('failed');
        return;
      }
      setStatus('failed');
    });
  }, [isClean, locale, setSynced, settle]);

  useEffect(() => {
    if (!ready || !design) return;
    if (isClean(design)) {
      setStatus(revision.current ? 'saved' : 'off');
      return;
    }
    setStatus('saving');
    const timer = setTimeout(save, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready, design, isClean, save]);

  // Leaving the tab saves right away; coming back, or back online, retries.
  useEffect(() => {
    if (!ready) return;
    document.addEventListener('visibilitychange', save);
    window.addEventListener('online', save);
    return () => {
      document.removeEventListener('visibilitychange', save);
      window.removeEventListener('online', save);
    };
  }, [ready, save]);

  /** Start from what the browser had stored about its last sync. */
  const restoreLink = useCallback((draft: DesignDraft) => {
    revision.current = draft.account?.revision ?? null;
    baseline.current = draft.account?.clean ? draft : null;
  }, []);

  /** What the browser copy should remember about the account. */
  const linkFor = useCallback(
    (draft: DesignDraft): DraftLink => ({ revision: revision.current, clean: isClean(draft) }),
    [isClean],
  );

  /**
   * "Start over": removes the account's copy too. While a choice is pending it
   * stays, since it is not the design being discarded.
   */
  const discard = useCallback(() => {
    if (!latest.current.ready) return;
    baseline.current = null;
    queue.current = queue.current.then(async () => {
      const rev = revision.current;
      if (rev) {
        await fetch(`${ENDPOINT}?locale=${locale}&revision=${rev}`, { method: 'DELETE' }).catch(() => {});
      }
      setSynced(null, null, undefined);
      setStatus('off');
    });
  }, [locale, setSynced]);

  const openOther = useCallback(() => {
    if (!other) return;
    openAccountDraft(other);
    setOther(null);
    setReady(true);
    trackEvent('account_draft_choice', { choice: 'account' });
  }, [openAccountDraft, other]);

  /** Keeps what is on screen; the next save replaces the account's copy. */
  const keepCurrent = useCallback(() => {
    if (!other) return;
    revision.current = other.revision;
    storedImage.current = other.image;
    setOther(null);
    setReady(true);
    trackEvent('account_draft_choice', { choice: 'screen' });
  }, [other]);

  return { status, other, openOther, keepCurrent, discard, restoreLink, linkFor, linkVersion };
}
