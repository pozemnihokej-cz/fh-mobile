import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { youtubeStreamPreviewEnabled } from '../lib/releaseGate';
import {
  fetchBroadcastStarts,
  fetchPlayerSeason,
  type BroadcastStart,
  type PlayerSeason,
} from '../lib/adapters/playerMatches';

export type PlayerSeasonState =
  | { status: 'idle' | 'loading' | 'unknown' | 'error'; season: null }
  | { status: 'ready'; season: PlayerSeason };

/**
 * spec-fan-match-list-player-filter — one read per chosen player. A result counts only for the player it was read
 * for, so the render in which the player changes already says `loading`.
 */
export function usePlayerSeason(
  tenantId: string | null | undefined,
  playerId: string | null,
): PlayerSeasonState & { retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const key = tenantId && playerId ? `${tenantId}:${playerId}:${attempt}` : null;
  const [result, setResult] = useState<{ key: string; state: PlayerSeasonState } | null>(null);

  useEffect(() => {
    if (!key || !tenantId || !playerId) return;
    let cancelled = false;
    const settle = (state: PlayerSeasonState) => {
      if (!cancelled) setResult({ key, state });
    };
    fetchPlayerSeason(supabase, tenantId, playerId).then(
      (season) => settle(season ? { status: 'ready', season } : { status: 'unknown', season: null }),
      () => settle({ status: 'error', season: null }),
    );
    return () => {
      cancelled = true;
    };
  }, [key, tenantId, playerId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (!playerId) return { status: 'idle', season: null, retry };
  if (!result || result.key !== key) return { status: 'loading', season: null, retry };
  return { ...result.state, retry };
}

export interface BroadcastStartsState {
  /** `off`: the video preview is not released, or there is nothing to ask for. */
  status: 'off' | 'loading' | 'ready' | 'error';
  byMatch: ReadonlyMap<string, BroadcastStart>;
}

const NONE: ReadonlyMap<string, BroadcastStart> = new Map();

/** One batched read of where the recordings of these matches start. `revision` re-reads (a match just finished). */
export function useBroadcastStarts(
  tenantId: string | null | undefined,
  matchIds: readonly string[],
  revision = '',
): BroadcastStartsState {
  const idsKey = [...new Set(matchIds)].sort().join(',');
  const key = youtubeStreamPreviewEnabled() && tenantId && idsKey ? `${tenantId}:${revision}:${idsKey}` : null;
  const [result, setResult] = useState<{ key: string; state: BroadcastStartsState } | null>(null);

  useEffect(() => {
    if (!key || !tenantId) return;
    let cancelled = false;
    const settle = (state: BroadcastStartsState) => {
      if (!cancelled) setResult({ key, state });
    };
    fetchBroadcastStarts(supabase, tenantId, idsKey.split(',')).then(
      (byMatch) => settle({ status: 'ready', byMatch }),
      () => settle({ status: 'error', byMatch: NONE }),
    );
    return () => {
      cancelled = true;
    };
  }, [key, tenantId, idsKey]);

  if (!key) return { status: 'off', byMatch: NONE };
  return result?.key === key ? result.state : { status: 'loading', byMatch: NONE };
}
