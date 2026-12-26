/**
 * spec-fan-match-list-player-filter TEST-003 / TEST-006 / TEST-009 — the "Hráč" filter on the Sport Live match list:
 * the season list, the links into the video, the address, and the failure states. Harness as
 * MatchesPage.windowReset.test.tsx; the rows honour the requested floor, as Convex does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import MatchesPage from '../MatchesPage';
import { formatLocalDay } from '../../lib/matchListDeepLink';

const TENANT = '11111111-1111-4111-8111-111111111111';
const JAN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EVA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

const h = vi.hoisted(() => ({ matches: [] as Array<{ date: number }>, rpc: vi.fn(), people: vi.fn(), earliest: null as number | null }));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await vi.importActual<typeof import('convex/server')>('convex/server');
  const { useMemo } = await vi.importActual<typeof import('react')>('react');
  return {
    useQuery: (ref: unknown, args: { fromDate?: number } | 'skip') => {
      const name = getFunctionName(ref as never);
      const from = typeof args === 'object' ? (args.fromDate ?? 0) : 0;
      const rows = useMemo(() => h.matches.filter((m) => m.date >= from), [from, h.matches]);
      return name === 'functions/matches:list' ? rows : name === 'functions/venues:list' ? [] : name === 'functions/matches:earliestDate' ? h.earliest : null;
    },
  };
});
vi.mock('../../lib/supabase', () => {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'filter', 'order']) q[m] = () => q;
  q.limit = () => h.people();
  return { supabase: { rpc: h.rpc, from: () => q } };
});
vi.mock('../TenantContext', () => ({ useTenantContext: () => ({ tenantId: TENANT, slug: 'e2e-test', tenantName: 'E2E' }) }));
vi.mock('../../lib/useFanPreferences', () => ({ useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }) }));
vi.mock('../../hooks/useNearestVenue', () => ({ useNearestVenue: () => ({ nearestVenueName: null, nearbyVenues: [], status: 'idle' }) }));

function localDay(offset: number, hours = 12): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  d.setHours(hours);
  return d.getTime();
}
const START = 1_000_000;
const row = (n: number, day: number, extra: Record<string, unknown> = {}) => ({
  _id: `m${n}`, supabaseId: id(n), date: localDay(day), status: day < 0 ? 'completed' : 'scheduled',
  homeTeamName: `Domácí ${n}`, awayTeamName: `Hosté ${n}`, location: 'Hostivař', venueId: 'v1', leagueId: 'l1', leagueName: 'Extraliga', ...extra,
});
// 1-4 are Jan's (4 far behind the default window, in another competition); 5 and 6 are not.
const MATCHES = [
  row(1, 3), row(2, -2), row(3, -20), row(4, -200, { leagueId: 'l2', leagueName: 'Dorost' }), row(5, 1), row(6, -1),
];
const base = { person_id: JAN, first_name: 'Jan', last_name: 'Vzorový', season_start: '2026-08-01', season_end: '2027-07-31', club_name: 'Slavia', league_name: 'Extraliga', jersey_number: '7' };
const played = (n: number, events: unknown[] = [], status = 'completed') => ({
  ...base, match_id: id(n), match_date: MATCHES[n - 1].date, match_status: status, has_timeline: status === 'completed', events,
});
const goal = (at: number | null, minute = 12) => ({ type: 'goal', minute, card: null, at });
const SEASON = [
  played(1, [], 'scheduled'),
  played(2, [goal(START + 600_000), { type: 'card', minute: 48, card: 'yellow', at: START + 9_000_000 }]),
  played(3, [goal(START + 5, 27)]),
  played(4),
];
const STARTS = [{ match_id: id(2), broadcast_id: 'video-000001', started_at: START, recorded_event_times: [START + 600_000] }];

type Answer = { data?: unknown; error?: unknown };
let season: () => Promise<Answer>;
let starts: () => Promise<Answer>;
const rpcNames = () => h.rpc.mock.calls.map((c) => c[0] as string);

let router: ReturnType<typeof createMemoryRouter>;
function openAt(search: string) {
  router = createMemoryRouter(
    [{ path: ':slug/matches', element: <MatchesPage /> }, { path: ':slug/matches/:matchId', element: <div>detail</div> }],
    { initialEntries: [`/e2e-test/matches${search}`] },
  );
  return render(<ThemeProvider theme={fhThemeDark}><RouterProvider router={router} /></ThemeProvider>);
}
const search = () => router.state.location.search;
const listed = () => [...document.querySelectorAll('[id^="match-item-"]')].map((el) => Number(el.id.slice(-2)));
const summary = () => screen.findByTestId('player-summary-line');
const input = () => screen.getByLabelText('Filtrovat podle hráče') as HTMLInputElement;

/** MUI drops text typed into a field that is not focused. */
function type(...values: string[]) {
  act(() => input().focus());
  for (const value of values) fireEvent.change(input(), { target: { value } });
}

