/**
 * PRD-072 / spec-fan-match-list-venue-league-and-maps — the deep-link contract of the fan match list and the
 * Google Maps destination of a venue.
 *
 * spec-fan-match-list-share-link (CHANGE-408) — the same contract extended to the whole view: several competitions
 * and teams, and the visible date window (`from` / `to`), written back by the page on every change.
 */
import { describe, it, expect } from 'vitest';
import {
  buildMatchListHref,
  readMatchListView,
  resolveMatchListView,
  serializeMatchListView,
  withMatchListView,
  matchListOwnedKey,
  daysBackFromDay,
  formatLocalDay,
  googleMapsDirectionsHref,
} from '../matchListDeepLink';

const DAY = 86_400_000;
function localDay(offsetDays: number): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.getTime();
}
const TODAY = localDay(0);
const iso = (offsetDays: number) => formatLocalDay(localDay(offsetDays));
const read = (qs: string) => readMatchListView(new URLSearchParams(qs), TODAY);

describe('buildMatchListHref (PRD-072, unchanged)', () => {
  it('links a venue by its stable id', () => {
    expect(buildMatchListHref('e2e-test', { venueId: 'v-1', venueName: 'Hřiště Eden' })).toBe(
      '/e2e-test/matches?venue=v-1',
    );
  });

  it('links a competition by its stable id', () => {
    expect(buildMatchListHref('e2e-test', { leagueId: 'l-9', leagueName: 'Extraliga' })).toBe(
      '/e2e-test/matches?league=l-9',
    );
  });

  it('falls back to the URL-encoded display name when there is no id', () => {
    expect(buildMatchListHref('e2e-test', { venueName: 'Hřiště & Eden / B' })).toBe(
      '/e2e-test/matches?venueName=H%C5%99i%C5%A1t%C4%9B+%26+Eden+%2F+B',
    );
    expect(buildMatchListHref('e2e-test', { leagueName: '  Starší žáci ' })).toBe(
      '/e2e-test/matches?leagueName=Star%C5%A1%C3%AD+%C5%BE%C3%A1ci',
    );
  });

  it('encodes the tenant slug and returns null when nothing identifies a filter', () => {
    expect(buildMatchListHref('a b', { venueId: 'x' })).toBe('/a%20b/matches?venue=x');
    expect(buildMatchListHref('e2e-test', { venueName: '   ' })).toBeNull();
    expect(buildMatchListHref('e2e-test', {})).toBeNull();
    expect(buildMatchListHref(null, { venueId: 'x' })).toBeNull();
  });
});

describe('TEST-001 readMatchListView', () => {
  it('reads the PRD-072 parameters and ignores everything else', () => {
    expect(read('venue=v-1&foo=bar')).toEqual({ venueId: 'v-1', leagues: [], teams: [] });
    expect(read('leagueName=Extraliga')).toEqual({ leagues: [{ name: 'Extraliga' }], teams: [] });
    expect(read('league=l-9')).toEqual({ leagues: [{ id: 'l-9' }], teams: [] });
    expect(read('venueName=Hřiště%20Eden')).toEqual({ venueName: 'Hřiště Eden', leagues: [], teams: [] });
    expect(read('foo=bar')).toBeNull();
    expect(read('venue=')).toBeNull();
    expect(read('')).toBeNull();
  });

  it('keeps repeated competitions and teams in URL order, ids and names mixed, without duplicates', () => {
    expect(read('league=l-1&leagueName=B&league=l-2&league=l-1&team=t-1&teamName=X&teamName=X')).toEqual({
      leagues: [{ id: 'l-1' }, { name: 'B' }, { id: 'l-2' }],
      teams: [{ id: 't-1' }, { name: 'X' }],
    });
  });

  it('uses the first venue when the parameter is repeated', () => {
    expect(read('venue=v-1&venue=v-2')).toEqual({ venueId: 'v-1', leagues: [], teams: [] });
  });

  it('accepts from before today and to on or after today, within 3650 days', () => {
    expect(read(`from=${iso(-1)}`)).toEqual({ leagues: [], teams: [], from: iso(-1) });
    expect(read(`from=${iso(-3650)}`)).toEqual({ leagues: [], teams: [], from: iso(-3650) });
    expect(read(`to=${iso(0)}`)).toEqual({ leagues: [], teams: [], to: iso(0) });
    expect(read(`to=${iso(3650)}`)).toEqual({ leagues: [], teams: [], to: iso(3650) });
  });

  it('ignores dates on the wrong side of today, too far away, or not a calendar date (no throw)', () => {
    const ignored = { leagues: [], teams: [] };
    expect(read(`from=${iso(0)}`)).toEqual(ignored);
    expect(read(`from=${iso(5)}`)).toEqual(ignored);
    expect(read(`from=${iso(-3651)}`)).toEqual(ignored);
    expect(read(`to=${iso(-1)}`)).toEqual(ignored);
    expect(read(`to=${iso(3651)}`)).toEqual(ignored);
    for (const bad of ['2026-02-30', '2026-1-5', 'abc', '2026-13-01', '0000-00-00', '%E0%A4%A', '2026-12-01T00:00']) {
      expect(() => read(`from=${bad}&to=${bad}`)).not.toThrow();
      expect(read(`from=${bad}&to=${bad}`)).toEqual(ignored);
    }
    // An empty value is no parameter at all.
    expect(read('from=&to=')).toBeNull();
  });
});

