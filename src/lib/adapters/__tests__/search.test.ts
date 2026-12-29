import { describe, it, expect, vi } from 'vitest';
import { toSearchResults, fetchSearch, sanitizeSearchQuery } from '../search';

describe('toSearchResults (rows → grouped results)', () => {
  it('maps clubs, teams and players and totals them', () => {
    const results = toSearchResults(
      [{ id: 'c1', official_name: 'Alpha z.s.', short_name: 'Alpha', marketing_name: null, logo_url: 'c.png' }],
      [{ id: 't1', name: 'Alpha A', short_name: null, logo_url: null, club_id: 'c1' }],
      [{ id: 'p1', first_name: 'Jan', last_name: 'Novák', position: 'forward', jersey_number: 7, photo_url: 'p.png' }],
    );
    expect(results.total).toBe(3);
    expect(results.clubs[0]).toMatchObject({ kind: 'club', title: 'Alpha', imageUrl: 'c.png' });
    expect(results.teams[0]).toMatchObject({ kind: 'team', title: 'Alpha A' });
    expect(results.players[0]).toMatchObject({ kind: 'player', title: 'Jan Novák', subtitle: 'forward · #7' });
  });

  // CHANGE-194 Bug 1 — stored logo/photo paths are relative `/storage/v1/assets/…`
  // (and must NOT be handed raw to <img src>, where they 404). The adapter runs
  // them through toImageUrl → proxied public-object form.
  it('normalizes stored /storage/v1/assets storage paths to a proxied, resized public URL (spec-storage-image-size-for-avatars)', () => {
    const results = toSearchResults(
      [{ id: 'c1', official_name: 'Alpha', short_name: 'Alpha', marketing_name: null, logo_url: '/storage/v1/assets/t1/club-logo/x.png' }],
      [{ id: 't1', name: 'Alpha A', short_name: null, logo_url: null, club_id: 'c1' }],
      [{ id: 'p1', first_name: 'Jan', last_name: 'Novák', position: null, jersey_number: null, photo_url: '/storage/v1/assets/t1/person/p.png' }],
    );
    expect(results.clubs[0].imageUrl).toBe('/storage/v1/render/image/public/assets/t1/club-logo/x.png?width=96&height=96&resize=contain');
    expect(results.players[0].imageUrl).toBe('/storage/v1/render/image/public/assets/t1/person/p.png?width=400&height=400&resize=contain');
    // NULL stays null so the Avatar falls back to the gradient crest.
    expect(results.teams[0].imageUrl).toBeNull();
  });

  it('leaves absolute (http) URLs untouched and resizes an already-public logo', () => {
    const results = toSearchResults(
      [{ id: 'c1', official_name: 'Alpha', short_name: 'Alpha', marketing_name: null, logo_url: 'https://ui-avatars.com/api/?name=A' }],
      [{ id: 't1', name: 'Alpha A', short_name: null, logo_url: '/storage/v1/object/public/assets/t1/t.png', club_id: 'c1' }],
      [],
    );
    expect(results.clubs[0].imageUrl).toBe('https://ui-avatars.com/api/?name=A');
    expect(results.teams[0].imageUrl).toBe('/storage/v1/render/image/public/assets/t1/t.png?width=96&height=96&resize=contain');
  });
});

describe('fetchSearch (search_public)', () => {
  const empty = { clubs: [], teams: [], persons: [] };
  const client = (data: unknown, error: { message: string } | null = null) => {
    const rpc = vi.fn(async () => ({ data, error }));
    return { rpc, from: vi.fn() };
  };

  it('short-circuits queries under 2 chars without hitting the DB', async () => {
    const c = client(empty);
    expect((await fetchSearch(c as never, 'T1', 'a')).total).toBe(0);
    expect((await fetchSearch(c as never, 'T1', ' %_ ')).total).toBe(0);
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it('asks one function, which reads the public relations, and merges the results', async () => {
    const c = client({
      clubs: [{ id: 'c1', official_name: 'Alpha', short_name: 'Alpha', marketing_name: null, logo_url: null }],
      teams: [{ id: 't1', name: 'Alpha A', short_name: null, logo_url: null, club_id: 'c1' }],
      persons: [{ id: 'p1', first_name: 'Jan', last_name: 'Alpha', position: null, jersey_number: null, photo_url: null }],
    });
    const out = await fetchSearch(c as never, 'T1', ' Álpha ');
    expect(out.total).toBe(3);
    expect(out.players[0]).toMatchObject({ kind: 'player', id: 'p1', title: 'Jan Alpha' });
    // The text goes with its diacritics: the database ignores them on both sides.
    expect(c.rpc.mock.calls).toEqual([['search_public', { p_tenant_id: 'T1', p_search: 'Álpha' }]]);
    expect(c.from).not.toHaveBeenCalled();
  });

  it('sends a crafted query as plain, bounded text', async () => {
    const c = client(empty);
    await fetchSearch(c as never, 'T1', `x,first_name.ilike.*(secret)*${'a'.repeat(200)}`);
    const { p_search } = (c.rpc.mock.calls as unknown as Array<[string, { p_search: string }]>)[0][1];
    expect(p_search).not.toMatch(/[*():"\\,.%_]/);
    expect(p_search.length).toBeLessThanOrEqual(64);
  });

  it('throws the error of the request', async () => {
    await expect(fetchSearch(client(null, { message: 'boom' }) as never, 'T1', 'alpha')).rejects.toThrow('boom');
  });
});

describe('sanitizeSearchQuery (W3)', () => {
  it('strips PostgREST/ilike metacharacters but keeps letters/digits/spaces/diacritics', () => {
    expect(sanitizeSearchQuery('Nov,ák(x).ilike.*7_%"\\')).toBe('Nov ák x ilike 7');
    expect(sanitizeSearchQuery('  Jan   Novák  ')).toBe('Jan Novák');
    expect(sanitizeSearchQuery('Ăčŕ12')).toBe('Ăčŕ12');
  });

  it('caps the query length', () => {
    expect(sanitizeSearchQuery('a'.repeat(200)).length).toBe(64);
  });
});
