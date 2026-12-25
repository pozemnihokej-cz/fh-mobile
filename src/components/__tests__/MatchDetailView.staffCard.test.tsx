/**
 * spec-coach-card-name-in-match-report — TEST-005 (Spec-AC-06, D-5).
 *
 * Sport Live names a card given to staff with its role in the live toast and
 * in the "AKTUÁLNĚ VYLOUČENÍ" strip ("Kraus Jaroslav (trenér)"); a player
 * card keeps its text. Harness copied from MatchDetailView.snackbar.test.tsx.
 *
 * Run: cd apps/fh-mobile && npx vitest run --maxWorkers=4 --minWorkers=1 src/components/__tests__/MatchDetailView.staffCard.test.tsx
 *
 * Original harness notes (PRD-034 AC-005a):
 *
 * What we lock in here:
 *   - When no burst is active, no Snackbar `alert` is rendered.
 *   - When `useTimelineEventBursts` reports a goal burst, the Snackbar
 *     shows "GÓL ..." with the player name + the side's club / team name.
 *   - When the latest burst is a card, the Snackbar localizes the color
 *     ("KARTA (žlutá)" not "KARTA (yellow)"), per the cs-locale fix.
 *
 * We stub the four `@fh/ui` hooks directly (no Convex client involvement)
 * because the operator-facing burst logic itself is unit-tested in
 * packages/ui via `stepEventBursts.test.ts` — here we just verify the
 * mobile presentation layer wires up correctly.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider, createTheme } from '@mui/material/styles';

// Stub Convex hooks — the component reads `useQuery(api.functions.matches.getBySupabaseId)`
// and we want a minimal match shape so the body renders past the loading guard.
// The video chip has its own test (MatchDetailView.videoLabel.test.tsx); no video here.
vi.mock('../../hooks/useMatchDetailStreamState', () => ({ useMatchDetailStreamState: () => ({ badge: null, label: null }) }));
vi.mock('convex/react', () => ({
  useQuery: vi.fn(() => ({
    homeTeamName: 'Hostivař',
    homeClubName: null,
    homeTeamLogo: null,
    homeClubLogo: null,
    awayTeamName: 'Praga',
    awayClubName: null,
    awayTeamLogo: null,
    awayClubLogo: null,
    homeScore: 0,
    awayScore: 0,
    status: 'live',
    date: Date.now(),
    location: 'Hřiště',
    config: { partType: 'Q', gameTime: 15 },
  })),
}));

vi.mock('@convex/_generated/api', () => ({
  api: {
    functions: {
      matches: { getBySupabaseId: 'matches.getBySupabaseId' },
    },
  },
}));

// `@fh/ui` — the surface we're actually testing. Each test sets the mock
// return values for the four hooks via the module-level locals.
let timelineState: any = { events: [], derivedState: { score: { home: 0, away: 0 }, activeSuspensions: [] } };
let burstState: {
  bursts: any[];
  current: any | null;
  latest: any | null;
  home: any | null;
  guest: any | null;
} = { bursts: [], current: null, latest: null, home: null, guest: null };

vi.mock('@fh/ui', async () => ({
  ...(await import('../../__tests__/fhUiImage')),
  MatchScoreboard: () => null,
  MatchTimeline: () => null,
  MatchClock: () => null,
  EmptyState: () => null,
  MatchCardSkeleton: () => null,
  FhIcon: () => null,
  LiveEventToast: ({ title, subtitle }: any) => (
    <>
      {title} {subtitle}
    </>
  ),
  useTimeline: () => timelineState,
  useLiveMatchClock: () => ({
    time: 0,
    timelineElapsed: 0,
    phase: '1Q',
    running: false,
    cornerRunning: false,
    cornerTime: 0,
    colonVisible: true,
    loaded: true,
  }),
  useTimelineEventBursts: () => burstState,
  focusRing: () => ({}),
  typeScale: { body: {}, bodyStrong: {} },
}));

import { MatchDetailView } from '../MatchDetailView';
import { i18n } from '@fh/i18n';
import { beforeAll } from 'vitest';

// Sport Live is used in Czech; the role label comes from @fh/i18n.
beforeAll(async () => {
  await i18n.changeLanguage('cs');
});

function renderView() {
  const theme = createTheme();
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter>
        <MatchDetailView matchId="00000000-0000-0000-0000-test0001" starred={false} onToggleStar={() => undefined} />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

const COACH_CARD = {
  _id: 'cc1', type: 'card', side: 'home', minute: 35, phase: '4Q', time: 2070,
  playerName: ' - Kraus Jaroslav',
  event: { card: 'yellow', duration: 120, reason: 'nesportovní chování', cardRecipient: 'C', recipientRole: 'coach' },
};
const PLAYER_CARD = {
  _id: 'pc1', type: 'card', side: 'home', minute: 20, phase: '2Q', time: 1150,
  playerName: '6 - Kraus Jaroslav', event: { card: 'green', duration: 60 },
};
const burst = (event: any) => ({
  bursts: [], current: { event, firedAt: Date.now(), expiresAt: Date.now() + 6_000 }, latest: null, home: null, guest: null,
});

describe('TEST-005 staff card in Sport Live (Spec-AC-06)', () => {
  beforeEach(() => {
    cleanup();
    burstState = { bursts: [], current: null, latest: null, home: null, guest: null };
    timelineState = { events: [], derivedState: { score: { home: 0, away: 0 }, activeSuspensions: [] } };
  });

  it('the live toast names the coach with the role', () => {
    burstState = burst(COACH_CARD);
    renderView();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Kraus Jaroslav (trenér)');
    expect(alert.textContent).not.toContain(' - Kraus');
  });

  it('an unmarked coach card (stored before the marker) is named the same way', () => {
    burstState = burst({ ...COACH_CARD, event: { card: 'yellow', duration: 120 } });
    renderView();
    expect(screen.getByRole('alert').textContent).toContain('Kraus Jaroslav (trenér)');
  });

  it('a player card toast keeps its text', () => {
    burstState = burst(PLAYER_CARD);
    renderView();
    const text = screen.getByRole('alert').textContent ?? '';
    expect(text).toContain('6 - Kraus Jaroslav');
    expect(text).not.toContain('trenér');
  });

  it('the suspension strip names the coach with the role', () => {
    timelineState = {
      events: [COACH_CARD, PLAYER_CARD],
      derivedState: {
        score: { home: 0, away: 0 },
        activeSuspensions: [
          { id: 'cc1', player: ' - Kraus Jaroslav', side: 'home', cardColor: 'yellow', durationMinutes: 2, remainingSeconds: 90 },
          { id: 'pc1', player: '6 - Kraus Jaroslav', side: 'home', cardColor: 'green', durationMinutes: 1, remainingSeconds: 30 },
        ],
      },
    };
    renderView();
    expect(screen.getByText(/Kraus Jaroslav \(trenér\)/)).toBeTruthy();
    expect(screen.getByText(/^6 - Kraus Jaroslav/)).toBeTruthy();
  });
});
