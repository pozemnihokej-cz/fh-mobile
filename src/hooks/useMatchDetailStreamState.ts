import { useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@convex/_generated/api';
import { playEndOf, shootoutEndedAtOf } from '@convex/functions/_playEnd';
import { deriveMatchListLabel, deriveMatchStreamBadge, type MatchStreamBadgeState } from '@fh/schema';
import { useRerenderAt } from './useListClock';
import { useMatchStreamBadges } from './useMatchStreamBadges';

/** The slice of Convex `matches.getBySupabaseId` read here. */
interface DetailMatch {
  status: string;
  startedAt?: number | null;
  config?: { partType?: string } | null;
}

/**
 * spec-fan-detail-video-label D-1..D-3 — the stream state of the match detail's video: the same rule, facts and
 * match phase as the list card (`MatchCard`). `matches.getBySupabaseId` carries no `playEnd`, so it is computed here
 * by the list's own functions from the live state and the timeline the detail already subscribes to.
 *
 * `matchId` null = no video on the page: nothing is read. `timeline` undefined = not delivered yet.
 * `null` = no label: nothing was broadcast, or it is not known yet.
 */
export function useMatchDetailStreamState(
  tenantId: string | null | undefined,
  matchId: string | null,
  match: DetailMatch | null | undefined,
  timeline: Parameters<typeof shootoutEndedAtOf>[0] | undefined,
): MatchStreamBadgeState | null {
  const status = match?.status;
  const startedAt = match?.startedAt ?? null;
  const rows = useMemo(
    () => (matchId && status ? [{ supabaseId: matchId, status, startedAt }] : []),
    [matchId, status, startedAt],
  );
  const facts = useMatchStreamBadges(tenantId, rows).get(matchId ?? '');
  const liveState = useQuery(
    api.functions.matchControl.getLiveState,
    matchId && status !== 'completed' ? { matchId } : 'skip',
  );

  const decision = deriveMatchListLabel({
    status,
    startedAt,
    playEnd: playEndOf(liveState, match?.config?.partType, shootoutEndedAtOf(timeline ?? [])),
    broadcast: facts ?? null,
    now: Date.now(),
  });
  useRerenderAt(decision.nextChangeAt);

  // Without the end-of-play facts a match that is over would read as still in play.
  if (status !== 'completed' && (liveState === undefined || timeline === undefined)) return null;
  const { label } = decision;
  return deriveMatchStreamBadge(
    facts,
    label === 'playing' || label === 'broadcasting' ? 'live' : label != null ? 'finished' : 'scheduled',
  );
}
