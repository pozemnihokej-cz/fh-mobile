/**
 * spec-operator-live-match-status-labels TEST-005 (Spec-AC-08) — Sport Live's `MatchCard` renders the
 * shared label decision for the SAME controlled-clock fixture table Sport Operator's `MatchRow` suite
 * (TEST-004) uses, with the real `@fh/ui` card, and switches at the threshold under fake timers.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { fhThemeDark } from '@fh/ui';
import { MATCH_LIST_LABEL_CASES, LABEL_CASE_END as E, LABEL_CASE_KICKOFF as K } from '@fh/schema/testing';
import { MATCH_LIST_LABEL_TEXT } from '@fh/schema';
import { MatchCard, type MatchCardData } from '../MatchCard';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const BASE = {
  _id: '1',
  supabaseId: 'm1',
  homeTeamName: 'Slavia',
  awayTeamName: 'Litice',
  score: { home: 2, away: 1 },
  resultHomeScore: 2,
  resultAwayScore: 1,
  hasPlayRecord: true,
} as unknown as MatchCardData;

const TEST_IDS = ['fh-matchcard-live', 'fh-matchcard-awaiting', 'fh-matchcard-completed'];

function renderCard(match: Partial<MatchCardData>, streamFacts?: { started: boolean | null; ended: boolean | null } | null) {
  return render(
    <ThemeProvider theme={fhThemeDark}>
      <MatchCard
        match={{ ...BASE, ...match } as MatchCardData}
        isStarred={false}
        onToggleStar={() => undefined}
        onClick={() => undefined}
        compact
        streamFacts={streamFacts ?? undefined}
      />
    </ThemeProvider>,
  );
}

/** The visible status chip text of the card, or null when it shows none. */
function chipText(): string | null {
  for (const id of TEST_IDS) {
    const el = screen.queryByTestId(id);
    if (el) return el.textContent;
  }
  return null;
}

describe('TEST-005 Sport Live MatchCard over the shared fixture table', () => {
  it.each(MATCH_LIST_LABEL_CASES.map((c) => [c.name, c] as const))('%s', (_n, c) => {
    vi.useFakeTimers();
    vi.setSystemTime(c.now);
    renderCard({ status: c.status, date: c.date, startedAt: c.startedAt, playEnd: c.playEnd }, c.broadcast);
    expect(chipText()).toBe(c.expected === null ? null : MATCH_LIST_LABEL_TEXT[c.expected]);
  });
});

describe('TEST-005 the card switches by itself (D-7)', () => {
  it('Čeká na uzavření at E+74:59, Ukončeno one second later', () => {
    vi.useFakeTimers();
    vi.setSystemTime(E + 75 * 60_000 - 1000);
    const playEnd = { phase: '4Q', running: false, finalPeriodEndsAt: E, shootoutActive: false, shootoutEndedAt: null };
    renderCard({ status: 'in_progress', date: K, startedAt: K, playEnd });
    expect(chipText()).toBe('Čeká na uzavření');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(chipText()).toBe('Ukončeno');
  });
});
