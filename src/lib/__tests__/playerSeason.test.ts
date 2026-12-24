/** spec-fan-match-list-player-filter TEST-005 (Spec-AC-04, Spec-AC-05) — texts, counts and the playable second. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerEvent, PlayerMatch, PlayerSeason } from '../adapters/playerMatches';
import { nameInitials, playableSecond, playerEventLabel, playerMatchNote, playerSummary, pluralCs, seasonLabel } from '../playerSeason';

const event = (over: Partial<PlayerEvent> = {}): PlayerEvent => ({ type: 'goal', minute: 12, card: null, at: 1, ...over });
const match = (over: Partial<PlayerMatch> = {}): PlayerMatch => ({ matchId: 'm', date: 1, status: 'completed', hasTimeline: true, events: [], ...over });
const season = (matches: PlayerMatch[]): PlayerSeason => ({ id: 'p', name: 'Vzorový Jan', seasonStart: '2026-08-01', seasonEnd: '2027-07-31', matches });

afterEach(() => vi.unstubAllEnvs());

it.each([[0, 'zápasů'], [1, 'zápas'], [2, 'zápasy'], [4, 'zápasy'], [5, 'zápasů'], [12, 'zápasů'], [22, 'zápasů']])('%i %s', (n, word) =>
  expect(pluralCs(n, 'zápas', 'zápasy', 'zápasů')).toBe(`${n} ${word}`));

it.each([['2026-08-01', '2027-07-31', '2026/27'], ['2026-01-01', '2026-12-31', '2026'], [null, null, '']])('season %s..%s', (a, b, label) =>
  expect(seasonLabel(a, b)).toBe(label));

describe('summary', () => {
  it('counts played matches, goals and cards; a running or coming match is not played', () => {
    const s = playerSummary(season([
      match({ events: [event(), event(), event({ type: 'card', card: 'G' })] }),
      match({ status: 'in_progress', hasTimeline: false }),
      match({ status: 'scheduled', hasTimeline: false }),
    ]));
    expect(s).toEqual({ line: 'Sezona 2026/27: 1 zápas · 2 góly · 1 karta', note: null });
  });
  it('says for how many matches goals and cards are not known', () => {
    expect(playerSummary(season([match({ hasTimeline: false })])).note).toBe('Góly a karty chybí u 1 zápasu, kde není k dispozici průběh.');
    expect(playerSummary(season([match({ hasTimeline: false }), match({ hasTimeline: false })])).note).toContain('u 2 zápasů');
  });
});

it.each([
  [event(), 'Gól 12′'],
  [event({ type: 'card', card: 'yellow' }), 'Žlutá 12′'],
  [event({ type: 'card', card: 'G' }), 'Zelená 12′'],
  [event({ type: 'card', card: 'R' }), 'Červená 12′'],
  [event({ type: 'card', card: null }), 'Karta 12′'],
])('%o', (e, label) => expect(playerEventLabel(e)).toBe(label));

it.each([
  [match(), 'Odehráno, bez gólu a karty'],
  [match({ hasTimeline: false }), 'Odehráno, průběh zápasu není k dispozici'],
  [match({ status: 'in_progress' }), 'Zápas ještě neskončil'],
  [match({ status: 'scheduled' }), 'V sestavě'],
])('%o', (m, note) => expect(playerMatchNote(m)).toBe(note));

it('initials', () => expect(nameInitials('Šťastná Eva Marie')).toBe('ŠE'));

describe('playable second', () => {
  const broadcast = { broadcastId: 'v', startedAt: 1_000_000, playable: new Set([1_600_000, 1_005_000]) };
  it('opens the lead before the event, by the chapter rule', () => {
    expect(playableSecond(1_600_000, broadcast)).toBe(585);
    expect(playableSecond(1_005_000, broadcast)).toBe(5);
    vi.stubEnv('VITE_YOUTUBE_CHAPTER_LEAD_SECONDS', '30');
    expect(playableSecond(1_600_000, broadcast)).toBe(570);
  });
  it('null for a time outside the recording, without a time, a start or a broadcast', () => {
    expect(playableSecond(1_700_000, broadcast)).toBeNull();
    expect(playableSecond(null, broadcast)).toBeNull();
    expect(playableSecond(1_600_000, { ...broadcast, startedAt: null })).toBeNull();
    expect(playableSecond(1_600_000, undefined)).toBeNull();
  });
});
