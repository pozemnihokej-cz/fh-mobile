/**
 * spec-fan-live-match-detail-usability — TEST-003, TEST-004, TEST-007..TEST-010.
 *
 * Seam: the REAL `roster:list` handler (convex/functions/roster.ts) runs over
 * mirror-shaped matchPlayers docs; its exact output is what `useQuery` hands
 * the component (see ./_fakes/convexRoster.ts). The live-clock / timeline
 * hooks are stubbed — they are not under test and would otherwise subscribe
 * to further Convex functions this fake rightly refuses.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { buildTenantTheme } from '@fh/ui';
import { resolveTenantTheme } from '@fh/config';
import {
  convexFake,
  resetConvexFake,
  supabaseFake,
  resetSupabaseFake,
  runRosterList,
  mirroredRoster,
  MATCH_FN,
  ROSTER_FN, LIVE_STATE_FN,
} from './_fakes/convexRoster';

vi.mock('convex/react', async () => {
  const fake = await import('./_fakes/convexRoster');
  return { useQuery: fake.useQueryFake };
});

vi.mock('convex/browser', async () => {
  const fake = await import('./_fakes/convexRoster');
  return { ConvexHttpClient: fake.ConvexHttpClientFake };
});

vi.mock('../../lib/supabase', async () => {
  const fake = await import('./_fakes/convexRoster');
  return { supabase: fake.supabaseFake };
});

const fetchLineupSpy = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../../lib/adapters/lineup', async (importOriginal) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const actual: any = await importOriginal();
  return {
    ...actual,
    fetchLineup: (sb: unknown, matchId: string) => {
      fetchLineupSpy.calls.push(matchId);
      return actual.fetchLineup(sb, matchId);
    },
  };
});

vi.mock('@fh/ui', async (importOriginal) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const actual: any = await importOriginal();
  return {
    ...actual,
    MatchScoreboard: () => <div data-testid="scoreboard" />,
    MatchTimeline: () => null,
    MatchClock: () => null,
    LiveEventToast: () => null,
    useTimeline: () => ({ events: [], derivedState: { score: { home: 0, away: 0 }, activeSuspensions: [] }, loaded: false }),
    useLiveMatchClock: () => ({ time: 0, timelineElapsed: 0, phase: '1Q', running: false, colonVisible: true, loaded: true }),
    useTimelineEventBursts: () => ({ current: null }),
  };
});

import { MatchDetailView } from '../MatchDetailView';
import { TenantContext } from '../../routes/TenantContext';

const MATCH_ID = 'match-usability-1';

const testMatch = {
  _id: 'cx-match-1',
  supabaseId: MATCH_ID,
  homeTeamName: 'Slavia Praha',
  awayTeamName: 'Bohemians Praha',
  homeClubName: 'SK Slavia',
  awayClubName: 'TJ Bohemians',
  date: Date.now() + 3_600_000,
  status: 'scheduled',
  location: 'Hřiště Eden',
  leagueName: 'Extraliga mužů',
};

const theme = buildTenantTheme(resolveTenantTheme('cz-field-hockey-union'), 'dark');

function renderView() {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <TenantContext.Provider value={{ tenantId: 'tenant-referee', slug: 'test', tenantName: 'Test' }}>
          <MatchDetailView matchId={MATCH_ID} starred={false} onToggleStar={vi.fn()} />
        </TenantContext.Provider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

function openTab(name: RegExp) {
  fireEvent.click(screen.getByRole('button', { name }));
}

const realImage = globalThis.Image;

beforeEach(() => {
  resetConvexFake();
  resetSupabaseFake();
  fetchLineupSpy.calls = [];
  convexFake.match = testMatch;
  // A photo whose URL contains "broken" fails to load, every other one loads.
  class FakeImage {
    onload: null | (() => void) = null;
    onerror: null | (() => void) = null;
    crossOrigin: unknown;
    referrerPolicy: unknown;
    set src(v: string) {
      setTimeout(() => (String(v).includes('broken') ? this.onerror?.() : this.onload?.()), 0);
    }
  }
  vi.stubGlobal('Image', FakeImage);
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.Image = realImage;
});

describe('TEST-003 roster selector counts from the real roster:list output (Spec-AC-01)', () => {
  it('TEST-003 labels the home side (16+2) and the away side (5+0)', async () => {
    convexFake.rosterResult = await runRosterList(mirroredRoster(MATCH_ID), MATCH_ID);
    renderView();
    openTab(/soupisky/i);
    const home = await screen.findByTestId('roster-side-home');
    const away = screen.getByTestId('roster-side-guest');
    expect(home.textContent).toContain('(16+2)');
    for (const wrong of ['(19)', '(18)', '(20)', '(17+1)', '(22)']) {
      expect(home.textContent).not.toContain(wrong);
    }
    expect(away.textContent).toContain('(5+0)');
    expect(away.textContent).not.toContain('(6)');
  });
});

describe('TEST-004 no misleading count before the lineup exists (Spec-AC-02)', () => {
  it('TEST-004 shows no count while the roster is unresolved and the fallback is pending, nor once it resolves empty', async () => {
    let release!: () => void;
    supabaseFake.gate = new Promise<void>((r) => {
      release = r;
    });
    convexFake.rosterResult = undefined;
    renderView();
    openTab(/soupisky/i);
    const home = screen.getByTestId('roster-side-home');
    const away = screen.getByTestId('roster-side-guest');
    expect(home.textContent).not.toMatch(/\(\d/);
    expect(away.textContent).not.toMatch(/\(\d/);

    release();
    await waitFor(() => expect(fetchLineupSpy.calls.length).toBe(1));
    // Let fetchLineup run its two reads (Supabase, Convex) to the empty result.
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('roster-side-home').textContent).not.toMatch(/\(\d/);
    expect(screen.getByTestId('roster-side-guest').textContent).not.toMatch(/\(\d/);
  });
});

describe('lineup-no-guess AC-002 a match without its own lineup says so', () => {
  // Rendered in the test locale (en); cs carries "Sestava není k dispozici" under the same keys.
  it('shows the lineup-not-available state and no players once the empty roster resolves', async () => {
    convexFake.rosterResult = [];
    renderView();
    openTab(/soupisky/i);
    const empty = await screen.findByTestId('roster-empty');
    expect(empty.textContent).toContain('Lineup not available');
    expect(empty.textContent).toContain('No lineup has been submitted for this match yet.');
    expect(screen.queryAllByTestId('lineup-player')).toHaveLength(0);
  });
});

describe('TEST-007 Referees section placement (Spec-AC-06)', () => {
  it('TEST-007 renders the Referees section immediately after the Match information card', async () => {
    convexFake.rosterResult = await runRosterList(mirroredRoster(MATCH_ID), MATCH_ID);
    renderView();
    openTab(/přehled/i);
    const card = screen.getByTestId('match-info-card');
    const next = card.nextElementSibling as HTMLElement | null;
    expect(next).not.toBeNull();
    expect(next!.getAttribute('data-testid')).toBe('match-referees');
    expect(within(next!).getByRole('heading', { name: 'Rozhodčí' })).toBeInTheDocument();
  });
});

describe('TEST-008 referee rows (Spec-AC-07)', () => {
  it('TEST-008 renders each referee once, with photo or the person fallback, never hiding the name', async () => {
    convexFake.rosterResult = await runRosterList(mirroredRoster(MATCH_ID), MATCH_ID);
    renderView();
    openTab(/přehled/i);
    const section = screen.getByTestId('match-referees');
    const rows = within(section).getAllByTestId('referee-row');
    expect(rows).toHaveLength(3);
    expect(within(section).getAllByText(/rozhodčí alfa/i)).toHaveLength(1);

    const byName = (n: string) => rows.find((r) => r.textContent?.includes(n))!;
    const alfa = byName('Rozhodčí Alfa');
    const beta = byName('Rozhodčí Beta');
    const gama = byName('Rozhodčí Gama');

    // Photo referee: an img with the resolved photo URL.
    await waitFor(() => {
      const img = alfa.querySelector('img');
      expect(img).not.toBeNull();
      expect(img!.getAttribute('src')).toBe('https://images.example.com/referee-alfa.jpg');
    });

    // Missing photo: fallback glyph, name, no img.
    expect(beta.querySelector('img')).toBeNull();
    expect(beta.querySelector('[data-testid="fh-icon-roster"], [data-fh-icon="roster"], svg')).not.toBeNull();
    expect(beta.textContent).toContain('Rozhodčí Beta');

    // Photo that fails to load: same fallback once the error fires, name kept.
    await waitFor(() => expect(gama.querySelector('img')).toBeNull());
    expect(gama.querySelector('svg')).not.toBeNull();
    expect(gama.textContent).toContain('Rozhodčí Gama');
  });
});

describe('TEST-009 referees empty and loading states (Spec-AC-08)', () => {
  it('TEST-009 shows the Czech empty state when the resolved roster names no referee', async () => {
    const noReferees = mirroredRoster(MATCH_ID).filter((r) => String(r.role).toLowerCase() !== 'referee');
    convexFake.rosterResult = await runRosterList(noReferees, MATCH_ID);
    renderView();
    openTab(/přehled/i);
    const section = screen.getByTestId('match-referees');
    expect(within(section).getByRole('heading', { name: 'Rozhodčí' })).toBeInTheDocument();
    expect(within(section).getByText('Rozhodčí zatím nebyli zveřejněni.')).toBeInTheDocument();
    expect(within(section).queryAllByTestId('referee-row')).toHaveLength(0);
  });

  it('TEST-009 shows the loading text, not the empty state, while the roster is unresolved', async () => {
    supabaseFake.gate = new Promise<void>(() => {});
    convexFake.rosterResult = undefined;
    renderView();
    openTab(/přehled/i);
    const section = screen.getByTestId('match-referees');
    expect(within(section).getByText('Načítám rozhodčí…')).toBeInTheDocument();
    expect(within(section).queryByText('Rozhodčí zatím nebyli zveřejněni.')).toBeNull();
  });
});

describe('TEST-010 existing Convex reads and public referee presentation (Spec-AC-09)', () => {
  it('TEST-010 requests only the pre-existing Convex functions with unchanged argument shapes', async () => {
    convexFake.rosterResult = await runRosterList(mirroredRoster(MATCH_ID), MATCH_ID);
    renderView();
    openTab(/přehled/i);
    openTab(/soupisky/i);
    await waitFor(() => expect(fetchLineupSpy.calls).toEqual([MATCH_ID]));

    // The live state is the subscription the clock (replaced here) holds as well (spec-fan-header-state D-1).
    const names = [...new Set(convexFake.calls.map((c) => c.name))].sort();
    expect(names).toEqual([MATCH_FN, ROSTER_FN, LIVE_STATE_FN].sort());
    for (const c of convexFake.calls) {
      const keys = Object.keys(c.args as object).sort();
      expect(keys).toEqual(c.name === MATCH_FN ? ['supabaseId', 'tenantId'] : ['matchId']);
    }
    expect(convexFake.calls.filter((c) => c.name === ROSTER_FN).every((c) => (c.args as { matchId: string }).matchId === MATCH_ID)).toBe(true);
    expect(fetchLineupSpy.calls).toEqual([MATCH_ID]);
  });

  it('TEST-010 renders referee names and neutral affiliations without private roster data', async () => {
    convexFake.rosterResult = await runRosterList(mirroredRoster(MATCH_ID), MATCH_ID);
    renderView();
    openTab(/přehled/i);
    const section = screen.getByTestId('match-referees');
    const pieces = [
      within(section).getByRole('heading').textContent,
      ...within(section).getAllByTestId('referee-row').map((r) => r.textContent),
    ];
    expect(pieces).toEqual(['Rozhodčí', 'Rozhodčí Alfa—', 'Rozhodčí Beta—', 'Rozhodčí Gama—']);
    // Nothing else is rendered in the section: its whole text is exactly those pieces.
    expect(section.textContent).toBe(pieces.join(''));
    expect(section.innerHTML).not.toMatch(/hasPin|userPin|0000|lineup/);
  });
});

describe('TEST-013 a connecting Convex subscription is not an empty roster (Spec-AC-08)', () => {
  it('TEST-013 Convex pending while the fallback settles empty: loading text, no empty state, no counts; empty state once Convex answers []', async () => {
    convexFake.rosterResult = undefined;
    const view = renderView();
    openTab(/přehled/i);
    await waitFor(() => expect(fetchLineupSpy.calls.length).toBe(1));
    // Let fetchLineup run all three fallbacks to its empty result.
    await new Promise((r) => setTimeout(r, 30));
    const section = screen.getByTestId('match-referees');
    expect(within(section).getByText('Načítám rozhodčí…')).toBeInTheDocument();
    expect(within(section).queryByText('Rozhodčí zatím nebyli zveřejněni.')).toBeNull();
    openTab(/soupisky/i);
    expect(screen.getByTestId('roster-side-home').textContent).not.toMatch(/\(\d/);
    expect(screen.getByTestId('roster-side-guest').textContent).not.toMatch(/\(\d/);

    // The subscription answers: an empty roster IS now known to be empty.
    convexFake.rosterResult = [];
    view.rerender(
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <TenantContext.Provider value={{ tenantId: 'tenant-referee', slug: 'test', tenantName: 'Test' }}>
          <MatchDetailView matchId={MATCH_ID} starred={false} onToggleStar={vi.fn()} />
        </TenantContext.Provider>
        </ThemeProvider>
      </MemoryRouter>,
    );
    openTab(/přehled/i);
    expect(within(screen.getByTestId('match-referees')).getByText('Rozhodčí zatím nebyli zveřejněni.')).toBeInTheDocument();
  });
});

describe('TEST-014 legacy referee photo paths are rewritten (Spec-AC-07)', () => {
  it('TEST-014 a /storage/v1/photos/ referee photo renders from the assets bucket', async () => {
    const rows = [
      ...mirroredRoster(MATCH_ID),
      { matchId: MATCH_ID, name: 'Rozhodčí Delta', side: 'neutral', status: 'lineup', role: 'referee', image: '/storage/v1/photos/csph/persons/referee-delta.jpg', userPin: '0000' },
    ];
    convexFake.rosterResult = await runRosterList(rows, MATCH_ID);
    renderView();
    openTab(/přehled/i);
    const row = within(screen.getByTestId('match-referees'))
      .getAllByTestId('referee-row')
      .find((r) => r.textContent?.includes('Rozhodčí Delta'))!;
    await waitFor(() => {
      const img = row.querySelector('img');
      expect(img).not.toBeNull();
      // spec-storage-image-size-for-avatars: the photo is now the 400 px resized copy of that object.
      expect(img!.getAttribute('src')).toBe('/storage/v1/render/image/public/assets/csph/persons/referee-delta.jpg?width=400&height=400&resize=contain');
    });
  });
});



describe('live referee detail TEST-003 and TEST-004', () => {
  it.each(['convex', 'supabase'])('joins optional details by identity from the real %s path', async (source) => {
    const rows = [
      { id: 'r1', match_id: MATCH_ID, matchId: MATCH_ID, name: 'Same Official', role: 'referee', external_player_id: 'p1', externalPlayerId: 'p1', image: 'https://images.example.com/original.jpg' },
      { id: 'r2', match_id: MATCH_ID, matchId: MATCH_ID, name: 'Same Official', role: 'official', external_player_id: 'p2', externalPlayerId: 'p2' },
      { match_id: MATCH_ID, matchId: MATCH_ID, name: 'Legacy Official', role: 'referee' },
    ];
    convexFake.rosterResult = source === 'convex' ? await runRosterList(rows, MATCH_ID) : [];
    if (source === 'supabase') supabaseFake.tables.match_players = rows;
    supabaseFake.rpcRows = [
      { roster_id: 'r1', external_player_id: 'p1', club_name: 'Third Club', photo_url: 'https://images.example.com/enriched.jpg' },
      { roster_id: 'r2', external_player_id: 'p2', club_name: 'Other Club', photo_url: 'https://images.example.com/second.jpg' },
      { roster_id: 'unknown', external_player_id: 'legacy', club_name: 'Must not copy by name', photo_url: '/wrong.jpg' },
    ];
    renderView(); openTab(/přehled/i);
    await waitFor(() => expect(screen.getByText('Third Club')).toBeInTheDocument());
    const section = screen.getByTestId('match-referees');
    const rowsUi = within(section).getAllByRole('button');
    expect(rowsUi).toHaveLength(3);
    expect(rowsUi[0]).toHaveAccessibleName(/Same Official/);
    expect(rowsUi[1]).toHaveTextContent('Other Club');
    expect(rowsUi[2]).toHaveTextContent('—');
    expect(section).not.toHaveTextContent('Must not copy by name');
    expect(supabaseFake.rpcCalls).toContainEqual({ name: 'public_match_referee_details', args: { p_tenant_id: 'tenant-referee', p_match_id: MATCH_ID } });
    fireEvent.click(rowsUi[0]);
    let modal = await screen.findByTestId('player-detail-modal');
    expect(within(modal).getByRole('img', { name: 'Same Official' })).toHaveAttribute('src', 'https://images.example.com/original.jpg');
    expect(modal).not.toHaveTextContent(/SK Slavia|Kapitán|#1/);
    fireEvent.click(within(modal).getByRole('button', { name: 'Zavřít detail rozhodčího' }));
    await waitFor(() => expect(screen.queryByTestId('player-detail-modal')).not.toBeInTheDocument());
    fireEvent.click(rowsUi[1]);
    modal = await screen.findByTestId('player-detail-modal');
    const image = within(modal).getByRole('img', { name: 'Same Official' });
    expect(image).toHaveAttribute('src', 'https://images.example.com/second.jpg');
    fireEvent.error(image);
    await waitFor(() => expect(within(modal).queryByRole('img', { name: 'Same Official' })).toBeNull());
    expect(modal.querySelector('svg')).not.toBeNull();
  });

  it('updates the open referee portrait when enrichment arrives after selection', async () => {
    let release!: () => void;
    supabaseFake.rpcGate = new Promise<void>((resolve) => { release = resolve; });
    supabaseFake.rpcRows = [
      { roster_id: 'r1', external_player_id: 'p1', club_name: 'Third Club', photo_url: 'https://images.example.com/delayed.jpg' },
    ];
    convexFake.rosterResult = await runRosterList([
      { matchId: MATCH_ID, externalPlayerId: 'p1', name: 'Official', role: 'referee' },
    ], MATCH_ID);

    renderView(); openTab(/přehled/i);
    const button = screen.getByRole('button', { name: 'Detail rozhodčího Official' });
    expect(button).toHaveTextContent('—');
    fireEvent.click(button);
    const modal = await screen.findByTestId('player-detail-modal');
    expect(within(modal).queryByRole('img')).toBeNull();

    release();
    await waitFor(() => expect(button).toHaveTextContent('Third Club'));
    expect(await within(modal).findByRole('img', { name: 'Official' })).toHaveAttribute('src', 'https://images.example.com/delayed.jpg');
    expect(screen.getByTestId('player-detail-modal')).toBe(modal);
  });

  it('keeps names and existing photos available when enrichment is unavailable', async () => {
    supabaseFake.rpcError = true;
    convexFake.rosterResult = await runRosterList(mirroredRoster(MATCH_ID), MATCH_ID);
    renderView(); openTab(/přehled/i);
    const button = screen.getByRole('button', { name: /Rozhodčí Beta/ });
    expect(button).toHaveTextContent('—');
    fireEvent.click(button);
    const modal = await screen.findByTestId('player-detail-modal');
    expect(within(modal).queryByRole('img')).toBeNull();
    expect(within(modal).getByText('Rozhodčí Beta')).toBeInTheDocument();
    fireEvent.click(within(modal).getByRole('button', { name: 'Zavřít detail rozhodčího' }));
    await waitFor(() => expect(screen.queryByTestId('player-detail-modal')).not.toBeInTheDocument());
  });
});


it('TEST-003 does not promote delayed enrichment from the previous tenant or match', async () => {
  let release!: () => void;
  supabaseFake.rpcGate = new Promise<void>((resolve) => { release = resolve; });
  supabaseFake.rpcRows = [{ roster_id: 'r1', external_player_id: 'p1', club_name: 'Old Club', photo_url: null }];
  convexFake.rosterResult = await runRosterList([
    { matchId: MATCH_ID, externalPlayerId: 'p1', name: 'Official', role: 'referee' },
  ], MATCH_ID);
  const view = renderView(); openTab(/přehled/i);
  expect(screen.getByRole('button', { name: /Detail rozhodčího Official/ })).toHaveTextContent('—');
  supabaseFake.rpcRows = [{ roster_id: 'r2', external_player_id: 'p1', club_name: 'Current Club', photo_url: null }];
  convexFake.match = { ...testMatch, supabaseId: 'next-match' };
  view.rerender(<MemoryRouter><ThemeProvider theme={theme}>
    <TenantContext.Provider value={{ tenantId: 'next-tenant', slug: 'next', tenantName: 'Next' }}>
      <MatchDetailView matchId="next-match" starred={false} onToggleStar={vi.fn()} />
    </TenantContext.Provider>
  </ThemeProvider></MemoryRouter>);
  expect(screen.queryByText('Old Club')).toBeNull();
  release();
  await waitFor(() => expect(screen.getByText('Current Club')).toBeInTheDocument());
  expect(screen.queryByText('Old Club')).toBeNull();
});
