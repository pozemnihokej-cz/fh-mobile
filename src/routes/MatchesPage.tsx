import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@convex/_generated/api';
import {
  Box,
  Container,
  Button,
  Typography,
  Chip,
  Grid,
  Autocomplete,
  TextField,
  Paper,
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
import { useNearestVenue } from '../hooks/useNearestVenue';
import { useMatchStreamBadges } from '../hooks/useMatchStreamBadges';
import { fanMatchFilterFacts } from '../lib/matchListFilters';
import {
  MATCH_LIST_DEEP_LINK_PARAMS,
  readMatchListDeepLink,
  resolveMatchListDeepLink,
  type ResolvedMatchListFilters,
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

  // Session storage state persistence — remembers revealed days & scroll position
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
  const [pastWindowDays, setPastWindowDays] = useState<number>(
    savedState?.pastWindowDays ?? MATCH_LIST_DEFAULT_PAST_DAYS,
  );
  const todayAnchor = useMemo(() => startOfDay(Date.now()), []);
  const fromDate = useMemo(
    () => matchListFromDate(todayAnchor, pastWindowDays),
    [todayAnchor, pastWindowDays],
  );

  const matches = useQuery(
    api.functions.matches.list,
    tenantId ? { tenantId, fromDate } : 'skip',
  );

  /** The tenant's oldest mirrored match — decides whether another step back
   *  into the past can still yield anything. */
  const earliestDate = useQuery(
    api.functions.matches.earliestDate,
    tenantId ? { tenantId } : 'skip',
  );

  // PRD-072: `?venue=` / `?league=` (or the name fallbacks) preselect a filter. A deep link wins over the saved
  // session filters — none of them, the team filter included, is reused while one is present.
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkKey = useMemo(() => {
    const link = readMatchListDeepLink(searchParams);
    return link ? JSON.stringify(link) : null;
  }, [searchParams]);
  const sessionFilters = deepLinkKey ? null : savedState;

  // Independent filtering & pagination state — initialized from saved session if available
  const [selectedVenue, setSelectedVenue] = useState<string>(sessionFilters?.selectedVenue ?? 'all');
  const [selectedLeagues, setSelectedLeagues] = useState<string[]>(() =>
    restoreSelection(sessionFilters?.selectedLeagues, sessionFilters?.selectedLeague),
  );
  const [selectedTeams, setSelectedTeams] = useState<string[]>(() =>
    restoreSelection(sessionFilters?.selectedTeams, sessionFilters?.selectedTeam),
  );
  const isFiltered = selectedVenue !== 'all' || selectedLeagues.length > 0 || selectedTeams.length > 0;
  const [daysBack, setDaysBack] = useState<number>(savedState?.daysBack ?? 0);
  const [daysForward, setDaysForward] = useState<number>(savedState?.daysForward ?? 7);

  const { nearestVenueName, nearbyVenues, status: geoStatus } = useNearestVenue(visibleVenues, {
    matches: matches as any,
  });

  // PRD-072: apply a deep link once the rows it names have loaded; once the reader moves the filters away from it,
  // drop its parameters so a refresh does not bring the old selection back.
  const deepLinkRef = useRef<{ key: string; filters: ResolvedMatchListFilters; settled: boolean } | null>(null);
  useEffect(() => {
    if (!deepLinkKey || !matches || deepLinkRef.current?.key === deepLinkKey) return;
    const filters = resolveMatchListDeepLink(JSON.parse(deepLinkKey), matches as MatchCardData[]);
    deepLinkRef.current = { key: deepLinkKey, filters, settled: false };
    setSelectedVenue(filters.venue);
    setSelectedLeagues(filters.league === 'all' ? [] : [filters.league]);
    setSelectedTeams(filters.team === 'all' ? [] : [filters.team]);
  }, [deepLinkKey, matches]);
  useEffect(() => {
    const applied = deepLinkRef.current;
    if (!applied || applied.key !== deepLinkKey) return;
    const same =
      selectedVenue === applied.filters.venue &&
      sameSelection(selectedLeagues, applied.filters.league === 'all' ? [] : [applied.filters.league]) &&
      sameSelection(selectedTeams, applied.filters.team === 'all' ? [] : [applied.filters.team]);
    if (same) {
      applied.settled = true;
      return;
    }
    if (!applied.settled) return;
    deepLinkRef.current = null;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const param of MATCH_LIST_DEEP_LINK_PARAMS) next.delete(param);
        return next;
      },
      { replace: true },
    );
  }, [deepLinkKey, selectedVenue, selectedLeagues, selectedTeams, setSearchParams]);

  // Persist pagination & filter state to session storage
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
          daysBack,
          daysForward,
          pastWindowDays,
        }),
      );
    } catch {
      // sessionStorage unavailable
    }
  }, [sessionKey, selectedVenue, selectedLeagues, selectedTeams, daysBack, daysForward, pastWindowDays]);

  // Track window scroll continuously
  useEffect(() => {
    const onScroll = () => {
      try {
        const currentRaw = sessionStorage.getItem(sessionKey);
        const prevObj = currentRaw ? JSON.parse(currentRaw) : {};
        sessionStorage.setItem(
          sessionKey,
          JSON.stringify({
            ...prevObj,
            scrollY: window.scrollY,
          }),
        );
      } catch {
        // sessionStorage unavailable
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [sessionKey]);

  // Reset revealed past and future days when any filter is deliberately changed by the user
  const prevFilterRef = useRef({ selectedVenue, selectedLeagues, selectedTeams });
  useEffect(() => {
    const prev = prevFilterRef.current;
    if (
      prev.selectedVenue !== selectedVenue ||
      !sameSelection(prev.selectedLeagues, selectedLeagues) ||
      !sameSelection(prev.selectedTeams, selectedTeams)
    ) {
      prevFilterRef.current = { selectedVenue, selectedLeagues, selectedTeams };
      setDaysBack(0);
      setDaysForward(7);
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
  }, [selectedVenue, selectedLeagues, selectedTeams, sessionKey]);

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
    return opts;
  }, [availableVenues, nearbyVenues, geoStatus]);

  // Filter matches by selected venue, league, and team independently (shared module, see above).
  const filteredMatches = useMemo(() => {
    if (!matches) return [];
    const filters = { venue: selectedVenue, leagues: selectedLeagues, teams: selectedTeams };
    return (matches as MatchCardData[]).filter(
      (m) => m.status !== 'cancelled' && matchPassesMultiListFilters(fanMatchFilterFacts(m), filters),
    );
  }, [matches, selectedVenue, selectedLeagues, selectedTeams]);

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

    // Past days (days strictly before today) sorted newest to oldest
    const pastKeys = [...byDay.keys()].filter((k) => k < todayAnchor).sort((a, b) => b - a);
    // Revealed past days sorted chronologically
    const revealedPast = pastKeys.slice(0, Math.max(0, daysBack)).sort((a, b) => a - b);
    const nextPastDayKey = pastKeys[Math.max(0, daysBack)] ?? null;

    // Today and future days sorted chronologically — capped at max 1 week forward by default
    const allFutureKeys = [...byDay.keys()].filter((k) => k >= todayAnchor).sort((a, b) => a - b);
    const futureCutoff = todayAnchor + daysForward * 86_400_000;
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
      nextPastDayKey,
      nextFutureDayKey,
      hasPastMatches: pastKeys.length > 0,
      hasFutureMatches: allFutureKeys.length > 0,
      totalCount: filteredMatches.length,
    };
  }, [filteredMatches, daysBack, daysForward]);

  // spec-match-list-youtube-stream-badge D4/D6: one batched stream read for the cards on screen.
  const visibleMatches = useMemo(() => timeline.days.flatMap((day) => day.items), [timeline.days]);
  const streamFacts = useMatchStreamBadges(tenantId, visibleMatches);

  /**
   * One step further into the past. While the fetched window still holds an
   * unrevealed day this only reveals it — the behaviour the page always had.
   * Once the window is exhausted the FLOOR moves back too, so the archive stays
   * walkable instead of ending wherever the first fetch happened to stop; the
   * refetch brings the next slice of the archive and the extra `daysBack` step
   * reveals its most recent day.
   */
  const revealEarlier = useCallback(() => {
    setDaysBack((prev) => prev + 1);
    if (timeline.nextPastDayKey === null) {
      setPastWindowDays((prev) => prev + MATCH_LIST_WIDEN_STEP_DAYS);
    }
  }, [timeline.nextPastDayKey]);

  // Restore scroll position when returning from match detail
  const didRestoreScroll = useRef(false);
  useEffect(() => {
    if (matches === undefined || timeline.days.length === 0 || didRestoreScroll.current) return;

    try {
      const raw = sessionStorage.getItem(sessionKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      didRestoreScroll.current = true;

      const timer = setTimeout(() => {
        if (parsed.lastMatchId) {
          const el = document.getElementById(`match-item-${parsed.lastMatchId}`);
          if (el) {
            el.scrollIntoView?.({ block: 'center', behavior: 'instant' as any });
            return;
          }
        }
        if (typeof parsed.scrollY === 'number' && parsed.scrollY > 0) {
          window.scrollTo?.({ top: parsed.scrollY, behavior: 'instant' as any });
        }
      }, 50);

      return () => clearTimeout(timer);
    } catch {
      // noop
    }
  }, [matches, timeline.days.length, sessionKey]);

  const handleMatchClick = (m: MatchCardData) => {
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
          daysBack,
          daysForward,
          scrollY: window.scrollY,
          lastMatchId: m.supabaseId,
        }),
      );
    } catch {
      // noop
    }
    navigate(m.supabaseId);
  };

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'transparent', color: 'common.white', pb: 12 }}>
      {/* Page header — shared @fh/ui sticky glass bar with full-width toolbar and return to tenant list */}
      <StickyGlassHeader
        sx={{ mb: 2 }}
        maxWidth={false}
        title={tenantName || 'Zápasy'}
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
        }
      />

      <Container maxWidth="lg" sx={{ px: { xs: 2, sm: 3 } }}>
        {/* Independent Multi-Filter Bar: Venue, League, Team */}
        <Box sx={{ mb: 2.5 }}>
          <Grid container spacing={1.25} alignItems="center">
            {/* 1. Venue Filter */}
            <Grid item xs={12} sm={4}>
              <Autocomplete<VenueOption, false, boolean, false>
                id="venue-filter-autocomplete"
                data-testid="venue-filter-autocomplete"
                size="small"
                options={venueOptions}
                getOptionLabel={(opt) => (typeof opt === 'string' ? opt : opt.label)}
                isOptionEqualToValue={(opt, val) => opt.id === val.id}
                value={venueOptions.find((o) => o.id === selectedVenue) ?? venueOptions[0]}
                onChange={(_, newVal) => {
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
            <Grid item xs={12} sm={4}>
              <Autocomplete<string, true, boolean, false>
                id="league-filter-autocomplete"
                data-testid="league-filter-autocomplete"
                size="small"
                multiple
                filterSelectedOptions
                limitTags={3}
                options={[ALL_LEAGUES_LABEL, ...availableLeagues]}
                value={selectedLeagues}
                onChange={(_, values) => {
                  // spec-sport-live-multi-select-filters: picking adds a value; the "all" entry clears the group.
                  setSelectedLeagues(nextSelection(values, ALL_LEAGUES_LABEL));
                }}
                disableClearable={selectedLeagues.length === 0}
                renderTags={(values, getTagProps) =>
                  values.map((value, index) => {
                    const { key, ...tagProps } = getTagProps({ index });
                    return (
                      <Chip
                        key={key}
                        {...tagProps}
                        data-testid="filter-selection-chip"
                        label={value}
                        size="small"
                        sx={{ height: 22, fontSize: '0.75rem', fontWeight: 700, maxWidth: 160 }}
                      />
                    );
                  })
                }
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
            <Grid item xs={12} sm={4}>
              <Autocomplete<string, true, boolean, false>
                id="team-filter-autocomplete"
                data-testid="team-filter-autocomplete"
                size="small"
                multiple
                filterSelectedOptions
                limitTags={3}
                options={[ALL_TEAMS_LABEL, ...availableTeams]}
                value={selectedTeams}
                onChange={(_, values) => {
                  // spec-sport-live-multi-select-filters: picking adds a value; the "all" entry clears the group.
                  setSelectedTeams(nextSelection(values, ALL_TEAMS_LABEL));
                }}
                disableClearable={selectedTeams.length === 0}
                renderTags={(values, getTagProps) =>
                  values.map((value, index) => {
                    const { key, ...tagProps } = getTagProps({ index });
                    return (
                      <Chip
                        key={key}
                        {...tagProps}
                        data-testid="filter-selection-chip"
                        label={value}
                        size="small"
                        sx={{ height: 22, fontSize: '0.75rem', fontWeight: 700, maxWidth: 160 }}
                      />
                    );
                  })
                }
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
                  onClick={() => setSelectedVenue(selectedVenue === nv.name ? 'all' : nv.name)}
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
                  onDelete={() => {
                    setSelectedVenue('all');
                    setSelectedLeagues([]);
                    setSelectedTeams([]);
                  }}
                  onClick={() => {
                    setSelectedVenue('all');
                    setSelectedLeagues([]);
                    setSelectedTeams([]);
                  }}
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

        <AsyncBoundary
          loading={matches === undefined}
          isEmpty={timeline.totalCount === 0}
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
          empty={
            <EmptyState
              icon={<FhIcon name="hockey" sx={{ fontSize: 44 }} />}
              title="Žádné zápasy"
              description={
                isFiltered
                  ? 'Pro zvolenou kombinaci filtrů se nekonají žádné zápasy.'
                  : 'Zatím nejsou naplánovány žádné zápasy.'
              }
            />
          }
        >
          <Box>
            {/* Pull in / reveal previous past day button */}
            {canRevealEarlier(timeline.nextPastDayKey, fromDate, earliestDate) && (
              <Box
                data-testid="match-list-pull-previous"
                onClick={revealEarlier}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') revealEarlier();
                }}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 0.75,
                  py: 1.25,
                  minHeight: 44,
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
                <FhIcon name="expandLess" inline sx={{ fontSize: '1.1rem', color: 'primary.main' }} />
                <span>Donačíst předchozí zápasy ({formatDayHeader(timeline.nextPastDayKey)})</span>
              </Box>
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
                    </Grid>
                  ))}
                </Grid>
              </Box>
            ))}

            {/* Pull in / reveal next future matches button */}
            {timeline.nextFutureDayKey !== null && (
              <Box
                data-testid="match-list-pull-next"
                onClick={() => setDaysForward((prev) => prev + 7)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setDaysForward((prev) => prev + 7);
                }}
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
    </Box>
  );
}
