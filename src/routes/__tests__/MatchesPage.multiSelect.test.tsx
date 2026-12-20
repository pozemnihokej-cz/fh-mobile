/**
 * spec-sport-live-multi-select-filters TEST-002 (Spec-AC-01..06 on the page): several teams and several
 * competitions can be selected on the Sport Live Matches list, each shown as a removable chip;
 * removing one keeps the others, removing the last restores "all"; "Zrušit filtry" clears them;
 * selections survive leaving and returning within the tenant session; old single-value session
 * state restores as one selection.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import MatchesPage from '../MatchesPage';

const queryData = vi.hoisted(() => ({ matches: undefined as any, venues: [] as any }));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await vi.importActual<typeof import('convex/server')>('convex/server');
  return {
    useQuery: vi.fn((ref: unknown) => {
      switch (getFunctionName(ref as never)) {
        case 'functions/matches:list':
          return queryData.matches;
        case 'functions/venues:list':
          return queryData.venues;
        default:
          return undefined;
      }
    }),
  };
});
vi.mock('../TenantContext', () => ({ useTenantContext: () => ({ tenantId: 'tenant-1', tenantName: 'ČSPH' }) }));
vi.mock('../../lib/useFanPreferences', () => ({
  useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }),
}));
vi.mock('../../hooks/useNearestVenue', () => ({
  useNearestVenue: () => ({ nearestVenueName: null, nearbyVenues: [], status: 'idle' }),
}));

const KEY = 'fh.matches.tenant-1.state';
afterEach(cleanup);
beforeEach(() => {
  sessionStorage.clear();
  // spec-fan-match-list-share-link: the list writes its view into the address; start each test on a clean URL.
  window.history.replaceState(null, '', '/');
});

const now = Date.now();
const row = (id: string, home: string, away: string, league: string, location = 'Hostivař') => ({
  _id: id, supabaseId: `s-${id}`, date: now + 3600_000 + Number(id) * 60_000, status: 'scheduled',
  homeTeamName: home, awayTeamName: away, leagueName: league, location,
});
const MATCHES = [
  row('1', 'Slavia', 'Bohemka', 'Extraliga'),
  row('2', 'Praga', 'Slavia', '1. liga'),
  row('3', 'Kbely', 'Praga', 'Extraliga', 'Kbely'),
  row('4', 'Eden', 'Hostivař', 'Dorost'),
];

function renderPage() {
  return render(
    <BrowserRouter>
      <ThemeProvider theme={fhThemeDark}>
        <MatchesPage />
      </ThemeProvider>
    </BrowserRouter>,
  );
}

/** Home team of each visible card (cards render "<home> vs <away>"). */
function visibleMatchIds(): string[] {
  return MATCHES.filter((m) => document.getElementById(`match-item-${m.supabaseId}`) !== null).map((m) => m._id);
}

