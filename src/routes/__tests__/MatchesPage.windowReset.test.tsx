/**
 * spec-fan-match-list-window-reset (ISSUE-369) — "Aktuálně" on the Sport Live match list: shown whenever the date
 * window differs from the default; it returns the window to the default, takes only `from` / `to` out of the address
 * and scrolls to the place the list opens at. Harness as MatchesPage.shareLink.test.tsx.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, act } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import MatchesPage from '../MatchesPage';
import { formatLocalDay } from '../../lib/matchListDeepLink';

const queryData = vi.hoisted(() => ({ matches: undefined as unknown }));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await vi.importActual<typeof import('convex/server')>('convex/server');
  return {
    useQuery: vi.fn((ref: unknown) => {
      switch (getFunctionName(ref as never)) {
        case 'functions/matches:list':
          return queryData.matches;
        case 'functions/venues:list':
          return [];
        case 'functions/matches:earliestDate':
          return null;
        default:
          return undefined;
      }
    }),
  };
});
vi.mock('../TenantContext', () => ({
  useTenantContext: () => ({ tenantId: 'tenant-1', slug: 'e2e-test', tenantName: 'E2E Test Tenant' }),
}));
vi.mock('../../lib/useFanPreferences', () => ({
  useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }),
}));
vi.mock('../../hooks/useNearestVenue', () => ({
  useNearestVenue: () => ({ nearestVenueName: null, nearbyVenues: [], status: 'idle' }),
}));

const SESSION = 'fh.matches.tenant-1.state';

function localDay(offsetDays: number, hours = 12): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  d.setHours(hours);
  return d.getTime();
}
const iso = (offsetDays: number) => formatLocalDay(localDay(offsetDays, 0));

const row = (id: string, home: string, away: string, dayOffset: number, extra: Record<string, unknown> = {}) => ({
  _id: id,
  supabaseId: `s-${id}`,
  date: localDay(dayOffset),
  status: dayOffset < 0 ? 'completed' : 'scheduled',
  homeTeamName: home,
  awayTeamName: away,
  location: 'Hostivař',
  venueId: 'v-hos',
  leagueId: 'l-xl',
  leagueName: 'Extraliga',
  ...extra,
});
// No match today: "today" is then the nearest later match day.
const MATCHES = [
  row('p10', 'Slavia', 'Litice', -10),
  row('p3', 'Praga', 'Bohemka', -3, { leagueId: 'l-dor', leagueName: 'Dorost' }),
  row('f2', 'Kbely', 'Slavia', 2),
  row('f4', 'Rakovník', 'Praga', 4, { leagueId: 'l-dor', leagueName: 'Dorost' }),
  row('f10', 'Slavia', 'Kolín', 10),
];

let router: ReturnType<typeof createMemoryRouter>;
/** The list is entry 1 of the history; a pushed entry would move the index. */
function openAt(search: string, state?: unknown) {
  router = createMemoryRouter([{ path: ':slug/matches', element: <MatchesPage /> }, { path: '/', element: null }], {
    initialEntries: ['/', { pathname: '/e2e-test/matches', search, state }],
  });
  const tree = () => (
    <ThemeProvider theme={fhThemeDark}>
      <RouterProvider router={router} />
    </ThemeProvider>
  );
  const view = render(tree());
  return { ...view, load: () => { queryData.matches = MATCHES; view.rerender(tree()); void act(() => router.revalidate()); } };
}
const search = () => router.state.location.search;
const visible = () => MATCHES.filter((m) => document.getElementById(`match-item-${m.supabaseId}`)).map((m) => m._id);
const button = () => screen.queryByRole('button', { name: 'Aktuálně' });
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Aktuálně' }));
const earlier = () => fireEvent.click(screen.getByTestId('match-list-pull-previous'));
const later = () => fireEvent.click(screen.getByTestId('match-list-pull-next'));
const chips = (testId: string) =>
  within(screen.getByTestId(testId)).queryAllByTestId('filter-selection-chip').map((c) => c.textContent);
