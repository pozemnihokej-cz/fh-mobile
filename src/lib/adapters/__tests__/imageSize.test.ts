/**
 * spec-storage-image-size-for-avatars TEST-003 (Spec-AC-03) — the fan app's
 * list adapters hand out RESIZED storage URLs (96 px box for logos, 400 px for
 * photos), never the full upload: a 648 KB club PNG was being shown as a ~40 px
 * avatar. Non-storage URLs (absolute) and empty values are unchanged.
 */
import { describe, it, expect } from 'vitest';
import { groupMatchesByDay } from '../schedule';
import { computeStandings } from '../standings';
import { toSearchResults } from '../search';
import { toClubDetail } from '../clubDetail';
import { toPlayerIdentity } from '../playerDetail';

const LOGO = '/storage/v1/assets/t1/club-logo/x.png';
const LOGO_96 = '/storage/v1/render/image/public/assets/t1/club-logo/x.png?width=96&height=96&resize=contain';
const LOGO_192 = '/storage/v1/render/image/public/assets/t1/club-logo/x.png?width=192&height=192&resize=contain';
const PHOTO = '/storage/v1/assets/t1/photo/p.jpg';
const PHOTO_400 = '/storage/v1/render/image/public/assets/t1/photo/p.jpg?width=400&height=400&resize=contain';

describe('TEST-003 fan adapters request resized storage images', () => {
  it('schedule: team logos 96 px', () => {
    const days = groupMatchesByDay(
      [{ id: 'm1', date: Date.UTC(2026, 10, 29, 10), status: 'scheduled', home_team_id: 'A', away_team_id: 'B', home_score: null, away_score: null } as never],
      [
        { id: 'A', name: 'Alpha', short_name: null, logo_url: LOGO } as never,
        { id: 'B', name: 'Bravo', short_name: null, logo_url: 'https://cdn.test/b.png' } as never,
      ],
    );
    const m = days[0].matches[0] as unknown as { home: { logoUrl: string }; away: { logoUrl: string } };
    expect(m.home.logoUrl).toBe(LOGO_96);
    expect(m.away.logoUrl).toBe('https://cdn.test/b.png');
  });

  it('standings: team logos 96 px', () => {
    const rows = computeStandings([{ home_team_id: 'A', away_team_id: 'B', home_score: 1, away_score: 0 }], [{ id: 'A', name: 'Alpha', short_name: null, logo_url: LOGO }, { id: 'B', name: 'B', short_name: null, logo_url: null }]);
    expect(rows.find((r) => r.teamId === 'A')!.logoUrl).toBe(LOGO_96);
    expect(rows.find((r) => r.teamId === 'B')!.logoUrl).toBeNull();
  });

  it('search: club and team logos 96 px, player photos 400 px', () => {
    const r = toSearchResults(
      [{ id: 'c1', official_name: 'Alpha', short_name: 'Alpha', marketing_name: null, logo_url: LOGO }],
      [{ id: 't1', name: 'Alpha A', short_name: null, logo_url: LOGO, club_id: 'c1' }],
      [{ id: 'p1', first_name: 'Jan', last_name: 'Novák', position: null, jersey_number: null, photo_url: PHOTO }],
    );
    expect(r.clubs[0].imageUrl).toBe(LOGO_96);
    expect(r.teams[0].imageUrl).toBe(LOGO_96);
    expect(r.players[0].imageUrl).toBe(PHOTO_400);
  });

  it('club detail: the club header logo 192 px, its team list 96 px', () => {
    const d = toClubDetail(
      { id: 'c1', official_name: 'Alpha', short_name: null, marketing_name: null, logo_url: LOGO, web: null } as never,
      [{ id: 't1', name: 'Alpha A', short_name: null, logo_url: LOGO, category: null, gender: null } as never],
      [],
    );
    expect(d.logoUrl).toBe(LOGO_192);
    expect(d.teams[0].logoUrl).toBe(LOGO_96);
  });

  it('player detail: the photo 400 px', () => {
    const id = toPlayerIdentity({ id: 'p1', first_name: 'Jan', last_name: 'Novák', position: null, jersey_number: null, is_captain: false, photo_url: PHOTO, photo_detail_url: null } as never);
    expect(id.photoUrl).toBe(PHOTO_400);
  });
});
