/**
 * spec-bridged-corner-timer-timeline-events TEST-009 (Spec-AC-07, visual check at 390 px).
 *
 * A match run in the OLD application records a penalty corner from the old app's corner timer, with no
 * team (`side: ''`, the old app does not know which team got it). The fan match detail timeline
 * ("ČASOVÁ OSA UTKÁNÍ") shows it as a penalty corner with a neutral team tile and the line
 * "Tým nezapsán" — never with the away team's logo or initial, which is what `side === 'home' ? home : away`
 * gave it before the change. A corner WITH a side keeps its team.
 *
 * Data arrives through the protocol-correct Convex sync replay (`installConvexReplay`), so the real
 * Convex backend is never touched and nothing is written; the only real read is the `e2e-test` tenant
 * lookup. `cz-field-hockey-union` is never referenced.
 *
 * Run: cd apps/fh-mobile && E2E_BASE_URL=<worktree dev server> npx playwright test e2e/timeline-sideless-corner.spec.ts --workers=2
 * E2E_SHOT_NAME picks the screenshot file suffix (before / after evidence).
 */
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const MATCH_UUID = '00000000-0000-4000-8000-00000000c071';
const SHOT = process.env.E2E_SHOT_NAME || 'after';

test.describe('spec-bridged-corner-timer-timeline-events TEST-009 — a corner with no team (390 px)', () => {
  test.use({ locale: 'cs-CZ', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the old-app corner shows the corner label, a neutral tile and "Tým nezapsán"', async ({ page }) => {
    const now = Date.now();
    const detail = {
      _id: 'e2e_timeline_sideless_corner',
      supabaseId: MATCH_UUID,
      homeTeamId: 'team-home',
      awayTeamId: 'team-away',
      homeTeamName: 'Rakovník',
      awayTeamName: 'President',
      homeClubName: null,
      awayClubName: null,
      homeClubLogo: null,
      awayClubLogo: null,
      homeTeamLogo: null,
      awayTeamLogo: null,
      leagueName: 'Extraliga ženy hala',
      location: 'Rakovník',
      date: now - 60 * 60_000,
      startedAt: now - 58 * 60_000,
      liveRunning: false,
      status: 'completed',
      homeScore: 1,
      awayScore: 0,
      hasPlayRecord: true,
      config: { partType: 'Q', gameTime: 10, pauseTimes: [1, 3, 1] },
    };
    const row = (id: string, type: string, side: string, phase: string, minute: number, time: number, extra = {}) => ({
      _id: id, _creationTime: now, matchId: MATCH_UUID, type, side, phase, minute, time, createdAt: now, ...extra,
    });
    const timeline = [
      row('g1', 'goal', 'home', '2Q', 15, 880, { playerName: '14 - Seemann Martin' }),
      // the row applyBridgedState derives from the old app's corner timer (spec D-5)
      row('k1', 'corner', '', '2Q', 16, 900, { clientEventId: 'fs:corner:2026-11-22T10:01:40.000Z' }),
      row('k2', 'corner', 'away', '2Q', 18, 1020, { clientEventId: 'op-corner-1' }),
    ];

    await installConvexReplay(page, { detail, timeline });
    await page.goto(`/${E2E_TEST_SLUG}/matches/${MATCH_UUID}`);

    const sideless = page.getByTestId('timeline-event-k1');
    await expect(sideless).toBeVisible({ timeout: 15_000 });

    const dir = `../../../docs/ai/tdd/bridged-corner-timer-timeline-events/`;
    await page.screenshot({ path: fileURLToPath(new URL(`${dir}e2e-390-${SHOT}.png`, import.meta.url)) });
    for (const id of ['k1', 'k2']) {
      await page.getByTestId(`timeline-event-${id}`).screenshot({ path: fileURLToPath(new URL(`${dir}e2e-390-${SHOT}-row-${id}.png`, import.meta.url)) });
    }

    const text = async (id: string) => (await page.getByTestId(`timeline-event-${id}`).textContent()) ?? '';
    const k1 = await text('k1');
    const k2 = await text('k2');
    console.log(`[TEST-009] ${SHOT}: ${JSON.stringify({ k1, k2 })}`);

    expect(k1).toContain('Trestný roh');
    expect(k1).toContain('Tým nezapsán');
    // no away-team initial ("P") and no home-team initial ("R") on the side-less row; the neutral tile reads "–"
    await expect(page.getByTestId('timeline-team-k1')).toHaveText('–');
    // the corner with a side keeps its team initial and has no "team not recorded" line
    await expect(page.getByTestId('timeline-team-k2')).toHaveText('P');
    expect(k2).not.toContain('Tým nezapsán');
  });
});
