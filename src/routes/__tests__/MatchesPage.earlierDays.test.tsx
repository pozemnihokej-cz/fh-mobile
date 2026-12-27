/**
 * spec-fan-list-earlier-days — "Donačíst předchozí zápasy" on the Sport Live match list: one press shows the previous
 * match day that passes the filters, however far back it is, or says that there is none.
 *
 * Harness as MatchesPage.laterDays.test.tsx, but the list query honours its floor (`fromDate`) and can answer late: like
 * the real client it returns undefined for a new floor, and the rows only after `land()`.
 */
import { useReducer, useEffect } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import MatchesPage from '../MatchesPage';

type Row = ReturnType<typeof row>;
const convex = vi.hoisted(() => ({
  rows: [] as { date: number }[],
  /** Every floor the page asked for, once. */
  floors: [] as number[],
  answered: new Set<number>(),
  late: false,
  /** The query of the tenant's oldest match has not been answered. */
  earliestPending: false,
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
      switch (getFunctionName(ref as never)) {
        case 'functions/matches:list': {
          const { fromDate } = args as { fromDate: number };
          if (!convex.floors.includes(fromDate)) convex.floors.push(fromDate);
          if (convex.late && !convex.answered.has(fromDate)) return undefined;
          return answer(fromDate);
        }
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
/** One result per floor, as the client keeps it. */
const answers = new Map<number, unknown>();
function answer(floor: number) {
  if (!answers.has(floor)) answers.set(floor, convex.rows.filter((r) => r.date >= floor));
  return answers.get(floor);
}
vi.mock('../TenantContext', () => ({ useTenantContext: () => ({ ...tenant }) }));
vi.mock('../../lib/useFanPreferences', () => ({
  useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }),
}));
vi.mock('../../hooks/useNearestVenue', () => ({
  useNearestVenue: () => ({ nearestVenueName: null, nearbyVenues: [], status: 'idle' }),
}));
const PLAYER = '11111111-1111-4111-8111-111111111111';
const player = vi.hoisted(() => ({ season: null as unknown }));
vi.mock('../../hooks/usePlayerSeason', () => ({
  usePlayerSeason: (_: unknown, playerId: string | null) => ({
    status: !playerId ? 'idle' : player.season ? 'ready' : 'loading', season: playerId ? player.season : null, retry: () => {},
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

/** A match is named by its day. */
function row(day: string, league: string, leagueId = `l-${league}`, location = 'Hostivař') {
  const date = new Date(`${day}T15:00:00`).getTime();
  return {
    _id: day,
    supabaseId: `s-${day}`,
    date,
    status: date < Date.now() ? 'completed' : 'scheduled',
    homeTeamName: `Domácí ${day}`,
    awayTeamName: `Hosté ${day}`,
    location,
    venueId: `v-${location}`,
    leagueId,
    leagueName: league,
  };
}
const TODAY = '2026-12-26';
/** Days before today the floor may lie at: the default window and steps of 180 days. */
const FLOORS = [30, 210, 390, 570, 750];
const floorsAsked = () => convex.floors.map((f) => Math.round((new Date(`${TODAY}T00:00:00`).getTime() - f) / 86_400_000));
const archive = (): Row[] => [
  { ...row('2025-04-12', 'Extraliga'), status: 'cancelled' }, // the oldest one the tenant owns never shows
  row('2025-05-01', 'Dorost'), //    604 days back: the fifth window
  row('2025-07-01', 'Extraliga'), // 543 days back: the fourth
  row('2026-03-01', 'Extraliga'), // 300 days back: the third
  row('2026-12-12', 'Extraliga'), // in the default window
  row('2026-12-28', 'Extraliga'),
  row('2026-12-29', 'Dorost'),
  row('2026-12-30', 'Ženy'), // nothing older
];
const FUTURE = ['2026-12-28', '2026-12-29', '2026-12-30'];

let router: ReturnType<typeof createMemoryRouter>;
function openAt(query = '') {
  router = createMemoryRouter([{ path: ':slug/matches', element: <MatchesPage /> }], {
    initialEntries: [`/e2e-test/matches${query}`],
  });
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
  openAt(address);
}
const search = () => router.state.location.search;
const shown = () =>
  [...document.querySelectorAll('[id^="match-item-s-"]')].map((el) => el.id.replace('match-item-s-', ''));
const earlier = () => screen.queryByTestId('match-list-pull-previous');
const press = () => fireEvent.click(earlier()!);
/** The rows of the floor asked for last arrive. */
const land = () =>
  act(() => {
    convex.answered.add(convex.floors.at(-1)!);
    convex.subscribers.forEach((rerender) => rerender());
  });
const pick = (league: string) => {
  fireEvent.mouseDown(screen.getByLabelText('Filtrovat podle soutěže'));
  fireEvent.click(screen.getByRole('option', { name: league }));
};
const NOTICE = 'Starší zápasy už nejsou.';
const LABEL = 'Donačíst předchozí zápasy';
const stored = () => JSON.parse(sessionStorage.getItem('fh.matches.tenant-1.state')!);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T20:35:00`));
  sessionStorage.clear();
  tenant.tenantId = 'tenant-1';
  player.season = null;
  Object.assign(convex, { rows: archive(), floors: [], late: false, earliestPending: false });
  convex.answered.clear();
  answers.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TEST-001 (Spec-AC-01): the button names a real match day, or none', () => {
  it('with the day while it is loaded, without brackets when it is not', () => {
    openAt();
    expect(earlier()!.textContent).toBe(`${LABEL} (sobota 12. prosince)`);
    press();
    expect(shown()).toEqual(['2026-12-12', ...FUTURE]);
    expect(earlier()!.textContent).toBe(LABEL);
  });

  it('from a link, as measured on PROD', () => {
    openAt('?from=2026-03-01');
    expect(shown()).toEqual(['2026-03-01', '2026-12-12', ...FUTURE]);
    expect(earlier()!.textContent).toBe(LABEL);
  });
});

describe('TEST-002 (Spec-AC-02): one press shows the previous match day, however far back', () => {
  it('press by press to the oldest one; each window is one step wider and no wider than needed', () => {
    openAt();
    for (const [day, asked] of [['2026-12-12', 1], ['2026-03-01', 3], ['2025-07-01', 4], ['2025-05-01', 5]] as const) {
      press();
      expect(shown()[0]).toBe(day);
      expect(search()).toBe(`?from=${day}`);
      expect(floorsAsked()).toEqual(FLOORS.slice(0, asked));
      expect(screen.queryByText(NOTICE)).toBeNull();
    }
    expect(shown()).toHaveLength(7);
    expect(stored().daysBack).toBe(4);
    expect(earlier()).toBeNull();
  });

  it('with a filter whose previous match is four windows back', () => {
    openAt('?league=l-Dorost');
    expect(earlier()!.textContent).toBe(LABEL);
    press();
    expect(shown()).toEqual(['2025-05-01', '2026-12-29']);
    expect(search()).toBe('?league=l-Dorost&from=2025-05-01');
  });

  it('when older rows give the competition id of the address another name', () => {
    const renamed = (day: string) => row(day, 'Hala dříve', 'l-Hala');
    convex.rows = [renamed('2025-06-10'), row('2025-07-01', 'Hala'), renamed('2026-03-01'), row('2026-12-28', 'Hala')];
    openAt('?league=l-Hala');
    press();
    expect(shown()).toEqual(['2025-07-01', '2026-12-28']);
    expect(search()).toBe('?leagueName=Hala&from=2025-07-01');
  });

  it('a reload and the address in a new tab show the same days', () => {
    openAt();
    for (const day of ['2026-12-12', '2026-03-01', '2025-07-01', '2025-05-01']) {
      press();
      expect(shown()[0]).toBe(day);
      const [days, address] = [shown(), search()];
      for (const session of [true, false]) {
        reopen({ session });
        expect(shown()).toEqual(days);
        expect(search()).toBe(address);
      }
    }
  });
});

describe('TEST-003 (Spec-AC-03): while the rows load', () => {
  it('the list stays, the button is busy and takes no press', () => {
    convex.late = true;
    openAt('?league=l-Extraliga&from=2026-12-12');
    land();
    const card = document.getElementById('match-item-s-2026-12-12')!;
    const button = earlier()!;
    const address = search();
    press();
    for (const asked of [2, 3]) {
      expect(floorsAsked()).toEqual(FLOORS.slice(0, asked));
      expect(document.getElementById('match-item-s-2026-12-12')).toBe(card);
      expect(shown()).toEqual(['2026-12-12', '2026-12-28']);
      expect(earlier()).toBe(button);
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.textContent).toBe('Načítám předchozí zápasy…');
      press();
      fireEvent.keyDown(button, { key: 'Enter' });
      expect(floorsAsked()).toEqual(FLOORS.slice(0, asked));
      expect(search()).toBe(address);
      land();
    }
    expect(shown()).toEqual(['2026-03-01', '2026-12-12', '2026-12-28']);
    expect(document.getElementById('match-item-s-2026-12-12')).toBe(card);
    expect(button.getAttribute('aria-busy')).toBe('false');
    expect(button.textContent).toBe(LABEL);
  });

  it('the button stays while the last window loads', () => {
    convex.late = true;
    openAt('?league=l-%C5%BDeny');
    land();
    press();
    for (let i = 0; i < 4; i++) {
      expect(earlier()!.getAttribute('aria-busy')).toBe('true');
      expect(screen.queryByText(NOTICE)).toBeNull();
      land();
    }
    expect(earlier()).toBeNull();
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });
});

describe('TEST-004 (Spec-AC-04): nothing older', () => {
  it('for the filter: the button goes, the notice shows, the view stays as it was', () => {
    openAt('?league=l-%C5%BDeny');
    const address = search();
    press();
    expect(earlier()).toBeNull();
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(shown()).toEqual(['2026-12-30']);
    expect(search()).toBe(address);
    expect(stored().daysBack).toBe(0);
    expect(screen.queryByTestId('matches-back-to-now')).toBeNull();
    expect(floorsAsked()).toEqual(FLOORS);
    // Another choice has older matches again, and the notice does not belong to it.
    fireEvent.click(screen.getByText('Zrušit filtry'));
    expect(earlier()!.textContent).toBe(`${LABEL} (sobota 12. prosince)`);
  });

  it('for all: only a cancelled match is older', () => {
    convex.rows = [archive()[0], row('2026-12-12', 'Hala'), row('2026-12-28', 'Hala')];
    openAt();
    press();
    press();
    expect(shown()).toEqual(['2026-12-12', '2026-12-28']);
    expect(earlier()).toBeNull();
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(stored().daysBack).toBe(1);
  });

  it('a session that remembers more days than there are does not skip a day', () => {
    sessionStorage.setItem('fh.matches.tenant-1.state', JSON.stringify({ daysBack: 3, pastWindowDays: 30 }));
    openAt();
    expect(shown()).toEqual(['2026-12-12', ...FUTURE]);
    press();
    expect(shown()).toEqual(['2026-03-01', '2026-12-12', ...FUTURE]);
    expect(stored().daysBack).toBe(2);
  });
});

/** Newest first, as the adapter gives it; the oldest match is 300 days back. */
const SEASON = {
  id: PLAYER, name: 'Hráč', seasonStart: null, seasonEnd: null,
  matches: ['2026-12-12', '2026-03-01'].map((day) => ({
    matchId: `s-${day}`, date: new Date(`${day}T15:00:00`).getTime(), status: 'completed', hasTimeline: true, events: [],
  })),
};

describe('TEST-005 (Spec-AC-05): an interrupted search leaves the new view alone', () => {
  /** A search under way: one window has arrived without an older day, the next one is on its way. */
  function searchUnderWay(query = '?from=2026-12-12') {
    convex.late = true;
    openAt(query);
    land();
    press();
    land();
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
    expect(earlier()!.getAttribute('aria-busy')).toBe('true');
  }
  /** The late window (it holds 1 March 2026) arrives and changes nothing. */
  function lateRowsChangeNothing() {
    const [days, address] = [shown(), search()];
    land();
    land();
    expect(shown()).toEqual(days);
    expect(search()).toBe(address);
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  }

  it('by a filter, and going back to the first choice does not take the search up again', () => {
    searchUnderWay();
    pick('Extraliga');
    expect(shown()).toEqual(['2026-12-28']);
    fireEvent.click(screen.getByText('Zrušit filtry'));
    expect(shown()).toEqual(FUTURE);
    expect(search()).toBe('');
    lateRowsChangeNothing();
    // The next press goes on from the loaded rows.
    press();
    press();
    expect(shown()[0]).toBe('2026-03-01');
  });

  it('by "Aktuálně"', () => {
    searchUnderWay();
    fireEvent.click(screen.getByTestId('matches-back-to-now'));
    expect(shown()).toEqual(FUTURE);
    expect(search()).toBe('');
    lateRowsChangeNothing();
  });

  it('by a picked player', () => {
    searchUnderWay();
    fireEvent.click(screen.getByText('hráč'));
    expect(shown()).toEqual([]);
    land();
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
    fireEvent.click(screen.getByText('hráč'));
    expect(shown()).toEqual(FUTURE);
    lateRowsChangeNothing();
  });

  it('by a picked player whose season is known: it waits for all its rows', () => {
    player.season = SEASON;
    searchUnderWay();
    fireEvent.click(screen.getByText('hráč'));
    expect(shown()).toEqual([]);
    land();
    expect(shown()).toEqual(['2026-12-12', '2026-03-01']);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('a removed player: the rows of the longer season do not stand in for the default window', () => {
    convex.late = true;
    player.season = SEASON;
    openAt(`?player=${PLAYER}`);
    land();
    land();
    expect(floorsAsked()).toEqual([300]);
    expect(shown()).toEqual(['2026-12-12', '2026-03-01']);
    fireEvent.click(screen.getByText('hráč'));
    expect(shown()).toEqual([]);
    land();
    expect(floorsAsked()).toEqual([300, 30]);
    expect(shown()).toEqual(FUTURE);
  });

  it('a window whose rows have not arrived is not remembered, so a failed one is not asked for again', () => {
    searchUnderWay();
    expect(stored().pastWindowDays).toBe(210);
    land();
    expect(stored().pastWindowDays).toBe(390);
  });

  it('by an incoming link, which waits for its own rows', async () => {
    searchUnderWay();
    await act(() => router.navigate('/e2e-test/matches?to=2027-01-20'));
    expect(shown()).toEqual([]);
    land();
    expect(shown()).toEqual(FUTURE);
    expect(search()).toBe('?to=2027-01-20');
    lateRowsChangeNothing();
  });

  it('by another tenant, whose list never shows the rows of the first one', () => {
    searchUnderWay();
    tenant.tenantId = 'tenant-2';
    act(() => convex.subscribers.forEach((rerender) => rerender()));
    expect(shown()).toEqual([]);
    land();
    land();
    expect(shown()).not.toContain('2026-03-01');
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('by a reload: the days shown before the press', () => {
    searchUnderWay();
    reopen({ session: true });
    land();
    expect(shown()).toEqual(['2026-12-12', ...FUTURE]);
    expect(search()).toBe('?from=2026-12-12');
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});

describe('TEST-006 (Spec-AC-06): one key press is one press, and Space does not scroll', () => {
  it.each([
    ['match-list-pull-previous', 'Enter'], ['match-list-pull-previous', ' '],
    ['match-list-pull-next', 'Enter'], ['match-list-pull-next', ' '],
  ])('%s: "%s"', (testId, key) => {
    convex.rows = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-28', '2027-01-16', '2027-01-31'].map((day) => row(day, 'Hala'));
    openAt();
    const button = screen.getByTestId(testId);
    const keyDown = (init: { key: string; repeat?: boolean }) => {
      const event = createEvent.keyDown(button, init);
      fireEvent(button, event);
      return event.defaultPrevented;
    };
    expect(keyDown({ key })).toBe(true);
    expect(shown()).toHaveLength(2);
    for (let i = 0; i < 3; i++) expect(keyDown({ key, repeat: true })).toBe(true);
    expect(shown()).toHaveLength(2);
    expect(keyDown({ key: 'Tab' })).toBe(false);
    expect(shown()).toHaveLength(2);
    keyDown({ key });
    expect(shown()).toHaveLength(3);
  });
});

describe('spec-fan-filter-press TEST-004, TEST-005: no loaded match passes the filters', () => {
  const IN_PERIOD = 'V načteném období nejsou pro zvolené filtry žádné zápasy.';
  const NONE = 'Pro zvolenou kombinaci filtrů se nekonají žádné zápasy.';
  const COMBINATION = '?venue=v-Kbely&league=l-Dorost';
  /** Both values are offered by the loaded rows, a match with both is in the third window only. */
  const combinationRows = () => [
    row('2025-05-01', 'Extraliga'),
    row('2026-03-01', 'Dorost', undefined, 'Kbely'), // 300 days back
    row('2026-12-28', 'Dorost'),
    row('2026-12-29', 'Extraliga', undefined, 'Kbely'),
  ];
  const pickVenue = (venue: string) => {
    fireEvent.mouseDown(screen.getByLabelText('Filtrovat podle hřiště'));
    fireEvent.click(screen.getByRole('option', { name: venue }));
  };

  it('TEST-004 choices made on the page, their session and their link all offer the older match, and one press shows it', () => {
    convex.rows = combinationRows();
    openAt();
    pickVenue('Kbely');
    pick('Dorost');
    for (const session of [null, true, false]) {
      if (session !== null) reopen({ session });
      expect(search()).toBe(COMBINATION);
      expect(shown()).toEqual([]);
      expect(screen.getByText(IN_PERIOD)).toBeTruthy();
      expect(earlier()!.textContent).toBe(LABEL);
    }
    press();
    expect(shown()).toEqual(['2026-03-01']);
    expect(screen.queryByText('Žádné zápasy')).toBeNull();
    expect(search()).toBe(`${COMBINATION}&from=2026-03-01`);
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
  });

  it('TEST-004 a session alone, on an address without parameters', () => {
    convex.rows = combinationRows();
    sessionStorage.setItem(
      'fh.matches.tenant-1.state',
      JSON.stringify({ selectedVenue: 'Kbely', selectedLeagues: ['Dorost'], pastWindowDays: 30 }),
    );
    openAt();
    press();
    expect(shown()).toEqual(['2026-03-01']);
  });

  it('TEST-004 a competition only the season of a removed player had', () => {
    convex.rows = [row('2026-03-01', 'Dorost'), row('2026-12-28', 'Extraliga')];
    player.season = SEASON;
    openAt();
    fireEvent.click(screen.getByText('hráč'));
    pick('Dorost');
    expect(shown()).toEqual(['2026-03-01']);
    fireEvent.click(screen.getByText('hráč'));
    expect(shown()).toEqual([]);
    expect(screen.getByText(IN_PERIOD)).toBeTruthy();
    press();
    expect(shown()).toEqual(['2026-03-01']);
  });

  it('TEST-004 without a filter, between two seasons', () => {
    convex.rows = [row('2026-03-01', 'Dorost')];
    openAt();
    expect(screen.getByText('V načteném období nejsou žádné zápasy.')).toBeTruthy();
    press();
    expect(shown()).toEqual(['2026-03-01']);
  });

  it('TEST-004 while it searches the same text and button stay; a changed filter ends the search', () => {
    convex.rows = combinationRows();
    convex.late = true;
    openAt(COMBINATION);
    land();
    const [text, button] = [screen.getByText(IN_PERIOD), earlier()!];
    press();
    for (const asked of [2, 3]) {
      expect(floorsAsked()).toEqual(FLOORS.slice(0, asked));
      expect(screen.getByText(IN_PERIOD)).toBe(text);
      expect(earlier()).toBe(button);
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.textContent).toBe('Načítám předchozí zápasy…');
      press();
      if (asked === 2) land();
    }
    fireEvent.click(screen.getByText('Zrušit filtry'));
    land();
    expect(shown()).toEqual(['2026-12-28', '2026-12-29']);
    expect(floorsAsked()).toEqual(FLOORS.slice(0, 3));
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('TEST-004 the button keeps its place and the focus when the older match comes', () => {
    convex.rows = combinationRows();
    openAt(COMBINATION);
    const button = earlier()!;
    button.focus();
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(shown()).toEqual(['2026-03-01']);
    expect(earlier()).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it('TEST-005 nothing older: the notice, no button, and only now the text that there is none', () => {
    convex.rows = combinationRows().filter((r) => r.date !== row('2026-03-01', '').date);
    convex.late = true;
    openAt(COMBINATION);
    land();
    press();
    for (let i = 0; i < 4; i++) {
      expect(screen.queryByText(NONE)).toBeNull(); // the last window is still on its way
      land();
    }
    expect(floorsAsked()).toEqual(FLOORS);
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(earlier()).toBeNull();
    expect(screen.getByText(NONE)).toBeTruthy();
    expect(search()).toBe(COMBINATION);
  });

  it('TEST-005 the age of the oldest match is not known yet: no button, and no claim that there is none', () => {
    convex.rows = combinationRows();
    convex.earliestPending = true;
    openAt(COMBINATION);
    expect(earlier()).toBeNull();
    expect(screen.getByText(IN_PERIOD)).toBeTruthy();
    expect(screen.queryByText(NONE)).toBeNull();
  });

  it('TEST-005 a tenant without older matches keeps its texts', () => {
    openWithout('2026-12-28');
    expect(screen.getByText(NONE)).toBeTruthy();
    cleanup();
    sessionStorage.clear();
    openWithout(null);
    expect(screen.getByText('Zatím nejsou naplánovány žádné zápasy.')).toBeTruthy();
    expect(earlier()).toBeNull();
  });
  /** One coming match, or none at all. */
  function openWithout(day: string | null) {
    answers.clear();
    convex.rows = day ? [row(day, 'Dorost'), row(day, 'Extraliga', undefined, 'Kbely')] : [];
    openAt(day ? COMBINATION : '');
    expect(earlier()).toBeNull();
    expect(shown()).toEqual([]);
  }

  it("TEST-005 a player's season keeps its texts and has no button", () => {
    convex.rows = combinationRows();
    player.season = { ...SEASON, matches: [] };
    openAt(`?player=${PLAYER}`);
    expect(screen.getByText('Hráč v této sezoně není na soupisce žádného zápasu.')).toBeTruthy();
    expect(earlier()).toBeNull();
    cleanup();
    player.season = SEASON;
    openAt(`?player=${PLAYER}&venue=v-Hostiva%C5%99`);
    expect(screen.getByText(NONE)).toBeTruthy();
    expect(earlier()).toBeNull();
  });
});
