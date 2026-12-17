/**
 * spec-sport-live-youtube-icon-size (Spec-AC-03): the fan MatchCard draws the red YouTube icon at
 * half its former size — the compact (Matches) mark 18.2 x 13 for every stream state, the regular
 * (Live page) live icon 9 x 9 — and keeps labels, visibility rules and the whole-card click target.
 */
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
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

function card(
  match: MatchCardData,
  streamFacts: { started: boolean | null; ended: boolean | null } | undefined,
  compact: boolean,
  onClick: () => void = () => undefined,
) {
  return render(
    <MatchCard match={match} compact={compact} streamFacts={streamFacts} isStarred={false} onToggleStar={() => undefined} onClick={onClick} />,
  );
}
const badge = () => screen.queryByTestId('fh-matchcard-youtube');

describe('fan MatchCard: red YouTube icon at half size', () => {
  const cases = [
    { name: 'live', match: live, facts: { started: true, ended: false }, label: 'Živý přenos na YouTube' },
    { name: 'planned', match: scheduled, facts: { started: false, ended: false }, label: 'Přenos na YouTube naplánován' },
    { name: 'recording', match: done, facts: { started: true, ended: false }, label: 'Záznam přenosu na YouTube' },
  ];
  for (const c of cases) {
    it(`compact ${c.name}: red mark 18.2 x 13 with its label`, () => {
      card(c.match, c.facts, true);
      const el = badge()!;
      expect(el.getAttribute('data-state')).toBe(c.name);
      expect(el.getAttribute('aria-label')).toBe(c.label);
      expect(el.getAttribute('title')).toBe(c.label);
      expect(getComputedStyle(el).height).toBe('13px');
      const mark = el.querySelector('[data-testid="fh-youtube-mark"]')!;
      expect(mark.getAttribute('height')).toBe('13');
      expect(mark.getAttribute('width')).toBe('18.2');
      expect(mark.querySelector('path')!.getAttribute('fill')).toBe('#FF0000');
    });
  }

  it('regular live: icon 9 x 9; regular planned stays 18 x 18', () => {
    card(live, { started: true, ended: false }, false);
    let el = badge()!;
    expect(el.getAttribute('data-state')).toBe('live');
    expect(getComputedStyle(el).width).toBe('9px');
    expect(getComputedStyle(el).height).toBe('9px');
    expect(getComputedStyle(el.querySelector('svg')!).fontSize).toBe('9px');
    expect(el.getAttribute('aria-label')).toBe('Živý přenos na YouTube');
    cleanup();
    card(scheduled, { started: false, ended: false }, false);
    el = badge()!;
    expect(el.getAttribute('data-state')).toBe('planned');
    expect(getComputedStyle(el).width).toBe('18px');
    expect(getComputedStyle(el).height).toBe('18px');
  });

  it('no stream facts: no icon in either layout', () => {
    card(live, undefined, true);
    expect(badge()).toBeNull();
    cleanup();
    card(live, undefined, false);
    expect(badge()).toBeNull();
  });

  it('a click on the icon still opens the match (whole-card target)', () => {
    const onClick = vi.fn();
    card(live, { started: true, ended: false }, true, onClick);
    fireEvent.click(badge()!);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
