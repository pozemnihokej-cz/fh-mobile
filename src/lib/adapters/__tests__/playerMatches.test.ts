/** spec-fan-match-list-player-filter TEST-001 (Spec-AC-01) — the player search and the season / broadcast readers. */
import { foldSearchText, searchLevels } from '@fh/schema';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchBroadcastStarts,
  fetchPlayerSeason,
  foldName,
  nameWords,
  searchPlayers,
  wordStartPattern,
  type PlayerReadClient,
} from '../playerMatches';

const T = '11111111-1111-4111-8111-111111111111';
type Person = { id: string; first_name: string; last_name: string };

/** persons_public answered by the real pattern, the RPC by `rows`. */
function client(people: Person[], rpc: (args: Record<string, unknown>) => unknown) {
  const reads: Array<{ column: string; limit: number }> = [];
  const operators: string[] = [];
  const rpcSpy = vi.fn((_name: string, args: Record<string, unknown>) => Promise.resolve(rpc(args)));
  const from = () => {
    let column = '';
    let pattern = '';
    let operator = '';
    const q = {
      select: () => q,
      filter: (c: string, op: string, p: string) => {
        expect(['match', 'imatch']).toContain(op);
        operators.push(op);
        operator = op;
        column = c;
        pattern = p;
        return q;
      },
      order: () => q,
      limit: (n: number) => {
        reads.push({ column, limit: n });
        const re = new RegExp(pattern.replace('[^[:alnum:]]', '[^\\p{L}\\p{N}]'), operator === 'match' ? 'u' : 'iu');
        return Promise.resolve({ data: people.filter((p) => re.test(p[column as 'last_name'])).slice(0, n), error: null });
      },
    };
    return q;
  };
  return { client: { from, rpc: rpcSpy } as unknown as PlayerReadClient, reads, operators, rpcSpy };
}
const person = (id: string, last_name: string, first_name: string): Person => ({ id, first_name, last_name });
const inSeason = (id: string, extra: Record<string, unknown> = {}) => ({
  person_id: id, match_id: 'm', club_name: 'Slavia', league_name: 'Extraliga', jersey_number: '7', ...extra,
});
const PEOPLE = [
  person('1', 'Dvořák', 'Tomáš'),
  person('2', 'Dvořáková', 'Eva'),
  person('3', 'Nedvořák', 'Jan'),
  person('4', 'Novák', 'Dvorko'),
  person('5', "O'Brien-Šťastná", 'Žaneta Marie'),
];
const allInSeason = (args: Record<string, unknown>) => ({ data: (args.p_person_ids as string[]).map((id) => inSeason(id)), error: null });
const names = async (query: string) => {
  const { client: c } = client(PEOPLE, allInSeason);
  return (await searchPlayers(c, T, query)).options.map((o) => o.name);
};