function pick(label: string, option: string) {
  fireEvent.mouseDown(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

const scrollIntoView = vi.fn();
beforeEach(() => {
  sessionStorage.clear();
  queryData.matches = MATCHES;
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('TEST-001 the button shows exactly when the window differs from the default', () => {
  it('is absent in the default view and with only a filter set', () => {
    openAt('');
    expect(button()).toBeNull();
    pick('Filtrovat podle soutěže', 'Extraliga');
    expect(button()).toBeNull();
    expect(screen.getByText('Zrušit filtry')).toBeTruthy();
  });

  it('shows after an earlier day is revealed, without a filter', () => {
    openAt('');
    earlier();
    expect(button()).not.toBeNull();
  });

  it('shows after later days are opened', () => {
    openAt('');
    later();
    expect(button()).not.toBeNull();
  });

  it('shows for a window restored from the session', () => {
    sessionStorage.setItem(SESSION, JSON.stringify({ daysBack: 1, daysForward: 7 }));
    openAt('');
    expect(visible()).toEqual(['p3', 'f2', 'f4']);
    expect(button()).not.toBeNull();
  });

  it('shows on a dated link while its rows load and afterwards, not on a link without dates', () => {
    queryData.matches = undefined;
    const view = openAt(`?to=${iso(14)}`);
    expect(button()).not.toBeNull();
    view.load();
    expect(visible()).toEqual(['f2', 'f4', 'f10']);
    expect(button()).not.toBeNull();
    cleanup();
    queryData.matches = undefined;
    openAt(`?from=${iso(-10)}`);
    expect(button()).not.toBeNull();
    cleanup();
    openAt('?league=l-xl&from=nonsense');
    expect(button()).toBeNull();
  });

  it('is gone once an old link turns out to reveal no match, and the address loses the date', () => {
    openAt(`?from=${iso(-2)}`);
    expect(visible()).toEqual(['f2', 'f4']);
    expect(search()).toBe('');
    expect(button()).toBeNull();
  });
});

describe('TEST-002 pressing it resets only the window', () => {
  it('no filter: default window, clean address, page top, no history entry', () => {
    openAt('');
    earlier();
    earlier();
    later();
    expect(search()).toBe(`?from=${iso(-10)}&to=${iso(14)}`);
    press();
    expect(visible()).toEqual(['f2', 'f4']);
    expect(search()).toBe('');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(button()).toBeNull();
    // The page itself is brought to its start (the app scrolls in #root, not in the window).
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }));
    expect(scrollIntoView.mock.contexts[0]).toContainElement(screen.getByTestId('matches-title'));
    // One step back leaves the list: neither the reveals nor the reset added an entry.
    act(() => { void router.navigate(-1); });
    expect(router.state.location.pathname).toBe('/');
  });

  it('keeps venue, competition, team and an unrelated parameter', () => {
    openAt('?x=1');
    pick('Filtrovat podle hřiště', 'Hostivař');
    pick('Filtrovat podle soutěže', 'Extraliga');
    pick('Filtrovat podle týmu', 'Slavia');
    const filtered = search();
    earlier();
    later();
    expect(visible()).toEqual(['p10', 'f2', 'f10']);
    press();
    expect(search()).toBe(filtered);
    expect(filtered).toBe('?x=1&venue=v-hos&league=l-xl&teamName=Slavia');
    expect(chips('league-filter-autocomplete')).toEqual(['Extraliga']);
    expect(chips('team-filter-autocomplete')).toEqual(['Slavia']);
    expect((screen.getByLabelText('Filtrovat podle hřiště') as HTMLInputElement).value).toBe('Hostivař');
    expect(visible()).toEqual(['f2']);
  });

  it('later days only', () => {
    openAt('');
    later();
    press();
    expect(search()).toBe('');
    expect(visible()).toEqual(['f2', 'f4']);
  });

  it('a shared link with dates is not applied again', () => {
    openAt(`?league=l-xl&from=${iso(-10)}&to=${iso(14)}&x=1`);
    expect(visible()).toEqual(['p10', 'f2', 'f10']);
    press();
    expect(new URLSearchParams(search()).toString()).toBe('league=l-xl&x=1');
    expect(visible()).toEqual(['f2']);
    earlier();
    expect(visible()).toEqual(['p10', 'f2']);
  });

  it('pressed while the rows load, the link keeps its filters and loses its dates', () => {
    queryData.matches = undefined;
    const view = openAt(`?league=l-xl&from=${iso(-10)}&to=${iso(14)}&x=1`);
    press();
    expect(search()).toBe('?league=l-xl&x=1');
    expect(button()).toBeNull();
    view.load();
    expect(chips('league-filter-autocomplete')).toEqual(['Extraliga']);
    expect(visible()).toEqual(['f2']);
    expect(button()).toBeNull();
  });
});

describe('TEST-003 the old window does not come back', () => {
  // spec-fan-list-return-position: the place is restored at once, and only on an entry marked with the opened match.
  it('a reload shows the default window and does not scroll to the match opened before', () => {
    const scroller = document.documentElement;
    scroller.scrollTop = 0;
    sessionStorage.setItem(
      SESSION,
      JSON.stringify({ daysBack: 2, daysForward: 14, scrollY: 900, lastMatchId: 's-f2', lastMatchTop: -900 }),
    );
    openAt('', { openedMatch: 's-f2' });
    expect(visible()).toEqual(['p10', 'p3', 'f2', 'f4', 'f10']);
    expect(scroller.scrollTop).toBe(900); // jsdom has no layout: the match is at 0 and was at -900
    press();
    expect(router.state.location.state).toBeNull();
    const address = search();
    expect(address).toBe('');
    cleanup();
    scroller.scrollTop = 0;
    scrollIntoView.mockClear();
    openAt(address, router.state.location.state);
    expect(visible()).toEqual(['f2', 'f4']);
    expect(button()).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(0);
  });
});
