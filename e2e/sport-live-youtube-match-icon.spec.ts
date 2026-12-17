/**
 * spec-sport-live-youtube-match-icon (Spec-AC-01..03) — on the Sport Live Matches overview every
 * match with a YouTube broadcast shows the red YouTube mark between the away crest and the
 * score/status column, at half the away crest's rendered height (spec-sport-live-youtube-icon-size); a match without one shows none; score
 * and status stay visible at phone and desktop widths.
 *
 * Tenant safety: only the `e2e-test` slug (read-only tenant lookup). Match rows come from the Convex
 * replay and the stream read is answered by `page.route` — nothing is written anywhere.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH } from './utils/convexReplay';

const NOW = Date.now();
const id = (n: number) => `00000000-0000-4000-8000-0000abcd96${String(n).padStart(2, '0')}`;
const row = (n: number, over: Record<string, unknown>) => ({
  ...REPLAY_MATCH,
  _id: `ytmark_e2e_${n}`,
  supabaseId: id(n),
  ...over,
});

const LIST = [
  row(1, { homeTeamName: 'Live HC', homeClubName: 'Live HC', awayTeamName: 'Stream HC', awayClubName: 'Stream HC',
    status: 'in_progress', date: NOW - 10 * 60_000, startedAt: NOW - 10 * 60_000, score: { home: 1, away: 0 } }),
  row(2, { homeTeamName: 'Planned HC', homeClubName: 'Planned HC', awayTeamName: 'Later HC', awayClubName: 'Later HC',
    status: 'scheduled', date: NOW + 60 * 60_000 }),
  row(3, { homeTeamName: 'Done HC', homeClubName: 'Done HC', awayTeamName: 'Replay HC', awayClubName: 'Replay HC',
    status: 'completed', date: NOW - 3 * 60 * 60_000, startedAt: NOW - 3 * 60 * 60_000, homeScore: 2, awayScore: 1 }),
  row(4, { homeTeamName: 'Plain HC', homeClubName: 'Plain HC', awayTeamName: 'NoStream HC', awayClubName: 'NoStream HC',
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
        { match_id: id(3), started: true, ended: true },
      ]),
    }),
  );
}

test.use({ locale: 'cs-CZ' });

for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }]) {
  test(`YouTube mark sits between the away crest and the status column at ${vp.name} px`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await fakeStreams(page);
    await installConvexReplay(page, { list: LIST });
    await page.goto(`/${E2E_TEST_SLUG}/matches`);

    const card = (n: number) => page.locator(`#match-item-${id(n)}`);
    const badge = (n: number) => card(n).locator('[data-testid="fh-matchcard-youtube"]');
    await expect(badge(1)).toHaveAttribute('data-state', 'live', { timeout: 15_000 });
    await expect(badge(1)).toHaveAttribute('aria-label', 'Živý přenos na YouTube');
    await expect(badge(2)).toHaveAttribute('data-state', 'planned');
    await expect(badge(3)).toHaveAttribute('data-state', 'recording');
    await expect(badge(3)).toHaveAttribute('aria-label', 'Záznam přenosu na YouTube');
    await expect(badge(4)).toHaveCount(0);

    for (const n of [1, 2, 3]) {
      await expect(badge(n)).toHaveCount(1);
      const mark = badge(n).locator('[data-testid="fh-youtube-mark"]');
      await expect(mark).toBeVisible();
      const crest = await card(n).locator('[data-testid="fh-matchcard-away-crest"]').boundingBox();
      const m = await mark.boundingBox();
      const status = await card(n).locator('[data-testid="fh-matchcard-status"]').boundingBox();
      const box = await card(n).boundingBox();
      expect(crest && m && box).toBeTruthy();
      // Half the away crest's rendered height (spec-sport-live-youtube-icon-size D2; ±0.5px rounding).
      expect(Math.abs(m!.height - crest!.height / 2)).toBeLessThanOrEqual(0.5);
      // Order away crest → mark → status column, on one row. An EMPTY status column (a planned
      // match on a narrow phone, ISSUE-133) is not rendered; the mark then ends the row.
      expect(m!.x).toBeGreaterThanOrEqual(crest!.x + crest!.width - 0.5);
      if (status) expect(status.x).toBeGreaterThanOrEqual(m!.x + m!.width - 0.5);
      expect(m!.x + m!.width).toBeLessThanOrEqual(box!.x + box!.width);
      expect(Math.abs((m!.y + m!.height / 2) - (crest!.y + crest!.height / 2))).toBeLessThanOrEqual(1);
      // Red brand fill.
      await expect(mark.locator('path').first()).toHaveAttribute('fill', '#FF0000');
    }

    // Score / status stay visible.
    await expect(card(3).getByTestId('fh-matchcard-score')).toBeVisible();
    await expect(card(1).getByTestId('fh-matchcard-score')).toBeVisible();
    await expect(card(4)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await page.screenshot({ path: `../../docs/ai/reports/e2e-fh-mobile/sport-live-youtube-match-icon-${vp.name}.png`, fullPage: false });
  });
}
