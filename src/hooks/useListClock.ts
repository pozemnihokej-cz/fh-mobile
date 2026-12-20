import { useEffect, useState } from 'react';

/**
 * spec-operator-live-match-status-labels D-7 — the clock of the match lists (the same file in Sport
 * Operator and Sport Live; kept per app so a test that mocks `@fh/ui` keeps the real clock).
 *
 * `useRerenderAt(at)`: re-render once at `at` (epoch ms), so a row whose label changes by time alone
 * (`deriveMatchListLabel(...).nextChangeAt`) switches without a manual refresh. One timeout per row
 * that has a pending change; cleared on unmount and re-armed by the next render.
 *
 * `useMinuteBucket(active)`: a value that changes once a minute while `active` (a match is in play),
 * so a list's stream-facts read can be repeated at most once a minute only then. No interval runs
 * while nothing is in play (ISSUE-172: no unbounded list pollers).
 */
const MAX_TIMEOUT_MS = 2_147_483_647;

export function useRerenderAt(at: number | null | undefined): void {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (at == null || !Number.isFinite(at)) return;
    const delay = Math.max(0, at - Date.now());
    if (delay > MAX_TIMEOUT_MS) return;
    // A timer that fires early (clock adjustment, throttled tab) re-arms for the same instant: `tick` changes.
    const id = setTimeout(() => setTick((n) => n + 1), delay);
    return () => clearTimeout(id);
  }, [at, tick]);
}

export function useMinuteBucket(active: boolean): number {
  const [bucket, setBucket] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setBucket(Math.floor(Date.now() / 60_000)), 60_000);
    return () => clearInterval(id);
  }, [active]);
  return active ? bucket : 0;
}
