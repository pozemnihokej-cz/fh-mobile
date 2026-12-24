/**
 * spec-fan-detail-video-label TEST-001..003 — the chip beside "Video přenos" follows the match list's stream rule.
 * `youtube_streams.status` is `ready` in every case, as on production.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { buildTenantTheme } from '@fh/ui';
import { resolveTenantTheme } from '@fh/config';
import { i18n } from '@fh/i18n';
import { playEndOf, shootoutEndedAtOf } from '@convex/functions/_playEnd';
import { convexFake, resetConvexFake, resetSupabaseFake } from './_fakes/convexRoster';

const rpcMock = vi.hoisted(() => vi.fn());
const timeline = vi.hoisted(() => ({ events: [] as Array<Record<string, unknown>>, loaded: true }));

vi.mock('convex/react', async () => ({ useQuery: (await import('./_fakes/convexRoster')).useQueryFake }));
vi.mock('convex/browser', async () => ({ ConvexHttpClient: (await import('./_fakes/convexRoster')).ConvexHttpClientFake }));
vi.mock('../../lib/supabase', async () => ({
  supabase: { from: (await import('./_fakes/convexRoster')).supabaseFake.from, rpc: rpcMock },
}));
vi.mock('@fh/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MatchScoreboard: () => null,
  MatchTimeline: () => null,
  MatchClock: () => null,
  LiveEventToast: () => null,
  useTimeline: () => ({
    events: timeline.loaded ? timeline.events : [],
    derivedState: { score: { home: 0, away: 0 }, activeSuspensions: [] },
    loaded: timeline.loaded,
  }),
  useLiveMatchClock: () => ({ time: 0, timelineElapsed: 0, phase: '4Q', running: false, colonVisible: true, loaded: true }),
  useTimelineEventBursts: () => ({ current: null }),
}));

import { MatchCard, type MatchCardData } from '../MatchCard';
import { MatchDetailView } from '../MatchDetailView';
import { TenantContext } from '../../routes/TenantContext';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const MATCH_ID = '22222222-2222-4222-8222-222222222222';
const STATES_RPC = 'public_match_youtube_stream_states';
const MIN = 60_000;
const theme = buildTenantTheme(resolveTenantTheme('cz-field-hockey-union'), 'dark');

type Facts = { started: boolean; ended: boolean };
let hasVideo: boolean;
let states: () => Promise<unknown>;
const answer = (facts: Facts) => async () => ({ data: [{ match_id: MATCH_ID, ...facts }], error: null });
const statesReads = () => rpcMock.mock.calls.filter(([name]) => name === STATES_RPC).length;

const wrap = (child: JSX.Element) => (
  <MemoryRouter>
    <TenantContext.Provider value={{ tenantId: TENANT_ID, slug: 'csph', tenantName: 'ČSPH' }}>
      <ThemeProvider theme={theme}>{child}</ThemeProvider>
    </TenantContext.Provider>
  </MemoryRouter>
);
const view = () => wrap(<MatchDetailView matchId={MATCH_ID} starred={false} onToggleStar={vi.fn()} />);
const chip = () => screen.queryByTestId('match-youtube-status');
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });

const SCHEDULED = { status: 'scheduled', startedAt: null };
const PLAYING = { status: 'in_progress', startedAt: Date.now() - 30 * MIN };
const COMPLETED = { status: 'completed', startedAt: Date.now() - 120 * MIN };
function setMatch(over: Record<string, unknown>) {
  convexFake.match = {
    _id: 'cx', supabaseId: MATCH_ID, homeTeamName: 'Slavia', awayTeamName: 'Hostivař', date: Date.now() - 30 * MIN,
    location: 'Eden', leagueName: 'Extraliga', config: { partType: 'Q' }, ...over,
  };
}
/** The final quarter, running since `sinceMin` minutes with a 15 minute period. */
const finalQuarter = (sinceMin: number) => ({ phase: '4Q', time: 900, running: true, started: new Date(Date.now() - sinceMin * MIN).toISOString() });

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await i18n.changeLanguage('cs');
  resetConvexFake();
  resetSupabaseFake();
  timeline.events = [];
  timeline.loaded = true;
  hasVideo = true;
  rpcMock.mockReset().mockImplementation((name: string) => {
    if (name === 'public_match_youtube_streams') {
      return Promise.resolve({ data: hasVideo ? [{ match_id: MATCH_ID, broadcast_id: 'ytRecording1', youtube_url: 'x', status: 'ready' }] : [], error: null });
    }
    if (name === STATES_RPC) return states();
    return Promise.resolve({ data: [], error: null });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TEST-001 (Spec-AC-01): the chip says what the list badge says', () => {
  const BADGE: Record<string, string> = {
    'ZÁZNAM': 'Záznam přenosu na YouTube',
    'ŽIVĚ': 'Živý přenos na YouTube',
    'NAPLÁNOVÁNO': 'Přenos na YouTube naplánován',
  };
  const so = { phase: 'SO', time: 0, running: false };
  const winner = [{ _id: 'w', type: 'shootout_goal', phase: 'SO', side: 'home', createdAt: Date.now() - MIN }];
  it.each<[string, Record<string, unknown>, Facts, unknown, Array<Record<string, unknown>>, string | null]>([
    ['completed, broadcast ended', COMPLETED, { started: true, ended: true }, null, [], 'ZÁZNAM'],
    ['completed, no recorded end', COMPLETED, { started: true, ended: false }, null, [], 'ZÁZNAM'],
    ['completed, broadcast never started', COMPLETED, { started: false, ended: false }, null, [], null],
    ['in play, on air', PLAYING, { started: true, ended: false }, finalQuarter(5), [], 'ŽIVĚ'],
    ['kickoff recorded, status flag still scheduled', { ...PLAYING, status: 'scheduled' }, { started: true, ended: false }, finalQuarter(5), [], 'ŽIVĚ'],
    ['in play, broadcast already ended', PLAYING, { started: true, ended: true }, finalQuarter(5), [], 'ZÁZNAM'],
    ['in play, broadcast not started', PLAYING, { started: false, ended: false }, finalQuarter(5), [], 'NAPLÁNOVÁNO'],
    ['awaiting closure, no recorded end', PLAYING, { started: true, ended: false }, finalQuarter(40), [], 'ZÁZNAM'],
    ['two halves: over after the second', { ...PLAYING, config: { partType: 'H' } }, { started: true, ended: false }, { ...finalQuarter(40), phase: '2H' }, [], 'ZÁZNAM'],
    ['shoot-out in play', PLAYING, { started: true, ended: false }, so, [], 'ŽIVĚ'],
    ['shoot-out decided', PLAYING, { started: true, ended: false }, so, winner, 'ZÁZNAM'],
    ['scheduled', SCHEDULED, { started: false, ended: false }, null, [], 'NAPLÁNOVÁNO'],
    ['scheduled, on air before kickoff', SCHEDULED, { started: true, ended: false }, null, [], 'ŽIVĚ'],
  ])('%s', async (_name, match, facts, liveState, events, expected) => {
    setMatch(match);
    convexFake.liveState = liveState;
    timeline.events = events;
    states = answer(facts);
    render(view());
    await screen.findByTestId('match-youtube-iframe');
    await settle();
    expect(chip()?.textContent ?? null).toBe(expected);
    expect(screen.getByTestId('match-youtube-iframe').getAttribute('src')).toBe('https://www.youtube.com/embed/ytRecording1');
    if (expected) {
      const red = getComputedStyle(chip()!).color === getComputedStyle(render(<i style={{ color: theme.palette.error.light }} />).container.firstElementChild!).color;
      expect(red).toBe(expected === 'ŽIVĚ');
    }
    cleanup();

    // The same match as `matches.list` delivers it, on the list card.
    const partType = (convexFake.match as { config: { partType: string } }).config.partType;
    const row = { ...(convexFake.match as object), playEnd: playEndOf(liveState as never, partType, shootoutEndedAtOf(events)) } as MatchCardData;
    render(wrap(<MatchCard match={row} streamFacts={facts} isStarred={false} onToggleStar={vi.fn()} onClick={vi.fn()} compact />));
    for (const [text, label] of Object.entries(BADGE)) {
      expect(screen.queryAllByLabelText(label)).toHaveLength(text === expected ? 1 : 0);
    }
  });

  it('English uses the existing texts', async () => {
    await i18n.changeLanguage('en');
    setMatch(COMPLETED);
    states = answer({ started: true, ended: true });
    render(view());
    await waitFor(() => expect(chip()?.textContent).toBe('REPLAY'));
  });
});

