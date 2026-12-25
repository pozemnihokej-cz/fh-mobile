/**
 * spec-fan-header-state TEST-001..003 — the match detail names the state of the match with the words of its list card,
 * and never one that is not known yet. The real page with the real view; only the presentation of the card and the
 * clock is replaced, so that what they are given can be read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { buildTenantTheme } from '@fh/ui';
import { resolveTenantTheme } from '@fh/config';
import { i18n } from '@fh/i18n';
import { MATCH_LIST_LABEL_TEXT } from '@fh/schema';
import { playEndOf, shootoutEndedAtOf } from '@convex/functions/_playEnd';
import { convexFake, resetConvexFake, resetSupabaseFake } from '../../components/__tests__/_fakes/convexRoster';

const rpcMock = vi.hoisted(() => vi.fn());
const timeline = vi.hoisted(() => ({ events: [] as Array<Record<string, unknown>>, loaded: true }));

vi.mock('convex/react', async () => ({ useQuery: (await import('../../components/__tests__/_fakes/convexRoster')).useQueryFake }));
vi.mock('convex/browser', async () => ({ ConvexHttpClient: (await import('../../components/__tests__/_fakes/convexRoster')).ConvexHttpClientFake }));
vi.mock('../../lib/supabase', async () => ({
  supabase: { from: (await import('../../components/__tests__/_fakes/convexRoster')).supabaseFake.from, rpc: rpcMock },
}));
vi.mock('../../lib/useFanPreferences', () => ({
  useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: () => undefined }),
}));
vi.mock('@fh/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MatchScoreboard: ({ live, score, clock }: { live?: boolean; score?: { home: number; away: number } | null; clock?: React.ReactNode }) => (
    <div data-testid="card" data-live={String(Boolean(live))} data-score={score ? `${score.home}:${score.away}` : ''}>{clock}</div>
  ),
  MatchTimeline: () => null,
  MatchClock: () => <i data-testid="clock" />,
  LiveEventToast: () => null,
  useTimeline: () => ({
    events: timeline.loaded ? timeline.events : [],
    derivedState: { score: { home: 2, away: 1 }, activeSuspensions: [] },
    loaded: timeline.loaded,
  }),
  useLiveMatchClock: () => ({ time: 0, timelineElapsed: 0, phase: '4Q', running: false, colonVisible: true, loaded: true }),
  useTimelineEventBursts: () => ({ current: null }),
}));

import { MatchCard, type MatchCardData } from '../../components/MatchCard';
import MatchDetailPage from '../MatchDetailPage';
import { TenantContext } from '../TenantContext';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const MATCH_ID = '22222222-2222-4222-8222-222222222222';
const MIN = 60_000;
const theme = buildTenantTheme(resolveTenantTheme('cz-field-hockey-union'), 'dark');

type Facts = { started: boolean; ended: boolean };
/** The current broadcast; null = the match has no video. */
let broadcast: Facts | null;
let streams: () => Promise<unknown>;
let states: () => Promise<unknown>;

const wrap = (child: JSX.Element) => (
  <TenantContext.Provider value={{ tenantId: TENANT_ID, slug: 'csph', tenantName: 'ČSPH' }}>
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[`/csph/matches/${MATCH_ID}`]}>{child}</MemoryRouter>
    </ThemeProvider>
  </TenantContext.Provider>
);
const page = () => wrap(<Routes><Route path="/:slug/matches/:matchId" element={<MatchDetailPage />} /></Routes>);
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });

/** Both places are set in capitals by CSS, as on the list card. */
const upper = (text: string | null | undefined) => text?.toLocaleUpperCase('cs') ?? null;
/** The state in the page header: what follows the competition, null when nothing does. */
const headerState = () => upper(screen.getByText(/^Extraliga/).textContent!.split(' · ')[1]);
const slotText = () => upper(card().textContent);
const headerScore = () => screen.queryByTestId('match-detail-header-score');
const card = () => screen.getByTestId('card');
const isRed = (el: HTMLElement) => {
  const probe = document.createElement('i');
  probe.style.color = theme.palette.error.main;
  document.body.append(probe);
  const red = getComputedStyle(probe).color;
  probe.remove();
  return getComputedStyle(el).color === red;
};

const WORDS = Object.values(MATCH_LIST_LABEL_TEXT);
/** The state on the list card of the same match, as `matches.list` delivers it. */
function listState(): string | null {
  const match = convexFake.match as { config: { partType: string } };
  const row = {
    ...match,
    playEnd: playEndOf(convexFake.liveState as never, match.config.partType, shootoutEndedAtOf(timeline.events)),
  } as unknown as MatchCardData;
  const { container, unmount } = render(
    wrap(<MatchCard match={row} streamFacts={broadcast ?? undefined} isStarred={false} onToggleStar={vi.fn()} onClick={vi.fn()} compact />),
  );
  const found = WORDS.filter((word) => container.textContent!.includes(word));
  unmount();
  expect(found.length).toBeLessThanOrEqual(1);
  return found[0] ?? null;
}

