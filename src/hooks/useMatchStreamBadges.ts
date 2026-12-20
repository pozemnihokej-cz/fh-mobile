import { useMemo } from 'react';
import { useMatchStreamFacts } from '@fh/ui';
import { useMinuteBucket } from './useListClock';
import type { MatchStreamFacts } from '@fh/schema';
import { supabase } from '../lib/supabase';
import { youtubeStreamPreviewEnabled } from '../lib/releaseGate';

/** The slice of a fan list row the stream read keys on. */
export interface FanStreamBadgeRow {
  supabaseId: string | null | undefined;
  status: string;
  startedAt?: number | null;
}

/**
 * spec-match-list-youtube-stream-badge D6 — the public YouTube stream facts of the fan list's visible
 * matches: one batched anon read of `public_match_youtube_stream_states` (fallback:
 * `public_match_youtube_streams`), re-read when a row's status or kickoff changes (Convex pushes those)
 * and when the tab becomes visible; while a match is in play, once a minute (D-7). Skipped while the preview gate is off.
 */
export function useMatchStreamBadges(
  tenantId: string | null | undefined,
  rows: readonly FanStreamBadgeRow[],
): Map<string, MatchStreamFacts> {
  const enabled = youtubeStreamPreviewEnabled();
  // spec-operator-live-match-status-labels D-7: while a match is in play its broadcast can start or end
  // at any moment, so its signature carries a minute bucket — one re-read a minute, only then.
  const anyInPlay = rows.some(isInPlay);
  const bucket = useMinuteBucket(anyInPlay);
  const keyed = useMemo(
    () =>
      rows.map((r) => ({
        id: r.supabaseId,
        signature: `${r.status}:${r.startedAt ?? ''}${isInPlay(r) ? `:${bucket}` : ''}`,
      })),
    [rows, bucket],
  );
  return useMatchStreamFacts(supabase, tenantId, keyed, enabled);
}

/** A started match that is not completed or cancelled: its broadcast state may change any minute. */
function isInPlay(r: { status: string; startedAt?: number | null }): boolean {
  return r.startedAt != null && r.status !== 'completed' && r.status !== 'cancelled';
}
