/**
 * spec-match-list-youtube-stream-badge (Spec-AC-05, seam S3): the fan MatchCard wrapper derives the
 * badge from the stream facts and the match's own liveness, and labels it in Czech.
 */
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { i18n } from '@fh/i18n';

vi.mock('../../lib/runtimeUrls', () => ({ toImageUrl: (v: unknown) => v ?? undefined }));

import { MatchCard, type MatchCardData } from '../MatchCard';

afterEach(cleanup);
beforeAll(async () => {
  await i18n.changeLanguage('cs');
});

const NOW = Date.now();
const scheduled: MatchCardData = {
  _id: '1',
  supabaseId: '22222222-2222-4222-8222-222222222222',
  homeTeamName: 'Slavia',
  awayTeamName: 'Litice',
  date: NOW + 3_600_000,
  status: 'scheduled',
};
const live: MatchCardData = { ...scheduled, status: 'in_progress', date: NOW - 600_000, startedAt: NOW - 600_000 };
const done: MatchCardData = { ...scheduled, status: 'completed', date: NOW - 7_200_000 };

function card(match: MatchCardData, streamFacts?: { started: boolean | null; ended: boolean | null }) {
  return render(
    <MatchCard match={match} compact streamFacts={streamFacts} isStarred={false} onToggleStar={() => undefined} onClick={() => undefined} />,
  );
}
const badge = () => screen.queryByTestId('fh-matchcard-youtube');

describe('fan MatchCard stream badge', () => {
  it('live match + started broadcast -> live', () => {
    card(live, { started: true, ended: false });
    expect(badge()!.getAttribute('data-state')).toBe('live');
    expect(badge()!.getAttribute('aria-label')).toBe('Živý přenos na YouTube');
  });
  it('scheduled match + broadcast not started -> planned', () => {
    card(scheduled, { started: false, ended: false });
    expect(badge()!.getAttribute('data-state')).toBe('planned');
    expect(badge()!.getAttribute('title')).toBe('Přenos na YouTube naplánován');
  });
  it('completed match whose broadcast ran -> recording', () => {
    card(done, { started: true, ended: false });
    expect(badge()!.getAttribute('data-state')).toBe('recording');
    expect(badge()!.getAttribute('aria-label')).toBe('Záznam přenosu na YouTube');
  });
  it('completed match, broadcast never started, or no facts -> none', () => {
    card(done, { started: false, ended: false });
    expect(badge()).toBeNull();
    cleanup();
    card(live);
    expect(badge()).toBeNull();
  });
});