function setMatch(over: Record<string, unknown>) {
  convexFake.match = {
    _id: 'cx', supabaseId: MATCH_ID, homeTeamName: 'Slavia', awayTeamName: 'Hostivař', date: Date.now() - 80 * MIN,
    location: 'Eden', leagueName: 'Extraliga', config: { partType: 'Q' }, homeScore: 2, awayScore: 1, hasPlayRecord: true, ...over,
  };
}
const started = (minutesAgo: number, status = 'in_progress') => ({ status, startedAt: Date.now() - minutesAgo * MIN });
/** The final quarter, running since `sinceMin` minutes with a 15 minute period. */
const finalQuarter = (sinceMin: number) => ({ phase: '4Q', time: 900, running: true, started: new Date(Date.now() - sinceMin * MIN).toISOString() });
const ON_AIR = { started: true, ended: false };

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await i18n.changeLanguage('cs');
  resetConvexFake();
  resetSupabaseFake();
  timeline.events = [];
  timeline.loaded = true;
  broadcast = null;
  streams = async () => ({ data: broadcast ? [{ match_id: MATCH_ID, broadcast_id: 'ytRecording1', youtube_url: 'x', status: 'ready' }] : [], error: null });
  states = async () => ({ data: broadcast ? [{ match_id: MATCH_ID, ...broadcast }] : [], error: null });
  rpcMock.mockReset().mockImplementation((name: string) => {
    if (name === 'public_match_youtube_streams') return streams();
    if (name === 'public_match_youtube_stream_states') return states();
    return Promise.resolve({ data: [], error: null });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TEST-001 (Spec-AC-01, Spec-AC-02): the detail says what the list card says', () => {
  const so = { phase: 'SO', time: 0, running: false };
  const winner = [{ _id: 'w', type: 'shootout_goal', phase: 'SO', side: 'home', createdAt: Date.now() - MIN }];
  type Row = {
    match: Record<string, unknown>;
    live: unknown;
    facts?: Facts;
    events?: Array<Record<string, unknown>>;
    /** The word in the header; the list card's own word unless `header` says otherwise. */
    says: string | null;
    header?: string;
    red: boolean;
    /** What the card shows in the clock's place. */
    slot: string;
  };
  it.each<[string, Row]>([
    ['in play, no video', { match: started(70), live: finalQuarter(5), says: 'Hraje se', red: true, slot: 'clock' }],
    ['in play, on air', { match: started(70), live: finalQuarter(5), facts: ON_AIR, says: 'Živě', red: true, slot: 'clock' }],
    ['in play, broadcast ended', { match: started(70), live: finalQuarter(5), facts: { started: true, ended: true }, says: 'Hraje se', red: true, slot: 'clock' }],
    ['kickoff recorded, flag still scheduled', { match: started(70, 'scheduled'), live: finalQuarter(5), facts: ON_AIR, says: 'Živě', red: true, slot: 'clock' }],
    ['play over, no video', { match: started(80), live: finalQuarter(40), says: 'Čeká na uzavření', red: false, slot: 'clock' }],
    ['play over, broadcast without an end', { match: started(80), live: finalQuarter(40), facts: ON_AIR, says: 'Čeká na uzavření', red: false, slot: 'clock' }],
    ['play over for 75 minutes', { match: started(150), live: finalQuarter(91), says: 'Ukončeno', red: false, slot: 'clock' }],
    ['two halves, over after the second', { match: { ...started(80), config: { partType: 'H' } }, live: { ...finalQuarter(40), phase: '2H' }, says: 'Čeká na uzavření', red: false, slot: 'clock' }],
    ['shoot-out in play', { match: started(90), live: so, says: 'Hraje se', red: true, slot: 'clock' }],
    ['shoot-out decided', { match: started(90), live: so, events: winner, says: 'Čeká na uzavření', red: false, slot: 'clock' }],
    ['play over, kickoff over three hours ago', { match: started(200), live: finalQuarter(40), says: 'Čeká na uzavření', red: false, slot: 'Čeká na uzavření' }],
    ['report never closed', { match: started(600), live: finalQuarter(500), says: 'Ukončeno', red: false, slot: 'Ukončeno' }],
    ['still in play after three hours', { match: started(200), live: finalQuarter(5), says: 'Hraje se', red: true, slot: 'Hraje se' }],
    ['closed', { match: started(120, 'completed'), live: null, says: 'Ukončeno', header: 'KONEC ZÁPASU', red: false, slot: 'KONEC ZÁPASU' }],
    ['scheduled', { match: { status: 'scheduled', startedAt: null, date: Date.now() + 60 * MIN }, live: null, says: null, red: false, slot: 'NAPLÁNOVÁNO' }],
  ])('%s', async (_name, row) => {
    setMatch(row.match);
    convexFake.liveState = row.live;
    timeline.events = row.events ?? [];
    broadcast = row.facts ?? null;
    expect(listState()).toBe(row.says);
    render(page());
    await settle();
    expect(headerState()).toBe(row.header ?? upper(row.says));
    expect(card().getAttribute('data-live')).toBe(String(row.red));
    if (headerScore()) expect(isRed(headerScore()!)).toBe(row.red);
    if (row.slot === 'clock') expect(screen.getByTestId('clock')).toBeTruthy();
    else expect(slotText()).toBe(upper(row.slot));
    // Spec-AC-02: the score itself does not depend on the state.
    expect(headerScore()?.textContent ?? null).toBe(row.says === null ? null : '2 : 1');
    expect(card().getAttribute('data-score')).toBe(row.says === null ? '' : '2:1');
  });
});

