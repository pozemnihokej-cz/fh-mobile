import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { i18n } from '@fh/i18n';

const fx = vi.hoisted(() => ({ events: [] as any[], scoreboard: null as any }));
// The lineup's fallback read goes to Convex over HTTP; no match here has one (a unit test never reaches the network).
// The video chip has its own test (MatchDetailView.videoLabel.test.tsx); no video here.
vi.mock('../../hooks/useMatchDetailStreamState', () => ({ useMatchDetailStreamState: () => ({ badge: null, label: null }) }));
vi.mock('convex/browser', () => ({ ConvexHttpClient: class { query = async () => []; } }));
vi.mock('convex/react', () => ({
  useQuery: (ref: string, args: unknown) => {
    if (args === 'skip') return undefined;
    if (ref === 'matches.getBySupabaseId') return {
      supabaseId: 'timeline-fixture', homeTeamName: 'Alpha', awayTeamName: 'Bravo',
      homeTeamLogo: null, awayTeamLogo: null, homeClubLogo: null, awayClubLogo: null,
      date: Date.now(), startedAt: Date.now() - 60_000, status: 'in_progress',
      homeScore: 1, awayScore: 0, hasPlayRecord: true,
      config: { partType: 'Q', gameTime: 15, pauseTimes: [2, 10, 2] },
    };
    if (ref === 'matchTimeline.listEvents') return fx.events;
    if (ref === 'matchControl.getLiveState') return { phase: '2Q', time: 600, running: false };
    return [];
  },
  useMutation: () => vi.fn(),
}));
vi.mock('@convex/_generated/api', () => ({ api: { functions: {
  matches: { getBySupabaseId: 'matches.getBySupabaseId' },
  matchControl: { getLiveState: 'matchControl.getLiveState' },
  matchTimeline: { listEvents: 'matchTimeline.listEvents', addEvent: 'a', removeEvent: 'r', updateEvent: 'u' },
  roster: { list: 'roster.list' },
} } }));
vi.mock('@fh/ui', async () => ({
  ...(await import('../../__tests__/fhUiImage')),
  ...(await import('../../../../../packages/ui/src/match/hooks/useTimeline')),
  ...(await import('../../../../../packages/ui/src/match/hooks/useLiveMatchClock')),
  ...(await import('../../../../../packages/ui/src/match/hooks/useTimelineEventBursts')),
  ...(await import('../../../../../packages/ui/src/match/components/MatchTimeline')),
  MatchScoreboard: (props: any) => { fx.scoreboard = props; return <div data-testid="scoreboard" />; },
  MatchClock: () => null, LiveEventToast: () => null, EmptyState: () => null,
  MatchCardSkeleton: () => null, FhIcon: () => null,
  focusRing: () => ({}), typeScale: { body: {}, bodyStrong: {}, h2: {}, caption: {} },
}));
vi.mock('../../lib/supabase', () => ({ supabase: {
  from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: [] }) }) }),
  rpc: () => Promise.resolve({ data: [], error: null }),
} }));
import { MatchDetailView } from '../MatchDetailView';

const goal = { _id: 'goal', type: 'goal', side: 'home', minute: 17, phase: '2Q', time: 1000 };
const corner = (id: string, side: string, minute: number) => ({ _id: id, type: 'corner', side, minute, phase: '2Q', time: minute * 60 });
const view = () => <ThemeProvider theme={createTheme()}><MemoryRouter><MatchDetailView matchId="timeline-fixture" starred={false} onToggleStar={() => undefined} /></MemoryRouter></ThemeProvider>;
beforeEach(async () => { await i18n.changeLanguage('cs'); fx.events = []; });
afterEach(cleanup);

describe('Live real shared timeline and subscription', () => {
  it('TEST-003 shows distinct playerless corners with correct sides, phase/minute, order and goal score', () => {
    fx.events = [corner('home-corner', 'home', 18), goal, corner('away-corner', 'away', 19), { ...corner('unresolved', 'home', 20), minuteToVerify: true }];
    render(view());
    const home = screen.getByTestId('timeline-event-home-corner');
    const away = screen.getByTestId('timeline-event-away-corner');
    expect(home).toHaveTextContent('Trestný roh'); expect(away).toHaveTextContent('Trestný roh');
    expect(screen.getByTestId('timeline-team-home-corner')).toHaveTextContent('A');
    expect(screen.getByTestId('timeline-team-away-corner')).toHaveTextContent('B');
    expect(screen.getByTestId('timeline-minute-home-corner')).toHaveTextContent("18'");
    expect(screen.getByTestId('timeline-minute-away-corner')).toHaveTextContent("19'");
    expect(screen.getByTestId('timeline-phase-2Q')).toHaveTextContent('2. ČTVRTINA');
    expect(away.compareDocumentPosition(home) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('timeline-event-unresolved')).toBeNull();
    expect(screen.getByTestId('timeline-score-goal')).toHaveTextContent('1:0');
    expect(fx.scoreboard.score).toEqual({ home: 1, away: 0 });
    expect(within(home).queryAllByRole('button')).toHaveLength(0);
    expect(within(away).queryAllByRole('button')).toHaveLength(0);
  });
  it('TEST-004 updates add, edited side/minute, and removal on the same mounted Live view', () => {
    fx.events = [goal, corner('home-corner', 'home', 18)];
    const mounted = render(view());
    const original = screen.getByTestId('timeline-event-home-corner');
    fx.events = [...fx.events, corner('added', 'away', 19)];
    mounted.rerender(view());
    expect(screen.getByTestId('timeline-event-home-corner')).toBe(original);
    expect(screen.getByTestId('timeline-event-added')).toHaveTextContent("19'");
    fx.events = [goal, corner('home-corner', 'home', 18), corner('added', 'home', 21)];
    mounted.rerender(view());
    expect(screen.getByTestId('timeline-team-added')).toHaveTextContent('A');
    expect(screen.getByTestId('timeline-minute-added')).toHaveTextContent("21'");
    fx.events = [goal, corner('home-corner', 'home', 18)];
    mounted.rerender(view());
    expect(screen.queryByTestId('timeline-event-added')).toBeNull();
    expect(screen.getByTestId('timeline-event-home-corner')).toBe(original);
  });
});