function pick(label: string, option: string) {
  fireEvent.mouseDown(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

const chips = (testId: string) =>
  within(screen.getByTestId(testId)).queryAllByTestId('filter-selection-chip').map((c) => c.textContent);

describe('TEST-002: Sport Live multi-select team and competition filters', () => {
  beforeEach(() => {
    queryData.matches = MATCHES;
  });

  it('Spec-AC-01: two teams → matches of either team, home or away, each once', () => {
    renderPage();
    pick('Filtrovat podle týmu', 'Slavia');
    pick('Filtrovat podle týmu', 'Kbely');
    expect(chips('team-filter-autocomplete')).toEqual(['Slavia', 'Kbely']);
    expect(visibleMatchIds()).toEqual(['1', '2', '3']);
    expect(document.querySelectorAll('[id="match-item-s-2"]')).toHaveLength(1);
  });

  it('Spec-AC-02: two competitions → matches of either', () => {
    renderPage();
    pick('Filtrovat podle soutěže', '1. liga');
    pick('Filtrovat podle soutěže', 'Dorost');
    expect(chips('league-filter-autocomplete')).toEqual(['1. liga', 'Dorost']);
    expect(visibleMatchIds()).toEqual(['2', '4']);
  });

  it('Spec-AC-03: teams AND competitions AND venue', () => {
    renderPage();
    pick('Filtrovat podle týmu', 'Praga');
    pick('Filtrovat podle týmu', 'Slavia');
    pick('Filtrovat podle soutěže', 'Extraliga');
    expect(visibleMatchIds()).toEqual(['1', '3']);
    pick('Filtrovat podle hřiště', 'Kbely');
    expect(visibleMatchIds()).toEqual(['3']);
  });

  it('Spec-AC-04: removing one chip keeps the rest; removing the last restores all; reset clears', () => {
    renderPage();
    pick('Filtrovat podle týmu', 'Slavia');
    pick('Filtrovat podle týmu', 'Eden');
    pick('Filtrovat podle soutěže', 'Extraliga');
    expect(visibleMatchIds()).toEqual(['1']);

    const teamChip = (name: string) =>
      within(screen.getByTestId('team-filter-autocomplete'))
        .getAllByTestId('filter-selection-chip')
        .find((c) => c.textContent === name)!;
    fireEvent.click(within(teamChip('Slavia')).getByTestId('CancelIcon'));
    expect(chips('team-filter-autocomplete')).toEqual(['Eden']);
    expect(chips('league-filter-autocomplete')).toEqual(['Extraliga']);
    expect(visibleMatchIds()).toEqual([]);

    fireEvent.click(within(teamChip('Eden')).getByTestId('CancelIcon'));
    expect(chips('team-filter-autocomplete')).toEqual([]);
    expect(visibleMatchIds()).toEqual(['1', '3']);

    pick('Filtrovat podle týmu', 'Eden');
    fireEvent.click(screen.getByText('Zrušit filtry'));
    expect(chips('team-filter-autocomplete')).toEqual([]);
    expect(chips('league-filter-autocomplete')).toEqual([]);
    expect(visibleMatchIds()).toEqual(['1', '2', '3', '4']);
  });

  it('"Všechny týmy" in the list clears the team group', () => {
    renderPage();
    pick('Filtrovat podle týmu', 'Slavia');
    pick('Filtrovat podle týmu', 'Všechny týmy');
    expect(chips('team-filter-autocomplete')).toEqual([]);
    expect(visibleMatchIds()).toEqual(['1', '2', '3', '4']);
  });

  it('Spec-AC-05: selections are saved per tenant and restored on return', () => {
    const view = renderPage();
    pick('Filtrovat podle týmu', 'Slavia');
    pick('Filtrovat podle týmu', 'Kbely');
    pick('Filtrovat podle soutěže', 'Extraliga');
    const saved = JSON.parse(sessionStorage.getItem(KEY)!);
    expect(saved.selectedTeams).toEqual(['Slavia', 'Kbely']);
    expect(saved.selectedLeagues).toEqual(['Extraliga']);
    view.unmount();

    renderPage();
    expect(chips('team-filter-autocomplete')).toEqual(['Slavia', 'Kbely']);
    expect(chips('league-filter-autocomplete')).toEqual(['Extraliga']);
    expect(visibleMatchIds()).toEqual(['1', '3']);
  });

  it('Spec-AC-05: an older single-value session state restores as one selection', () => {
    sessionStorage.setItem(KEY, JSON.stringify({ selectedVenue: 'all', selectedLeague: 'Dorost', selectedTeam: 'Eden' }));
    renderPage();
    expect(chips('team-filter-autocomplete')).toEqual(['Eden']);
    expect(chips('league-filter-autocomplete')).toEqual(['Dorost']);
    expect(visibleMatchIds()).toEqual(['4']);
  });

  it('the list keeps "Všechny …" first and no longer offers a value already selected (it is a chip)', () => {
    renderPage();
    pick('Filtrovat podle soutěže', 'Extraliga');
    fireEvent.mouseDown(screen.getByLabelText('Filtrovat podle soutěže'));
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Všechny soutěže', '1. liga', 'Dorost']);
    expect(chips('league-filter-autocomplete')).toEqual(['Extraliga']);
  });
});