describe('TEST-002 (Spec-AC-02): nothing is claimed before it is known', () => {
  it('no chip while the facts are read, then the right one', async () => {
    let arrive!: (v: unknown) => void;
    states = () => new Promise((r) => (arrive = r));
    setMatch(COMPLETED);
    render(view());
    await screen.findByTestId('match-youtube-iframe');
    await settle();
    expect(chip()).toBeNull();
    await act(async () => arrive(await answer({ started: true, ended: true })()));
    expect(chip()?.textContent).toBe('ZÁZNAM');
  });

  it('no chip when the facts cannot be read; the video stays', async () => {
    states = async () => ({ data: null, error: { message: 'down' } });
    setMatch(COMPLETED);
    const answered = rpcMock.getMockImplementation()!;
    let videoReads = 0;
    // The first read of the streams draws the video; the fallback read of the facts fails as well.
    rpcMock.mockImplementation((name: string) =>
      name === 'public_match_youtube_streams' && ++videoReads > 1 ? Promise.resolve({ data: null, error: { message: 'down' } }) : answered(name));
    render(view());
    await screen.findByTestId('match-youtube-iframe');
    await settle();
    expect(videoReads).toBe(2);
    expect(chip()).toBeNull();
  });

  it.each(['live state', 'timeline'])('no chip for a match in play until the %s has arrived', async (late) => {
    // Play ended 25 minutes ago: without the late part the match would read as still in play.
    setMatch(PLAYING);
    convexFake.liveState = late === 'live state' ? undefined : finalQuarter(40);
    timeline.loaded = late !== 'timeline';
    states = answer({ started: true, ended: false });
    const { rerender } = render(view());
    await screen.findByTestId('match-youtube-iframe');
    await settle();
    expect(statesReads()).toBeGreaterThan(0);
    expect(chip()).toBeNull();
    convexFake.liveState = finalQuarter(40);
    timeline.loaded = true;
    rerender(view());
    expect(chip()?.textContent).toBe('ZÁZNAM');
  });

  it('a completed match does not wait for the live state', async () => {
    setMatch(COMPLETED);
    convexFake.liveState = undefined;
    timeline.loaded = false;
    states = answer({ started: true, ended: true });
    render(view());
    await waitFor(() => expect(chip()?.textContent).toBe('ZÁZNAM'));
  });
});

