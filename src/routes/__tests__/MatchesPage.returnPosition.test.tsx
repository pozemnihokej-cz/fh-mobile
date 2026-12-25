/**
 * spec-fan-list-return-position TEST-002 / TEST-003 — the place in the match list on the way back from a match, and
 * no place for a list opened otherwise. The real list and the real detail page in one history; only the inside of the
 * detail is left out. Layout: every listed match is 100 px high, inside the scrolling `#root`.
 */
import { Fragment, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import { formatLocalDay } from '../../lib/matchListDeepLink';

const queryData = vi.hoisted(() => ({ matches: undefined as unknown }));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await vi.importActual<typeof import('convex/server')>('convex/server');
  return {
    useQuery: (ref: unknown, args: { supabaseId?: string } | 'skip') => {
      switch (getFunctionName(ref as never)) {
        case 'functions/matches:list':
          return queryData.matches;
        case 'functions/matches:getBySupabaseId':
          return args === 'skip' ? undefined : MATCHES.find((m) => m.supabaseId === args.supabaseId) ?? null;
        case 'functions/venues:list':
          return [];
        case 'functions/matches:earliestDate':
          return null;
        default:
          return undefined;
      }
    },
  };
});
vi.mock('../../components/MatchDetailView', () => ({ MatchDetailView: () => null }));
vi.mock('../TenantContext', () => ({
  useTenantContext: () => ({ tenantId: 'tenant-1', slug: 'e2e-test', tenantName: 'E2E Test Tenant' }),
}));
vi.mock('../../lib/useFanPreferences', () => ({
  useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }),
}));
vi.mock('../../hooks/useNearestVenue', () => ({
  useNearestVenue: () => ({ nearestVenueName: null, nearbyVenues: [], status: 'idle' }),
}));

import MatchesPage from '../MatchesPage';
import MatchDetailPage from '../MatchDetailPage';

const SESSION = 'fh.matches.tenant-1.state';
const LIST = '/e2e-test/matches';

function localDay(offsetDays: number): number {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.getTime();
}
const MATCHES = [-17, -10, -3, 1, 2, 3, 4, 5].map((dayOffset, i) => ({
  _id: `m${i}`,
  supabaseId: `00000000-0000-4000-8000-00000000000${i}`,
  date: localDay(dayOffset),
  status: dayOffset < 0 ? 'completed' : 'scheduled',
  homeTeamName: `Domácí ${i}`,
  awayTeamName: `Hosté ${i}`,
  location: 'Hostivař',
  venueId: 'v-hos',
  leagueId: i % 2 ? 'l-xl' : 'l-dor',
  leagueName: i % 2 ? 'Extraliga' : 'Dorost',
}));
const uuid = (i: number) => MATCHES[i].supabaseId;

let root: HTMLElement;
let go: NavigateFunction;
let address: string;
let state: unknown;
let Mode: typeof StrictMode = Fragment;
function Probe(): null {
  go = useNavigate();
  const location = useLocation();
  address = location.pathname + location.search;
  state = location.state;
  return null;
}
const app = (entry: string | { pathname: string; search?: string; state: unknown }) => (
  <Mode><ThemeProvider theme={fhThemeDark}>
    <MemoryRouter initialEntries={[entry]}>
      <Probe />
      <Routes>
        <Route path="/:slug/matches" element={<MatchesPage />} />
        <Route path="/:slug/matches/:matchId" element={<MatchDetailPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>
  </ThemeProvider></Mode>
);
const open = (entry: Parameters<typeof app>[0]) => render(app(entry), { container: root });
const listed = () => [...document.querySelectorAll('[id^="match-item-"]')];
const topOf = (i: number) => document.getElementById(`match-item-${uuid(i)}`)!.getBoundingClientRect().top;
const openMatch = (i: number) => {
  fireEvent.click(screen.getByText(`Domácí ${i}`));
  expect(address).toMatch(new RegExp(`/matches/${uuid(i)}$`));
  root.scrollTop = 400; // the reader scrolls the detail; `#root` is shared by the pages
};
const back = { arrow: () => fireEvent.click(screen.getByTestId('match-detail-back')), browser: () => act(() => go(-1)) };
const saved = () => JSON.parse(sessionStorage.getItem(SESSION) ?? '{}');

beforeEach(() => {
  sessionStorage.clear();
  queryData.matches = MATCHES;
  root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const plain = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const i = listed().indexOf(this);
    return i < 0 ? plain.call(this) : new DOMRect(0, 300 + i * 100 - root.scrollTop, 390, 100);
  });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  root.remove();
  vi.restoreAllMocks();
});