beforeEach(() => {
  sessionStorage.clear();
  h.matches = MATCHES;
  h.earliest = null;
  season = async () => ({ data: SEASON, error: null });
  starts = async () => ({ data: STARTS, error: null });
  h.rpc.mockReset().mockImplementation((name: string, args: { p_with_events?: boolean }) => {
    if (name === 'public_player_matches') return args.p_with_events ? season() : Promise.resolve({ data: [{ ...base, match_id: id(1) }], error: null });
    if (name === 'public_match_broadcast_starts') return starts();
    return Promise.resolve({ data: [], error: null });
  });
  h.people.mockReset().mockResolvedValue({ data: [{ id: JAN, first_name: 'Jan', last_name: 'Vzorový' }], error: null });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TEST-003 the season of a chosen player', () => {
  it('without a player: the default list and no player read', () => {
    openAt('');
    expect(listed()).toEqual([5, 1]);
    expect(screen.getByTestId('match-list-pull-previous')).toBeTruthy();
    expect(rpcNames().filter((n) => /player|starts/.test(n))).toEqual([]);
    expect(h.people).not.toHaveBeenCalled();
  });

  it('a pick lists the whole season newest first, without window controls, with one season and one video read', async () => {
    openAt('?from=' + formatLocalDay(localDay(-3, 0)));
    expect(screen.getByTestId('matches-back-to-now')).toBeTruthy();
    type('vzor');
    fireEvent.click(await screen.findByTestId('player-filter-option', undefined, { timeout: 3000 }));
    expect((await summary()).textContent).toBe('Sezona 2026/27: 3 zápasy · 2 góly · 1 karta');
    expect(listed()).toEqual([1, 2, 3, 4]);
    expect(input().value).toBe('Vzorový Jan');
    for (const control of ['matches-back-to-now', 'match-list-pull-previous', 'match-list-pull-next']) expect(screen.queryByTestId(control)).toBeNull();
    expect(search()).toBe(`?player=${JAN}`);
    await screen.findByTestId('player-event-play');
    const seasonReads = h.rpc.mock.calls.filter((c) => c[0] === 'public_player_matches' && c[1].p_with_events);
    expect(seasonReads).toHaveLength(1);
    const videoReads = h.rpc.mock.calls.filter((c) => c[0] === 'public_match_broadcast_starts');
    expect(videoReads).toHaveLength(1);
    expect(videoReads[0][1].p_match_ids).toEqual([id(2), id(3)]);
  });

  it('older matches of the tenant do not bring back the window control', async () => {
    h.earliest = localDay(-900);
    openAt('');
    expect(await screen.findByTestId('match-list-pull-previous')).toBeTruthy();
    cleanup();
    openAt(`?player=${JAN}`);
    await screen.findByTestId('player-event-play');
    expect(screen.queryByTestId('match-list-pull-previous')).toBeNull();
  });

  it('one search for fast typing', async () => {
    // The clock is the test's own: on a busy machine a real pause outlasts the delay of the search.
    vi.useFakeTimers();
    openAt('');
    for (const value of ['vz', 'vzo', 'vzor']) {
      type(value);
      await act(() => vi.advanceTimersByTimeAsync(60));
    }
    expect(h.people).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByTestId('player-filter-option')).toBeTruthy();
    expect(h.people).toHaveBeenCalledTimes(2);
  });

  it('events: a link into the video, plain text without a place, "bez videa" without a recording, a note without events', async () => {
    openAt(`?player=${JAN}`);
    const link = await screen.findByTestId('player-event-play');
    expect(link.getAttribute('href')).toBe(`/e2e-test/matches/${id(2)}?player=${JAN}&event=${START + 600_000}`);
    const under = (n: number) => screen.getByTestId(`player-match-events-${id(n)}`).textContent;
    expect(under(2)).toBe('Gól 12′Žlutá 48′');
    expect(under(3)).toBe('Gól 27′ · bez videa');
    expect(under(4)).toBe('Odehráno, bez gólu a karty');
    expect(under(1)).toBe('V sestavě');
    fireEvent.click(link);
    expect(router.state.location.pathname).toBe(`/e2e-test/matches/${id(2)}`);
    expect(JSON.parse(sessionStorage.getItem(`fh.matches.${TENANT}.state`)!)).toMatchObject({ playerId: JAN, lastMatchId: id(2) });
  });

  it('a card opens the detail with the player', async () => {
    openAt(`?player=${JAN}`);
    await summary();
    fireEvent.click(screen.getByText('Domácí 4'));
    expect(router.state.location.search).toBe(`?player=${JAN}`);
  });
});

