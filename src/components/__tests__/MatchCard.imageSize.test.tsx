/**
 * spec-storage-image-size-for-avatars TEST-003 (Spec-AC-03) — the fan match
 * card hands the design-system card RESIZED crest URLs (96 px box). The real
 * toImageUrl runs (runtimeUrls is not mocked here).
 */
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const uiProps = vi.hoisted(() => ({ last: undefined as any }));
vi.mock('@fh/ui', () => ({
  MatchCard: (props: any) => {
    uiProps.last = props;
    return <div data-testid="ui-card" />;
  },
}));

import { MatchCard, type MatchCardData } from '../MatchCard';

const match: MatchCardData = {
  _id: '1',
  supabaseId: 'm1',
  homeTeamName: 'Alpha A',
  homeClubName: 'Alpha',
  homeClubLogo: '/storage/v1/assets/t1/club-logo/a.png',
  awayTeamName: 'Bravo A',
  awayClubName: 'Bravo',
  awayTeamLogo: '/storage/v1/object/public/assets/t1/club-logo/b.png',
  date: Date.now() + 3_600_000,
  status: 'scheduled',
} as MatchCardData;

describe('TEST-003 fan MatchCard crests are resized', () => {
  it('both crests are 96 px render URLs', () => {
    render(<MatchCard match={match} isStarred={false} onToggleStar={() => undefined} onClick={() => undefined} />);
    expect(uiProps.last.home.logo).toBe('/storage/v1/render/image/public/assets/t1/club-logo/a.png?width=96&height=96&resize=contain');
    expect(uiProps.last.away.logo).toBe('/storage/v1/render/image/public/assets/t1/club-logo/b.png?width=96&height=96&resize=contain');
  });
});
