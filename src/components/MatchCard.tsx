import { MatchCard as UIMatchCard } from '@fh/ui';
import { useRerenderAt } from '../hooks/useListClock';
import { deriveMatchListLabel, deriveMatchStreamBadge, type MatchPlayEnd, type MatchStreamFacts } from '@fh/schema';
import { toImageUrl } from '../lib/runtimeUrls';
import { IMAGE_SIZE } from '@fh/runtime-urls';
import { resolveDisplayTeamNames } from '../lib/teamNames';
import { completedFanScore, isFanSingleTeam } from '../lib/matchResult';
import { useTranslation } from '@fh/i18n';

/**
 * CHANGE-055 / mobile DS adoption: the styled presentation now lives in
 * `@fh/ui` (MatchCard). This module keeps the app-facing Convex row shape
 * (`MatchCardData`) and maps it onto the design-system component's
 * presentation props — including the club-over-team name/logo preference
 * (CHANGE-063).
 */
export interface MatchCardData {
  _id: string;
  supabaseId: string;
  homeTeamName: string;
  awayTeamName: string;
  /**
   * CHANGE-063 2026-06-06: parent club name when the team is linked to a club
   * (csph teams carry the category in the name, e.g. "Litice ženy"). Display
   * prefers `homeClubName ?? homeTeamName` because the competition row is
   * rendered next to the matchup — showing the category twice is duplicate.
   */
  homeClubName?: string | null;
  awayClubName?: string | null;
  /**
   * spec-fan-app-prod-cleanup-and-team-names D3: the curated team label from
   * Convex (`teams.shortName`, e.g. "Slavia B"). First choice of
   * `resolveDisplayTeamNames`; keeps a reserve team's letter.
   */
  homeTeamShortName?: string | null;
  awayTeamShortName?: string | null;
  homeClubLogo?: string | null;
  awayClubLogo?: string | null;
  homeTeamLogo?: string | null;
  awayTeamLogo?: string | null;
  leagueName?: string | null;
  location?: string | null;
  date: number;
  status: 'scheduled' | 'live' | 'completed' | string;
  /**
   * Actual kickoff (ms epoch) surfaced by Convex `matches.list` /
   * `getBySupabaseId` from `liveMatchState.started`. Drives the shared
   * `@fh/schema` liveness derivation (fan-app-live-status-derivation).
   */
  startedAt?: number | null;
  score?: { home?: number; away?: number };
  homeScore?: number;
  awayScore?: number;
  liveRunning?: boolean;
  /**
   * spec-operator-live-match-status-labels D-3: the end-of-play facts from Convex `matches.list`
   * (final period expiry, shoot-out state) the shared list label is decided from.
   */
  playEnd?: MatchPlayEnd | null;
  venue?: string | null;
  liveState?: { phase?: string };
  /**
   * spec-match-display-no-score-one-team-shootout D4: the timeline play record,
   * the mirrored Postgres result (null = none) and the shootout flag, from
   * Convex `matches.list`.
   */
  hasPlayRecord?: boolean;
  resultHomeScore?: number | null;
  resultAwayScore?: number | null;
  decidedByShootout?: boolean;
  homeTeamId?: string | null;
  awayTeamId?: string | null;
}

export function MatchCard({
  match,
  isStarred,
  onToggleStar,
  onClick,
  compact = false,
  hasYoutubeStream = false,
  streamFacts,
}: {
  match: MatchCardData;
  isStarred: boolean;
  onToggleStar: (e: React.MouseEvent) => void;
  onClick: () => void;
  /** CHANGE-194 Bug 2 — render the dense two-row list card. */
  compact?: boolean;
  /** Whether this match has an eligible current YouTube stream (test-gated). */
  hasYoutubeStream?: boolean;
  /**
   * spec-match-list-youtube-stream-badge D6 — the match's public YouTube stream facts (lists);
   * takes precedence over `hasYoutubeStream`.
   */
  streamFacts?: MatchStreamFacts;
}): JSX.Element {
  // spec-operator-live-match-status-labels D-1/D-6: the list label is the SAME shared decision Sport
  // Operator renders (`@fh/schema` deriveMatchListLabel) over the same Convex facts and stream facts;
  // the card re-renders by itself when a threshold passes (D-7).
  const decision = deriveMatchListLabel({
    status: match.status,
    startedAt: match.startedAt,
    playEnd: match.playEnd ?? null,
    broadcast: streamFacts ?? null,
    now: Date.now(),
  });
  useRerenderAt(decision.nextChangeAt);
  const label = decision.label;
  const liveness = label === 'playing' || label === 'broadcasting';
  const isAwaitingClosure = label === 'awaiting_closure';

  // Only show/pass score if the match is completed, genuinely live, or awaiting closure.
  // Scheduled fixtures must NOT show score (rendering 0:0 reads as a goalless draw).
  const isPlayedOrLive = match.status === 'completed' || label != null;

  // spec-match-display-no-score-one-team-shootout D5: a completed match takes
  // its score from completedFanScore (timeline for an OM-run match, the mirrored
  // result otherwise — none at all for a result-less one). Live and
  // awaiting-closure matches keep the timeline score.
  const isFinal = match.status === 'completed';
  const finalScore = isFinal ? completedFanScore(match) : null;
  const resolvedScore = isFinal
    ? (finalScore ?? undefined)
    : isPlayedOrLive
      ? (match.score ??
         (match.homeScore != null || match.awayScore != null
           ? { home: match.homeScore ?? 0, away: match.awayScore ?? 0 }
           : undefined))
      : undefined;
  const { t } = useTranslation();

  const { home: homeName, away: awayName } = resolveDisplayTeamNames(match);

  // spec-match-list-youtube-stream-badge D1: awaiting closure (and the list's "Ukončeno") counts as finished.
  const streamState = deriveMatchStreamBadge(
    streamFacts,
    liveness ? 'live' : label != null ? 'finished' : 'scheduled',
  );
  const youtubeStream = streamState ? { state: streamState, label: t(`fanYoutube.badge.${streamState}`) } : null;

  return (
    <UIMatchCard
      home={{
        name: homeName,
        // CHANGE-194 Bug 1 — resolve stored /storage/v1/assets/… paths to a
        // proxied public-object URL so real crests render (was raw → 404).
        logo: toImageUrl(match.homeClubLogo ?? match.homeTeamLogo, IMAGE_SIZE.logoList),
      }}
      away={{
        name: awayName,
        logo: toImageUrl(match.awayClubLogo ?? match.awayTeamLogo, IMAGE_SIZE.logoList),
      }}
      league={match.leagueName}
      location={match.venue ?? match.location}
      date={match.date}
      status={match.status}
      live={liveness}
      liveRunning={match.liveRunning}
      awaitingClosure={isAwaitingClosure}
      statusLabel={label}
      score={resolvedScore}
      phase={match.liveState?.phase}
      starred={isStarred}
      onToggleStar={onToggleStar}
      onClick={onClick}
      compact={compact}
      singleTeam={isFanSingleTeam(match)}
      hasYoutubeStream={hasYoutubeStream}
      youtubeStream={youtubeStream}
      // spec-sport-live-youtube-icon-size D2: the red YouTube icon at half its former size.
      redYoutubeIconScale={0.5}
      youtubeStreamLabel={t('fanYoutube.cardIndicatorLabel')}
      playedLabel={t('matchResult.played')}
      shootoutLabel={t('matchResult.shootoutShort')}
      shootoutTitle={t('matchResult.shootoutLong')}
    />
  );
}
