/**
 * spec-fan-list-next-day — "Donačíst další zápasy (<day>)" on the Sport Live match list: every press shows at least
 * the day named on the button, however far away it is, and the address reproduces it. Harness as
 * MatchesPage.windowReset.test.tsx, with a fixed clock and the time zone of the readers.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import MatchesPage from '../MatchesPage';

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

const systemZone = process.env.TZ;
process.env.TZ = 'Europe/Prague';
afterAll(() => {
  if (systemZone === undefined) delete process.env.TZ;
  else process.env.TZ = systemZone;
});

/** A match is named by its day. */
const row = (day: string, league: string) => ({
  _id: day,
  supabaseId: `s-${day}`,
  date: new Date(`${day}T15:00:00`).getTime(),
  status: new Date(`${day}T15:00:00`).getTime() < Date.now() ? 'completed' : 'scheduled',
  homeTeamName: `Domácí ${day}`,
  awayTeamName: `Hosté ${day}`,
  location: 'Hostivař',
  venueId: 'v-hos',
  leagueId: `l-${league}`,
  leagueName: league,
});
const TODAY = '2026-12-26';
const FAR = '2029-05-20';
const rows = () => [
  row('2026-12-12', 'Hala'),
  row('2026-12-28', 'Extraliga'),
  row('2027-01-16', 'Hala'),
  row('2027-01-31', 'Hala'),
  row('2027-04-04', 'Dorost'),
  row('2027-04-07', 'Dorost'),
  row(FAR, 'Dorost'),
];

let router: ReturnType<typeof createMemoryRouter>;
function openAt(search = '') {
  router = createMemoryRouter([{ path: ':slug/matches', element: <MatchesPage /> }], {
    initialEntries: [`/e2e-test/matches${search}`],
  });
  render(
    <ThemeProvider theme={fhThemeDark}>
      <RouterProvider router={router} />
    </ThemeProvider>,
  );
}
/** The address as it is, in a new tab: nothing is remembered. */
function reopen() {
  const address = search();
  cleanup();
  sessionStorage.clear();
  openAt(address);
}
const setToday = (day: string) => vi.setSystemTime(new Date(`${day}T20:35:00`));
const search = () => router.state.location.search;
const shown = () =>
  [...document.querySelectorAll('[id^="match-item-s-"]')].map((el) => el.id.replace('match-item-s-', ''));
const headings = () => screen.getAllByTestId('timeline-day').map((el) => el.textContent ?? '');
const later = () => screen.queryByTestId('match-list-pull-next');
const press = () => fireEvent.click(later()!);
const pick = (league: string) => {
  fireEvent.mouseDown(screen.getByLabelText('Filtrovat podle soutěže'));
  fireEvent.click(screen.getByRole('option', { name: league }));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  setToday(TODAY);
  sessionStorage.clear();
  queryData.matches = rows();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TEST-001 (Spec-AC-01): one press shows the day named on the button', () => {
  it('press by press to the last day, then the button is gone', () => {
    openAt();
    expect(shown()).toEqual(['2026-12-28']);
    const steps: string[][] = [];
    while (later()) {
      const named = /\((.+)\)/.exec(later()!.textContent!)![1];
      expect(headings().some((h) => h.startsWith(named))).toBe(false);
      press();
      expect(headings().some((h) => h.startsWith(named)), named).toBe(true);
      steps.push(shown());
    }
    expect(steps.map((days) => days.at(-1))).toEqual(['2027-01-16', '2027-01-31', '2027-04-04', '2027-04-07', FAR]);
    expect(steps.at(-1)).toEqual(['2026-12-28', '2027-01-16', '2027-01-31', '2027-04-04', '2027-04-07', FAR]);
  });

  it('with no match in the window: the day after the nearest one', () => {
    openAt('?league=l-Hala');
    expect(shown()).toEqual(['2027-01-16']);
    press();
    expect(shown()).toEqual(['2027-01-16', '2027-01-31']);
    expect(search()).toBe('?league=l-Hala&to=2027-01-31');
    expect(later()).toBeNull();
  });

  it('the window still grows by seven days when the named day is nearer', () => {
    queryData.matches = ['2026-12-28', '2027-01-03', '2027-01-09', '2027-01-10'].map((day) => row(day, 'Hala'));
    openAt();
    press();
    expect(shown()).toEqual(['2026-12-28', '2027-01-03', '2027-01-09']);
    expect(search()).toBe('?to=2027-01-09');
    press();
    expect(shown()).toHaveLength(4);
    expect(search()).toBe('?to=2027-01-16');
  });

  it.each(['Enter', ' '])('by the keyboard: "%s"', (key) => {
    openAt();
    fireEvent.keyDown(later()!, { key: 'Tab' });
    expect(shown()).toEqual(['2026-12-28']);
    fireEvent.keyDown(later()!, { key });
    expect(shown()).toEqual(['2026-12-28', '2027-01-16']);
    expect(search()).toBe('?to=2027-01-16');
  });

  it('on a page left open over midnight', () => {
    openAt();
    setToday('2026-12-27');
    press();
    expect(shown()).toEqual(['2026-12-28', '2027-01-16']);
    expect(search()).toBe('?to=2027-01-16');
  });
});

describe('TEST-002 (Spec-AC-02): the change of the clocks does not hide the named day', () => {
  it.each([
    ['to summer time', '2027-03-20', '2027-03-21', '2027-04-04'],
    ['to winter time', '2027-10-20', '2027-10-21', '2027-11-06'],
  ])('%s', (_, today, near, far) => {
    setToday(today);
    // The premise: the two midnights really are not whole days of 24 hours apart.
    expect((Date.parse(`${far}T00:00:00`) - Date.parse(`${today}T00:00:00`)) % 86_400_000).not.toBe(0);
    queryData.matches = [row(near, 'Hala'), row(far, 'Hala')];
    openAt();
    press();
    expect(shown()).toEqual([near, far]);
    expect(search()).toBe(`?to=${far}`);
    reopen();
    expect(shown()).toEqual([near, far]);
    expect(search()).toBe(`?to=${far}`);
  });
});

describe('TEST-003 (Spec-AC-03): the address, the filters and "Aktuálně"', () => {
  it('a link or a reload shows the same days, also years ahead', () => {
    openAt();
    while (later()) {
      press();
      const days = shown();
      const address = search();
      reopen();
      expect(shown()).toEqual(days);
      expect(search()).toBe(address);
    }
    expect(search()).toBe(`?to=${FAR}`);
  });

  it('a chosen filter returns to the default days, and the press counts only its days', () => {
    openAt();
    press();
    pick('Dorost');
    expect(search()).toBe('?league=l-Dorost');
    expect(shown()).toEqual(['2027-04-04']);
    press();
    expect(shown()).toEqual(['2027-04-04', '2027-04-07']);
    expect(search()).toBe('?league=l-Dorost&to=2027-04-07');
  });

  it('"Aktuálně" closes a far window; an earlier day and the later days do not touch each other', () => {
    openAt();
    press();
    fireEvent.click(screen.getByTestId('match-list-pull-previous'));
    expect(shown()).toEqual(['2026-12-12', '2026-12-28', '2027-01-16']);
    expect(search()).toBe('?from=2026-12-12&to=2027-01-16');
    act(() => screen.getByRole('button', { name: 'Aktuálně' }).click());
    expect(shown()).toEqual(['2026-12-28']);
    expect(search()).toBe('');
  });
});