describe('TEST-002 (Spec-AC-03): no state is named before it is known', () => {
  const nothingNamed = () => {
    expect(headerState()).toBeNull();
    expect(card().getAttribute('data-live')).toBe('false');
    expect(isRed(headerScore()!)).toBe(false);
  };

  it.each(['live state', 'timeline'])('a started match waits for the %s', async (late) => {
    // Kicked off over three hours ago, so that the place of the clock is empty as well.
    setMatch(started(200));
    convexFake.liveState = late === 'live state' ? undefined : finalQuarter(40);
    timeline.loaded = late !== 'timeline';
    const { rerender } = render(page());
    await settle();
    nothingNamed();
    expect(slotText()).toBe('');
    convexFake.liveState = finalQuarter(40);
    timeline.loaded = true;
    rerender(page());
    expect(headerState()).toBe('ČEKÁ NA UZAVŘENÍ');
    expect(slotText()).toBe('ČEKÁ NA UZAVŘENÍ');
  });

  it.each(['video', 'facts'])('a match in play waits for the %s, so it does not turn from "Hraje se" to "Živě"', async (late) => {
    setMatch(started(70));
    convexFake.liveState = finalQuarter(5);
    broadcast = ON_AIR;
    let arrive!: () => void;
    const gate = new Promise<void>((r) => (arrive = r));
    const answer = late === 'video' ? streams : states;
    const held = () => gate.then(answer);
    if (late === 'video') streams = held; else states = held;
    render(page());
    await settle();
    nothingNamed();
    await act(async () => { arrive(); await vi.advanceTimersByTimeAsync(20); });
    expect(headerState()).toBe('ŽIVĚ');
  });

  it('a broadcast that cannot be read does not hold the state back for good', async () => {
    setMatch(started(70));
    convexFake.liveState = finalQuarter(5);
    broadcast = ON_AIR;
    states = () => new Promise(() => undefined);
    render(page());
    await settle();
    nothingNamed();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(headerState()).toBe('HRAJE SE');
  });

  it('the wait for the broadcast starts when the match is known to be in play, however late', async () => {
    setMatch(started(70));
    broadcast = ON_AIR;
    let arrive!: () => void;
    const gate = new Promise<void>((r) => (arrive = r));
    const answer = states;
    states = () => gate.then(answer);
    convexFake.liveState = undefined;
    const { rerender } = render(page());
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    convexFake.liveState = finalQuarter(5);
    rerender(page());
    await settle();
    nothingNamed();
    await act(async () => { arrive(); await vi.advanceTimersByTimeAsync(20); });
    expect(headerState()).toBe('ŽIVĚ');
  });

  it('the end of play does not wait for the broadcast; a closed match waits for nothing', async () => {
    setMatch(started(80));
    convexFake.liveState = finalQuarter(40);
    streams = () => new Promise(() => undefined);
    render(page());
    expect(headerState()).toBe('ČEKÁ NA UZAVŘENÍ');
    cleanup();
    setMatch(started(120, 'completed'));
    convexFake.liveState = undefined;
    timeline.loaded = false;
    render(page());
    expect(headerState()).toBe('KONEC ZÁPASU');
    expect(slotText()).toBe('KONEC ZÁPASU');
  });
});

describe('TEST-003 (Spec-AC-04): the state follows the match while the page is open', () => {
  it('kickoff, end of play and deadline by time alone, then closed', async () => {
    setMatch({ status: 'scheduled', startedAt: null });
    const { rerender } = render(page());
    await settle();
    expect(headerState()).toBeNull();
    // The clock ran out 14 minutes ago and nobody stopped it; the grace is 15 minutes.
    setMatch(started(75));
    convexFake.liveState = finalQuarter(29);
    rerender(page());
    expect(headerState()).toBe('HRAJE SE');
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(headerState()).toBe('ČEKÁ NA UZAVŘENÍ');
    expect(card().getAttribute('data-live')).toBe('false');
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * MIN); });
    expect(headerState()).toBe('UKONČENO');
    setMatch(started(140, 'completed'));
    rerender(page());
    expect(headerState()).toBe('KONEC ZÁPASU');
  });
});