describe('TEST-002 (Spec-AC-02): the way back leads to the same place', () => {
  describe.each([
    ['arrow', 'production', Fragment],
    ['browser', 'production', Fragment],
    ['arrow', 'development', StrictMode],
    ['browser', 'development', StrictMode],
  ] as const)('by the %s, %s', (way, _, mode) => {
    beforeEach(() => { Mode = mode; });
    afterEach(() => { Mode = Fragment; });

    it('default list', () => {
      open(LIST);
      root.scrollTop = 250;
      const before = topOf(6);
      openMatch(6);
      back[way]();
      expect(topOf(6)).toBe(before);
      expect(root.scrollTop).toBe(250);
    });

    it('earlier days: the address is applied after the first draw', () => {
      open(LIST);
      for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId('match-list-pull-previous'));
      expect(address).toContain('from=');
      root.scrollTop = 610;
      const before = topOf(5);
      openMatch(5);
      back[way]();
      expect(listed()).toHaveLength(8);
      expect(topOf(5)).toBe(before);
    });

    it('a filter', () => {
      open(`${LIST}?league=l-xl`);
      expect(listed()).toHaveLength(3);
      root.scrollTop = 120;
      openMatch(7);
      back[way]();
      expect(listed()).toHaveLength(3);
      expect(root.scrollTop).toBe(120);
    });

    it('rows that arrive late, once', () => {
      open(LIST);
      root.scrollTop = 250;
      openMatch(6);
      queryData.matches = undefined;
      back[way]();
      expect(listed()).toHaveLength(0);
      queryData.matches = MATCHES;
      act(() => go({ search: '?x=1' }, { replace: true })); // any new draw
      expect(root.scrollTop).toBe(250);
      root.scrollTop = 40; // the reader goes on
      queryData.matches = [...MATCHES];
      act(() => go({ search: '?x=2' }, { replace: true }));
      expect(root.scrollTop).toBe(40);
    });

    it('a match that is no longer listed: the former scroll position', () => {
      open(LIST);
      root.scrollTop = 250;
      openMatch(6);
      queryData.matches = MATCHES.filter((m) => m._id !== 'm6');
      back[way]();
      expect(root.scrollTop).toBe(250);
    });
  });
});

describe('TEST-003 (Spec-AC-03): a list opened otherwise starts at its top', () => {
  const leave = () => {
    open(LIST);
    root.scrollTop = 250;
    openMatch(6);
    expect(saved()).toMatchObject({ lastMatchId: uuid(6), scrollY: 250 });
  };

  it('from a link or another page', () => {
    leave();
    act(() => go(`${LIST}?league=l-dor`));
    expect(listed()).toHaveLength(2);
    expect(root.scrollTop).toBe(0);
    act(() => go('/e2e-test/live'));
    act(() => go(LIST));
    expect(root.scrollTop).toBe(0);
  });

  it('a filter cleared while the rows load: the old place does not come back', () => {
    open(`${LIST}?league=l-xl`);
    root.scrollTop = 120;
    openMatch(7);
    queryData.matches = undefined;
    back.arrow();
    fireEvent.click(screen.getByText('Zrušit filtry'));
    queryData.matches = MATCHES;
    act(() => go({ search: '?x=1' }, { replace: true }));
    expect(listed()).toHaveLength(5);
    expect(root.scrollTop).toBe(0);
  });

  it('a reload after the return keeps the place, also when the address was rewritten', () => {
    open(LIST);
    fireEvent.click(screen.getByTestId('match-list-pull-previous'));
    root.scrollTop = 250;
    openMatch(6);
    back.arrow();
    expect(address).toContain('from=');
    expect(state).toEqual({ openedMatch: uuid(6) });
    const [pathname, query] = address.split('?');
    cleanup();
    document.body.append(root); // cleanup takes the container away
    root.scrollTop = 0;
    open({ pathname, search: `?${query}`, state });
    expect(root.scrollTop).toBe(250);
  });

  it('back from a match that was not opened from the list', () => {
    leave();
    act(() => go(`${LIST}/${uuid(4)}`));
    back.arrow();
    expect(listed().length).toBeGreaterThan(0);
    expect(root.scrollTop).toBe(0);
  });

  it('"Aktuálně" pressed while the rows load: the old place does not come back', () => {
    const from = formatLocalDay(localDay(-3));
    sessionStorage.setItem(SESSION, JSON.stringify({ lastMatchId: uuid(6), lastMatchTop: 50, scrollY: 250 }));
    queryData.matches = undefined;
    open({ pathname: LIST, search: `?from=${from}`, state: { openedMatch: uuid(6) } });
    fireEvent.click(screen.getByRole('button', { name: 'Aktuálně' }));
    queryData.matches = MATCHES;
    act(() => go({ search: '?x=1' }, { replace: true }));
    expect(listed()).toHaveLength(5);
    expect(root.scrollTop).toBe(0);
  });
});