const ROWS = [
  { venueId: 'v-1', location: ' Hřiště Eden ', leagueId: 'l-9', leagueName: 'Extraliga', homeTeamId: 't-sl', homeTeamName: 'Slavia Praha', homeTeamShortName: 'Slavia', awayTeamId: 't-ko', awayTeamName: 'Kolín' },
  { venueId: 'v-2', location: 'Kbely', leagueId: 'l-3', leagueName: 'Dorostenci', homeTeamId: null, homeTeamName: 'Bez id', awayTeamId: 't-sl', awayTeamName: 'Slavia Praha', awayTeamShortName: 'Slavia' },
  { venueId: null, location: 'Bez id', leagueId: null, leagueName: 'Žáci', homeTeamName: 'Rakovník', awayTeamName: 'Hostivař' },
];

describe('TEST-008 resolveMatchListView keeps the PRD-072 rules', () => {
  const none = { venue: 'all', leagues: [], teams: [] };
  it('maps a venue id to the option name the list filters by, and resets the other filters', () => {
    expect(resolveMatchListView(read('venue=v-1')!, ROWS)).toEqual({ ...none, venue: 'Hřiště Eden' });
  });

  it('maps a league id to its name', () => {
    expect(resolveMatchListView(read('league=l-3')!, ROWS)).toEqual({ ...none, leagues: ['Dorostenci'] });
  });

  it('accepts a name only when it is one of the options', () => {
    expect(resolveMatchListView(read('venueName=Bez%20id')!, ROWS)).toEqual({ ...none, venue: 'Bez id' });
    expect(resolveMatchListView(read('venueName=Neexistuje')!, ROWS)).toEqual(none);
  });

  it('falls back to all for an unknown id (another tenant, or no match in the loaded window)', () => {
    expect(resolveMatchListView(read('venue=v-404&league=l-404&team=t-404')!, ROWS)).toEqual(none);
  });

  it('prefers the venue display field when a row carries one', () => {
    expect(resolveMatchListView(read('venue=v-7')!, [{ venueId: 'v-7', venue: 'Stadion', location: 'Jiné' }])).toEqual({
      ...none,
      venue: 'Stadion',
    });
  });
});

describe('TEST-003 resolveMatchListView over several values', () => {
  it('resolves team ids to the side label the cards show, names only when offered, unknown dropped', () => {
    expect(
      resolveMatchListView(read('team=t-sl&teamName=Rakovník&teamName=Nikdo&team=t-ko&team=t-404')!, ROWS),
    ).toEqual({ venue: 'all', leagues: [], teams: ['Slavia', 'Rakovník', 'Kolín'] });
  });

  it('resolves a competition id and a name together, in URL order, without duplicates', () => {
    expect(resolveMatchListView(read('leagueName=Žáci&league=l-9&leagueName=Extraliga')!, ROWS)).toEqual({
      venue: 'all',
      leagues: ['Žáci', 'Extraliga'],
      teams: [],
    });
  });
});

