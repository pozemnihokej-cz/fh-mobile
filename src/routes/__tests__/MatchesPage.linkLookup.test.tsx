/**
 * spec-fan-link-keeps-filter — a link or a reload keeps a venue, competition or team that only matches older than the
 * loaded period have. The page looks the value up in older matches, step by step; its own window does not move.
 *
 * Harness as MatchesPage.earlierDays.test.tsx: the list query honours its floor (`fromDate`) and can answer late or fail.
 */
import { useReducer, useEffect } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import MatchesPage from '../MatchesPage';
import { QueryErrorBoundary } from '../../components/QueryErrorBoundary';

type Row = ReturnType<typeof row>;
const convex = vi.hoisted(() => ({
  rows: [] as { date: number }[],
  /** Every floor the page asked for, in order, also again; two subscriptions to one floor are one question. */
  floors: [] as number[],
  live: [] as string[],
  answered: new Set<number>(),
  late: false,
  /** The query of the tenant's oldest match has not been answered. */
  earliestPending: false,
  /** A query for this floor fails. */
  failing: null as number | null,
  subscribers: new Set<() => void>(),
}));
const tenant = vi.hoisted(() => ({ tenantId: 'tenant-1', slug: 'e2e-test', tenantName: 'E2E Test Tenant' }));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await vi.importActual<typeof import('convex/server')>('convex/server');
  return {
    useQuery: (ref: unknown, args: unknown) => {
      const [, rerender] = useReducer((n: number) => n + 1, 0);
      useEffect(() => {
        convex.subscribers.add(rerender);
        return () => void convex.subscribers.delete(rerender);
      }, []);
      const { tenantId, fromDate: floor } = args as { tenantId?: string; fromDate?: number };
      useEffect(() => {
        if (floor === undefined) return;
        const key = `${tenantId}:${floor}`;
        if (!convex.live.includes(key)) convex.floors.push(floor);
        convex.live.push(key);
        return () => void convex.live.splice(convex.live.indexOf(key), 1);
      }, [tenantId, floor]);
      if (args === 'skip') return undefined;
      switch (getFunctionName(ref as never)) {
        case 'functions/matches:list':
          if (convex.failing === floor) throw new Error('timed out');
          if (convex.late && !convex.answered.has(floor!)) return undefined;
          return answer(floor!);
        case 'functions/venues:list':
          return NO_VENUES;
        case 'functions/matches:earliestDate':
          if (convex.earliestPending) return undefined;
          return convex.rows.length > 0 ? Math.min(...convex.rows.map((r) => r.date)) : null;
        default:
          return undefined;
      }
    },
  };
});
const NO_VENUES: never[] = [];
const answers = new Map<string, unknown>();
/** One result per tenant and floor, oldest first, as the client keeps it. */
function answer(floor: number) {
  const key = `${tenant.tenantId}:${floor}`;
  if (!answers.has(key)) {
    answers.set(key, convex.rows.filter((r) => r.date >= floor).sort((a, b) => a.date - b.date));
  }
  return answers.get(key);
}
vi.mock('../TenantContext', () => ({ useTenantContext: () => ({ ...tenant }) }));
vi.mock('../../lib/useFanPreferences', () => ({
  useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }),
}));
vi.mock('../../hooks/useNearestVenue', () => ({
  useNearestVenue: () => ({ nearestVenueName: null, nearbyVenues: [], status: 'idle' }),
}));
const PLAYER = '11111111-1111-4111-8111-111111111111';
const player = vi.hoisted(() => ({ season: null as unknown, status: 'ready' }));
vi.mock('../../hooks/usePlayerSeason', () => ({
  usePlayerSeason: (_: unknown, playerId: string | null) => ({
    status: playerId ? player.status : 'idle', season: playerId && player.status === 'ready' ? player.season : null, retry: () => {},
  }),
  useBroadcastStarts: () => ({ status: 'off', byMatch: new Map() }),
}));
vi.mock('../../components/PlayerFilter', () => ({
  PlayerFilter: ({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) => (
    <button onClick={() => onChange(value ? null : { id: PLAYER, name: 'Hráč' })}>hráč</button>
  ),
}));

const systemZone = process.env.TZ;
process.env.TZ = 'Europe/Prague';
afterAll(() => {
  if (systemZone === undefined) delete process.env.TZ;
  else process.env.TZ = systemZone;
});

const TODAY = '2026-12-26';
const midnight = (day: string) => new Date(`${day}T00:00:00`).getTime();
/** A match is named by its day. */
function row(day: string, { league = 'Extraliga', location = 'Hostivař', home = 'Slavia', ...rest } = {} as {
  league?: string; location?: string; home?: string; leagueId?: string; venueId?: string; status?: string;
}) {
  const date = new Date(`${day}T15:00:00`).getTime();
  return {
    _id: day, supabaseId: `s-${day}`, date,
    status: date < Date.now() ? 'completed' : 'scheduled',
    homeTeamName: home, awayTeamName: 'Hosté', homeTeamId: `t-${home}`, awayTeamId: 't-Hosté',
    location, venueId: `v-${location}`, leagueId: `l-${league}`, leagueName: league,
    ...rest,
  };
}
/** Days before today the floor may lie at: the default window and steps of 180 days. */
const FLOORS = [30, 210, 390, 570, 750];
const floorsAsked = () => convex.floors.map((f) => Math.round((midnight(TODAY) - f) / 86_400_000));
const archive = (): Row[] => [
  row('2025-05-01', { location: 'Rača' }), // 604 days back: the fifth window
  row('2025-07-01', { league: 'Veteráni' }), // 543 days back: the fourth
  row('2026-03-01', { league: 'Dorost', location: 'Kbely', home: 'Bohemians' }), // 300 days back: the third
  row('2026-08-01', { league: 'Pohár' }), // 147 days back: the second
  row('2026-12-12'),
  row('2026-12-28'),
  row('2027-02-10', { league: 'Hala', location: 'Hala Eden', home: 'Eden' }), // later than the default week
];

let router: ReturnType<typeof createMemoryRouter>;
type Entry = string | { pathname: string; search: string; state: unknown };
function openAt(query: string, entry: Entry = `/e2e-test/matches${query}`) {
  router = createMemoryRouter(
    [
      {
        path: ':slug/matches',
        element: (
          <QueryErrorBoundary errorTitle="Zápasy se nepodařilo načíst" retryLabel="Zkusit znovu">
            <MatchesPage />
          </QueryErrorBoundary>
        ),
      },
      { path: ':slug/matches/:id', element: <p>detail</p> },
    ],
    { initialEntries: [entry] },
  );
  render(
    <ThemeProvider theme={fhThemeDark}>
      <RouterProvider router={router} />
    </ThemeProvider>,
  );
}
/** A reload keeps the session; the address in a new tab has none. */
function reopen({ session }: { session: boolean }) {
  const address = search();
  cleanup();
  if (!session) sessionStorage.clear();
  convex.floors = [];
  openAt(address);
}
const search = () => decodeURIComponent(router.state.location.search);
const shown = () =>
  [...document.querySelectorAll('[id^="match-item-s-"]')].map((el) => el.id.replace('match-item-s-', ''));
const earlier = () => screen.queryByTestId('match-list-pull-previous');
const venueField = () => (screen.getByLabelText('Filtrovat podle hřiště') as HTMLInputElement).value;
const chips = () => screen.queryAllByTestId('filter-selection-chip').map((chip) => chip.textContent);
const redraw = () => act(() => convex.subscribers.forEach((rerender) => rerender()));
/** The rows of the floor asked for last arrive. */
const land = () => {
  convex.answered.add(convex.floors.at(-1)!);
  redraw();
};
const LABEL = 'Donačíst předchozí zápasy';
const ALL_VENUES = 'Všechna hřiště';
const IN_PERIOD = 'V načteném období nejsou pro zvolené filtry žádné zápasy.';
const stored = () => JSON.parse(sessionStorage.getItem('fh.matches.tenant-1.state')!);
/** The page while a link waits: placeholders, and none of the states a loaded list has. */
function expectWaiting() {
  expect(shown()).toEqual([]);
  expect(earlier()).toBeNull();
  expect(screen.queryByText('Žádné zápasy')).toBeNull();
  expect(document.querySelector('.MuiSkeleton-root')).not.toBeNull();
}
const pick = (field: string, option: string) => {
  fireEvent.mouseDown(screen.getByLabelText(field));
  fireEvent.click(screen.getByRole('option', { name: option }));
};
/** Newest first, as the adapter gives it. */
const SEASON = {
  id: PLAYER, name: 'Hráč', seasonStart: null, seasonEnd: null,
  matches: ['2026-12-12', '2026-03-01'].map((day) => ({
    matchId: `s-${day}`, date: new Date(`${day}T15:00:00`).getTime(), status: 'completed', hasTimeline: true, events: [],
  })),
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T20:35:00`));
  sessionStorage.clear();
  tenant.tenantId = 'tenant-1';
  Object.assign(player, { season: SEASON, status: 'ready' });
  Object.assign(convex, { rows: archive(), floors: [], late: false, earliestPending: false, failing: null });
  convex.answered.clear();
  answers.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TEST-001 (Spec-AC-01): a link keeps a value only older matches have', () => {
  it.each([
    ['?venue=v-Kbely', '?venueName=Kbely', 3],
    ['?venueName=Kbely', '?venueName=Kbely', 3],
    ['?league=l-Dorost', '?leagueName=Dorost', 3],
    ['?leagueName=Dorost', '?leagueName=Dorost', 3],
    ['?team=t-Bohemians', '?teamName=Bohemians', 3],
    ['?teamName=Bohemians', '?teamName=Bohemians', 3],
    ['?venue=v-Rača', '?venueName=Rača', 5],
    ['?venueName=Kbely&leagueName=Dorost&teamName=Bohemians', '?venueName=Kbely&leagueName=Dorost&teamName=Bohemians', 3],
    ['?leagueName=Dorost&leagueName=Veteráni', '?leagueName=Dorost&leagueName=Veteráni', 4],
  ])('%s', (link, address, windows) => {
    openAt(link);
    for (const session of [null, true, false]) {
      if (session !== null) reopen({ session });
      expect(shown()).toEqual([]);
      expect(screen.getByText(IN_PERIOD)).toBeTruthy();
      expect(earlier()!.textContent).toBe(LABEL);
      expect(search()).toBe(address);
      expect(floorsAsked()).toEqual(FLOORS.slice(0, windows));
      expect(stored().pastWindowDays).toBe(30);
    }
    // The button goes on as after a choice on the page.
    fireEvent.click(earlier()!);
    expect(shown()).toHaveLength(1);
    expect(search()).toContain('&from=');
  });

  it('beside a loaded value: the nearest later day', () => {
    openAt('?leagueName=Dorost&league=l-Hala');
    expect(shown()).toEqual(['2027-02-10']);
    expect(chips()).toEqual(['Dorost', 'Hala']);
    expect(search()).toBe('?leagueName=Dorost&league=l-Hala');
  });

  it('with `from` and `to`: the days the link names, no others', () => {
    openAt('?leagueName=Extraliga&leagueName=Dorost&from=2026-12-01&to=2027-01-20');
    expect(shown()).toEqual(['2026-12-12', '2026-12-28']);
    expect(search()).toBe('?league=l-Extraliga&leagueName=Dorost&from=2026-12-12&to=2027-01-20');
    cleanup();
    // `from` itself loads the older rows.
    openAt('?leagueName=Dorost&leagueName=Veteráni&from=2026-02-01');
    expect(shown()).toEqual(['2026-03-01']);
    expect(chips()).toEqual(['Dorost', 'Veteráni']);
  });

  it('with a player, whose season has no match of the competition', () => {
    openAt(`?leagueName=Veteráni&player=${PLAYER}`);
    expect(shown()).toEqual([]);
    expect(chips()).toEqual(['Veteráni']);
    expect(search()).toBe(`?leagueName=Veteráni&player=${PLAYER}`);
  });

  it('with a player this tenant does not have', () => {
    player.status = 'unknown';
    openAt(`?leagueName=Dorost&player=${PLAYER}`);
    expect(screen.getByText('Hráč z odkazu nebyl nalezen.')).toBeTruthy();
    expect(chips()).toEqual(['Dorost']);
    expect(search()).toBe('?leagueName=Dorost');
  });

  it('a competition kept after its player was removed', () => {
    openAt(`?player=${PLAYER}&league=l-Dorost`);
    expect(shown()).toEqual(['2026-03-01']);
    fireEvent.click(screen.getByText('hráč'));
    expect(search()).toBe('?leagueName=Dorost');
    for (const session of [true, false]) {
      reopen({ session });
      expect(chips()).toEqual(['Dorost']);
      expect(search()).toBe('?leagueName=Dorost');
      expect(screen.getByText(IN_PERIOD)).toBeTruthy();
    }
  });

  it('a link opened inside the app', async () => {
    openAt('?league=l-Hala');
    await act(() => router.navigate('/e2e-test/matches?venue=v-Kbely'));
    expect(venueField()).toBe('Kbely');
    expect(chips()).toEqual([]);
    expect(search()).toBe('?venueName=Kbely');
    expect(screen.getByText(IN_PERIOD)).toBeTruthy();
  });

  it('a link opened inside the app after one with a player', async () => {
    openAt(`?player=${PLAYER}`);
    await act(() => router.navigate('/e2e-test/matches?venue=v-Rača'));
    expect(venueField()).toBe('Rača');
    expect(search()).toBe('?venueName=Rača');
  });

  it('a link after a lookup asks for no older matches of its own accord', async () => {
    openAt('?venue=v-Kbely');
    convex.floors = [];
    await act(() => router.navigate('/e2e-test/matches?league=l-Extraliga'));
    expect(shown()).toEqual(['2026-12-28']);
    expect(floorsAsked()).toEqual([]);
  });

  it('a link inside the app loads the season of its player and the days since `from` first', async () => {
    for (const link of [`?league=l-Dorost&player=${PLAYER}`, '?league=l-Dorost&from=2026-03-01']) {
      convex.floors = [];
      openAt('');
      await act(() => router.navigate(`/e2e-test/matches${link}`));
      expect(shown()).toContain('2026-03-01');
      expect(search()).toBe(link);
      expect(floorsAsked()).toEqual([30, 300]);
      cleanup();
      sessionStorage.clear();
    }
  });

  it('a link inside the app with a player and a competition of older matches', async () => {
    openAt('');
    await act(() => router.navigate(`/e2e-test/matches?player=${PLAYER}&leagueName=Veteráni`));
    expect(chips()).toEqual(['Veteráni']);
    expect(search()).toBe(`?leagueName=Veteráni&player=${PLAYER}`);
  });

  it("the way back from a match, by the browser and by the detail's arrow", async () => {
    const LIST = '?leagueName=Dorost&league=l-Extraliga&from=2026-12-12';
    openAt(LIST);
    fireEvent.click(document.querySelector('#match-item-s-2026-12-12 .MuiCardActionArea-root, #match-item-s-2026-12-12 [role="button"]')
      ?? screen.getAllByText('Slavia')[0]);
    expect(screen.getByText('detail')).toBeTruthy();
    await act(() => router.navigate(-1));
    expect(router.state.location.state).toEqual({ openedMatch: 's-2026-12-12' });
    expect(shown()).toEqual(['2026-12-12', '2026-12-28']);
    expect(search()).toBe(LIST);
    cleanup();
    openAt('', { pathname: '/e2e-test/matches', search: '', state: { openedMatch: 's-2026-12-12' } });
    expect(shown()).toEqual(['2026-12-12', '2026-12-28']);
    expect(search()).toBe(LIST);
  });

  it('an id whose name changed: the name of the loaded rows, else the newest one', () => {
    const named = (day: string, league: string) => row(day, { league, leagueId: 'l-1' });
    convex.rows = [named('2026-02-01', 'Stará'), named('2026-03-01', 'Nová'), row('2026-12-28')];
    openAt('?league=l-1');
    expect(chips()).toEqual(['Nová']);
    cleanup();
    answers.clear();
    // The venue needs older rows, the competition is named by the loaded ones.
    convex.rows = [...convex.rows, row('2025-07-01', { location: 'Kbely' }), named('2026-12-27', 'Dnešní')];
    openAt('?league=l-1&venue=v-Kbely');
    expect(chips()).toEqual(['Dnešní']);
    expect(venueField()).toBe('Kbely');
  });
});

describe('TEST-002 (Spec-AC-02): while the value is looked up', () => {
  it('placeholders and no match, the address stays, each window one step wider and none wider than needed', () => {
    convex.late = true;
    openAt('?venue=v-Kbely');
    for (const asked of [1, 2, 3]) {
      expectWaiting();
      expect(floorsAsked()).toEqual(FLOORS.slice(0, asked));
      expect(search()).toBe('?venue=v-Kbely');
      land();
    }
    expect(screen.getByText(IN_PERIOD)).toBeTruthy();
    expect(search()).toBe('?venueName=Kbely');
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
  });

  it('a link inside the app: the former list is gone while the value is looked up', async () => {
    convex.late = true;
    openAt('');
    land();
    expect(shown()).toEqual(['2026-12-28']);
    await act(() => router.navigate('/e2e-test/matches?league=l-Pohár'));
    expectWaiting();
    land();
    expect(chips()).toEqual(['Pohár']);
    expect(floorsAsked()).toEqual([30, 210]);
  });
});

describe('TEST-003 (Spec-AC-03): a value no match names', () => {
  it('is dropped once the archive is exhausted, and the rest applies', () => {
    convex.late = true;
    openAt('?venue=v-404&league=l-Extraliga&leagueName=Nic&team=t-404&to=2027-02-28');
    for (const asked of [1, 2, 3, 4, 5]) {
      expectWaiting();
      expect(floorsAsked()).toEqual(FLOORS.slice(0, asked));
      land();
    }
    expect(shown()).toEqual(['2026-12-28']);
    expect(venueField()).toBe(ALL_VENUES);
    expect(chips()).toEqual(['Extraliga']);
    expect(search()).toBe('?league=l-Extraliga&to=2027-02-28');
    redraw();
    expect(floorsAsked()).toEqual(FLOORS);
  });

  it('is dropped beside one that is found', () => {
    openAt('?venue=v-Kbely&league=l-404&leagueName=Pohár');
    expect(venueField()).toBe('Kbely');
    expect(chips()).toEqual(['Pohár']);
    expect(search()).toBe('?venueName=Kbely&leagueName=Pohár');
  });

  it('is not dropped before the date of the oldest match is known', () => {
    convex.earliestPending = true;
    openAt('?venue=v-Kbely');
    expectWaiting();
    expect(floorsAsked()).toEqual([30]);
    convex.earliestPending = false;
    redraw();
    expect(venueField()).toBe('Kbely');
  });

  it('a cancelled match names nothing', () => {
    convex.rows = [row('2026-03-01', { location: 'Kbely', status: 'cancelled' }), row('2026-12-28')];
    openAt('?venue=v-Kbely');
    expect(shown()).toEqual(['2026-12-28']);
    expect(search()).toBe('');
  });

  it('a tenant without matches, and one without older matches', () => {
    convex.rows = [];
    openAt('?venue=v-Kbely');
    expect(screen.getByText('Zatím nejsou naplánovány žádné zápasy.')).toBeTruthy();
    expect(search()).toBe('');
    cleanup();
    answers.clear();
    convex.floors = [];
    convex.rows = [row('2026-12-28')];
    openAt('?venue=v-Kbely');
    expect(shown()).toEqual(['2026-12-28']);
    expect(floorsAsked()).toEqual([30]);
  });
});

describe('TEST-004 (Spec-AC-04): what happens meanwhile', () => {
  /** The second of three windows is on its way. */
  function lookupUnderWay(query = '?venue=v-Kbely') {
    convex.late = true;
    openAt(query);
    land();
    expect(floorsAsked()).toEqual([30, 210]);
    expectWaiting();
  }

  it('a new link takes the place of the first one', async () => {
    lookupUnderWay();
    await act(() => router.navigate('/e2e-test/matches?league=l-Extraliga'));
    expect(shown()).toEqual(['2026-12-28']);
    land();
    land();
    expect(venueField()).toBe(ALL_VENUES);
    expect(search()).toBe('?league=l-Extraliga');
    expect(floorsAsked()).toEqual([30, 210]);
  });

  it('a new link that needs older matches too', async () => {
    lookupUnderWay();
    await act(() => router.navigate('/e2e-test/matches?league=l-Pohár'));
    expectWaiting();
    land();
    expect(chips()).toEqual(['Pohár']);
    expect(venueField()).toBe(ALL_VENUES);
    expect(search()).toBe('?leagueName=Pohár');
  });

  it('an address without parameters ends it', async () => {
    lookupUnderWay();
    await act(() => router.navigate('/e2e-test/matches'));
    expect(shown()).toEqual(['2026-12-28']);
    land();
    expect(venueField()).toBe(ALL_VENUES);
    expect(floorsAsked()).toEqual([30, 210]);
  });

  it('another tenant starts anew', () => {
    lookupUnderWay();
    convex.rows = [row('2026-07-01', { location: 'Kbely' }), row('2026-12-29')];
    tenant.tenantId = 'tenant-2';
    convex.floors = [];
    convex.answered.clear();
    redraw();
    expect(floorsAsked()).toEqual([30]);
    expectWaiting();
    land();
    expectWaiting();
    land();
    expect(floorsAsked()).toEqual([30, 210]);
    expect(venueField()).toBe('Kbely');
  });

  it('a filter chosen by the reader wins', () => {
    lookupUnderWay('?venue=v-Kbely&to=2027-02-28');
    fireEvent.click(screen.getByText('hráč'));
    expect(shown()).toEqual([]); // the season needs its own window
    land();
    land();
    expect(shown()).toEqual(['2026-12-12', '2026-03-01']);
    expect(venueField()).toBe(ALL_VENUES);
    expect(search()).toBe(`?player=${PLAYER}`);
    fireEvent.click(screen.getByText('hráč'));
    expect(shown()).toEqual(['2026-12-28']);
    expect(search()).toBe('');
  });

  it('"Zrušit filtry" beside a link opened in the app wins', async () => {
    convex.late = true;
    openAt('?league=l-Extraliga');
    land();
    await act(() => router.navigate('/e2e-test/matches?venue=v-Kbely'));
    expectWaiting();
    fireEvent.click(screen.getByText('Zrušit filtry'));
    expect(shown()).toEqual(['2026-12-28']);
    land();
    land();
    expect(search()).toBe('');
    expect(venueField()).toBe(ALL_VENUES);
  });

  it.each([
    ['venue', () => pick('Filtrovat podle hřiště', ALL_VENUES), '?league=l-Extraliga&teamName=Slavia'],
    ['competition', () => fireEvent.click(screen.getAllByTestId('CancelIcon')[0]), '?venue=v-Hostivař&teamName=Slavia'],
    ['team', () => fireEvent.click(screen.getAllByTestId('CancelIcon')[1]), '?venue=v-Hostivař&league=l-Extraliga'],
  ])('a %s removed beside a link opened in the app wins', async (_, remove, address) => {
    convex.late = true;
    openAt('?venue=v-Hostivař&league=l-Extraliga&teamName=Slavia');
    land();
    await act(() => router.navigate('/e2e-test/matches?venue=v-Kbely'));
    expectWaiting();
    remove();
    land();
    land();
    expect(shown()).toEqual(['2026-12-28']);
    expect(search()).toBe(address);
  });

  it('"Aktuálně" removes the days of the link and keeps its filter', () => {
    lookupUnderWay('?venue=v-Kbely&to=2027-02-28');
    fireEvent.click(screen.getByTestId('matches-back-to-now'));
    expectWaiting();
    land();
    land();
    expect(venueField()).toBe('Kbely');
    expect(search()).toBe('?venueName=Kbely');
  });

  it('a retry after a failed load starts from the default window', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    convex.failing = midnight(TODAY) - 390 * 86_400_000;
    openAt('?venue=v-Kbely');
    expect(screen.getByText('Zápasy se nepodařilo načíst')).toBeTruthy();
    expect(stored().pastWindowDays).toBe(30);
    convex.failing = null;
    convex.floors = [];
    fireEvent.click(screen.getByText('Zkusit znovu'));
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
    expect(venueField()).toBe('Kbely');
    expect(search()).toBe('?venueName=Kbely');
  });

  it("the page's own changes start no lookup and draw no placeholders", () => {
    openAt('?leagueName=Dorost&league=l-Extraliga&from=2026-12-12');
    expect(shown()).toEqual(['2026-12-12', '2026-12-28']);
    convex.floors = [];
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { subtree: true, childList: true });
    const steps: Array<[() => void, string]> = [
      [() => pick('Filtrovat podle soutěže', 'Hala'), '?leagueName=Dorost&league=l-Extraliga&league=l-Hala'],
      [() => fireEvent.click(screen.getByText('Zrušit filtry')), ''],
      [() => fireEvent.click(earlier()!), '?from=2026-12-12'],
    ];
    for (const [step, address] of steps) {
      step();
      expect(search()).toBe(address);
      const added = observer.takeRecords().flatMap((record) => [...record.addedNodes]);
      expect(added.some((node) => (node as Element).querySelector?.('.MuiSkeleton-root'))).toBe(false);
    }
    observer.disconnect();
    expect(floorsAsked()).toEqual([]);
  });
});

describe('TEST-005 (Spec-AC-05): the venue field shows the venue that filters', () => {
  it('after a session, before and after its rows have loaded', () => {
    sessionStorage.setItem('fh.matches.tenant-1.state', JSON.stringify({ selectedVenue: 'Kbely', pastWindowDays: 30 }));
    convex.late = true;
    openAt('');
    expect(venueField()).toBe('Kbely');
    land();
    expect(venueField()).toBe('Kbely');
    expect(search()).toBe('?venueName=Kbely');
  });

  it('after a removed player, and the field offers it once', () => {
    openAt(`?player=${PLAYER}&venue=v-Kbely`);
    expect(venueField()).toBe('Kbely');
    fireEvent.click(screen.getByText('hráč'));
    expect(venueField()).toBe('Kbely');
    fireEvent.mouseDown(screen.getByLabelText('Filtrovat podle hřiště'));
    expect(screen.getAllByRole('option', { name: 'Kbely' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('option', { name: ALL_VENUES }));
    expect(venueField()).toBe(ALL_VENUES);
    expect(shown()).toEqual(['2026-12-28']);
    fireEvent.mouseDown(screen.getByLabelText('Filtrovat podle hřiště'));
    expect(screen.queryByRole('option', { name: 'Kbely' })).toBeNull();
  });
});
