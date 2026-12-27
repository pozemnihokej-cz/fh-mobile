import { useState, useMemo, useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Link, useHref, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@convex/_generated/api';
import {
  Box,
  Container,
  Button,
  Typography,
  Chip,
  CircularProgress,
  Grid,
  Autocomplete,
  TextField,
  Paper,
  IconButton,
  Tooltip,
  Snackbar,
  Alert,
  alpha,
  useTheme,
} from '@mui/material';
import { StickyGlassHeader, EmptyState, MatchCardSkeleton, FhIcon, focusRing } from '@fh/ui';
import {
  canRevealEarlier,
  matchListFromDate,
  matchListFilterOptions,
  matchPassesMultiListFilters,
  MATCH_LIST_DEFAULT_PAST_DAYS,
  MATCH_LIST_WIDEN_STEP_DAYS,
} from '@fh/schema';
import { MatchCard, type MatchCardData } from '../components/MatchCard';
import { AsyncBoundary } from '../components/AsyncBoundary';
import { useTenantContext } from './TenantContext';
import { useFanPreferences } from '../lib/useFanPreferences';
import { useFoldingChips } from '../hooks/useFoldingChips';
import { useNearestVenue } from '../hooks/useNearestVenue';
import { useMatchStreamBadges } from '../hooks/useMatchStreamBadges';
import { useBroadcastStarts, usePlayerSeason } from '../hooks/usePlayerSeason';
import { PlayerFilter } from '../components/PlayerFilter';
import { PlayerMatchEvents, PlayerSummary } from '../components/PlayerEvents';
import { playableSecond } from '../lib/playerSeason';
import type { PlayerEvent } from '../lib/adapters/playerMatches';
import { isUuidShaped } from '../lib/matchReadId';
import { fanMatchFilterFacts } from '../lib/matchListFilters';
import {
  addLocalDays,
  DEFAULT_DAYS_FORWARD,
  daysBackFromDay,
  daysBetween,
  isMatchListViewResolved,
  matchListOwnedKey,
  parseLocalDay,
  readMatchListView,
  resolveMatchListView,
  serializeMatchListView,
  withMatchListView,
} from '../lib/matchListDeepLink';

/**
 * spec-sport-live-multi-select-filters: the competition and team filters hold any number of values
 * (an empty list = all). Session state written before this change carries one `selectedLeague` /
 * `selectedTeam` string; it restores as a one-value selection.
 */
function restoreSelection(list: unknown, single: unknown): string[] {
  if (Array.isArray(list)) return list.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  return typeof single === 'string' && single !== 'all' && single.trim().length > 0 ? [single] : [];
}
const sameSelection = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
const ALL_LEAGUES_LABEL = 'Všechny soutěže';
const ALL_TEAMS_LABEL = 'Všechny týmy';
/** A pick of the "all" entry clears the group; any other pick adds to it. */
function nextSelection(values: readonly string[], allLabel: string): string[] {
  return values.includes(allLabel) ? [] : [...values];
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function formatDayHeader(timestamp: number): string {
  const d = new Date(timestamp);
  const today = new Date();
  const isToday =
    d.getDate() === today.getDate() &&
    d.getMonth() === today.getMonth() &&
    d.getFullYear() === today.getFullYear();

  const formatted = d.toLocaleDateString('cs-CZ', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return isToday ? `Dnes · ${formatted}` : formatted;
}

/** Where the reader left the list: the opened match, its distance from the top of the screen, and the scroll position. */
interface ReturnPlace {
  matchId: string;
  top: number;
  scrollY: number;
}
/** The app scrolls inside `#root`, not in the window (index.html). */
const pageScroller = () => document.getElementById('root') ?? document.documentElement;

/** Enter and Space on a box that acts as a button: one press per key press, also when the key is held; Space does not scroll. */
const pressOnKey = (press: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  if (!e.repeat) press();
};

export interface VenueOption {
  id: string;
  label: string;
  isNearby?: boolean;
}

/**
 * CHANGE-055 / compact timetable iteration:
 * - Responsive tablet layout: 2-column grid on sm/md viewports
 * - Searchable Autocomplete list box with venue filtering
 * - OM-parity compact match cards with team name wrapping, live/completed score and state chips
 * - Progressive loading of previous matches (donačítání předchozích zápasů)
 * - Geolocation nearest-pitch detection
 * - Compact skeleton placeholders during loading
 */
export default function MatchesPage(): JSX.Element {
  const { tenantId, tenantName } = useTenantContext();
  const navigate = useNavigate();
  const theme = useTheme();

  const venues = useQuery(
    api.functions.venues.list,
    tenantId ? { tenantId } : 'skip',
  );

  const { isMatchSaved, toggleMatch } = useFanPreferences();

  // Geolocation detection of nearest pitch
  const visibleVenues = useMemo(() => {
    if (!venues) return [];
    return venues.map((v) => ({
      name: v.name,
      gps: v.gps,
      surfaceType: (v as any).surfaceType,
    }));
  }, [venues]);

  // Session storage state persistence — remembers the filters, the revealed days and the place in the list
  // so opening a match detail and navigating Back keeps the user in place.
  const sessionKey = `fh.matches.${tenantId || 'default'}.state`;
  const savedState = useMemo(() => {
    try {
      const raw = sessionStorage.getItem(sessionKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, [sessionKey]);

  /**
   * spec-matches-list-bounded-window: the list no longer asks for the tenant's
   * whole mirrored history. It asks for a FLOOR — the last `pastWindowDays`
   * days and everything after them — and the floor is pushed further back when
   * the reader walks off the end of it, so nothing that was reachable before
   * stops being reachable.
   *
   * No ceiling: the future is bounded by the scheduling horizon, and every
   * forward "show more" step must keep working without a refetch.
   */
  // PRD-072 + spec-fan-match-list-share-link: a URL carrying any list parameter (filters, `from`, `to`) is the view
  // to show. It wins over the saved session — none of the session filters or the session date window is reused
  // while one is present. A URL without them keeps the session restore.
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const todayAnchor = useMemo(() => startOfDay(Date.now()), []);
  const [initialLink] = useState(() => readMatchListView(searchParams, todayAnchor));
  const initialFromDay = initialLink?.from ? parseLocalDay(initialLink.from) : null;
  const sessionFilters = initialLink ? null : savedState;

  // spec-fan-list-return-position D-2: the place in the list is taken up again only on the way back from the match it
  // was left for. The mark is on this history entry (the browser's back button) or on the arrow of the match detail; a
  // list opened anew, from a link or from another page has none.
  const returnPlaceRef = useRef<ReturnPlace | null | undefined>(undefined);
  if (returnPlaceRef.current === undefined) {
    const openedMatch = (location.state as { openedMatch?: string } | null)?.openedMatch;
    returnPlaceRef.current =
      openedMatch && savedState?.lastMatchId === openedMatch
        ? { matchId: openedMatch, top: savedState.lastMatchTop, scrollY: savedState.scrollY }
        : null;
  }
  // `#root` outlives the pages and keeps the scroll of the last one.
  const startedAtTopRef = useRef(false);
  useLayoutEffect(() => {
    if (startedAtTopRef.current) return; // StrictMode runs this again, after the return to a match
    startedAtTopRef.current = true;
    pageScroller().scrollTop = 0;
  }, []);

  const [pastWindowDays, setPastWindowDays] = useState<number>(() =>
    Math.max(
      savedState?.pastWindowDays ?? MATCH_LIST_DEFAULT_PAST_DAYS,
      initialFromDay !== null ? daysBetween(initialFromDay, todayAnchor) : 0,
    ),
  );

  // spec-fan-match-list-player-filter: the chosen player (`persons.id`) and that player's season. While a player is
  // chosen the list has no date window (D-6); when the season cannot be read, the default list stays (D-12).
  const [playerId, setPlayerId] = useState<string | null>(() => {
    const saved = initialLink ? initialLink.player : sessionFilters?.playerId;
    return typeof saved === 'string' && isUuidShaped(saved) ? saved : null;
  });
  const [pickedPlayer, setPickedPlayer] = useState<{ id: string; name: string } | null>(null);
  const [playerNotFound, setPlayerNotFound] = useState(false);
  const player = usePlayerSeason(tenantId, playerId);
  const playerSeason = player.season;
  const playerScoped = playerId !== null && player.status !== 'error';
  const playerMatches = useMemo(
    () => (playerSeason ? new Map(playerSeason.matches.map((m) => [m.matchId, m])) : null),
    [playerSeason],
  );
  const firstPlayerMatch = playerSeason?.matches.at(-1)?.date ?? null;

  const fromDate = useMemo(() => {
    // The season reaches further back than the window; the window itself is not widened by it.
    const seasonDays = firstPlayerMatch === null ? 0 : daysBetween(startOfDay(firstPlayerMatch), todayAnchor);
    return matchListFromDate(todayAnchor, Math.max(pastWindowDays, seasonDays));
  }, [todayAnchor, pastWindowDays, firstPlayerMatch]);

  const loadedMatches = useQuery(
    api.functions.matches.list,
    tenantId ? { tenantId, fromDate } : 'skip',
  );

  // spec-fan-match-list-share-link D-3: `syncedKeyRef` holds the owned parameters the screen already reflects (applied,
  // or written by the page itself), so the page never re-applies its own address; a different address reached without
  // remount (an in-app link) is applied. `applyVersion` lets the writer below skip the commit in which the applied
  // state has not rendered yet.
  const urlKey = useMemo(() => matchListOwnedKey(searchParams), [searchParams]);
  const syncedKeyRef = useRef<string | null>(null);
  const applyVersionRef = useRef(0);
  const [applyVersion, setApplyVersion] = useState(0);
  /** An incoming URL view is not on the screen yet: its rows are still loading, or this commit still shows the old one. */
  const linkPending = () =>
    applyVersion !== applyVersionRef.current ||
    (urlKey !== syncedKeyRef.current && readMatchListView(searchParams, startOfDay(Date.now())) !== null);
  const linkIncoming = linkPending();

  /** The tenant's oldest mirrored match — decides whether another step back
   *  into the past can still yield anything. */
  const earliestDate = useQuery(
    api.functions.matches.earliestDate,
    tenantId ? { tenantId } : 'skip',
  );

  // spec-fan-link-keeps-filter D-1: a linked venue, competition or team that the loaded rows do not name is looked up in
  // older ones, one window step after another, while the window of the list stays. `lookupFrom` is the floor asked for.
  const [lookup, setLookup] = useState<{ tenantId: string | null; fromDate: number } | null>(null);
  const lookupFrom =
    linkIncoming && lookup?.tenantId === tenantId && lookup.fromDate < fromDate ? lookup.fromDate : null;
  // Without a lookup these are the arguments of the list itself: one subscription, which the client shares.
  const olderMatches = useQuery(
    api.functions.matches.list,
    tenantId ? { tenantId, fromDate: lookupFrom ?? fromDate } : 'skip',
  );
  // D-3: the rows that name the values of a link — the loaded ones first, then the older ones from the newest.
  const linkRows = useMemo(() => {
    const older = [...((olderMatches ?? []) as MatchCardData[])].sort((a, b) => b.date - a.date);
    return [...((loadedMatches ?? []) as MatchCardData[]), ...older].filter((m) => m.status !== 'cancelled');
  }, [loadedMatches, olderMatches]);
  const waitingLink = linkIncoming ? readMatchListView(searchParams, startOfDay(Date.now())) : null;
  const waitingFrom = waitingLink?.from ? parseLocalDay(waitingLink.from) : null;
  // D-2: true until every value is found or nothing older exists. The season of a linked player and the rows since `from`
  // come first (the effect that applies the link asks for them); they may name the values.
  const linkSearching =
    waitingLink !== null &&
    loadedMatches !== undefined &&
    player.status !== 'loading' &&
    (player.status === 'unknown' || (waitingLink.player ?? null) === playerId) &&
    (waitingFrom === null || daysBetween(waitingFrom, todayAnchor) <= pastWindowDays) &&
    !isMatchListViewResolved(waitingLink, linkRows) &&
    (earliestDate === undefined ||
      (lookupFrom !== null && olderMatches === undefined) ||
      canRevealEarlier(null, lookupFrom ?? fromDate, earliestDate));
  useEffect(() => {
    if (!linkIncoming) setLookup(null);
    else if (linkSearching && earliestDate !== undefined && (lookupFrom === null || olderMatches !== undefined)) {
      setLookup({ tenantId, fromDate: matchListFromDate(lookupFrom ?? fromDate, MATCH_LIST_WIDEN_STEP_DAYS) });
    }
  }, [linkIncoming, linkSearching, earliestDate, lookupFrom, olderMatches, tenantId, fromDate]);

  // spec-fan-list-earlier-days D-3: the query is undefined for every new floor. The rows loaded last stay on the screen
  // while a wider window loads, unless they belong to another view: another tenant, a player's season, a link waiting for
  // its own rows.
  const lastLoadedRef = useRef<{ tenantId: string | null; fromDate: number; rows: typeof loadedMatches } | null>(null);
  if (loadedMatches !== undefined) lastLoadedRef.current = { tenantId, fromDate, rows: loadedMatches };
  const last = lastLoadedRef.current;
  const keepLastLoaded = last?.tenantId === tenantId && last.fromDate >= fromDate && !playerScoped && !linkIncoming;
  const matches = linkSearching ? undefined : loadedMatches ?? (keepLastLoaded ? last.rows : undefined);

  // Independent filtering & pagination state — initialized from saved session if available
  const [selectedVenue, setSelectedVenue] = useState<string>(sessionFilters?.selectedVenue ?? 'all');
  const [selectedLeagues, setSelectedLeagues] = useState<string[]>(() =>
    restoreSelection(sessionFilters?.selectedLeagues, sessionFilters?.selectedLeague),
  );
  const [selectedTeams, setSelectedTeams] = useState<string[]>(() =>
    restoreSelection(sessionFilters?.selectedTeams, sessionFilters?.selectedTeam),
  );
  const leagueChips = useFoldingChips();
  const teamChips = useFoldingChips();
  const isFiltered =
    selectedVenue !== 'all' || selectedLeagues.length > 0 || selectedTeams.length > 0 || playerId !== null;
  const [daysBack, setDaysBack] = useState<number>(sessionFilters?.daysBack ?? 0);
  const [daysForward, setDaysForward] = useState<number>(sessionFilters?.daysForward ?? DEFAULT_DAYS_FORWARD);

  const { nearestVenueName, nearbyVenues, status: geoStatus } = useNearestVenue(visibleVenues, {
    matches: matches as any,
  });

  // The filters the reset-on-change effect below last saw. A view restored from the URL primes it, so restoring
  // filters does not also wipe the restored date window.
  const prevFilterRef = useRef({ selectedVenue, selectedLeagues, selectedTeams, playerId });

  // spec-fan-match-list-share-link D-3: apply a URL view once the rows it names have loaded; before the browser paints
  // them, so the list never flashes without its filters.
  useLayoutEffect(() => {
    if (!matches || urlKey === syncedKeyRef.current) return;
    const today = startOfDay(Date.now());
    const link = readMatchListView(searchParams, today);
    if (!link) return; // no list parameter: the current view stays, the writer mirrors it
    // A linked player comes first: the season decides which rows load, and those rows name the other filters.
    if (player.status !== 'unknown' && (link.player ?? null) !== playerId) {
      setPlayerId(link.player ?? null);
      return;
    }
    if (player.status === 'loading') return;
    const fromDay = link.from ? parseLocalDay(link.from) : null;
    if (fromDay !== null && daysBetween(fromDay, today) > pastWindowDays) {
      // The fetch floor does not reach `from` yet: widen it and apply once the wider window has loaded.
      setPastWindowDays(daysBetween(fromDay, today));
      return;
    }
    const rows = (matches as MatchCardData[]).filter((m) => m.status !== 'cancelled');
    const filters = resolveMatchListView(link, linkRows);
    let restoredBack = 0;
    if (fromDay !== null) {
      const multi = { venue: filters.venue, leagues: filters.leagues, teams: filters.teams };
      const pastDays = new Set(
        rows.filter((m) => matchPassesMultiListFilters(fanMatchFilterFacts(m), multi)).map((m) => startOfDay(m.date)),
      );
      restoredBack = daysBackFromDay([...pastDays], fromDay, today);
    }
    const toDay = link.to ? parseLocalDay(link.to) : null;
    const restoredForward = toDay !== null ? daysBetween(today, toDay) : DEFAULT_DAYS_FORWARD;
    prevFilterRef.current = {
      selectedVenue: filters.venue,
      selectedLeagues: filters.leagues,
      selectedTeams: filters.teams,
      playerId,
    };
    setSelectedVenue(filters.venue);
    setSelectedLeagues(filters.leagues);
    setSelectedTeams(filters.teams);
    setDaysBack(restoredBack);
    setDaysForward(restoredForward);
    syncedKeyRef.current = urlKey;
    applyVersionRef.current += 1;
    setApplyVersion(applyVersionRef.current);
  }, [urlKey, searchParams, matches, linkRows, pastWindowDays, player.status, playerId]);

  /** spec-fan-link-keeps-filter D-4: a filter the reader chooses while a link is looked up wins over that link. */
  const endLookup = () => {
    if (linkSearching) {
      syncedKeyRef.current = urlKey;
      applyVersionRef.current += 1;
      setApplyVersion(applyVersionRef.current);
    }
  };

  // D-7: a player this tenant does not have (a link, or an older session) leads to the list without a player — once
  // the rest of the link has been applied, so the address is not read again.
  useEffect(() => {
    if (player.status !== 'unknown') return;
    if (urlKey !== syncedKeyRef.current && readMatchListView(searchParams, startOfDay(Date.now()))) return;
    setPlayerId(null);
    setPlayerNotFound(true);
  }, [player.status, urlKey, searchParams, applyVersion]);

  // Persist pagination & filter state to session storage. A window counts once its rows are there: one that failed to
  // load must not be asked for again by the retry.
  const windowLoaded = loadedMatches !== undefined;
  useEffect(() => {
    try {
      const currentRaw = sessionStorage.getItem(sessionKey);
      const prevObj = currentRaw ? JSON.parse(currentRaw) : {};
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({
          ...prevObj,
          selectedVenue,
          selectedLeagues,
          selectedTeams,
          selectedLeague: undefined,
          selectedTeam: undefined,
          playerId,
          daysBack,
          daysForward,
          ...(windowLoaded && { pastWindowDays }),
        }),
      );
    } catch {
      // sessionStorage unavailable
    }
  }, [sessionKey, selectedVenue, selectedLeagues, selectedTeams, playerId, daysBack, daysForward, pastWindowDays, windowLoaded]);

  // Reset revealed past and future days when any filter is deliberately changed by the user
  useEffect(() => {
    // A URL view applied in this commit has not rendered yet: these values are the stale ones it replaces.
    if (applyVersion !== applyVersionRef.current) return;
    const prev = prevFilterRef.current;
    if (
      prev.selectedVenue !== selectedVenue ||
      !sameSelection(prev.selectedLeagues, selectedLeagues) ||
      !sameSelection(prev.selectedTeams, selectedTeams) ||
      prev.playerId !== playerId
    ) {
      prevFilterRef.current = { selectedVenue, selectedLeagues, selectedTeams, playerId };
      returnPlaceRef.current = null;
      setDaysBack(0);
      setDaysForward(DEFAULT_DAYS_FORWARD);
      try {
        const currentRaw = sessionStorage.getItem(sessionKey);
        const prevObj = currentRaw ? JSON.parse(currentRaw) : {};
        sessionStorage.setItem(
          sessionKey,
          JSON.stringify({
            ...prevObj,
            selectedVenue,
            selectedLeagues,
            selectedTeams,
            selectedLeague: undefined,
            selectedTeam: undefined,
            playerId,
            daysBack: 0,
            daysForward: 7,
            scrollY: 0,
            lastMatchId: undefined,
          }),
        );
      } catch {
        // sessionStorage unavailable
      }
    }
  }, [selectedVenue, selectedLeagues, selectedTeams, playerId, sessionKey, applyVersion]);

  // spec-sport-operator-match-list-filters: the venue, competition and team options come from
  // the filter module Sport Live shares with Sport Operator (`@fh/schema`), one fact record per
  // loaded match — trimmed, unique, in Czech alphabetical order.
  const filterOptions = useMemo(
    // Cancelled matches never show, so they offer no filter value either (same rule as Sport Operator).
    () =>
      matchListFilterOptions(
        ((matches ?? []) as MatchCardData[]).filter((m) => m.status !== 'cancelled').map(fanMatchFilterFacts),
      ),
    [matches],
  );
  const availableVenues = filterOptions.venues;
  const availableLeagues = filterOptions.leagues;
  const availableTeams = filterOptions.teams;

  // Options for Venue Autocomplete
  const venueOptions = useMemo<VenueOption[]>(() => {
    const opts: VenueOption[] = [{ id: 'all', label: 'Všechna hřiště' }];
    const nearbyNames = new Set((nearbyVenues ?? []).map((v) => v.name));
    if (geoStatus === 'found') {
      for (const nv of nearbyVenues ?? []) {
        opts.push({
          id: nv.name,
          label: `${nv.name} (poblíž)`,
          isNearby: true,
        });
      }
    }
    for (const v of availableVenues) {
      if (nearbyNames.has(v)) continue;
      opts.push({ id: v, label: v });
    }
    // spec-fan-link-keeps-filter D-5: the field shows the venue that filters, also when no loaded match has it.
    if (selectedVenue !== 'all' && !opts.some((o) => o.id === selectedVenue)) {
      opts.push({ id: selectedVenue, label: selectedVenue });
    }
    return opts;
  }, [availableVenues, nearbyVenues, geoStatus, selectedVenue]);

  // Filter matches by selected venue, league, and team independently (shared module, see above).
  const filteredMatches = useMemo(() => {
    if (!matches) return [];
    const filters = { venue: selectedVenue, leagues: selectedLeagues, teams: selectedTeams };
    return (matches as MatchCardData[]).filter(
      (m) =>
        m.status !== 'cancelled' &&
        (!playerMatches || playerMatches.has(m.supabaseId)) &&
        matchPassesMultiListFilters(fanMatchFilterFacts(m), filters),
    );
  }, [matches, selectedVenue, selectedLeagues, selectedTeams, playerMatches]);

  // Group into timeline days (oldest revealed past day at top, future at bottom)
  const timeline = useMemo(() => {
    const todayAnchor = startOfDay(Date.now());
    const byDay = new Map<number, MatchCardData[]>();

    for (const m of filteredMatches) {
      const dayKey = startOfDay(m.date);
      const arr = byDay.get(dayKey);
      if (arr) arr.push(m);
      else byDay.set(dayKey, [m]);
    }

    // D-6: a player's season is listed whole, newest first; there is nothing more to reveal.
    if (playerMatches) {
      return {
        days: [...byDay.entries()]
          .map(([dayKey, items]) => ({ dayKey, items: items.sort((a, b) => b.date - a.date) }))
          .sort((a, b) => b.dayKey - a.dayKey),
        earliestPastDay: null as number | null,
        nextPastDayKey: null as number | null,
        nextFutureDayKey: null as number | null,
        hasPastMatches: false,
        hasFutureMatches: false,
        totalCount: filteredMatches.length,
      };
    }

    // Past days (days strictly before today) sorted newest to oldest
    const pastKeys = [...byDay.keys()].filter((k) => k < todayAnchor).sort((a, b) => b - a);
    // Revealed past days sorted chronologically
    const revealedPast = pastKeys.slice(0, Math.max(0, daysBack)).sort((a, b) => a - b);
    const nextPastDayKey = pastKeys[Math.max(0, daysBack)] ?? null;

    // Today and future days sorted chronologically — capped at max 1 week forward by default
    const allFutureKeys = [...byDay.keys()].filter((k) => k >= todayAnchor).sort((a, b) => a - b);
    const futureCutoff = addLocalDays(todayAnchor, daysForward); // a calendar day, as `to` in the address
    let revealedFuture = allFutureKeys.filter((k) => k <= futureCutoff);
    let nextFutureDayKey = allFutureKeys.find((k) => k > futureCutoff) ?? null;

    // If no matches fall within the current window but future matches exist,
    // reveal the earliest future match day so the schedule is not blank.
    if (revealedFuture.length === 0 && allFutureKeys.length > 0) {
      revealedFuture = [allFutureKeys[0]];
      nextFutureDayKey = allFutureKeys[1] ?? null;
    }

    const keys = [...revealedPast, ...revealedFuture];
    const days = keys.map((dayKey) => ({
      dayKey,
      items: (byDay.get(dayKey) ?? []).slice().sort((a, b) => a.date - b.date),
    }));

    return {
      days,
      earliestPastDay: revealedPast[0] ?? null,
      nextPastDayKey,
      nextFutureDayKey,
      hasPastMatches: pastKeys.length > 0,
      hasFutureMatches: allFutureKeys.length > 0,
      totalCount: filteredMatches.length,
    };
  }, [filteredMatches, daysBack, daysForward, playerMatches]);

  // spec-match-list-youtube-stream-badge D4/D6: one batched stream read for the cards on screen.
  const visibleMatches = useMemo(() => timeline.days.flatMap((day) => day.items), [timeline.days]);
  const streamFacts = useMatchStreamBadges(tenantId, visibleMatches);
  // Spec-AC-05: one read of the recordings for all the player's matches that have a goal or a card.
  const eventMatchIds = useMemo(
    () => (playerSeason?.matches ?? []).filter((m) => m.events.length > 0).map((m) => m.matchId),
    [playerSeason],
  );
  const broadcasts = useBroadcastStarts(tenantId, eventMatchIds);

  // spec-fan-list-earlier-days D-2/D-4: the search for an older match day the loaded rows do not hold, and its answer
  // when there is none. It belongs to the view it was started in.
  const [earlier, setEarlier] = useState<{ view: string; state: 'searching' | 'none' } | null>(null);
  const viewKey = JSON.stringify([tenantId, selectedVenue, selectedLeagues, selectedTeams, playerId]);
  const searchingEarlier = earlier?.state === 'searching' && earlier.view === viewKey;
  useEffect(() => {
    if (!earlier) return;
    if (earlier.view !== viewKey || linkIncoming) {
      setEarlier(null);
      return;
    }
    if (earlier.state !== 'searching' || loadedMatches === undefined) return;
    if (timeline.nextPastDayKey !== null) {
      setDaysBack((prev) => prev + 1);
      setEarlier(null);
    } else if (canRevealEarlier(null, fromDate, earliestDate)) {
      setPastWindowDays((prev) => prev + MATCH_LIST_WIDEN_STEP_DAYS);
    } else {
      setEarlier({ view: viewKey, state: 'none' });
    }
  }, [earlier, viewKey, linkIncoming, loadedMatches, timeline.nextPastDayKey, fromDate, earliestDate]);

  // spec-fan-match-list-share-link D-1/D-3: the owned parameters that reproduce the screen, and the writer that keeps
  // the address equal to them on every filter, window step and reset (replace — never a new history entry).
  const viewSearch = useMemo(() => {
    if (!matches) return null;
    return serializeMatchListView(
      {
        venue: selectedVenue,
        leagues: selectedLeagues,
        teams: selectedTeams,
        earliestPastDay: timeline.earliestPastDay,
        daysForward,
        playerId,
      },
      (matches as MatchCardData[]).filter((m) => m.status !== 'cancelled'),
      startOfDay(Date.now()),
    ).toString();
  }, [matches, selectedVenue, selectedLeagues, selectedTeams, timeline.earliestPastDay, daysForward, playerId]);
  useEffect(() => {
    if (viewSearch === null || linkPending()) return;
    syncedKeyRef.current = viewSearch;
    if (viewSearch === urlKey) return;
    setSearchParams((prev) => withMatchListView(prev, new URLSearchParams(viewSearch)), {
      replace: true,
      state: location.state, // the mark of the opened match stays on the entry
    });
  }, [viewSearch, urlKey, searchParams, applyVersion, setSearchParams]);

  // spec-fan-match-list-share-link D-5: copy the absolute address of the current view.
  const copySearch = withMatchListView(
    searchParams,
    new URLSearchParams(viewSearch ?? urlKey),
  ).toString();
  const copyHref = useHref({ pathname: location.pathname, search: copySearch ? `?${copySearch}` : '' });
  // The notice keeps its kind while it closes, so the fading message never switches text.
  const [copyNotice, setCopyNotice] = useState<{ open: boolean; kind: 'copied' | 'error' }>({ open: false, kind: 'copied' });
  const handleCopyLink = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(new URL(copyHref, window.location.origin).toString());
      setCopyNotice({ open: true, kind: 'copied' });
    } catch {
      setCopyNotice({ open: true, kind: 'error' });
    }
  };

  // spec-fan-match-list-window-reset (ISSUE-369): "Aktuálně" shows whenever the date window is not the default one. A
  // dated link counts while its rows still load; once they have, the applied window decides.
  const linkedWindow = matches === undefined ? readMatchListView(searchParams, todayAnchor) : null;
  const isWindowOpen =
    !playerScoped &&
    (daysBack > 0 || daysForward !== DEFAULT_DAYS_FORWARD || Boolean(linkedWindow?.from || linkedWindow?.to));

  const pageRef = useRef<HTMLDivElement>(null);
  /** Back to the default window: filters and every parameter but `from` / `to` stay. */
  const resetWindow = () => {
    setEarlier(null);
    setDaysBack(0);
    setDaysForward(DEFAULT_DAYS_FORWARD);
    const next = new URLSearchParams(searchParams);
    next.delete('from');
    next.delete('to');
    // The new address is the page's own, not an incoming link. A link still waiting for its rows stays pending, so
    // its filters are applied when they arrive.
    if (urlKey === syncedKeyRef.current) syncedKeyRef.current = matchListOwnedKey(next);
    setSearchParams(next, { replace: true });
    // The place to return to belongs to the old window: a reload or a late scroll restore must not lead there.
    returnPlaceRef.current = null;
    try {
      const prevObj = JSON.parse(sessionStorage.getItem(sessionKey) ?? '{}');
      sessionStorage.setItem(sessionKey, JSON.stringify({ ...prevObj, lastMatchId: undefined, scrollY: 0 }));
    } catch {
      // sessionStorage unavailable
    }
    // The default view opens at the page top: today, or the nearest later match day, is the first one listed. The app
    // scrolls inside `#root`, not the window (index.html), so the page itself is brought to its start.
    pageRef.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' as any });
  };

  /**
   * One match day further into the past. A loaded day is only revealed. Without one the search above moves the FLOOR
   * back step by step, so the archive stays walkable instead of ending wherever the first fetch happened to stop.
   */
  const revealEarlier = () => {
    if (searchingEarlier) return;
    if (timeline.nextPastDayKey !== null) {
      setDaysBack((prev) => prev + 1);
      return;
    }
    // A remembered number of days can be higher than the days there are; the found day is the next one after those shown.
    const today = startOfDay(Date.now());
    setDaysBack(timeline.days.filter((day) => day.dayKey < today).length);
    setEarlier({ view: viewKey, state: 'searching' });
  };

  const offerEarlier =
    !playerMatches && (searchingEarlier || canRevealEarlier(timeline.nextPastDayKey, fromDate, earliestDate));
  // spec-fan-filter-press D-2/D-3: the empty list keeps the button above it. While older matches exist, or may exist, its
  // text speaks of the loaded period only. A found day replaces it in one step, when the day itself is shown.
  const olderPossible = offerEarlier || (!playerMatches && earliestDate === undefined);
  const listEmpty = timeline.days.length === 0 && (timeline.totalCount === 0 || searchingEarlier);

  /** spec-fan-list-next-day D-1: at least the day the button names, however far it is, and at least seven days more. */
  const revealLater = () => {
    const nextDay = timeline.nextFutureDayKey;
    if (nextDay === null) return;
    setDaysForward((prev) => Math.max(prev + 7, daysBetween(startOfDay(Date.now()), nextDay)));
  };

  // spec-fan-list-return-position D-3: once, in the first commit that shows the whole view, and at once — a delayed
  // scroll was cancelled by the commit that applied the days of the address.
  useEffect(() => {
    const place = returnPlaceRef.current;
    if (!place || matches === undefined || player.status === 'loading' || timeline.days.length === 0 || linkPending()) return;
    returnPlaceRef.current = null;
    const scroller = pageScroller();
    const card = document.getElementById(`match-item-${place.matchId}`);
    if (card) scroller.scrollTop += card.getBoundingClientRect().top - place.top;
    else scroller.scrollTop = place.scrollY;
  }, [matches, player.status, timeline.days, urlKey, searchParams, applyVersion]);

  /** Before a match detail opens: the view and the place in it, for the way back. */
  const rememberPlace = (m: MatchCardData) => {
    try {
      const currentRaw = sessionStorage.getItem(sessionKey);
      const prevObj = currentRaw ? JSON.parse(currentRaw) : {};
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({
          ...prevObj,
          selectedVenue,
          selectedLeagues,
          selectedTeams,
          selectedLeague: undefined,
          selectedTeam: undefined,
          playerId,
          daysBack,
          daysForward,
          scrollY: pageScroller().scrollTop,
          lastMatchId: m.supabaseId,
          lastMatchTop: document.getElementById(`match-item-${m.supabaseId}`)?.getBoundingClientRect().top ?? 0,
        }),
      );
      // The mark by which the browser's back button is recognised as the return from this match.
      navigate(
        { pathname: location.pathname, search: location.search, hash: location.hash },
        { replace: true, state: { openedMatch: m.supabaseId } },
      );
    } catch {
      // noop
    }
  };
  const handleMatchClick = (m: MatchCardData) => {
    rememberPlace(m);
    navigate(playerMatches ? `${m.supabaseId}?player=${playerId}` : m.supabaseId);
  };
  /** The match detail with the video at the event, or null when the event has no place in the recording. */
  const eventLink = (matchId: string, event: PlayerEvent): string | null =>
    playableSecond(event.at, broadcasts.byMatch.get(matchId)) === null
      ? null
      : `${matchId}?player=${playerId}&event=${event.at}`;

  const clearFilters = () => {
    endLookup();
    setSelectedVenue('all');
    setSelectedLeagues([]);
    setSelectedTeams([]);
    setPlayerId(null);
  };

  return (
    <Box ref={pageRef} sx={{ minHeight: '100vh', bgcolor: 'transparent', color: 'common.white', pb: 12 }}>
      {/* Page header — shared @fh/ui sticky glass bar with full-width toolbar and return to tenant list */}
      <StickyGlassHeader
        sx={{ mb: 2 }}
        maxWidth={false}
        title={
          // spec-fan-match-list-share-link D-4: the whole tenant name, wrapping instead of being cut at phone width.
          <Box
            component="span"
            data-testid="matches-title"
            style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}
            sx={{ display: 'block' }}
          >
            {tenantName || 'Zápasy'}
          </Box>
        }
        subtitle="Program a výsledky"
        leading={
          <Box
            component={Link}
            to="/"
            aria-label="Zpět na výběr svazu"
            sx={{
              width: 40,
              height: 40,
              borderRadius: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: alpha(theme.palette.primary.main, 0.12),
              color: 'primary.main',
              textDecoration: 'none',
              transition: 'background-color 0.15s ease, transform 0.15s ease',
              '&:hover': {
                bgcolor: alpha(theme.palette.primary.main, 0.22),
                transform: 'scale(1.04)',
              },
              ...focusRing(theme),
            }}
          >
            <FhIcon name="back" inline sx={{ fontSize: '1.25rem' }} />
          </Box>
        }
        action={
          // spec-fan-match-list-window-reset D-4: in the sticky header, so it is reachable from any scroll position. On a
          // phone it takes its own line under the other two and leaves the tenant name its width.
          <Box
            sx={{
              display: 'flex',
              flexDirection: { xs: 'column-reverse', sm: 'row' },
              alignItems: { xs: 'flex-end', sm: 'center' },
              gap: 0.5,
              flexShrink: 0,
            }}
          >
            {isWindowOpen && (
              <Button
                data-testid="matches-back-to-now"
                size="small"
                onClick={resetWindow}
                startIcon={<FhIcon name="calendar" inline sx={{ color: 'primary.light' }} />}
                sx={{
                  minHeight: { xs: 44, sm: 40 },
                  px: 1.5,
                  borderRadius: '10px',
                  fontWeight: 800,
                  color: 'common.white',
                  bgcolor: alpha(theme.palette.primary.main, 0.15),
                  border: `1px solid ${alpha(theme.palette.primary.main, 0.4)}`,
                  '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.25) },
                  ...focusRing(theme),
                }}
              >
                Aktuálně
              </Button>
            )}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
              <Tooltip title="Kopírovat odkaz na tento výběr">
                <IconButton
                  data-testid="matches-copy-link"
                  aria-label="Kopírovat odkaz na tento výběr"
                  onClick={handleCopyLink}
                  sx={{
                    color: copyNotice.open && copyNotice.kind === 'copied' ? 'success.main' : 'common.white',
                    width: 40,
                    height: 40,
                    ...focusRing(theme),
                  }}
                >
                  <FhIcon name="copy" inline sx={{ fontSize: '1.15rem' }} />
                </IconButton>
              </Tooltip>
              <Button
                component={Link}
                to="../live"
                relative="path"
                size="small"
                startIcon={<FhIcon name="score" inline />}
                sx={{ color: 'common.white', fontWeight: 800, borderRadius: '10px', ...focusRing(theme) }}
              >
                Živě
              </Button>
            </Box>
          </Box>
        }
      />

      <Container maxWidth="lg" sx={{ px: { xs: 2, sm: 3 } }}>
        {/* Independent Multi-Filter Bar: Venue, League, Team */}
        <Box sx={{ mb: 2.5 }}>
          <Grid container spacing={1.25} alignItems="center">
            {/* 1. Venue Filter */}
            <Grid item xs={12} sm={6} md={3}>
              <Autocomplete<VenueOption, false, boolean, false>
                id="venue-filter-autocomplete"
                data-testid="venue-filter-autocomplete"
                size="small"
                options={venueOptions}
                getOptionLabel={(opt) => (typeof opt === 'string' ? opt : opt.label)}
                isOptionEqualToValue={(opt, val) => opt.id === val.id}
                value={venueOptions.find((o) => o.id === selectedVenue) ?? venueOptions[0]}
                onChange={(_, newVal) => {
                  endLookup();
                  setSelectedVenue(newVal ? newVal.id : 'all');
                }}
                disableClearable={selectedVenue === 'all'}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder="Filtrovat podle hřiště…"
                    variant="outlined"
                    size="small"
                    inputProps={{
                      ...params.inputProps,
                      'aria-label': 'Filtrovat podle hřiště',
                    }}
                    InputProps={{
                      ...params.InputProps,
                      startAdornment: (
                        <>
                          <Box component="span" sx={{ display: 'inline-flex', mr: 0.75, color: 'primary.main', alignItems: 'center' }}>
                            <FhIcon name="location" inline />
                          </Box>
                          {params.InputProps.startAdornment}
                        </>
                      ),
                    }}
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        bgcolor: alpha(theme.palette.common.white, 0.05),
                        borderRadius: '12px',
                        color: 'common.white',
                        fontSize: '0.85rem',
                        '& fieldset': {
                          borderColor: selectedVenue !== 'all' ? 'primary.main' : alpha(theme.palette.common.white, 0.15),
                        },
                        '&:hover fieldset': {
                          borderColor: alpha(theme.palette.primary.main, 0.5),
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: 'primary.main',
                        },
                      },
                    }}
                  />
                )}
                renderOption={(props, option) => (
                  <li {...props} key={option.id}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, width: '100%', py: 0.25 }}>
                      {option.isNearby ? (
                        <FhIcon name="location" inline sx={{ color: 'primary.main', fontSize: '0.95rem' }} />
                      ) : null}
                      <Typography sx={{ fontSize: '0.85rem', fontWeight: option.id === selectedVenue ? 800 : 500 }}>
                        {option.label}
                      </Typography>
                    </Box>
                  </li>
                )}
                PaperComponent={(props) => (
                  <Paper
                    {...props}
                    sx={{
                      bgcolor: alpha(theme.palette.background.paper, 0.96),
                      backdropFilter: 'blur(16px)',
                      border: `1px solid ${alpha(theme.palette.common.white, 0.15)}`,
                      borderRadius: '12px',
                      color: 'common.white',
                      mt: 0.5,
                      boxShadow: `0 8px 32px ${alpha(theme.palette.common.black, 0.5)}`,
                    }}
                  />
                )}
                sx={{ ...focusRing(theme) }}
              />
            </Grid>

            {/* 2. League / Competition Filter */}
            <Grid item xs={12} sm={6} md={3}>
              <Autocomplete<string, true, boolean, false>
                id="league-filter-autocomplete"
                data-testid="league-filter-autocomplete"
                size="small"
                multiple
                filterSelectedOptions
                {...leagueChips}
                options={[ALL_LEAGUES_LABEL, ...availableLeagues]}
                value={selectedLeagues}
                onChange={(_, values) => {
                  // spec-sport-live-multi-select-filters: picking adds a value; the "all" entry clears the group.
                  endLookup();
                  setSelectedLeagues(nextSelection(values, ALL_LEAGUES_LABEL));
                }}
                disableClearable={selectedLeagues.length === 0}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder={selectedLeagues.length === 0 ? ALL_LEAGUES_LABEL : undefined}
                    variant="outlined"
                    size="small"
                    inputProps={{
                      ...params.inputProps,
                      'aria-label': 'Filtrovat podle soutěže',
                    }}
                    InputProps={{
                      ...params.InputProps,
                      startAdornment: (
                        <>
                          <Box component="span" sx={{ display: 'inline-flex', mr: 0.75, color: 'primary.main', alignItems: 'center' }}>
                            <FhIcon name="shootout" inline />
                          </Box>
                          {params.InputProps.startAdornment}
                        </>
                      ),
                    }}
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        bgcolor: alpha(theme.palette.common.white, 0.05),
                        borderRadius: '12px',
                        color: 'common.white',
                        fontSize: '0.85rem',
                        '& fieldset': {
                          borderColor: selectedLeagues.length > 0 ? 'primary.main' : alpha(theme.palette.common.white, 0.15),
                        },
                        '&:hover fieldset': {
                          borderColor: alpha(theme.palette.primary.main, 0.5),
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: 'primary.main',
                        },
                      },
                    }}
                  />
                )}
                renderOption={(props, option) => (
                  <li {...props} key={option}>
                    <Typography sx={{ fontSize: '0.85rem', fontWeight: option === ALL_LEAGUES_LABEL && selectedLeagues.length === 0 ? 800 : 500 }}>
                      {option}
                    </Typography>
                  </li>
                )}
                PaperComponent={(props) => (
                  <Paper
                    {...props}
                    sx={{
                      bgcolor: alpha(theme.palette.background.paper, 0.96),
                      backdropFilter: 'blur(16px)',
                      border: `1px solid ${alpha(theme.palette.common.white, 0.15)}`,
                      borderRadius: '12px',
                      color: 'common.white',
                      mt: 0.5,
                      boxShadow: `0 8px 32px ${alpha(theme.palette.common.black, 0.5)}`,
                    }}
                  />
                )}
                sx={{ ...focusRing(theme) }}
              />
            </Grid>

            {/* 3. Team Filter */}
            <Grid item xs={12} sm={6} md={3}>
              <Autocomplete<string, true, boolean, false>
                id="team-filter-autocomplete"
                data-testid="team-filter-autocomplete"
                size="small"
                multiple
                filterSelectedOptions
                {...teamChips}
                options={[ALL_TEAMS_LABEL, ...availableTeams]}
                value={selectedTeams}
                onChange={(_, values) => {
                  // spec-sport-live-multi-select-filters: picking adds a value; the "all" entry clears the group.
                  endLookup();
                  setSelectedTeams(nextSelection(values, ALL_TEAMS_LABEL));
                }}
                disableClearable={selectedTeams.length === 0}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder={selectedTeams.length === 0 ? ALL_TEAMS_LABEL : undefined}
                    variant="outlined"
                    size="small"
                    inputProps={{
                      ...params.inputProps,
                      'aria-label': 'Filtrovat podle týmu',
                    }}
                    InputProps={{
                      ...params.InputProps,
                      startAdornment: (
                        <>
                          <Box component="span" sx={{ display: 'inline-flex', mr: 0.75, color: 'primary.main', alignItems: 'center' }}>
                            <FhIcon name="hockey" inline />
                          </Box>
                          {params.InputProps.startAdornment}
                        </>
                      ),
                    }}
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        bgcolor: alpha(theme.palette.common.white, 0.05),
                        borderRadius: '12px',
                        color: 'common.white',
                        fontSize: '0.85rem',
                        '& fieldset': {
                          borderColor: selectedTeams.length > 0 ? 'primary.main' : alpha(theme.palette.common.white, 0.15),
                        },
                        '&:hover fieldset': {
                          borderColor: alpha(theme.palette.primary.main, 0.5),
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: 'primary.main',
                        },
                      },
                    }}
                  />
                )}
                renderOption={(props, option) => (
                  <li {...props} key={option}>
                    <Typography sx={{ fontSize: '0.85rem', fontWeight: option === ALL_TEAMS_LABEL && selectedTeams.length === 0 ? 800 : 500 }}>
                      {option}
                    </Typography>
                  </li>
                )}
                PaperComponent={(props) => (
                  <Paper
                    {...props}
                    sx={{
                      bgcolor: alpha(theme.palette.background.paper, 0.96),
                      backdropFilter: 'blur(16px)',
                      border: `1px solid ${alpha(theme.palette.common.white, 0.15)}`,
                      borderRadius: '12px',
                      color: 'common.white',
                      mt: 0.5,
                      boxShadow: `0 8px 32px ${alpha(theme.palette.common.black, 0.5)}`,
                    }}
                  />
                )}
                sx={{ ...focusRing(theme) }}
              />
            </Grid>

            {/* 4. Player Filter */}
            <Grid item xs={12} sm={6} md={3}>
              <PlayerFilter
                tenantId={tenantId}
                value={
                  playerId === null
                    ? null
                    : {
                        id: playerId,
                        name:
                          playerSeason?.name ??
                          (pickedPlayer?.id === playerId ? pickedPlayer.name : player.status === 'error' ? 'Vybraný hráč' : 'Načítám hráče…'),
                      }
                }
                onChange={(next) => {
                  endLookup();
                  setPickedPlayer(next);
                  setPlayerId(next?.id ?? null);
                }}
              />
            </Grid>
          </Grid>

          {/* Quick chip for nearest venue & Reset filters button */}
          {((geoStatus === 'found' && (nearbyVenues?.length ?? 0) > 0) || isFiltered) && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 1.5 }}>
              {geoStatus === 'found' && (nearbyVenues ?? []).map((nv) => (
                <Chip
                  key={nv.name}
                  data-testid="nearby-venue-chip"
                  icon={
                    <FhIcon
                      name="location"
                      inline
                      sx={{
                        fontSize: '0.95rem !important',
                        color: selectedVenue === nv.name ? 'common.black !important' : 'primary.main !important',
                      }}
                    />
                  }
                  label={`Poblíž: ${nv.name}`}
                  size="small"
                  onClick={() => {
                    endLookup();
                    setSelectedVenue(selectedVenue === nv.name ? 'all' : nv.name);
                  }}
                  sx={{
                    fontWeight: 800,
                    fontSize: '0.75rem',
                    height: 32,
                    borderRadius: '8px',
                    bgcolor: selectedVenue === nv.name ? 'primary.main' : alpha(theme.palette.primary.main, 0.15),
                    color: selectedVenue === nv.name ? 'common.black' : 'primary.light',
                    border: `1px solid ${selectedVenue === nv.name ? 'primary.main' : alpha(theme.palette.primary.main, 0.4)}`,
                    cursor: 'pointer',
                    ...focusRing(theme),
                  }}
                />
              ))}

              {isFiltered && (
                <Chip
                  label="Zrušit filtry"
                  size="small"
                  onDelete={clearFilters}
                  onClick={clearFilters}
                  sx={{
                    fontWeight: 800,
                    fontSize: '0.75rem',
                    height: 32,
                    borderRadius: '8px',
                    bgcolor: alpha(theme.palette.error.main, 0.15),
                    color: theme.palette.error.light,
                    border: `1px solid ${alpha(theme.palette.error.main, 0.35)}`,
                    cursor: 'pointer',
                    '& .MuiChip-deleteIcon': {
                      color: theme.palette.error.light,
                      '&:hover': { color: 'common.white' },
                    },
                    ...focusRing(theme),
                  }}
                />
              )}
            </Box>
          )}
        </Box>

        {playerSeason && <PlayerSummary season={playerSeason} />}
        {player.status === 'error' && (
          <Alert
            data-testid="player-error"
            severity="error"
            variant="outlined"
            sx={{ mb: 2, color: 'common.white', alignItems: 'center' }}
            action={
              <Button color="inherit" onClick={player.retry} sx={{ minHeight: 44, whiteSpace: 'nowrap', fontWeight: 800, ...focusRing(theme) }}>
                Zkusit znovu
              </Button>
            }
          >
            Zápasy hráče se nepodařilo načíst. Seznam níže ukazuje všechny zápasy.
          </Alert>
        )}

        <AsyncBoundary
          loading={matches === undefined || player.status === 'loading'}
          skeleton={
            <Grid container spacing={1.5} alignItems="stretch">
              {Array.from({ length: 6 }).map((_, i) => (
                <Grid
                  item
                  xs={12}
                  md={6}
                  key={i}
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    '@media (orientation: portrait)': {
                      maxWidth: '100%',
                      flexBasis: '100%',
                    },
                  }}
                >
                  <MatchCardSkeleton count={1} compact />
                </Grid>
              ))}
            </Grid>
          }
        >
          <Box>
            {/* Pull in / reveal previous past day button */}
            {offerEarlier && (
              <Box
                data-testid="match-list-pull-previous"
                onClick={revealEarlier}
                role="button"
                tabIndex={0}
                onKeyDown={pressOnKey(revealEarlier)}
                aria-busy={searchingEarlier}
                aria-disabled={searchingEarlier}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 0.75,
                  py: 1.25,
                  minHeight: 44,
                  mb: 1.5,
                  cursor: searchingEarlier ? 'progress' : 'pointer',
                  userSelect: 'none',
                  borderRadius: '14px',
                  border: `1px dashed ${alpha(theme.palette.common.white, 0.2)}`,
                  bgcolor: alpha(theme.palette.common.white, 0.03),
                  color: alpha(theme.palette.common.white, 0.8),
                  fontWeight: 700,
                  fontSize: '0.8rem',
                  transition: 'background-color 0.15s ease, border-color 0.15s ease',
                  '&:hover': {
                    bgcolor: alpha(theme.palette.common.white, 0.07),
                    borderColor: alpha(theme.palette.primary.main, 0.5),
                  },
                  ...focusRing(theme),
                }}
              >
                {searchingEarlier ? (
                  <CircularProgress size="1.1rem" />
                ) : (
                  <FhIcon name="expandLess" inline sx={{ fontSize: '1.1rem', color: 'primary.main' }} />
                )}
                <span>
                  {searchingEarlier
                    ? 'Načítám předchozí zápasy…'
                    : timeline.nextPastDayKey === null
                    ? 'Donačíst předchozí zápasy'
                    : `Donačíst předchozí zápasy (${formatDayHeader(timeline.nextPastDayKey)})`}
                </span>
              </Box>
            )}

            {listEmpty && (
              <EmptyState
                icon={<FhIcon name="hockey" sx={{ fontSize: 44 }} />}
                title="Žádné zápasy"
                description={
                  playerSeason?.matches.length === 0
                    ? 'Hráč v této sezoně není na soupisce žádného zápasu.'
                    : olderPossible
                    ? `V načteném období nejsou ${isFiltered ? 'pro zvolené filtry ' : ''}žádné zápasy.`
                    : isFiltered
                    ? 'Pro zvolenou kombinaci filtrů se nekonají žádné zápasy.'
                    : 'Zatím nejsou naplánovány žádné zápasy.'
                }
              />
            )}

            {/* Timeline days */}
            {timeline.days.map((day) => (
              <Box key={day.dayKey} data-testid="timeline-day" sx={{ mb: 2 }}>
                {/* Day Header — clean subdued text without a box */}
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 2, mb: 1, px: 0.5 }}>
                  <FhIcon
                    name="calendar"
                    inline
                    sx={{
                      fontSize: '0.9rem',
                      color: alpha(theme.palette.common.white, 0.45),
                    }}
                  />
                  <Typography
                    sx={{
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      color: alpha(theme.palette.common.white, 0.65),
                      textTransform: 'capitalize',
                      letterSpacing: '0.02em',
                    }}
                  >
                    {formatDayHeader(day.dayKey)}
                  </Typography>
                </Box>

                {/* Match cards in responsive grid: 1 col on portrait (xs/sm/md-portrait), 2 cols on landscape (md/lg) */}
                <Grid container spacing={1.5} alignItems="stretch">
                  {day.items.map((m) => (
                    <Grid
                      item
                      xs={12}
                      md={6}
                      key={m._id}
                      id={`match-item-${m.supabaseId}`}
                      sx={{
                        display: 'flex',
                        flexDirection: 'column',
                        '@media (orientation: portrait)': {
                          maxWidth: '100%',
                          flexBasis: '100%',
                        },
                      }}
                    >
                      <MatchCard
                        match={m}
                        compact
                        streamFacts={streamFacts.get(m.supabaseId)}
                        isStarred={isMatchSaved(m.supabaseId)}
                        onToggleStar={(e) => {
                          e.stopPropagation();
                          toggleMatch(m.supabaseId);
                        }}
                        onClick={() => handleMatchClick(m)}
                      />
                      {playerMatches?.get(m.supabaseId) && (
                        <PlayerMatchEvents
                          match={playerMatches.get(m.supabaseId)!}
                          linkFor={(event) => eventLink(m.supabaseId, event)}
                          noVideo={broadcasts.status === 'ready' && !broadcasts.byMatch.has(m.supabaseId)}
                          onOpen={() => rememberPlace(m)}
                        />
                      )}
                    </Grid>
                  ))}
                </Grid>
              </Box>
            ))}

            {/* Pull in / reveal next future matches button */}
            {timeline.nextFutureDayKey !== null && (
              <Box
                data-testid="match-list-pull-next"
                onClick={revealLater}
                role="button"
                tabIndex={0}
                onKeyDown={pressOnKey(revealLater)}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 0.75,
                  py: 1.25,
                  minHeight: 44,
                  mt: 2,
                  mb: 1.5,
                  cursor: 'pointer',
                  userSelect: 'none',
                  borderRadius: '14px',
                  border: `1px dashed ${alpha(theme.palette.common.white, 0.2)}`,
                  bgcolor: alpha(theme.palette.common.white, 0.03),
                  color: alpha(theme.palette.common.white, 0.8),
                  fontWeight: 700,
                  fontSize: '0.8rem',
                  transition: 'background-color 0.15s ease, border-color 0.15s ease',
                  '&:hover': {
                    bgcolor: alpha(theme.palette.common.white, 0.07),
                    borderColor: alpha(theme.palette.primary.main, 0.5),
                  },
                  ...focusRing(theme),
                }}
              >
                <FhIcon name="expandMore" inline sx={{ fontSize: '1.1rem', color: 'primary.main' }} />
                <span>Donačíst další zápasy ({formatDayHeader(timeline.nextFutureDayKey)})</span>
              </Box>
            )}
          </Box>
        </AsyncBoundary>
      </Container>

      <Snackbar
        open={playerNotFound}
        autoHideDuration={6000}
        onClose={(_, reason) => reason !== 'clickaway' && setPlayerNotFound(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        // Above the bottom navigation, not over it.
        sx={{ bottom: { xs: 72, sm: 80 } }}
      >
        <Alert severity="info" variant="filled" role="status" sx={{ width: '100%', fontWeight: 700 }}>
          Hráč z odkazu nebyl nalezen.
        </Alert>
      </Snackbar>
      <Snackbar
        open={earlier?.state === 'none' && earlier.view === viewKey}
        autoHideDuration={6000}
        onClose={(_, reason) => reason !== 'clickaway' && setEarlier(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ bottom: { xs: 72, sm: 80 } }}
      >
        <Alert severity="info" variant="filled" role="status" sx={{ width: '100%', fontWeight: 700 }}>
          Starší zápasy už nejsou.
        </Alert>
      </Snackbar>
      <Snackbar
        open={copyNotice.open}
        autoHideDuration={copyNotice.kind === 'error' ? 4000 : 2000}
        onClose={() => setCopyNotice((prev) => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          severity={copyNotice.kind === 'error' ? 'error' : 'success'}
          variant="filled"
          role={copyNotice.kind === 'error' ? 'alert' : 'status'}
          sx={{ width: '100%', fontWeight: 700 }}
        >
          {copyNotice.kind === 'error' ? 'Odkaz se nepodařilo zkopírovat.' : 'Odkaz na tento výběr byl zkopírován.'}
        </Alert>
      </Snackbar>
    </Box>
  );
}