describe('TEST-002 serializeMatchListView', () => {
  const base = { venue: 'all', leagues: [] as string[], teams: [] as string[], earliestPastDay: null as number | null, daysForward: 7 };
  const ser = (over: Partial<typeof base>) => serializeMatchListView({ ...base, ...over }, ROWS, TODAY).toString();

  it('writes nothing for the default view', () => {
    expect(ser({})).toBe('');
  });

  it('writes venue and competition ids where a loaded row carries one, names otherwise, teams by label, in a fixed order', () => {
    expect(
      ser({ venue: 'Bez id', leagues: ['Žáci', 'Extraliga'], teams: ['Rakovník', 'Slavia', 'Bez id'], earliestPastDay: localDay(-3), daysForward: 14 }),
    ).toBe(
      new URLSearchParams([
        ['venueName', 'Bez id'],
        ['leagueName', 'Žáci'],
        ['league', 'l-9'],
        ['teamName', 'Rakovník'],
        ['teamName', 'Slavia'],
        ['teamName', 'Bez id'],
        ['from', iso(-3)],
        ['to', iso(14)],
      ]).toString(),
    );
    expect(ser({ venue: 'Hřiště Eden' })).toBe('venue=v-1');
  });

  it('writes to only when the future window differs from one week, and from only with a revealed past day', () => {
    expect(ser({ daysForward: 7, earliestPastDay: null })).toBe('');
    expect(ser({ daysForward: 21 })).toBe(`to=${iso(21)}`);
    expect(ser({ earliestPastDay: localDay(-40) })).toBe(`from=${iso(-40)}`);
  });

  it('withMatchListView replaces only the owned parameters and keeps the others', () => {
    const current = new URLSearchParams('x=1&venue=old&team=t-old&from=2020-01-01&y=2');
    const next = withMatchListView(current, new URLSearchParams('league=l-9'));
    expect(next.toString()).toBe('x=1&y=2&league=l-9');
    expect(withMatchListView(current, new URLSearchParams()).toString()).toBe('x=1&y=2');
    expect(matchListOwnedKey(current)).toBe('venue=old&team=t-old&from=2020-01-01');
  });
});

