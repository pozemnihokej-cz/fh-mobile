import { describe, it, expect, vi } from 'vitest';

// The Convex fallback answers an empty roster (no live server in unit tests).
vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    query(): Promise<unknown[]> {
      return Promise.resolve([]);
    }
  },
}));
import { groupLineup, enrichReferees } from '../lineup';

describe('groupLineup (row → presentation)', () => {
  const rows = [
    { id: '1', name: 'Karel Home', jersey_number: '9', position: 'forward', role: 'player', side: 'home' },
    { id: '2', name: 'Petr Cap', jersey_number: '4', position: 'defender', role: 'captain', side: 'home' },
    { id: '3', name: 'Coach Home', jersey_number: null, position: null, role: 'coach', side: 'home' },
    { id: '4', name: 'Guest One', jersey_number: '7', position: 'forward', role: 'player', side: 'guest' },
  ];

  it('splits players by side (home / guest)', () => {
    const lineup = groupLineup(rows);
    expect(lineup.home.map((p) => p.id)).toContain('1');
    expect(lineup.guest.map((p) => p.id)).toEqual(['4']);
  });

  it('orders captain first, coaches last, else by jersey number', () => {
    const lineup = groupLineup(rows);
    expect(lineup.home.map((p) => p.id)).toEqual(['2', '1', '3']);
    expect(lineup.home[0].isCaptain).toBe(true);
    expect(lineup.home[2].isCoach).toBe(true);
  });

  it('maps Convex documents with _id, jerseyNumber, side away and filters referees', () => {
    const convexRows = [
      { _id: 'cx-1', name: 'Alena Away', jerseyNumber: '11', position: 'FW', role: 'player', side: 'away' },
      { _id: 'cx-2', name: 'Barbora Home', jerseyNumber: '2', position: 'DF', role: 'Captain', side: 'home' },
      { _id: 'cx-3', name: 'Referee Novák', jerseyNumber: null, position: null, role: 'referee', side: 'neutral' },
    ];
    const lineup = groupLineup(convexRows as any);
    expect(lineup.home).toHaveLength(1);
    expect(lineup.home[0]).toMatchObject({ id: 'cx-2', name: 'Barbora Home', jersey: '2', isCaptain: true });
    expect(lineup.guest).toHaveLength(1);
    expect(lineup.guest[0]).toMatchObject({ id: 'cx-1', name: 'Alena Away', jersey: '11', isCaptain: false });
    // Referee is filtered out
    expect(lineup.home.some((p) => p.name.includes('Referee'))).toBe(false);
    expect(lineup.guest.some((p) => p.name.includes('Referee'))).toBe(false);
  });

  it('correctly maps Czech hosté (with diacritics), hostující, and alternative image fields to guest', () => {
    const rowsWithDiacritics = [
      { id: 'g-1', name: 'Eva Hosté', jersey_number: '14', side: 'hosté', photoUrl: 'https://example.com/eva.jpg' },
      { id: 'g-2', name: 'Lenka Hostující', jersey_number: '15', side: 'Hostující', playerImage: 'https://example.com/lenka.jpg' },
      { id: 'h-1', name: 'Věra Domácí', jersey_number: '3', side: 'domácí' },
    ];
    const lineup = groupLineup(rowsWithDiacritics as any);
    expect(lineup.home).toHaveLength(1);
    expect(lineup.home[0].name).toBe('Věra Domácí');
    expect(lineup.guest).toHaveLength(2);
    expect(lineup.guest[0].side).toBe('guest');
    expect(lineup.guest[0].image).toBe('https://example.com/eva.jpg');
    expect(lineup.guest[1].side).toBe('guest');
    expect(lineup.guest[1].image).toBe('https://example.com/lenka.jpg');
  });
});

