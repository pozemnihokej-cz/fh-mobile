import { useMemo } from 'react';
import { useMatchStreamFacts } from '@fh/ui';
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
 * and when the tab becomes visible; never polls. Skipped while the preview gate is off.
 */
export function useMatchStreamBadges(
  tenantId: string | null | undefined,
  rows: readonly FanStreamBadgeRow[],
): Map<string, MatchStreamFacts> {
  const enabled = youtubeStreamPreviewEnabled();
  const keyed = useMemo(
    () => rows.map((r) => ({ id: r.supabaseId, signature: `${r.status}:${r.startedAt ?? ''}` })),
    [rows],
  );
  return useMatchStreamFacts(supabase, tenantId, keyed, enabled);
}
