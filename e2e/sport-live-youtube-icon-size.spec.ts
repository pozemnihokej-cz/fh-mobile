/**
 * spec-sport-live-youtube-icon-size (Spec-AC-04) — in the real fan app the red YouTube icon is half
 * its former size: on the Matches page the compact mark is 13 px high (half the 26 px away crest) and
 * red in every stream state; on the Live page the live icon is 9 x 9 px in LIVE_RED. The card stays
 * one click target that opens the match.
 *
 * SHOT_TAG=before only captures the screenshots (used once on the unchanged tree for the before/after
 * comparison); the default run asserts and captures the "after" screenshots.
 *
 * Tenant safety: only the `e2e-test` slug (read-only tenant lookup). Match rows come from the Convex
 * replay and the stream read is answered by `page.route` — nothing is written anywhere.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH } from './utils/convexReplay';

const TAG = process.env.SHOT_TAG === 'before' ? 'before' : 'after';
const ASSERT = TAG === 'after';
const SHOTS = '../../docs/ai/tdd/sport-live-youtube-icon-size';

const NOW = Date.now();
const id = (n: number) => `00000000-0000-4000-8000-0000abcd97${String(n).padStart(2, '0')}`;
const row = (n: number, over: Record<string, unknown>) => ({ ...REPLAY_MATCH, _id: `ytsize_e2e_${n}`, supabaseId: id(n), ...over });

const LIST = [
  row(1, { homeTeamName: 'Live HC', homeClubName: 'Live HC', awayTeamName: 'Stream HC', awayClubName: 'Stream HC',
    status: 'in_progress', date: NOW - 10 * 60_000, startedAt: NOW - 10 * 60_000, score: { home: 1, away: 0 } }),
  row(2, { homeTeamName: 'Planned HC', homeClubName: 'Planned HC', awayTeamName: 'Later HC', awayClubName: 'Later HC',
    status: 'scheduled', date: NOW + 60 * 60_000 }),
  row(3, { homeTeamName: 'Plain HC', homeClubName: 'Plain HC', awayTeamName: 'NoStream HC', awayClubName: 'NoStream HC',
    status: 'scheduled', date: NOW + 2 * 60 * 60_000 }),
];

async function fakeStreams(page: Page) {
  await page.route(/\/rest\/v1\/rpc\/public_match_youtube_stream_states/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { match_id: id(1), started: true, ended: false },
        { match_id: id(2), started: false, ended: false },
      ]),
    }),
  );
}

test.use({ locale: 'cs-CZ', viewport: { width: 390, height: 844 } });

test(`Matches: compact red mark at half size (${TAG})`, async ({ page }) => {
  await fakeStreams(page);
  await installConvexReplay(page, { list: LIST });
  await page.goto(`/${E2E_TEST_SLUG}/matches`);
  const card = (n: number) => page.locator(`#match-item-${id(n)}`);
  const badge = (n: number) => card(n).locator('[data-testid="fh-matchcard-youtube"]');
  await expect(badge(1)).toHaveAttribute('data-state', 'live', { timeout: 15_000 });
  await expect(badge(2)).toHaveAttribute('data-state', 'planned');
  await card(1).scrollIntoViewIfNeeded();
  await card(1).screenshot({ path: `${SHOTS}/matches-card-live-${TAG}.png` });
  await page.screenshot({ path: `${SHOTS}/matches-page-${TAG}.png` });
  if (!ASSERT) return;

  for (const n of [1, 2]) {
    const mark = badge(n).locator('[data-testid="fh-youtube-mark"]');
    const m = (await mark.boundingBox())!;
    const crest = (await card(n).locator('[data-testid="fh-matchcard-away-crest"]').boundingBox())!;
    expect(Math.abs(m.height - 13)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(m.width - 18.2)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(m.height - crest.height / 2)).toBeLessThanOrEqual(0.5);
    // Still after the away crest and vertically centred on it.
    expect(m.x).toBeGreaterThanOrEqual(crest.x + crest.width - 0.5);
    expect(Math.abs((m.y + m.height / 2) - (crest.y + crest.height / 2))).toBeLessThanOrEqual(1);
    await expect(mark.locator('path').first()).toHaveAttribute('fill', '#FF0000');
  }
  await expect(badge(1)).toHaveAttribute('aria-label', 'Živý přenos na YouTube');
  await expect(badge(1)).toHaveAttribute('title', 'Živý přenos na YouTube');
  await expect(badge(3)).toHaveCount(0);

  // Whole-card target: a click on the icon opens the match.
  await badge(1).click();
  await expect(page).toHaveURL(new RegExp(`/matches/${id(1)}|/match/`), { timeout: 15_000 });
});

test(`Live: red live icon at half size (${TAG})`, async ({ page }) => {
  await fakeStreams(page);
  await installConvexReplay(page, { list: [LIST[0]] });
  await page.goto(`/${E2E_TEST_SLUG}/live`);
  const badge = page.locator('[data-testid="fh-matchcard-youtube"]');
  await expect(badge).toHaveAttribute('data-state', 'live', { timeout: 15_000 });
  const card = page.locator('.MuiCard-root', { has: badge });
  await card.screenshot({ path: `${SHOTS}/live-card-${TAG}.png` });
  if (!ASSERT) return;

  const box = (await badge.boundingBox())!;
  expect(Math.abs(box.width - 9)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(box.height - 9)).toBeLessThanOrEqual(0.5);
  const svg = (await badge.locator('svg').boundingBox())!;
  expect(svg.width).toBeLessThanOrEqual(9.5);
  expect(svg.height).toBeLessThanOrEqual(9.5);
  // LIVE_RED = hsl(0 72% 45%) = rgb(197, 32, 32).
  const color = await badge.evaluate((el) => getComputedStyle(el).color);
  expect(color).toBe('rgb(197, 32, 32)');
  await expect(badge).toHaveAttribute('aria-label', 'Živý přenos na YouTube');
});
