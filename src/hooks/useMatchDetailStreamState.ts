import { useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@convex/_generated/api';
import { playEndOf, shootoutEndedAtOf } from '@convex/functions/_playEnd';
import { deriveMatchListLabel, deriveMatchStreamBadge, type MatchListLabel, type MatchStreamBadgeState } from '@fh/schema';
import { useRerenderAt } from './useListClock';
import { useMatchStreamBadges } from './useMatchStreamBadges';

/** The slice of Convex `matches.getBySupabaseId` read here. */
interface DetailMatch {
  status: string;
  startedAt?: number | null;
  config?: { partType?: string } | null;
}

/** How long a match in play waits for the state of its broadcast before it is named without it. */
const BROADCAST_WAIT_MS = 4_000;

export interface MatchDetailStreamState {
  /** The badge of the video; null = no label: nothing was broadcast, or it is not known yet. */
  badge: MatchStreamBadgeState | null;
  /** The state of the match as its list card names it; null = not started, undefined = not known yet. */
  label: MatchListLabel | null | undefined;
}

/**
 * spec-fan-detail-video-label D-1..D-3, spec-fan-header-state D-1..D-3 — the state of the match and of its video on the
 * match detail: the same rule, facts and match phase as the list card (`MatchCard`). `matches.getBySupabaseId` carries
 * no `playEnd`, so it is computed here by the list's own functions from the live state and the timeline the detail
 * already subscribes to.
 *
 * `hasVideo` false = no broadcast facts are read; undefined = it is not known yet whether there is a video.
 * `timeline` undefined = not delivered yet.
 */
export function useMatchDetailStreamState(
  tenantId: string | null | undefined,
  matchId: string | null | undefined,
  hasVideo: boolean | undefined,
  match: DetailMatch | null | undefined,
  timeline: Parameters<typeof shootoutEndedAtOf>[0] | undefined,
): MatchDetailStreamState {
  const status = match?.status;
  const startedAt = match?.startedAt ?? null;
  const rows = useMemo(
    () => (matchId && hasVideo && status ? [{ supabaseId: matchId, status, startedAt }] : []),
    [matchId, hasVideo, status, startedAt],
  );
  const facts = useMatchStreamBadges(tenantId, rows).get(matchId ?? '');
  const liveState = useQuery(
    api.functions.matchControl.getLiveState,
    matchId && status !== 'completed' ? { matchId } : 'skip',
  );

  const now = Date.now();
  const decision = deriveMatchListLabel({
    status,
    startedAt,
    playEnd: playEndOf(liveState, match?.config?.partType, shootoutEndedAtOf(timeline ?? [])),
    broadcast: facts ?? null,
    now,
  });
  const { label } = decision;
  useRerenderAt(decision.nextChangeAt);

  // Without the end-of-play facts a match that is over would read as still in play.
  const playKnown = status === 'completed' || (liveState !== undefined && timeline !== undefined);
  const badge = playKnown
    ? deriveMatchStreamBadge(
        facts,
        label === 'playing' || label === 'broadcasting' ? 'live' : label != null ? 'finished' : 'scheduled',
      )
    : null;

  // "Hraje se" is not said while it may turn out to be "Živě" a moment later.
  const inPlay = playKnown && label === 'playing';
  // The wait starts when the match is known to be in play, not when the page opens.
  const waitUntil = useMemo(() => Date.now() + BROADCAST_WAIT_MS, [matchId, inPlay]);
  const broadcastPending = inPlay && (hasVideo === undefined || (hasVideo && !facts)) && now < waitUntil;
  useRerenderAt(broadcastPending ? waitUntil : null);

  if (!status) return { badge, label: undefined };
  return { badge, label: label === null || (playKnown && !broadcastPending) ? label : undefined };
}