describe('name search', () => {
  it.each([
    ['dvorak', ['Dvořák Tomáš', 'Dvořáková Eva']],
    ['DVOŘÁK', ['Dvořák Tomáš', 'Dvořáková Eva']],
    ['Tomáš Dvořák', ['Dvořák Tomáš']],
    ['dvorak tom', ['Dvořák Tomáš']],
    ['dvo', ['Dvořák Tomáš', 'Dvořáková Eva', 'Novák Dvorko']],
    ['stastna', ["O'Brien-Šťastná Žaneta Marie"]],
    ['brien marie', ["O'Brien-Šťastná Žaneta Marie"]],
    ['vorak', []],
    ['.*', []],
    ['(dvorak[', ['Dvořák Tomáš', 'Dvořáková Eva']],
  ])('%s', async (query, expected) => expect((await names(query)).sort()).toEqual([...expected].sort()));

  // spec-search-precision-accents-capitals TEST-010
  describe('a typed accent or capital', () => {
    const ALES = [
      person('a', 'Aleš', 'Jan'), person('b', 'Ales', 'Jan'), person('c', 'Alešová', 'Eva'), person('d', 'Zálesí', 'Ivo'), person('e', 'Malešický', 'Aleš'),
    ];
    const search = async (people: Person[], query: string, rpc = allInSeason) => {
      const { client: c, operators } = client(people, rpc);
      const result = await searchPlayers(c, T, query);
      return { ids: result.options.map((o) => o.id).sort(), more: result.more, operators };
    };

    it.each([
      ['ales', ['a', 'b', 'c', 'e']],
      ['aleš', ['a', 'c', 'e']],
      ['Aleš', ['a', 'c', 'e']],
      ['Ales', ['a', 'b', 'c', 'e']],
      ['ALEŠ', ['a', 'c', 'e']],
      ['aleš jan', ['a']],
      ['jan Ales', ['a', 'b']],
      ['Ján Aleš', ['a', 'b']],
      ['Žalesí', ['d']],
      ['ales\u030C', ['a', 'c', 'e']],
      ['ales\u030Cova', ['c']],
    ])('%s', async (query, expected) => expect((await search(ALES, query)).ids).toEqual(expected));

    it('asks for one level only, unless the text has a stricter one', async () => {
      expect((await search(ALES, 'ales')).operators).toEqual(['imatch', 'imatch']);
      expect((await search(ALES, 'aleš')).operators).toEqual(['match', 'match']);
      expect((await search(ALES, 'ALEŠ')).operators).toEqual(['match', 'match', 'match', 'match']);
      expect((await search(ALES, 'Ález')).operators).toEqual(['match', 'match', 'match', 'match', 'imatch', 'imatch']);
    });

    it('chooses the level among the people of the tenant', async () => {
      const only = (id: string) => (args: Record<string, unknown>) => ({ data: (args.p_person_ids as string[]).filter((p) => p === id).map((p) => inSeason(p)), error: null });
      expect((await search(ALES, 'Aleš', only('b'))).ids).toEqual(['b']);
      expect((await search(ALES, 'Aleš', only('nobody'))).ids).toEqual([]);
    });

    it('is not lost behind the limit of the reads', async () => {
      const many = Array.from({ length: 250 }, (_, i) => person(`p${i}`, `Rada${String(i).padStart(3, '0')}`, 'Jan'));
      const result = await search([...many, person('x', 'Řáda', 'Jan')], 'řáda');
      expect(result).toMatchObject({ ids: ['x'], more: false });
    });

    it('a pattern is never stricter than the comparison of the level', () => {
      const letters = [...Array.from({ length: 0x24f - 0x41 + 1 }, (_, i) => 0x41 + i), ...Array.from({ length: 0x1ef9 - 0x1e00 + 1 }, (_, i) => 0x1e00 + i)]
        .map((c) => String.fromCodePoint(c)).filter((c) => /^\p{L}$/u.test(c) && !/\p{Lt}/u.test(c) && c !== 'Ǆ' && c !== 'Ǉ' && c !== 'Ǌ' && c !== 'Ǳ');
      const missed: string[] = [];
      for (const typed of letters) for (const level of searchLevels(typed).slice(0, -1)) {
        const pattern = new RegExp(wordStartPattern(typed, level).replace('[^[:alnum:]]', '[^\\p{L}\\p{N}]'), 'u');
        for (const stored of letters) if (foldName(stored) === foldName(typed) && level.holds(stored, typed, true) && !pattern.test(stored)) missed.push(`${typed} ${stored}`);
      }
      expect(missed).toEqual([]);
    });

    it('the pattern spells out what each letter stands for', () => {
      expect(wordStartPattern('Řd1', { accents: true, capitals: true })).toBe('(^|[^[:alnum:]])[Ř][dðďđDÐĎĐ]1');
      expect(wordStartPattern('Dř', { accents: true, capitals: true })).toBe('(^|[^[:alnum:]])[DÐĎĐ][řŘ]');
      expect(wordStartPattern('Dř', { accents: true, capitals: false })).toBe('(^|[^[:alnum:]])[dðďđDÐĎĐ][řŘ]');
    });
  });

  it('reads nothing under two letters', async () => {
    const { client: c, reads, rpcSpy } = client(PEOPLE, allInSeason);
    for (const q of ['', ' ', 'd', ' d. ']) expect(await searchPlayers(c, T, q)).toEqual({ options: [], more: false });
    expect(reads).toEqual([]);
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('makes two bounded name reads and one detail read, and shows 20 of many', async () => {
    const many = Array.from({ length: 90 }, (_, i) => person(`p${i}`, `Novák${String(i).padStart(2, '0')}`, 'Jan'));
    const { client: c, reads, rpcSpy } = client(many, allInSeason);
    const { options, more } = await searchPlayers(c, T, 'novak');
    expect(reads).toEqual([{ column: 'last_name', limit: 200 }, { column: 'first_name', limit: 200 }]);
    expect(rpcSpy).toHaveBeenCalledTimes(1);
    expect(rpcSpy.mock.calls[0][1]).toMatchObject({ p_tenant_id: T, p_with_events: false });
    expect((rpcSpy.mock.calls[0][1].p_person_ids as string[]).length).toBe(60);
    expect(options).toHaveLength(20);
    expect(more).toBe(true);
  });

  it('says that more people match when a name read was cut, even with nobody to show', async () => {
    const many = Array.from({ length: 201 }, (_, i) => person(`p${i}`, `Aa${String(i).padStart(3, '0')}`, 'Marek'));
    many.push(person('last', 'Vondra', 'Marek'));
    const { client: c } = client(many, allInSeason);
    expect(await searchPlayers(c, T, 'ma vo')).toEqual({ options: [], more: true });
    expect((await searchPlayers(c, T, 'ma von')).options.map((o) => o.name)).toEqual(['Vondra Marek']);
  });

  it('drops people the tenant does not have, keeps namesakes apart, season players first', async () => {
    const people = [person('a', 'Vzorový', 'Jan'), person('b', 'Vzorový', 'Jan'), person('c', 'Vzorový', 'Adam'), person('x', 'Vzorový', 'Cizí')];
    const { client: c } = client(people, () => ({
      data: [
        inSeason('c', { match_id: null, club_name: null, league_name: null, jersey_number: null }),
        inSeason('b', { club_name: 'Kbely', jersey_number: '14' }),
        inSeason('a'),
      ],
      error: null,
    }));
    const { options } = await searchPlayers(c, T, 'vzor');
    expect(options.map((o) => [o.id, o.club, o.jersey, o.inSeason])).toEqual([
      ['a', 'Slavia', '7', true],
      ['b', 'Kbely', '14', true],
      ['c', null, null, false],
    ]);
  });

  it('throws when a read fails', async () => {
    const { client: c } = client(PEOPLE, () => ({ data: null, error: { message: 'down' } }));
    await expect(searchPlayers(c, T, 'dvorak')).rejects.toThrow('down');
  });

  it('folds letter for letter and quotes nothing but letters and digits', () => {
    expect(foldName('ŽLUŤOUČKÝ Kůň')).toBe('zlutoucky kun');
    // spec-search-ignores-diacritics-everywhere: the shared fold wherever it gives one letter for one letter.
    for (let cp = 0xc0; cp <= 0x17f; cp++) {
      const letter = String.fromCodePoint(cp);
      if (foldSearchText(letter).length === 1 && letter !== 'İ') expect(foldName(letter), letter).toBe(foldSearchText(letter));
    }
    expect(foldName('Łğėūđøș')).toBe('lgeudos');
    // The pattern is for Postgres; its word boundary written for JavaScript.
    const pattern = (word: string) => new RegExp(wordStartPattern(word).replace('[^[:alnum:]]', ' '), 'i');
    for (const word of ['gokce', 'igdir', 'ığdır']) expect(pattern(word).test('GÖKÇE Iğdır'), word).toBe(true);
    expect(nameWords("  O'Brien-Šťastná ")).toEqual(['o', 'brien', 'stastna']);
    expect(wordStartPattern('ř1')).toBe('(^|[^[:alnum:]])[rŕŗřRŔŖŘ]1');
  });
});

describe('season and broadcast readers', () => {
  const row = { person_id: 'a', first_name: 'Jan', last_name: 'Vzorový', season_start: '2026-08-01', season_end: '2027-07-31' };
  const rpcOnly = (data: unknown, error: unknown = null) =>
    ({ rpc: () => Promise.resolve({ data, error }) }) as unknown as PlayerReadClient;

  it('sorts newest first and keeps only goals and cards', async () => {
    const season = await fetchPlayerSeason(rpcOnly([
      { ...row, match_id: 'm1', match_date: '100', match_status: 'completed', has_timeline: true, events: [{ type: 'goal', minute: 5, card: null, at: 7 }, { type: 'injury', minute: 6 }] },
      { ...row, match_id: 'm2', match_date: 200, match_status: 'completed', has_timeline: false, events: [] },
    ]), T, 'a');
    expect(season).toMatchObject({ name: 'Vzorový Jan', seasonStart: '2026-08-01' });
    expect(season!.matches.map((m) => m.matchId)).toEqual(['m2', 'm1']);
    expect(season!.matches[1].events).toEqual([{ type: 'goal', minute: 5, card: null, at: 7 }]);
  });

  it('null for an unknown person, an empty season for one without a match, a throw for a failure', async () => {
    expect(await fetchPlayerSeason(rpcOnly([]), T, 'a')).toBeNull();
    expect((await fetchPlayerSeason(rpcOnly([{ ...row, match_id: null }]), T, 'a'))!.matches).toEqual([]);
    await expect(fetchPlayerSeason(rpcOnly(null, { message: 'x' }), T, 'a')).rejects.toThrow();
  });

  it('reads broadcast starts, drops a malformed video id and asks nothing without ids', async () => {
    const map = await fetchBroadcastStarts(rpcOnly([
      { match_id: 'm1', broadcast_id: 'abcdef12345', started_at: '1000', recorded_event_times: ['5000'] },
      { match_id: 'm2', broadcast_id: '"><script>', started_at: 1, recorded_event_times: [] },
      { match_id: 'm3', broadcast_id: 'abcdef12345', started_at: null, recorded_event_times: null },
    ]), T, [T]);
    expect([...map.keys()]).toEqual(['m1', 'm3']);
    expect(map.get('m1')).toEqual({ broadcastId: 'abcdef12345', startedAt: 1000, playable: new Set([5000]) });
    expect(map.get('m3')).toMatchObject({ startedAt: null, playable: new Set() });
    expect((await fetchBroadcastStarts({} as PlayerReadClient, T, ['not-a-uuid'])).size).toBe(0);
  });
});
