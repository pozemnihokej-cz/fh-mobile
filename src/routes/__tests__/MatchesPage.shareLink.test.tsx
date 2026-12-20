/**
 * spec-fan-match-list-share-link (CHANGE-408) — the Sport Live match list shows the whole tenant name, offers a
 * copy-link button next to "Živě", keeps the address equal to the filters and the date window (replace, never push),
 * clears it on reset and restores the view from it. Harness as MatchesPage.deepLink.test.tsx.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import MatchesPage from '../MatchesPage';
import { formatLocalDay } from '../../lib/matchListDeepLink';

const queryData = vi.hoisted(() => ({ matches: undefined as unknown }));
const tenant = vi.hoisted(() => ({ name: 'Český svaz pozemního hokeje' as string | null }));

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
  useTenantContext: () => ({ tenantId: 'tenant-1', slug: 'e2e-test', tenantName: tenant.name }),
}));
vi.mock('../../lib/useFanPreferences', () => ({
  useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }),
}));
vi.mock('../../hooks/useNearestVenue', () => ({
  useNearestVenue: () => ({ nearestVenueName: null, nearbyVenues: [], status: 'idle' }),
}));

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
  date: dayOffset === 0 ? Date.now() + 3_600_000 : localDay(dayOffset),
  status: dayOffset < 0 ? 'completed' : 'scheduled',
  homeTeamName: home,
  awayTeamName: away,
  location: 'Hostivař',
  venueId: 'v-hos',
  leagueId: 'l-xl',
  leagueName: 'Extraliga',
  ...extra,
});
const MATCHES = [
  row('old', 'Old Domácí', 'Old Hosté', -20),
  row('p10', 'P10 Domácí', 'P10 Hosté', -10, { homeTeamId: 't-p10' }),
  row('p3', 'P3 Domácí', 'P3 Hosté', -3, { leagueId: 'l-dor', leagueName: 'Dorost' }),
  row('now', 'Slavia', 'Kbely', 0, { homeTeamId: 't-sla', location: 'Kbely', venueId: 'v-kb' }),
  row('f2', 'Praga', 'Slavia', 2, { awayTeamId: 't-sla', leagueId: null, leagueName: 'Žáci' }),
  row('f10', 'F10 Domácí', 'Slavia', 10, { awayTeamId: 't-sla' }),
];

let currentSearch = '';
let navType = '';
function LocationProbe() {
  currentSearch = useLocation().search;
  navType = useNavigationType();
  return null;
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ThemeProvider theme={fhThemeDark}>
        <Routes>
          <Route path=":slug/matches" element={<MatchesPage />} />
        </Routes>
        <LocationProbe />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

const visible = () => MATCHES.filter((m) => document.getElementById(`match-item-${m.supabaseId}`)).map((m) => m._id);
const chips = (testId: string) =>
  within(screen.getByTestId(testId)).queryAllByTestId('filter-selection-chip').map((c) => c.textContent);
function pick(label: string, option: string) {
  fireEvent.mouseDown(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: option }));
}
const params = () => new URLSearchParams(currentSearch);

let writeText: ReturnType<typeof vi.fn>;
function setClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

afterEach(cleanup);
beforeEach(() => {
  sessionStorage.clear();
  queryData.matches = MATCHES;
  tenant.name = 'Český svaz pozemního hokeje';
  currentSearch = '';
  writeText = vi.fn(() => Promise.resolve());
  setClipboard({ writeText });
});

describe('TEST-004 the list title is the whole tenant name', () => {
  it('shows the full name in a wrapping title, and the fallback without a name', () => {
    renderAt('/e2e-test/matches');
    const title = screen.getByTestId('matches-title');
    expect(title.textContent).toBe('Český svaz pozemního hokeje');
    expect(title.style.whiteSpace).toBe('normal');
    cleanup();
    tenant.name = null;
    renderAt('/e2e-test/matches');
    expect(screen.getByTestId('matches-title').textContent).toBe('Zápasy');
  });
});

describe('TEST-005 the copy-link button next to Živě', () => {
  it('sits right before the unchanged Živě link and has a Czech accessible name', () => {
    renderAt('/e2e-test/matches');
    const button = screen.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' });
    const live = screen.getByRole('link', { name: 'Živě' });
    expect(button.nextElementSibling).toBe(live);
    expect(live.getAttribute('href')).toBe('/e2e-test/live');
  });

  it('copies the absolute URL of the current filters', async () => {
    renderAt('/e2e-test/matches');
    pick('Filtrovat podle soutěže', 'Žáci');
    pick('Filtrovat podle týmu', 'Slavia');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' }));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = new URL(writeText.mock.calls[0][0] as string);
    expect(copied.origin).toBe(window.location.origin);
    expect(copied.pathname).toBe('/e2e-test/matches');
    expect(copied.search).toBe('?leagueName=%C5%BD%C3%A1ci&teamName=Slavia');
    expect(await screen.findByText('Odkaz na tento výběr byl zkopírován.')).toBeTruthy();
  });

  it('copies the plain list URL when nothing is filtered', async () => {
    renderAt('/e2e-test/matches');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' }));
    });
    expect(writeText.mock.calls[0][0]).toBe(`${window.location.origin}/e2e-test/matches`);
  });

  it('reports a rejected clipboard write', async () => {
    writeText.mockImplementation(() => Promise.reject(new Error('denied')));
    renderAt('/e2e-test/matches');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' }));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Odkaz se nepodařilo zkopírovat.');
  });

  it('reports a missing clipboard API', async () => {
    setClipboard(undefined);
    renderAt('/e2e-test/matches');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' }));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Odkaz se nepodařilo zkopírovat.');
  });
});

describe('TEST-006 the address follows the screen', () => {
  it('replaces the URL on every filter and window change, and reset clears only the owned parameters', () => {
    renderAt('/e2e-test/matches?x=1');
    expect(currentSearch).toBe('?x=1');

    pick('Filtrovat podle soutěže', 'Extraliga');
    expect(params().getAll('league')).toEqual(['l-xl']);
    expect(navType).toBe('REPLACE');

    pick('Filtrovat podle týmu', 'Slavia');
    expect(currentSearch).toBe('?x=1&league=l-xl&teamName=Slavia');

    fireEvent.click(screen.getByTestId('match-list-pull-next'));
    expect(params().get('to')).toBe(iso(14));
    expect(navType).toBe('REPLACE');

    // A filter change resets the window to the default week (unchanged behaviour), so `to` goes away.
    pick('Filtrovat podle hřiště', 'Kbely');
    expect(currentSearch).toBe('?x=1&venue=v-kb&league=l-xl&teamName=Slavia');
    expect(navType).toBe('REPLACE');

    fireEvent.click(screen.getByText('Zrušit filtry'));
    expect(currentSearch).toBe('?x=1');
    expect(navType).toBe('REPLACE');
  });

  it('writes the revealed past day as from', () => {
    renderAt('/e2e-test/matches');
    fireEvent.click(screen.getByTestId('match-list-pull-previous'));
    expect(params().get('from')).toBe(iso(-3));
    fireEvent.click(screen.getByTestId('match-list-pull-previous'));
    expect(params().get('from')).toBe(iso(-10));
    expect(navType).toBe('REPLACE');
  });
});

describe('TEST-007 a copied URL restores the view', () => {
  beforeEach(() => {
    sessionStorage.setItem(
      'fh.matches.tenant-1.state',
      JSON.stringify({ selectedVenue: 'Kbely', selectedLeagues: ['Dorost'], selectedTeams: ['Praga'], daysBack: 0, daysForward: 7 }),
    );
  });

  it('restores several competitions and teams (ids and names) and the date window over the stored session', () => {
    renderAt(
      `/e2e-test/matches?league=l-xl&leagueName=Dorost&team=t-p10&teamName=P3%20Domácí&teamName=Slavia&from=${iso(-10)}&to=${iso(14)}`,
    );
    expect(chips('league-filter-autocomplete')).toEqual(['Extraliga', 'Dorost']);
    expect(chips('team-filter-autocomplete')).toEqual(['P10 Domácí', 'P3 Domácí', 'Slavia']);
    expect(visible()).toEqual(['p10', 'p3', 'now', 'f10']);
  });

  it('ignores an invalid window but keeps the filters', () => {
    renderAt(`/e2e-test/matches?league=l-xl&from=${iso(3)}&to=2026-02-30`);
    expect(chips('league-filter-autocomplete')).toEqual(['Extraliga']);
    expect(chips('team-filter-autocomplete')).toEqual([]);
    expect(visible()).toEqual(['now']);
  });

  it('a window-only link resets the stored filters to all', () => {
    renderAt(`/e2e-test/matches?from=${iso(-3)}`);
    expect(chips('team-filter-autocomplete')).toEqual([]);
    expect(visible()).toEqual(['p3', 'now', 'f2']);
  });
});