describe('TEST-003 round trip and the past window', () => {
  it('serialise -> read -> resolve returns the same filters', () => {
    const views = [
      { venue: 'all', leagues: [], teams: [] },
      { venue: 'Hřiště Eden', leagues: [], teams: [] },
      { venue: 'Bez id', leagues: [], teams: [] },
      { venue: 'all', leagues: ['Extraliga', 'Žáci'], teams: [] },
      { venue: 'Kbely', leagues: ['Dorostenci'], teams: ['Slavia', 'Hostivař'] },
    ];
    for (const v of views) {
      const qs = serializeMatchListView({ ...v, earliestPastDay: null, daysForward: 7 }, ROWS, TODAY);
      const link = readMatchListView(qs, TODAY) ?? { leagues: [], teams: [] };
      expect(resolveMatchListView(link, ROWS)).toEqual(v);
    }
  });

  it('a team label that maps to an id another label also uses is written by name (derby, CQ-1)', () => {
    // T-B has no short name: "SK Slavia Praha" (club) in most matches, its team name in a same-club derby.
    const rows = [
      { homeTeamId: 'T-B', homeTeamName: 'SK Slavia Praha B', homeClubName: 'SK Slavia Praha', awayTeamId: 'T-K', awayTeamName: 'Kolín' },
      { homeTeamId: 'T-A', homeTeamName: 'SK Slavia Praha A', homeClubName: 'SK Slavia Praha', awayTeamId: 'T-B', awayTeamName: 'SK Slavia Praha B', awayClubName: 'SK Slavia Praha' },
    ];
    const view = { venue: 'all', leagues: [], teams: ['SK Slavia Praha B'] };
    const qs = serializeMatchListView({ ...view, earliestPastDay: null, daysForward: 7 }, rows, TODAY);
    expect(qs.toString()).toBe('teamName=SK+Slavia+Praha+B');
    expect(resolveMatchListView(readMatchListView(qs, TODAY)!, rows)).toEqual(view);
    expect(serializeMatchListView({ venue: 'all', leagues: [], teams: ['SK Slavia Praha'], earliestPastDay: null, daysForward: 7 }, rows, TODAY).toString()).toBe('teamName=SK+Slavia+Praha');
  });

  it('a team is written by its label, so a different loaded window restores the same label (CQ-2)', () => {
    // T-B shows its team name in a same-club derby and the club name elsewhere; rows arrive oldest first.
    const derby = { homeTeamId: 'T-A', homeTeamName: 'SK Slavia Praha A', homeClubName: 'SK Slavia Praha', awayTeamId: 'T-B', awayTeamName: 'SK Slavia Praha B', awayClubName: 'SK Slavia Praha' };
    const normal = { homeTeamId: 'T-B', homeTeamName: 'SK Slavia Praha B', homeClubName: 'SK Slavia Praha', awayTeamId: 'T-X', awayTeamName: 'HC X', awayClubName: 'HC X' };
    for (const teams of [['SK Slavia Praha B'], ['SK Slavia Praha']]) {
      const view = { venue: 'all', leagues: [], teams };
      const qs = serializeMatchListView({ ...view, earliestPastDay: null, daysForward: 7 }, [derby, normal, derby], TODAY);
      // The reader opens the link later: the old derby has left the loaded window.
      expect(resolveMatchListView(readMatchListView(qs, TODAY)!, [normal, derby])).toEqual(view);
    }
  });

  it('a venue or competition id is written only when it has one name in the loaded rows', () => {
    const rows = [
      { venueId: 'v-9', venue: 'Stadion', leagueId: 'l-1', leagueName: 'Liga' },
      { venueId: 'v-9', location: 'Stadion Praha', leagueId: 'l-1', leagueName: 'Liga' },
    ];
    const qs = serializeMatchListView({ venue: 'Stadion Praha', leagues: ['Liga'], teams: [], earliestPastDay: null, daysForward: 7 }, rows, TODAY);
    expect(qs.toString()).toBe('venueName=Stadion+Praha&league=l-1');
    const first = serializeMatchListView({ venue: 'Stadion', leagues: [], teams: [], earliestPastDay: null, daysForward: 7 }, rows, TODAY);
    expect(first.toString()).toBe('venueName=Stadion');
  });

  it('serialise -> read returns the same window bounds', () => {
    const qs = serializeMatchListView(
      { venue: 'all', leagues: [], teams: [], earliestPastDay: localDay(-12), daysForward: 28 },
      ROWS,
      TODAY,
    );
    expect(readMatchListView(qs, TODAY)).toEqual({ leagues: [], teams: [], from: iso(-12), to: iso(28) });
  });

  it('daysBackFromDay counts the past match days on or after from', () => {
    const pastKeys = [localDay(-1), localDay(-3), localDay(-7), localDay(-20)];
    expect(daysBackFromDay(pastKeys, localDay(-7), TODAY)).toBe(3);
    expect(daysBackFromDay(pastKeys, localDay(-6), TODAY)).toBe(2);
    expect(daysBackFromDay(pastKeys, localDay(-100), TODAY)).toBe(4);
    expect(daysBackFromDay([...pastKeys, TODAY, localDay(2)], localDay(-1), TODAY)).toBe(1);
    expect(DAY).toBeGreaterThan(0);
  });
});

describe('googleMapsDirectionsHref', () => {
  it('prefers coordinates', () => {
    expect(googleMapsDirectionsHref({ gps: '50.1084, 14.4869', address: 'Praha 1' })).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=50.1084%2C14.4869',
    );
  });

  it('uses the address when the coordinates are missing or unusable', () => {
    expect(googleMapsDirectionsHref({ gps: 'n/a', address: 'Za Lány 1, Praha' })).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=Za+L%C3%A1ny+1%2C+Praha',
    );
    expect(googleMapsDirectionsHref({ gps: null, address: 'Kbely' })).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=Kbely',
    );
  });

  it('returns null when neither is usable', () => {
    expect(googleMapsDirectionsHref({ gps: '', address: '  ' })).toBeNull();
    expect(googleMapsDirectionsHref(null)).toBeNull();
    expect(googleMapsDirectionsHref({ gps: '91, 14' })).toBeNull();
  });
});