describe('TEST-006 the player in the address', () => {
  it('a link with a player and a competition that only the season holds; the window parameters go away', async () => {
    openAt(`?player=${JAN}&league=l2&from=${formatLocalDay(localDay(-3, 0))}`);
    await summary();
    await waitFor(() => expect(listed()).toEqual([4]));
    await waitFor(() => expect(search()).toBe(`?league=l2&player=${JAN}`));
  });

  it('the session restores the player without an address', async () => {
    sessionStorage.setItem(`fh.matches.${TENANT}.state`, JSON.stringify({ playerId: JAN, daysBack: 3, daysForward: 21 }));
    openAt('');
    await summary();
    expect(screen.queryByTestId('matches-back-to-now')).toBeNull();
    expect(listed()).toEqual([1, 2, 3, 4]);
    await waitFor(() => expect(search()).toBe(`?player=${JAN}`));
  });

  it('"Zrušit filtry" and the field\'s own clear return to the default list', async () => {
    for (const clear of [() => screen.getByText('Zrušit filtry'), () => screen.getByLabelText('Zrušit výběr hráče')]) {
      openAt(`?player=${JAN}`);
      await summary();
      fireEvent.click(clear());
      expect(listed()).toEqual([5, 1]);
      expect(search()).toBe('');
      expect(JSON.parse(sessionStorage.getItem(`fh.matches.${TENANT}.state`)!).playerId).toBeNull();
      cleanup();
    }
  });

  it('a malformed player is dropped without a read', async () => {
    openAt('?player=1%27%20or&venue=v1');
    expect(listed()).toEqual([5, 1]);
    await waitFor(() => expect(search()).toBe('?venue=v1'));
    expect(rpcNames()).not.toContain('public_player_matches');
  });

  it('an unknown player leads to the default list with a notice, the other filters kept, and is read once', async () => {
    season = async () => ({ data: [], error: null });
    openAt(`?player=${EVA}&venue=v1`);
    expect(await screen.findByText('Hráč z odkazu nebyl nalezen.')).toBeTruthy();
    await waitFor(() => expect(search()).toBe('?venue=v1'));
    expect(listed()).toEqual([5, 1]);
    expect(rpcNames().filter((n) => n === 'public_player_matches')).toHaveLength(1);
  });

  it('another player reached by a link in the app replaces the first', async () => {
    openAt(`?player=${JAN}`);
    await summary();
    season = async () => ({ data: [{ ...played(3), person_id: EVA, first_name: 'Eva', last_name: 'Jiná' }], error: null });
    await act(() => router.navigate(`/e2e-test/matches?player=${EVA}`));
    await waitFor(() => expect(input().value).toBe('Jiná Eva'));
    expect(listed()).toEqual([3]);
    expect(search()).toBe(`?player=${EVA}`);
  });
});

describe('TEST-009 loading, empty and error', () => {
  it('shows no matches of others while the season loads', async () => {
    let settle!: (a: Answer) => void;
    season = () => new Promise((resolve) => (settle = resolve));
    openAt(`?player=${JAN}`);
    expect(listed()).toEqual([]);
    expect(input().value).toBe('Načítám hráče…');
    await act(async () => settle({ data: SEASON, error: null }));
    expect(listed()).toEqual([1, 2, 3, 4]);
  });

  it('a player without a match this season', async () => {
    season = async () => ({ data: [{ ...base, match_id: null }], error: null });
    openAt(`?player=${JAN}`);
    expect((await summary()).textContent).toBe('Sezona 2026/27: 0 zápasů · 0 gólů · 0 karet');
    expect(screen.getByText('Hráč v této sezoně není na soupisce žádného zápasu.')).toBeTruthy();
  });

  it('a failed season read keeps the default list and the player; retry recovers', async () => {
    season = async () => ({ data: null, error: { message: 'down' } });
    openAt(`?player=${JAN}`);
    await screen.findByTestId('player-error');
    expect(listed()).toEqual([5, 1]);
    expect(search()).toBe(`?player=${JAN}`);
    season = async () => ({ data: SEASON, error: null });
    fireEvent.click(screen.getByText('Zkusit znovu'));
    await summary();
    expect(listed()).toEqual([1, 2, 3, 4]);
    expect(screen.queryByTestId('player-error')).toBeNull();
  });

  it('a failed video read shows the events as text, without "bez videa"', async () => {
    starts = async () => ({ data: null, error: { message: 'down' } });
    openAt(`?player=${JAN}`);
    await summary();
    await waitFor(() => expect(rpcNames()).toContain('public_match_broadcast_starts'));
    await act(async () => {});
    expect(screen.queryByTestId('player-event-play')).toBeNull();
    expect(screen.getByTestId(`player-match-events-${id(3)}`).textContent).toBe('Gól 27′');
    expect(listed()).toEqual([1, 2, 3, 4]);
  });

  it('a failed search says so', async () => {
    h.people.mockResolvedValue({ data: null, error: { message: 'down' } });
    openAt('');
    type('vzor');
    expect(await screen.findByText('Hledání se nepodařilo. Zkuste to prosím znovu.', undefined, { timeout: 3000 })).toBeTruthy();
  });
});