describe('fetchLineup', () => {
  it('fetches direct match_players when present', async () => {
    const fakeSupabase: any = {
      from: (table: string) => {
        if (table === 'match_players') {
          return {
            select: () => ({
              eq: (field: string, val: string) => Promise.resolve({
                data: [
                  { id: 'p1', name: 'Jan Domácí', jersey_number: '10', position: 'FW', role: 'player', side: 'home' },
                  { id: 'p2', name: 'Petr Host', jersey_number: '5', position: 'DF', role: 'player', side: 'guest' },
                ],
                error: null,
              }),
            }),
          };
        }
        return {};
      },
    };

    const res = await (await import('../lineup')).fetchLineup(fakeSupabase, 'M1');
    expect(res.home).toHaveLength(1);
    expect(res.home[0].name).toBe('Jan Domácí');
    expect(res.guest).toHaveLength(1);
    expect(res.guest[0].name).toBe('Petr Host');
  });

  it('lineup-no-guess AC-001: returns an empty lineup when the match has no players, without reading other matches', async () => {
    const tables: string[] = [];
    const teamReads: string[] = [];
    const fakeSupabase: any = {
      from: (table: string) => {
        tables.push(table);
        if (table === 'match_players') {
          return {
            select: () => ({
              eq: () => Promise.resolve({ data: [], error: null }),
              in: (field: string) => {
                teamReads.push(field);
                return {
                  order: () => ({
                    limit: () => Promise.resolve({
                      data: [
                        { id: 'tp1', name: 'Adam Hostivař', role: 'player', team_id: 'TEAM_HOME' },
                        { id: 'tp2', name: 'Bedřich President', role: 'player', team_id: 'TEAM_AWAY' },
                      ],
                      error: null,
                    }),
                  }),
                };
              },
            }),
          };
        }
        if (table === 'matches') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: () => Promise.resolve({
                  data: { home_team_id: 'TEAM_HOME', away_team_id: 'TEAM_AWAY' },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {};
      },
    };

    const res = await (await import('../lineup')).fetchLineup(fakeSupabase, 'M2');
    expect(res).toEqual({ home: [], guest: [], referees: [] });
    expect(teamReads).toEqual([]);
    expect(tables).not.toContain('matches');
  });
});

describe('TEST-001 stable referee identities', () => {
  it('coalesces unkeyed Supabase UUID rows by normalized name and keeps their roster enrichment key', () => {
    const rosterId = '00000000-0000-4000-8000-000000000101';
    const lineup = groupLineup([
      { id: rosterId, name: 'Legacy Official', role: 'referee' },
      { id: '00000000-0000-4000-8000-000000000102', name: ' legacy official ', role: 'official' },
      { id: '00000000-0000-4000-8000-000000000103', external_player_id: 'known-one', name: 'Legacy Official', role: 'referee' },
      { id: '00000000-0000-4000-8000-000000000104', external_player_id: 'known-two', name: 'Legacy Official', role: 'referee' },
    ]);
    expect(lineup.referees).toHaveLength(3);
    expect(lineup.referees[0]).toMatchObject({ id: 'name:legacy official', rosterId });
    expect(new Set(lineup.referees.map((r) => r.id)).size).toBe(3);
    const enriched = enrichReferees(lineup, [
      { roster_id: rosterId, external_player_id: null, club_name: 'Legacy Club', photo_url: '/legacy.jpg' },
      { roster_id: '00000000-0000-4000-8000-000000000102', external_player_id: null, club_name: 'Other Club', photo_url: '/other.jpg' },
    ]);
    expect(enriched.referees[0]).toMatchObject({ rosterId, clubName: 'Legacy Club', image: '/legacy.jpg' });
    expect(enriched.referees.slice(1).map((r) => r.clubName)).toEqual([null, null]);
  });

  it.each(['supabase', 'convex'])('preserves equal names and coalesces repeated keys from %s', (source) => {
    const keyed = (key: string, extra = {}) => source === 'convex'
      ? { _id: `cx-${key}`, externalPlayerId: key, ...extra }
      : { id: `row-${key}`, external_player_id: key, ...extra };
    const rows = [
      { ...keyed('one'), name: 'Same Name', role: 'referee', photo_url: '/one.jpg' },
      { ...keyed('two'), name: 'Same Name', role: 'official', photoUrl: '/two.jpg' },
      { ...keyed('one'), name: 'Same Name', role: 'referee' },
      { name: 'Legacy', role: 'referee' }, { name: ' legacy ', role: 'official' },
      { ...keyed('blank'), name: ' ', role: 'referee' },
      { id: 'player', name: 'Player', role: 'player', side: 'home' },
    ];
    const result = groupLineup(rows);
    expect(result.referees).toHaveLength(3);
    expect(result.referees.slice(0, 2).map((r) => r.image)).toEqual(['/one.jpg', '/two.jpg']);
    expect(result.referees[0].id).not.toBe(result.referees[1].id);
    expect(result.home.map((r) => r.id)).toEqual(['player']);
    expect(result.guest).toEqual([]);
  });
});


it('TEST-003 never joins by a shared name or conflicting key', () => {
  const lineup = groupLineup([
    { id: 'row-1', external_player_id: 'known', name: 'Official', role: 'referee' },
    { _id: 'legacy-row', name: 'Official', role: 'referee' },
    { _id: 'keyed-row', externalPlayerId: 'ambiguous', name: 'Official', role: 'referee' },
  ]);
  const result = enrichReferees(lineup, [
    { roster_id: 'row-1', external_player_id: 'wrong', club_name: 'Wrong', photo_url: '/wrong.jpg' },
    { roster_id: 'a', external_player_id: 'ambiguous', club_name: 'One', photo_url: '/one.jpg' },
    { roster_id: 'b', external_player_id: 'ambiguous', club_name: 'Two', photo_url: '/two.jpg' },
  ]);
  expect(result.referees.map((r) => r.clubName)).toEqual([null, null, null]);
  expect(result.referees.map((r) => r.image)).toEqual([null, null, null]);
});


it('TEST-003 keeps a unanimous club when duplicate keyed appointments carry different roster photos', () => {
  const lineup = groupLineup([{ _id: 'cx-ref', externalPlayerId: 'ref', name: 'Official', role: 'referee', image: '/current.jpg' }]);
  const details = [
    { roster_id: 'a', external_player_id: 'ref', club_name: 'Registered Club', photo_url: '/first.jpg' },
    { roster_id: 'b', external_player_id: 'ref', club_name: 'Registered Club', photo_url: '/second.jpg' },
  ];
  expect(enrichReferees(lineup, details).referees[0]).toMatchObject({ clubName: 'Registered Club', image: '/current.jpg' });
  const noPhoto = groupLineup([{ _id: 'cx-ref', externalPlayerId: 'ref', name: 'Official', role: 'referee' }]);
  expect(enrichReferees(noPhoto, details).referees[0]).toMatchObject({ clubName: 'Registered Club', image: null });
});
