import { useMemo, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@convex/_generated/api';
import {
  Box,
  Paper,
  Typography,
  Chip,
  Button,
  Snackbar,
  Stack,
  IconButton,
  Link,
  useTheme,
  alpha,
} from '@mui/material';
import {
  MatchScoreboard,
  MatchTimeline,
  MatchClock,
  LiveEventToast,
  EmptyState,
  MatchCardSkeleton,
  FhIcon,
  useTimeline,
  useLiveMatchClock,
  useTimelineEventBursts,
  typeScale,
  focusRing,
  StorageAvatar as Avatar,
} from '@fh/ui';
import {
  isMatchGenuinelyLive,
  MATCH_LIST_LABEL_TEXT,
  type MatchListLabel,
  staffPersonLabel,
  STAFF_ROLE_LABEL_CS,
  timelinePersonName,
  timelineStaffRole,
  isShootoutRow,
} from '@fh/schema';
import { toImageUrl } from '../lib/runtimeUrls';
import { IMAGE_SIZE } from '@fh/runtime-urls';
import { supabase } from '../lib/supabase';
import { useAsyncData } from '../lib/useAsyncData';
import {
  fetchLineup,
  fetchRefereeDetails,
  enrichReferees,
  formatRosterCount,
  groupLineup,
  isGuestSide,
  type Lineup,
  type LineupPlayer,
} from '../lib/adapters/lineup';
import { PlayerDetailModal } from './PlayerDetailModal';
import { formatPositionCz } from '../lib/playerUtils';
import { resolveDisplayTeamNames } from '../lib/teamNames';
import { completedFanScore, isFanSingleTeam, liveFanScore } from '../lib/matchResult';
import { buildMatchListHref, googleMapsDirectionsHref } from '../lib/matchListDeepLink';
import { useTenantContext } from '../routes/TenantContext';
import { childReadMatchId } from '../lib/matchReadId';
import { useMatchYoutubeStream } from '../hooks/useMatchYoutubeStreams';
import { useMatchDetailStreamState } from '../hooks/useMatchDetailStreamState';
import { useBroadcastStarts, usePlayerSeason } from '../hooks/usePlayerSeason';
import { playableSecond, playerEventLabel } from '../lib/playerSeason';
import { eventChipRowSx, PlayerEventChip } from './PlayerEvents';
import { useTranslation } from '@fh/i18n';

/** spec-fan-detail-video-label D-4: the chip's existing text for each state of the shared stream rule. */
const VIDEO_LABEL_KEY = { recording: 'complete', live: 'live', planned: 'scheduled' } as const;

export function MatchDetailView({
  matchId,
  starred,
  onToggleStar,
  playerId = null,
  initialEventAt = null,
  onStateLabel,
}: {
  matchId: string;
  /** spec-fan-match-list-player-filter D-10: the player whose goals and cards are highlighted. */
  playerId?: string | null;
  /** The event (its time) the video is prepared at; ignored unless it is playable. */
  initialEventAt?: number | null;
  starred: boolean;
  onToggleStar: (e: React.MouseEvent) => void;
  /** spec-fan-header-state D-1: the state of the match for the page header, so its facts are read once. */
  onStateLabel?: (label: MatchListLabel | null | undefined) => void;
}): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation();
  const { slug, tenantId } = useTenantContext();
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const [tunnelTab, setTunnelTab] = useState<'timeline' | 'overview' | 'roster'>('timeline');
  const [rosterSide, setRosterSide] = useState<'home' | 'guest'>('home');
  const [selectedPlayerModal, setSelectedPlayerModal] = useState<LineupPlayer | null>(null);
  const [selectedRefereeId, setSelectedRefereeId] = useState<string | null>(null);

  const handleTabChange = (tab: 'timeline' | 'overview' | 'roster') => {
    setTunnelTab(tab);
  };

  // ISSUE-199: an external id in the URL resolves inside the URL tenant, never across tenants.
  const match = useQuery(api.functions.matches.getBySupabaseId, {
    supabaseId: matchId,
    ...(tenantId ? { tenantId } : {}),
  });
  // ISSUE-212 / SPEC-208 D5: every child read (roster, timeline, clock, lineup) uses the resolved UUID (see
  // childReadMatchId), never the raw URL number.
  const canonicalMatchId = childReadMatchId(matchId, match);
  const youtubeStream = useMatchYoutubeStream(tenantId, canonicalMatchId);
  const matchConfig = useMemo(() => {
    if (!match) return undefined;
    const cfg = (match as any).config;
    return {
      partType: cfg?.partType,
      gameTime: cfg?.gameTime,
      pauseTimes: cfg?.pauseTimes,
      // spec-fu-eventtime-break-inclusive-readers-v2 D4: a completed match
      // lifts the timeline clock (a finished match never reaches POST).
      matchCompleted: (match as any).status === 'completed',
    };
  }, [match]);

  // Fan app is a read-only surface — use the display-only clock so we can't
  // accidentally fire operator mutations (start/pause/phase).
  const {
    time: elapsed,
    phase,
    // spec-fu-eventtime-break-inclusive-readers-v2: elapsed PLAYING seconds
    // (+Infinity in SO / POST), the scale a stored event `time` is on.
    timelineElapsed,
    running: isRunning,
    colonVisible,
    loaded: clockLoaded,
    cornerRunning,
    cornerTime,
  } = useLiveMatchClock(canonicalMatchId, matchConfig);
  const { events, derivedState, loaded: timelineLoaded } = useTimeline(canonicalMatchId, timelineElapsed);
  const { badge: streamState, label: stateLabel } = useMatchDetailStreamState(
    tenantId,
    canonicalMatchId,
    youtubeStream === undefined ? undefined : youtubeStream !== null,
    match as { status: string; startedAt?: number | null } | null | undefined,
    timelineLoaded ? (events ?? []) : undefined,
  );
  // Before the paint, so the header and the card never show two states.
  useLayoutEffect(() => onStateLabel?.(stateLabel), [onStateLabel, stateLabel]);
  const isLive = stateLabel === 'playing' || stateLabel === 'broadcasting';

  // spec-fan-match-list-player-filter D-8..D-10: where the recording starts and which events lie inside it.
  const videoMatchIds = useMemo(
    () => (youtubeStream && canonicalMatchId ? [canonicalMatchId] : []),
    [youtubeStream, canonicalMatchId],
  );
  const broadcasts = useBroadcastStarts(tenantId, videoMatchIds, (match as { status?: string } | null | undefined)?.status);
  const broadcast = canonicalMatchId ? broadcasts.byMatch.get(canonicalMatchId) : undefined;
  // A broadcast replaced between the two reads has other times: nothing is placed in the wrong video.
  const secondOf = (at: number | null | undefined): number | null =>
    broadcast && broadcast.broadcastId === youtubeStream?.broadcastId ? playableSecond(at, broadcast) : null;
  const [pressed, setPressed] = useState<{ at: number; count: number } | null>(null);
  useEffect(() => setPressed(null), [canonicalMatchId, initialEventAt]);
  const videoRef = useRef<HTMLDivElement | null>(null);
  const playedAt = pressed?.at ?? initialEventAt;
  const videoSecond = secondOf(playedAt);
  const playAt = (at: number) => {
    setPressed((prev) => ({ at, count: (prev?.count ?? 0) + 1 }));
    videoRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  };
  const videoPending = initialEventAt !== null && pressed === null && broadcasts.status === 'loading';

  const { season: playerSeason } = usePlayerSeason(tenantId, playerId);
  const playerEvents = playerSeason?.matches.find((m) => m.matchId === canonicalMatchId)?.events ?? [];
  const highlightedEventIds = useMemo(() => {
    const ids = new Set<string>();
    for (const own of playerSeason?.matches.find((m) => m.matchId === canonicalMatchId)?.events ?? []) {
      const rows = (events ?? []).filter(
        (e: { type: string; minute: number }) => e.type === own.type && (own.at !== null ? (e as { timestamp?: number }).timestamp === own.at : e.minute === own.minute),
      );
      // Two rows that cannot be told apart: neither is marked as this player's.
      if (rows.length === 1) ids.add(rows[0]._id);
    }
    return ids;
  }, [playerSeason, events, canonicalMatchId]);

  // Convex live query for match roster (OM parity — holds complete rosters)
  const rosterQuery = (api as any)?.functions?.roster?.list;
  const convexRoster = useQuery(
    rosterQuery ?? ('skip' as any),
    canonicalMatchId && rosterQuery ? { matchId: canonicalMatchId } : 'skip',
  );

  // Lineup fetch for the integrated in-tunnel roster tab — fallback to Supabase / Convex HTTP
  const { data: lineupData, loading: lineupLoading } = useAsyncData(
    () => fetchLineup(supabase, canonicalMatchId as string),
    [canonicalMatchId],
    Boolean(canonicalMatchId),
  );
  const { data: refereeDetails } = useAsyncData(async () => ({
    tenantId,
    matchId: canonicalMatchId,
    rows: await fetchRefereeDetails(supabase, tenantId as string, canonicalMatchId as string),
  }), [tenantId, canonicalMatchId], Boolean(tenantId && canonicalMatchId));
  const currentRefereeDetails = refereeDetails?.tenantId === tenantId && refereeDetails?.matchId === canonicalMatchId
    ? refereeDetails.rows : [];
  useEffect(() => {
    setSelectedRefereeId(null);
    setSelectedPlayerModal(null);
  }, [tenantId, canonicalMatchId]);
  const hasConvexRoster = Array.isArray(convexRoster) && convexRoster.length > 0;
  const lineup = useMemo<Lineup>(() => {
    if (hasConvexRoster) {
      return enrichReferees(groupLineup(convexRoster as any), currentRefereeDetails);
    }
    return enrichReferees(lineupData ?? { home: [], guest: [], referees: [] }, currentRefereeDetails);
  }, [hasConvexRoster, convexRoster, lineupData, currentRefereeDetails]);
  const selectedReferee = lineup.referees.find((referee) => referee.id === selectedRefereeId) ?? null;
  // The roster is known once Convex delivered rows, the fallback returned rows,
  // or BOTH sources have answered. A fallback that settles empty while the
  // Convex subscription is still connecting proves nothing yet.
  const fallbackHasRoster =
    !!lineupData && lineupData.home.length + lineupData.guest.length + lineupData.referees.length > 0;
  const rosterResolved = hasConvexRoster || fallbackHasRoster || (convexRoster !== undefined && !lineupLoading);
  const homeCount = formatRosterCount(lineup.home);
  const guestCount = formatRosterCount(lineup.guest);
  const currentPlayers = rosterSide === 'home' ? lineup.home : lineup.guest;
  const fieldPlayers = useMemo(() => currentPlayers.filter((p) => !p.isCoach), [currentPlayers]);
  const coaches = useMemo(() => currentPlayers.filter((p) => p.isCoach), [currentPlayers]);

  // Fan notification surface: a Snackbar fires every time a new
  // highlightable event becomes time-visible.
  const { current: latestBurst } = useTimelineEventBursts(events, timelineElapsed, {
    durationMs: 6_000,
    types: ['goal', 'card', 'shootout_goal'],
    loaded: timelineLoaded,
    clockReady: clockLoaded,
  });

  /**
   * spec-coach-card-name-in-match-report D-5: a card given to staff names the role,
   * "Kraus Jaroslav (trenér)"; any other row keeps the text it showed before.
   */
  const timelinePersonLabel = (ev: { type?: string; playerName?: string | null; event?: unknown } | undefined, fallback: string): string => {
    const role = ev ? timelineStaffRole(ev) : null;
    return role
      ? staffPersonLabel(timelinePersonName(ev?.playerName), role, t(`operator.events.staffRole.${role}`, STAFF_ROLE_LABEL_CS[role]))
      : fallback;
  };

  const isUnknownPlayer = (label?: string | null): boolean => {
    if (!label) return true;
    const parts = label.trim().split(' - ').map((p) => p.trim());
    return parts.every((p) => p === '' || p === '?');
  };

  const [activeNotification, setActiveNotification] = useState<typeof latestBurst | null>(null);
  useEffect(() => {
    if (latestBurst && !isUnknownPlayer(latestBurst.event.playerName)) {
      setActiveNotification(latestBurst);
    }
  }, [latestBurst?.firedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // spec-fan-header-state D-5: three hours from kickoff the clock and the score are shown. This names no state.
  const showsClock = isMatchGenuinelyLive({
    status: (match as { status?: string } | null | undefined)?.status,
    scheduledDate: (match as { date?: number } | null | undefined)?.date,
    startedAt: (match as { startedAt?: number | null } | null | undefined)?.startedAt ?? null,
    now: Date.now(),
  });

  // When match has no timeline events and is not live, roster is the primary interesting tab
  const hasTimelineEvents = events && events.length > 0;
  useEffect(() => {
    if (!showsClock && !hasTimelineEvents && timelineLoaded) {
      setTunnelTab('roster');
    }
  }, [showsClock, hasTimelineEvents, timelineLoaded]);

  const matchDateStr = useMemo(() => {
    if (!match?.date) return '';
    const d = new Date(match.date);
    return d.toLocaleDateString('cs-CZ', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [match?.date]);

  if (match === undefined) {
    return (
      <Box sx={{ py: 2 }}>
        <MatchCardSkeleton count={1} />
      </Box>
    );
  }
  if (match === null) {
    return (
      <EmptyState
        icon={<FhIcon name="hockey" sx={{ fontSize: 44 }} />}
        title="Zápas nenalezen"
        description="Tento zápas neexistuje nebo byl odstraněn."
      />
    );
  }

  // PRD-072: the competition and the venue link to the match list filtered to them (stable ids, name fallback);
  // the venue gets a Google Maps action when its coordinates or address are known.
  const linkIds = match as unknown as { venueId?: string | null; leagueId?: string | null };
  const competitionHref = match.leagueName
    ? buildMatchListHref(slug, { leagueId: linkIds.leagueId, leagueName: match.leagueName })
    : null;
  const venueHref = match.location
    ? buildMatchListHref(slug, { venueId: linkIds.venueId, venueName: match.location })
    : null;
  const venueInfo = (match as unknown as { venueInfo?: { name: string; address: string | null; gps: string | null } | null })
    .venueInfo;
  const mapsHref = googleMapsDirectionsHref(venueInfo);
  const venueLabel = match.location || venueInfo?.name || 'místo konání';

  // spec-fan-live-match-detail-usability Spec-AC-04/05: one treatment for all
  // three tabs. A white pill with a near-black label reads on every stop of the
  // green LIVE stage (the tenant primary does not: 1.01:1 measured), the fill
  // itself separates active from inactive, and the white focus ring shows on
  // the stage where the primary-coloured default ring does not.
  // Hover keeps the resting fill: any white wash under the white inactive label
  // drops it below 4.5:1 on the brightest stage stop (alpha 0.1 measured 4.17:1),
  // so an inactive tab signals hover with its border only.
  const matchTabSx = (active: boolean) => ({
    minHeight: 44, minWidth: 44,
    py: 0.8,
    borderRadius: '10px',
    bgcolor: active ? theme.palette.common.white : 'transparent',
    color: active ? theme.palette.grey[900] : theme.palette.common.white,
    border: `1px solid ${active ? theme.palette.common.white : 'transparent'}`,
    fontWeight: active ? 900 : 700,
    fontSize: '0.82rem',
    textTransform: 'none',
    transition: 'all 0.15s ease',
    '&:hover': { bgcolor: active ? theme.palette.common.white : 'transparent', borderColor: active ? theme.palette.common.white : alpha(theme.palette.common.white, 0.6) },
    '&:focus-visible, &.Mui-focusVisible': {
      outline: `3px solid ${theme.palette.common.white}`,
      outlineOffset: '2px',
    },
  });

  const matchTabs: Array<{ id: 'timeline' | 'overview' | 'roster'; label: string }> = [
    { id: 'timeline', label: 'Průběh' },
    { id: 'overview', label: 'Přehled' },
    { id: 'roster', label: 'Soupisky' },
  ];

  const renderRefereeRow = (r: LineupPlayer): JSX.Element => {
    const refereeImage = toImageUrl(r.image, IMAGE_SIZE.photo);
    return (
      <Box
        key={r.id || r.name}
        component="button"
        type="button"
        onClick={() => setSelectedRefereeId(r.id)}
        aria-label={`Detail rozhodčího ${r.name}`}
        data-testid="referee-row"
        sx={{
          minHeight: 44,
          width: '100%',
          textAlign: 'left',
          font: 'inherit',
          cursor: 'pointer',
          ...focusRing(theme),
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          px: 1.5,
          py: 0.85,
          borderRadius: '14px',
          bgcolor: alpha(theme.palette.common.white, 0.04),
          border: `1px solid ${alpha(theme.palette.common.white, 0.06)}`,
        }}
      >
        <Avatar
          src={refereeImage ?? undefined}
          alt={r.name}
          sx={{
            width: 36,
            height: 36,
            borderRadius: '10px',
            bgcolor: alpha(theme.palette.common.white, 0.08),
            color: 'common.white',
            flexShrink: 0,
            border: `1px solid ${alpha(theme.palette.common.white, 0.12)}`,
          }}
        >
          <FhIcon name="roster" inline sx={{ fontSize: '1rem' }} />
        </Avatar>
        <Typography
          sx={{
            ...typeScale.body,
            flex: 1,
            fontSize: '0.88rem',
            fontWeight: 700,
            color: 'common.white',
            minWidth: 0,
          }}
          noWrap
        >
          {r.name}
        </Typography>
        <Typography data-testid="referee-club" sx={{ fontSize: '0.82rem', color: 'text.secondary', textAlign: 'right', maxWidth: '45%', overflowWrap: 'anywhere' }}>
          {r.clubName || '—'}
        </Typography>
      </Box>
    );
  };

  const refereesSection = (
    <Box data-testid="match-referees" sx={{ mb: 3 }}>
      <Typography
        component="h3"
        variant="caption"
        sx={{ color: 'text.secondary', fontWeight: 800, letterSpacing: '0.05em', display: 'block', mb: 1, textTransform: 'uppercase' }}
      >
        Rozhodčí
      </Typography>
      {lineup.referees.length > 0 ? (
        <Stack spacing={0.75}>{lineup.referees.map((r) => renderRefereeRow(r))}</Stack>
      ) : (
        <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.82rem' }}>
          {rosterResolved ? 'Rozhodčí zatím nebyli zveřejněni.' : 'Načítám rozhodčí…'}
        </Typography>
      )}
    </Box>
  );

  const renderPlayerRow = (p: LineupPlayer): JSX.Element => {
    const positionLabel = formatPositionCz(p.position, p.isCoach);
    const imageUrl = toImageUrl(p.image, IMAGE_SIZE.photo);
    const isGuest = isGuestSide(p.side);
    const accent = isGuest ? theme.palette.info.main : theme.palette.primary.main;

    return (
      <Box
        key={p.id}
        data-testid="lineup-player"
        onClick={() => setSelectedPlayerModal(p)}
        role="button"
        tabIndex={0}
        aria-label={`Detail hráče ${p.name}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            setSelectedPlayerModal(p);
          }
        }}
        sx={{
          minHeight: 44,
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          px: 1.5,
          py: 0.85,
          borderRadius: '14px',
          bgcolor: alpha(theme.palette.common.white, 0.04),
          border: `1px solid ${alpha(theme.palette.common.white, 0.06)}`,
          cursor: 'pointer',
          transition: 'all 0.15s ease',
          '&:hover': {
            bgcolor: alpha(theme.palette.common.white, 0.08),
            borderColor: alpha(accent, 0.35),
            transform: 'translateX(2px)',
          },
          ...focusRing(theme),
        }}
      >
        {/* Avatar with player photo or jersey number fallback */}
        <Avatar
          src={imageUrl || undefined}
          alt={p.name}
          sx={{
            width: 36,
            height: 36,
            borderRadius: '10px',
            bgcolor: alpha(theme.palette.common.white, 0.08),
            color: 'common.white',
            fontWeight: 900,
            fontSize: '0.85rem',
            flexShrink: 0,
            border: `1px solid ${alpha(theme.palette.common.white, 0.12)}`,
          }}
        >
          {p.isCoach ? (
            <FhIcon name="roster" inline sx={{ fontSize: '1rem' }} />
          ) : (
            p.jersey || '–'
          )}
        </Avatar>

        {/* Jersey number slot — always reserve space so names never jump left when player has no number */}
        <Typography
          sx={{
            ...typeScale.bodyStrong,
            fontSize: '0.82rem',
            fontVariantNumeric: 'tabular-nums',
            fontWeight: 900,
            color: alpha(theme.palette.common.white, 0.6),
            minWidth: 24,
            textAlign: 'center',
            flexShrink: 0,
            userSelect: 'none',
          }}
        >
          {p.isCoach ? '' : p.jersey || ''}
        </Typography>

        {/* Player Name */}
        <Typography
          sx={{
            ...typeScale.body,
            flex: 1,
            fontSize: '0.88rem',
            fontWeight: 700,
            color: 'common.white',
            minWidth: 0,
          }}
          noWrap
        >
          {p.name}
        </Typography>

        {/* Chips */}
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
          {p.isCaptain && (
            <Chip
              label="C"
              size="small"
              sx={{
                height: 20,
                fontSize: '0.62rem',
                fontWeight: 900,
                bgcolor: alpha(accent, 0.2),
                color: accent,
                border: `1px solid ${alpha(accent, 0.4)}`,
                '& .MuiChip-label': { px: 0.75 },
              }}
            />
          )}
          {positionLabel && (
            <Chip
              label={positionLabel}
              size="small"
              sx={{
                height: 20,
                fontSize: '0.65rem',
                fontWeight: 600,
                bgcolor: alpha(theme.palette.common.white, 0.06),
                color: 'text.secondary',
                border: `1px solid ${alpha(theme.palette.common.white, 0.08)}`,
                '& .MuiChip-label': { px: 0.75 },
              }}
            />
          )}
        </Stack>
      </Box>
    );
  };

  const { home: displayHome, away: displayAway } = resolveDisplayTeamNames(match);

  const handleTimelineItemClick = (event: any) => {
    if (!event?.playerName || isUnknownPlayer(event.playerName)) return;
    const raw = String(event.playerName).trim();
    const hasDash = raw.includes(' - ');
    const jerseyPart = hasDash ? raw.split(' - ')[0].trim() : null;
    const namePart = hasDash ? raw.split(' - ')[1].trim() : timelinePersonName(raw);

    const isEventGuest = isGuestSide(event.side);
    // spec-coach-card-name-in-match-report: a staff card opens the coach, a player card a
    // player — match 80032 has a coach and a player of the same name on one side.
    const sideAll = isEventGuest ? lineup.guest : lineup.home;
    const staffCard = timelineStaffRole(event) !== null;
    const sidePlayers = sideAll.filter((p) => p.isCoach === staffCard).length > 0
      ? sideAll.filter((p) => p.isCoach === staffCard)
      : sideAll;
    const nameLower = namePart ? namePart.toLowerCase().trim() : '';

    // Prioritize name matches so players sharing jersey numbers are accurately identified
    let matched = nameLower
      ? sidePlayers.find((p) => p.name && p.name.toLowerCase().trim() === nameLower)
      : undefined;

    if (!matched && nameLower) {
      matched = sidePlayers.find((p) => {
        if (!p.name) return false;
        const pNorm = p.name.toLowerCase().trim();
        return pNorm.includes(nameLower) || nameLower.includes(pNorm);
      });
    }

    if (!matched && jerseyPart) {
      matched = sidePlayers.find((p) => p.jersey && p.jersey.trim() === jerseyPart);
    }

    const targetPlayer: LineupPlayer = matched ?? {
      id: event._id || `ev-player-${Date.now()}`,
      name: namePart || 'Hráč',
      jersey: jerseyPart,
      position: null,
      isCaptain: false,
      isCoach: false,
      isGoalkeeper: false,
      isPlayer: true,
      image: event.playerImage || event.image || null,
      side: isEventGuest ? 'guest' : 'home',
    };

    setSelectedPlayerModal(targetPlayer);
  };

  return (
    <Box>
      {/* Detail scoreboard header — compact OM-style banner */}
      <Box sx={{ mb: 2.5 }} data-testid="match-detail-scoreboard">
        <MatchScoreboard
          compact
          live={isLive}
          league={match.leagueName}
          home={{ name: displayHome, logo: toImageUrl(match.homeClubLogo ?? match.homeTeamLogo, IMAGE_SIZE.logoHeader) }}
          away={{ name: displayAway, logo: toImageUrl(match.awayClubLogo ?? match.awayTeamLogo, IMAGE_SIZE.logoHeader) }}
          // spec-match-display-no-score-one-team-shootout D5/D6: a completed
          // match shows its final score (the live-derived timeline for an OM-run
          // match, the mirrored result otherwise) with the shootout line, or the
          // played label instead of a made-up 0 : 0. A live / in-progress match
          // shows liveFanScore — the header's value, every recorded goal — never
          // the clock-bounded recount, which hid a goal stamped ahead of the
          // clock (spec-fan-live-score-header-card-mismatch).
          score={
            match.status === 'completed'
              ? completedFanScore(match, { home: derivedState.score.home, away: derivedState.score.away })
              : showsClock || match.status === 'in_progress'
                ? liveFanScore(match)
                : null
          }
          placeholder={match.status === 'completed' ? t('matchResult.played') : undefined}
          shootoutLabel={t('matchResult.shootoutLong')}
          singleTeam={isFanSingleTeam(match)}
          dateLabel={matchDateStr}
          location={match.location}
          starred={starred}
          onToggleStar={onToggleStar}
          clock={
            showsClock ? (
              <MatchClock
                seconds={elapsed}
                phase={phase}
                isRunning={isRunning}
                colonVisible={colonVisible}
                cornerRunning={cornerRunning}
                cornerTime={cornerTime}
                variant="fancy"
              />
            ) : stateLabel === undefined ? undefined : (
              <Chip
                label={
                  match.status === 'completed'
                    ? 'KONEC ZÁPASU'
                    : stateLabel === null ? 'NAPLÁNOVÁNO' : MATCH_LIST_LABEL_TEXT[stateLabel]
                }
                sx={{
                  textTransform: 'uppercase',
                  bgcolor: alpha(theme.palette.common.white, 0.1),
                  color: '#fff',
                  fontWeight: 900,
                  letterSpacing: '0.05em',
                  fontSize: '0.65rem',
                  height: 24,
                }}
              />
            )
          }
        />
      </Box>

      {/* Visible YouTube stream preview + click-through (test-gated) */}
      {youtubeStream && (() => {
        const isStreamLive = streamState === 'live';
        return (
        <Box ref={videoRef} data-testid="match-youtube-preview" sx={{ mb: 3 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1.5 }}>
            <Typography
              variant="subtitle2"
              sx={{ fontWeight: 900, color: 'text.primary', display: 'flex', alignItems: 'center', gap: 1 }}
            >
              <FhIcon name="youtube" inline sx={{ color: 'error.main' }} />
              {t('fanYoutube.sectionTitle')}
            </Typography>
            {streamState && (
              <Chip
                data-testid="match-youtube-status"
                size="small"
                label={t(`fanYoutube.status.${VIDEO_LABEL_KEY[streamState]}`)}
                sx={{
                  height: 22,
                  fontWeight: 900,
                  fontSize: '0.68rem',
                  letterSpacing: '0.04em',
                  bgcolor: isStreamLive
                    ? alpha(theme.palette.error.main, 0.2)
                    : alpha(theme.palette.common.white, 0.1),
                  color: isStreamLive ? 'error.light' : 'common.white',
                  border: `1px solid ${
                    isStreamLive
                      ? alpha(theme.palette.error.main, 0.45)
                      : alpha(theme.palette.common.white, 0.15)
                  }`,
                }}
              />
            )}
          </Box>

          <Paper
            elevation={4}
            sx={{
              position: 'relative',
              paddingTop: '56.25%',
              overflow: 'hidden',
              bgcolor: 'common.black',
              borderRadius: '20px',
              border: `1px solid ${alpha(theme.palette.common.white, 0.08)}`,
              boxShadow: `0 12px 40px ${alpha(theme.palette.common.black, 0.5)}`,
            }}
          >
            <iframe
              // A new element per press: the same event pressed again starts again.
              key={pressed?.count ?? 0}
              data-testid="match-youtube-iframe"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                border: 0,
              }}
              src={
                videoPending
                  ? undefined
                  : videoSecond === null
                    ? youtubeStream.embedUrl
                    : `${youtubeStream.embedUrl}?autoplay=${pressed ? 1 : 0}&start=${videoSecond}`
              }
              title={t('fanYoutube.playerTitle')}
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          </Paper>

          {playerSeason && playerEvents.length > 0 && (
            <Box
              role="group"
              aria-label={t('fanYoutube.playerEvents', { name: playerSeason.name })}
              data-testid="match-player-events"
              sx={{ ...eventChipRowSx, mt: 1.5 }}
            >
              {playerEvents.map((event, i) => (
                <PlayerEventChip
                  key={i}
                  event={event}
                  active={videoSecond !== null && event.at === playedAt}
                  onPlay={secondOf(event.at) === null ? undefined : () => playAt(event.at!)}
                />
              ))}
            </Box>
          )}

          <Button
            fullWidth
            data-testid="match-youtube-open"
            variant="outlined"
            color="inherit"
            startIcon={<FhIcon name="youtube" />}
            href={videoSecond === null ? youtubeStream.youtubeUrl : `${youtubeStream.youtubeUrl}&t=${videoSecond}s`}
            target="_blank"
            rel="noopener noreferrer"
            sx={{
              mt: 1.5,
              minHeight: 44,
              borderRadius: '14px',
              py: 1.2,
              fontWeight: 800,
              fontSize: '0.85rem',
              bgcolor: alpha(theme.palette.common.white, 0.03),
              borderColor: alpha(theme.palette.common.white, 0.1),
              '&:hover': {
                bgcolor: alpha(theme.palette.common.white, 0.08),
                borderColor: alpha(theme.palette.common.white, 0.2),
              },
              ...focusRing(theme),
            }}
          >
            {t(videoSecond === null ? 'fanYoutube.openOnYoutube' : 'fanYoutube.openOnYoutubeAt')}
          </Button>
        </Box>
        );
      })()}

      {/* Segmented Tunnel Navigation Tabs */}
      <Box
        ref={tabBarRef}
        data-testid="match-detail-tabs"
        sx={{
          display: 'flex',
          bgcolor: alpha(theme.palette.common.white, 0.05),
          p: 0.5,
          borderRadius: '14px',
          mb: 3,
          border: `1px solid ${alpha(theme.palette.common.white, 0.08)}`,
          scrollMarginTop: { xs: '64px', sm: '76px' },
        }}
      >
        {matchTabs.map((tab) => (
          <Button
            key={tab.id}
            fullWidth
            aria-pressed={tunnelTab === tab.id}
            disableRipple
            onClick={() => handleTabChange(tab.id)}
            sx={{ ...focusRing(theme), ...matchTabSx(tunnelTab === tab.id) }}
          >
            {tab.label}
          </Button>
        ))}
      </Box>

      {/* Tab: Průběh (Timeline) */}
      {tunnelTab === 'timeline' && (
        <Box sx={{ mb: 4 }}>
          {/* Active Penalties strip */}
          {derivedState.activeSuspensions && derivedState.activeSuspensions.length > 0 && (
            <Paper
              elevation={0}
              sx={{
                p: 1.75,
                mb: 2.5,
                borderRadius: '16px',
                bgcolor: alpha(theme.palette.warning.main, 0.12),
                border: `1px solid ${alpha(theme.palette.warning.main, 0.35)}`,
              }}
            >
              <Typography
                variant="caption"
                sx={{
                  color: theme.palette.warning.light ?? '#ffd600',
                  fontWeight: 900,
                  letterSpacing: '0.08em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                  mb: 1.25,
                }}
              >
                <FhIcon name="timer" inline sx={{ fontSize: '1rem' }} />
                AKTUÁLNĚ VYLOUČENÍ
              </Typography>
              <Stack spacing={1}>
                {derivedState.activeSuspensions.map((s) => {
                  const min = Math.floor(s.remainingSeconds / 60);
                  const sec = s.remainingSeconds % 60;
                  const timeStr = `${min}:${sec.toString().padStart(2, '0')}`;
                  const teamName = s.side === 'home'
                    ? displayHome
                    : displayAway;
                  return (
                    <Box key={s.id} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Box
                          sx={{
                            width: 10,
                            height: 14,
                            borderRadius: '3px',
                            bgcolor: s.cardColor === 'yellow' ? '#ffd600' : s.cardColor === 'green' ? '#4caf50' : '#ff5252',
                          }}
                        />
                        <Typography variant="body2" sx={{ fontWeight: 800, color: 'common.white', fontSize: '0.85rem' }}>
                          {timelinePersonLabel(events?.find((e: any) => e._id === s.id) ?? { type: 'card', playerName: s.player }, s.player || 'Hráč')} <Typography component="span" sx={{ color: 'text.secondary', fontSize: '0.78rem' }}>({teamName})</Typography>
                        </Typography>
                      </Box>
                      <Chip
                        label={`Zbývá ${timeStr}`}
                        size="small"
                        sx={{
                          height: 22,
                          fontWeight: 900,
                          fontSize: '0.72rem',
                          bgcolor: alpha(theme.palette.warning.main, 0.25),
                          color: theme.palette.warning.light ?? '#ffd600',
                          border: `1px solid ${alpha(theme.palette.warning.main, 0.4)}`,
                        }}
                      />
                    </Box>
                  );
                })}
              </Stack>
            </Paper>
          )}

          <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 900, color: 'text.primary', display: 'flex', alignItems: 'center', gap: 1.25, letterSpacing: '0.04em' }}>
            <Box sx={{ width: 4, height: 16, bgcolor: 'primary.main', borderRadius: 1 }} />
            ČASOVÁ OSA UTKÁNÍ
          </Typography>

          <MatchTimeline
            events={events}
            homeTeamName={displayHome}
            homeTeamLogo={match.homeClubLogo ?? match.homeTeamLogo}
            awayTeamName={displayAway}
            awayTeamLogo={match.awayClubLogo ?? match.awayTeamLogo}
            partType={matchConfig?.partType}
            gameTime={matchConfig?.gameTime}
            variant="fancy"
            activeSuspensions={derivedState.activeSuspensions}
            onItemClick={handleTimelineItemClick}
            highlightedEventIds={highlightedEventIds}
            renderEventAction={(event) => {
              const at = (event as { timestamp?: number }).timestamp;
              if ((event.type !== 'goal' && event.type !== 'card') || isShootoutRow(event) || secondOf(at) === null) return null;
              const label = playerEventLabel({ type: event.type, minute: event.minute, card: event.event?.card ?? null, at: at! });
              return (
                <Button
                  data-testid={`timeline-play-${event._id}`}
                  aria-label={t('fanYoutube.playEventLabel', { event: label })}
                  onClick={() => playAt(at!)}
                  startIcon={<FhIcon name="play" inline />}
                  sx={{ minHeight: 44, px: 1.25, fontWeight: 800, color: 'error.light', textTransform: 'none', ...focusRing(theme) }}
                >
                  {t('fanYoutube.playEvent')}
                </Button>
              );
            }}
          />
        </Box>
      )}

      {/* Tab: Přehled (Overview) */}
      {tunnelTab === 'overview' && (
        <Box sx={{ mb: 4 }}>
          <Paper
            data-testid="match-info-card"
            elevation={0}
            sx={{
              p: 2,
              mb: 3,
              borderRadius: '16px',
              bgcolor: alpha(theme.palette.common.white, 0.04),
              border: `1px solid ${alpha(theme.palette.common.white, 0.08)}`,
            }}
          >
            <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 800, letterSpacing: '0.05em', display: 'block', mb: 1 }}>
              INFORMACE O UTKÁNÍ
            </Typography>
            <Stack spacing={1.25}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.82rem' }}>Soutěž</Typography>
                <InfoValueLink href={competitionHref}>{match.leagueName || '—'}</InfoValueLink>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.82rem' }}>Datum a čas</Typography>
                <Typography variant="body2" sx={{ fontWeight: 800, color: 'common.white', fontSize: '0.82rem' }}>{matchDateStr || '—'}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.82rem' }}>Místo konání</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
                  <InfoValueLink href={venueHref}>{match.location || 'Není uvedeno'}</InfoValueLink>
                  {mapsHref && (
                    <IconButton
                      component="a"
                      href={mapsHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      size="small"
                      aria-label={`Navigovat na ${venueLabel} v Google Mapách`}
                      data-testid="venue-maps-link"
                      sx={{ color: 'primary.light', p: 0.5, ...focusRing(theme) }}
                    >
                      <FhIcon name="directions" inline />
                    </IconButton>
                  )}
                </Box>
              </Box>
            </Stack>
          </Paper>

          {refereesSection}
        </Box>
      )}

      {/* Tab: Soupisky (Integrated Roster) */}
      {tunnelTab === 'roster' && (
        <Box sx={{ mb: 4 }}>
          <Box
            sx={{
              display: 'flex',
              bgcolor: alpha(theme.palette.common.white, 0.04),
              p: 0.5,
              borderRadius: '12px',
              mb: 2,
              border: `1px solid ${alpha(theme.palette.common.white, 0.06)}`,
            }}
          >
            <Button
              fullWidth
              data-testid="roster-side-home"
              onClick={() => setRosterSide('home')}
              sx={{
                ...focusRing(theme),
                py: 0.7,
                borderRadius: '8px',
                bgcolor: rosterSide === 'home' ? alpha(theme.palette.primary.main, 0.2) : 'transparent',
                color: rosterSide === 'home' ? 'primary.main' : alpha(theme.palette.common.white, 0.7),
                border: rosterSide === 'home' ? `1px solid ${alpha(theme.palette.primary.main, 0.3)}` : '1px solid transparent',
                fontWeight: 800,
                fontSize: '0.8rem',
                textTransform: 'none',
              }}
              startIcon={
                <Avatar
                  src={toImageUrl(match.homeClubLogo ?? match.homeTeamLogo, IMAGE_SIZE.logoList) || undefined}
                  variant={match.homeClubLogo || match.homeTeamLogo ? 'rounded' : 'circular'}
                  imgProps={{ style: { objectFit: 'contain' } }}
                  sx={{
                    width: 22,
                    height: 22,
                    bgcolor: 'transparent',
                    border: 'none',
                    fontSize: '0.72rem',
                    fontWeight: 900,
                  }}
                >
                  {(displayHome || 'D')[0]}
                </Avatar>
              }
            >
              {displayHome}{homeCount ? ` ${homeCount}` : ''}
            </Button>
            <Button
              fullWidth
              data-testid="roster-side-guest"
              onClick={() => setRosterSide('guest')}
              sx={{
                ...focusRing(theme),
                py: 0.7,
                borderRadius: '8px',
                bgcolor: rosterSide === 'guest' ? alpha(theme.palette.info.main, 0.2) : 'transparent',
                color: rosterSide === 'guest' ? theme.palette.info.main : alpha(theme.palette.common.white, 0.7),
                border: rosterSide === 'guest' ? `1px solid ${alpha(theme.palette.info.main, 0.3)}` : '1px solid transparent',
                fontWeight: 800,
                fontSize: '0.8rem',
                textTransform: 'none',
              }}
              startIcon={
                <Avatar
                  src={toImageUrl(match.awayClubLogo ?? match.awayTeamLogo, IMAGE_SIZE.logoList) || undefined}
                  variant={match.awayClubLogo || match.awayTeamLogo ? 'rounded' : 'circular'}
                  imgProps={{ style: { objectFit: 'contain' } }}
                  sx={{
                    width: 22,
                    height: 22,
                    bgcolor: 'transparent',
                    border: 'none',
                    fontSize: '0.72rem',
                    fontWeight: 900,
                  }}
                >
                  {(displayAway || 'H')[0]}
                </Avatar>
              }
            >
              {displayAway}{guestCount ? ` ${guestCount}` : ''}
            </Button>
          </Box>

          <Box sx={{ mb: 2 }}>
            {fieldPlayers.length > 0 ? (
              <Stack spacing={0.75}>
                {fieldPlayers.map((p) => renderPlayerRow(p))}
              </Stack>
            ) : rosterResolved && lineup.home.length === 0 && lineup.guest.length === 0 ? (
              // lineup-no-guess: the match has no lineup of its own yet; nothing is borrowed from other matches.
              <Box data-testid="roster-empty" sx={{ textAlign: 'center', py: 3 }}>
                <Typography sx={{ fontWeight: 700, fontSize: '0.9rem' }}>{t('mobile.fan.lineup.empty')}</Typography>
                <Typography sx={{ color: 'text.secondary', fontSize: '0.85rem', mt: 0.5 }}>
                  {t('mobile.fan.lineup.emptyDesc')}
                </Typography>
              </Box>
            ) : (
              <Typography sx={{ textAlign: 'center', color: 'text.secondary', py: 3, fontSize: '0.85rem' }}>
                Žádní hráči v této sestavě
              </Typography>
            )}

            {coaches.length > 0 && (
              <Box sx={{ mt: 2.5 }}>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    mb: 1,
                    px: 0.5,
                  }}
                >
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: 900,
                      fontSize: '0.72rem',
                      color: alpha(theme.palette.common.white, 0.6),
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                    }}
                  >
                    {coaches.length === 1 ? 'Trenér' : 'Realizační tým / Trenéři'}
                  </Typography>
                  <Box sx={{ flex: 1, height: '1px', bgcolor: alpha(theme.palette.common.white, 0.08) }} />
                </Box>
                <Stack spacing={0.75}>
                  {coaches.map((c) => renderPlayerRow(c))}
                </Stack>
              </Box>
            )}
          </Box>
        </Box>
      )}

      {/* Live event notifications — Snackbar */}
      <Snackbar
        open={!!activeNotification}
        autoHideDuration={6_000}
        onClose={() => setActiveNotification(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        {activeNotification ? (() => {
          const ev: any = activeNotification.event;
          const side = ev.side === 'home' ? displayHome : displayAway;
          const isGoal = ev.type === 'goal' || ev.type === 'shootout_goal';
          const cardColorCz: Record<string, string> = {
            green: 'zelená', yellow: 'žlutá', red: 'červená',
            G: 'zelená', Y: 'žlutá', R: 'červená',
            g: 'zelená', y: 'žlutá', r: 'červená',
          };
          const cardColorLabel = cardColorCz[ev.event?.card] ?? ev.event?.card ?? '?';
          const label = isGoal
            ? 'GÓL'
            : ev.type === 'card'
              ? `KARTA (${cardColorLabel})`
              : ev.type.toUpperCase();
          return (
            <Box
              role="alert"
              tabIndex={0}
              onClick={() => {
                if (ev) handleTimelineItemClick(ev);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (ev) handleTimelineItemClick(ev);
                }
              }}
              sx={{ cursor: 'pointer', ...focusRing(theme) }}
            >
              <LiveEventToast
                tone={isGoal ? 'goal' : ev.type === 'card' ? 'card' : 'info'}
                icon={isGoal ? <FhIcon name="goal" sx={{ fontSize: 'inherit' }} /> : ev.type === 'card' ? <FhIcon name="card" sx={{ fontSize: 'inherit' }} /> : <FhIcon name="injury" sx={{ fontSize: 'inherit' }} />}
                title={`${label} ${ev.minute ? `${ev.minute}' ` : ''}— ${side ?? ''}`}
                subtitle={timelinePersonLabel(ev, ev.playerName ?? '')}
              />
            </Box>
          );
        })() : undefined}
      </Snackbar>

      <PlayerDetailModal
        player={selectedReferee}
        context="referee"
        onClose={() => setSelectedRefereeId(null)}
      />
      {/* Enlarged Player Detail Modal */}
      <PlayerDetailModal
        player={selectedPlayerModal}
        teamName={
          isGuestSide(selectedPlayerModal?.side)
            ? displayAway
            : displayHome
        }
        teamLogo={
          isGuestSide(selectedPlayerModal?.side)
            ? toImageUrl(match.awayClubLogo ?? match.awayTeamLogo)
            : toImageUrl(match.homeClubLogo ?? match.homeTeamLogo)
        }
        onClose={() => setSelectedPlayerModal(null)}
      />
    </Box>
  );
}

/** PRD-072: a Match information value, rendered as a router link to the filtered match list when there is one. */
function InfoValueLink({ href, children }: { href: string | null; children: React.ReactNode }): JSX.Element {
  const theme = useTheme();
  const sx = { fontWeight: 800, color: 'common.white', fontSize: '0.82rem', textAlign: 'right' as const, overflowWrap: 'anywhere' as const };
  if (!href) {
    return (
      <Typography variant="body2" sx={sx}>
        {children}
      </Typography>
    );
  }
  return (
    <Link
      component={RouterLink}
      to={href}
      variant="body2"
      underline="always"
      sx={{ ...sx, textDecorationColor: alpha(theme.palette.common.white, 0.4), ...focusRing(theme) }}
    >
      {children}
    </Link>
  );
}
