/**
 * spec-fan-match-list-player-filter TEST-007 (Spec-AC-06) — "Přehrát" on goals and cards, the YouTube link at the same
 * second, the player's highlighted events, and an address that asks for an event. The real MatchTimeline renders.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { buildTenantTheme } from '@fh/ui';
import { resolveTenantTheme } from '@fh/config';
import { i18n } from '@fh/i18n';
import { convexFake, resetConvexFake, resetSupabaseFake } from './_fakes/convexRoster';

const rpcMock = vi.hoisted(() => vi.fn());
const timeline = vi.hoisted(() => ({ events: [] as unknown[] }));

vi.mock('convex/react', async () => ({ useQuery: (await import('./_fakes/convexRoster')).useQueryFake }));
vi.mock('convex/browser', async () => ({ ConvexHttpClient: (await import('./_fakes/convexRoster')).ConvexHttpClientFake }));
vi.mock('../../lib/supabase', async () => ({
  supabase: { from: (await import('./_fakes/convexRoster')).supabaseFake.from, rpc: rpcMock },
}));
vi.mock('@fh/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MatchScoreboard: () => null,
  MatchClock: () => null,
  LiveEventToast: () => null,
  useTimeline: () => ({ events: timeline.events, derivedState: { score: { home: 0, away: 0 }, activeSuspensions: [] }, loaded: true }),
  useLiveMatchClock: () => ({ time: 0, timelineElapsed: 0, phase: '1Q', running: false, colonVisible: true, loaded: true }),
  useTimelineEventBursts: () => ({ current: null }),
}));

import { MatchDetailView } from '../MatchDetailView';
import { TenantContext } from '../../routes/TenantContext';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const MATCH_ID = '22222222-2222-4222-8222-222222222222';
const PLAYER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const START = 1_000_000;
const GOAL = START + 600_000;
const CARD = START + 900_000;
const LATE = START + 99_000_000;
const EMBED = 'https://www.youtube.com/embed/ytRecording1';
const theme = buildTenantTheme(resolveTenantTheme('cz-field-hockey-union'), 'dark');

let stream: Record<string, unknown>[];
let starts: () => Promise<unknown>;
function view(props: { playerId?: string | null; initialEventAt?: number | null } = {}) {
  return (
    <MemoryRouter>
      <TenantContext.Provider value={{ tenantId: TENANT_ID, slug: 'csph', tenantName: 'ČSPH' }}>
        <ThemeProvider theme={theme}>
          <MatchDetailView matchId={MATCH_ID} starred={false} onToggleStar={vi.fn()} {...props} />
        </ThemeProvider>
      </TenantContext.Provider>
    </MemoryRouter>
  );
}
const src = () => screen.getByTestId('match-youtube-iframe').getAttribute('src');
const link = () => screen.getByTestId('match-youtube-open');
const highlighted = () => [...document.querySelectorAll('[data-highlighted]')].map((el) => el.getAttribute('data-testid'));

beforeEach(async () => {
  await i18n.changeLanguage('cs');
  resetConvexFake();
  resetSupabaseFake();
  convexFake.match = {
    _id: 'cx', supabaseId: MATCH_ID, homeTeamName: 'Slavia', awayTeamName: 'Hostivař', date: START, status: 'completed', location: 'Eden', leagueName: 'Extraliga',
  };
  timeline.events = [
    { _id: 'g', type: 'goal', side: 'home', minute: 12, playerName: '7 - Vzorový Jan', phase: '1Q', timestamp: GOAL },
    { _id: 'c', type: 'card', side: 'away', minute: 20, playerName: '9 - Jiný Petr', phase: '2Q', timestamp: CARD, event: { card: 'yellow' } },
    { _id: 'late', type: 'goal', side: 'home', minute: 50, playerName: '7 - Vzorový Jan', phase: '4Q', timestamp: LATE },
    { _id: 'i', type: 'injury', side: 'home', minute: 30, playerName: '8 - Kdo Si', phase: '3Q', timestamp: CARD },
    { _id: 'so', type: 'shootout_goal', side: 'home', minute: 60, playerName: '8 - Kdo Si', phase: 'SO', timestamp: GOAL + 1 },
    { _id: 'so2', type: 'goal', side: 'home', minute: 60, playerName: '8 - Kdo Si', phase: 'SO', timestamp: GOAL + 1 },
    { _id: 'old', type: 'goal', side: 'home', minute: 55, playerName: '8 - Kdo Si', phase: '4Q' },
  ];
  stream = [{ match_id: MATCH_ID, broadcast_id: 'ytRecording1', youtube_url: 'x', status: 'complete' }];
  starts = async () => ({ data: [{ match_id: MATCH_ID, broadcast_id: 'ytRecording1', started_at: START, recorded_event_times: [GOAL, GOAL + 1, CARD] }], error: null });
  rpcMock.mockReset().mockImplementation((name: string) => {
    if (name === 'public_match_youtube_streams') return Promise.resolve({ data: stream, error: null });
    if (name === 'public_match_broadcast_starts') return starts();
    if (name === 'public_player_matches') {
      return Promise.resolve({
        data: [{
          person_id: PLAYER, first_name: 'Jan', last_name: 'Vzorový', season_start: null, season_end: null, match_id: MATCH_ID, match_date: START, match_status: 'completed',
          has_timeline: true, events: [{ type: 'goal', minute: 12, card: null, at: GOAL }, { type: 'goal', minute: 50, card: null, at: LATE }],
        }],
        error: null,
      });
    }
    return Promise.resolve({ data: [], error: null });
  });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe('TEST-007 (Spec-AC-06)', () => {
  it('"Přehrát" is on each goal and card inside the recording, and on nothing else', async () => {
    render(view());
    await screen.findByTestId('timeline-play-g');
    expect([...document.querySelectorAll('[data-testid^="timeline-play-"]')].map((e) => e.getAttribute('data-testid'))).toEqual(['timeline-play-c', 'timeline-play-g']);
    expect(screen.getByTestId('timeline-play-c').getAttribute('aria-label')).toBe('Přehrát ve videu: Žlutá 20′');
    expect(src()).toBe(EMBED);
    expect(highlighted()).toEqual([]);
    expect(screen.queryByTestId('match-player-events')).toBeNull();
    expect(rpcMock.mock.calls.map((c) => c[0])).not.toContain('public_player_matches');
  });

  it('a press moves the video and the YouTube link to the event; the same press again starts again', async () => {
    render(view());
    fireEvent.click(await screen.findByTestId('timeline-play-g'));
    expect(src()).toBe(`${EMBED}?autoplay=1&start=585`);
    expect(link().getAttribute('href')).toBe('https://www.youtube.com/watch?v=ytRecording1&t=585s');
    expect(link().textContent).toBe('Otevřít na YouTube od tohoto místa');
    const first = screen.getByTestId('match-youtube-iframe');
    fireEvent.click(screen.getByTestId('timeline-play-g'));
    expect(screen.getByTestId('match-youtube-iframe')).not.toBe(first);
    fireEvent.click(screen.getByTestId('timeline-play-c'));
    expect(src()).toBe(`${EMBED}?autoplay=1&start=885`);
  });

  it('an event in the address: the video waits for the position, then is prepared without playing by itself', async () => {
    let settle!: (v: unknown) => void;
    starts = () => new Promise((r) => (settle = r));
    render(view({ playerId: PLAYER, initialEventAt: GOAL }));
    await screen.findByTestId('match-youtube-iframe');
    expect(src()).toBeNull();
    await act(async () => settle({ data: [{ match_id: MATCH_ID, broadcast_id: 'ytRecording1', started_at: START, recorded_event_times: [GOAL] }], error: null }));
    expect(src()).toBe(`${EMBED}?autoplay=0&start=585`);
  });

  it("highlights the player's rows and offers the playable ones as chips", async () => {
    render(view({ playerId: PLAYER, initialEventAt: GOAL }));
    const chips = await screen.findByTestId('match-player-events');
    await waitFor(() => expect(screen.getAllByTestId('player-event-play')).toHaveLength(1));
    expect(chips.textContent).toBe('Gól 12′Gól 50′');
    expect(chips.getAttribute('aria-label')).toBe('Události hráče Vzorový Jan');
    expect(screen.getByTestId('player-event-play').getAttribute('aria-pressed')).toBe('true');
    expect(highlighted()).toEqual(['timeline-event-late', 'timeline-event-g']);
  });

  it.each([
    ['a time that is no event of the match', START + 5],
    ['an event after the recording', LATE],
  ])('ignores %s', async (_label, at) => {
    render(view({ initialEventAt: at }));
    await screen.findByTestId('timeline-play-g');
    expect(src()).toBe(EMBED);
    expect(link().textContent).toBe('Otevřít na YouTube');
  });

  it.each([
    ['another broadcast answers', () => Promise.resolve({ data: [{ match_id: MATCH_ID, broadcast_id: 'ytReplaced99', started_at: START, recorded_event_times: [GOAL] }], error: null })],
    ['the read fails', () => Promise.resolve({ data: null, error: { message: 'down' } })],
    ['the broadcast still runs', () => Promise.resolve({ data: [{ match_id: MATCH_ID, broadcast_id: 'ytRecording1', started_at: START, recorded_event_times: null }], error: null })],
  ])('offers no position when %s, and keeps the video', async (_label, answer) => {
    starts = answer;
    render(view({ initialEventAt: GOAL }));
    await waitFor(() => expect(screen.queryByTestId('match-youtube-iframe')?.getAttribute('src')).toBe(EMBED));
    expect(document.querySelector('[data-testid^="timeline-play-"]')).toBeNull();
  });

  it('without a broadcast there is no video read', async () => {
    stream = [];
    render(view());
    await screen.findByTestId('timeline-event-g');
    expect(rpcMock.mock.calls.map((c) => c[0])).not.toContain('public_match_broadcast_starts');
  });
});