describe('TEST-003 (Spec-AC-03): the chip follows the match while the page is open', () => {
  it('planned, then kickoff on air, then completed', async () => {
    setMatch(SCHEDULED);
    states = answer({ started: false, ended: false });
    const { rerender } = render(view());
    await waitFor(() => expect(chip()?.textContent).toBe('NAPLÁNOVÁNO'));

    setMatch(PLAYING);
    convexFake.liveState = finalQuarter(1);
    states = answer({ started: true, ended: false });
    rerender(view());
    await waitFor(() => expect(chip()?.textContent).toBe('ŽIVĚ'));

    setMatch({ ...COMPLETED, startedAt: PLAYING.startedAt });
    rerender(view());
    expect(chip()?.textContent).toBe('ZÁZNAM');
  });

  it('a broadcast that starts during play is noticed within a minute', async () => {
    setMatch(PLAYING);
    convexFake.liveState = finalQuarter(1);
    states = answer({ started: false, ended: false });
    render(view());
    await waitFor(() => expect(chip()?.textContent).toBe('NAPLÁNOVÁNO'));
    states = answer({ started: true, ended: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(chip()?.textContent).toBe('ŽIVĚ');
  });

  it('the end of play passes by time alone', async () => {
    // The clock ran out 14.5 minutes ago and nobody stopped it; the grace is 15 minutes.
    setMatch(PLAYING);
    convexFake.liveState = finalQuarter(29.5);
    states = answer({ started: true, ended: false });
    render(view());
    await waitFor(() => expect(chip()?.textContent).toBe('ŽIVĚ'));
    const reads = statesReads();
    await act(async () => { await vi.advanceTimersByTimeAsync(25_000); });
    expect(chip()?.textContent).toBe('ŽIVĚ');
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(chip()?.textContent).toBe('ZÁZNAM');
    expect(statesReads()).toBe(reads); // before the minute re-read: by time alone
  });

  it('a match without a video asks for no stream facts', async () => {
    hasVideo = false;
    setMatch(COMPLETED);
    states = answer({ started: true, ended: true });
    render(view());
    await settle();
    expect(rpcMock.mock.calls.map(([name]) => name)).toContain('public_match_youtube_streams');
    expect(statesReads()).toBe(0);
    expect(chip()).toBeNull();
  });
});
