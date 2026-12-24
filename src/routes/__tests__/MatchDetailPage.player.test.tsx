/** spec-fan-match-list-player-filter TEST-006 / TEST-007 — what the match detail reads from its address, and the way back. */
import { beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const state = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
const UUID = '11111111-2222-4333-8444-555555555555';
const PLAYER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

vi.mock('convex/react', () => ({ useQuery: () => ({ supabaseId: UUID, status: 'completed', date: 0 }) }));
vi.mock('../../components/MatchDetailView', () => ({
  MatchDetailView: (props: Record<string, unknown>) => {
    state.props = props;
    return null;
  },
}));
vi.mock('../../lib/useFanPreferences', () => ({ useFanPreferences: () => ({ isMatchSaved: () => false, toggleMatch: vi.fn() }) }));

import MatchDetailPage from '../MatchDetailPage';
import { TenantContext } from '../TenantContext';

function backHref(search: string): string | null {
  cleanup();
  render(
    <TenantContext.Provider value={{ tenantId: 't', slug: 'union', tenantName: 'ČSPH' }}>
      <MemoryRouter initialEntries={[`/union/matches/${UUID}${search}`]}>
        <Routes>
          <Route path="/:slug/matches/:matchId" element={<MatchDetailPage />} />
        </Routes>
      </MemoryRouter>
    </TenantContext.Provider>,
  );
  return screen.getByTestId('match-detail-back').getAttribute('href');
}
beforeEach(() => sessionStorage.clear());

it('passes a well-formed player and event, and drops anything else', () => {
  backHref(`?player=${PLAYER.toUpperCase()}&event=1790000000000`);
  expect(state.props).toMatchObject({ playerId: PLAYER, initialEventAt: 1790000000000 });
  for (const bad of ['', '?player=x&event=-1', '?player=&event=1e5', '?event=12345678901234567890']) {
    backHref(bad);
    expect(state.props).toMatchObject({ playerId: null, initialEventAt: null });
  }
});

it('back names the player only when the list does not remember it', () => {
  expect(backHref('')).toBe('/union/matches');
  expect(backHref(`?player=${PLAYER}&event=5`)).toBe(`/union/matches?player=${PLAYER}`);
  sessionStorage.setItem('fh.matches.t.state', JSON.stringify({ playerId: PLAYER, selectedVenue: 'Hostivař' }));
  expect(backHref(`?player=${PLAYER}`)).toBe('/union/matches');
});
