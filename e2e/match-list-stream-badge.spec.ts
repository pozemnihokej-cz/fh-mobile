/**
 * spec-match-list-youtube-stream-badge TEST-008 (Spec-AC-08) — the fan Matches list marks the matches
 * that have a YouTube broadcast: live (red), planned (neutral), recording (neutral recording icon).
 *
 * Tenant safety: only the `e2e-test` slug; its tenant lookup is a real read-only Supabase call. The
 * match rows come from the protocol-correct Convex replay and the stream read
 * (`POST /rest/v1/rpc/public_match_youtube_stream_states`) is answered by `page.route`, so no YouTube
 * data and no Convex row is written anywhere.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH } from './utils/convexReplay';

const NOW = Date.now();
const id = (n: number) => `00000000-0000-4000-8000-0000abcd95${String(n).padStart(2, '0')}`;
const row = (n: number, over: Record<string, unknown>) => ({
  ...REPLAY_MATCH,
  _id: `badge_e2e_${n}`,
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

async function fakeStreams(page: Page, calls: string[][]) {
  await page.route(/\/rest\/v1\/rpc\/public_match_youtube_stream_states/, async (route) => {
    const body = route.request().postDataJSON() as { p_match_ids: string[] };
    calls.push(body.p_match_ids);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { match_id: id(1), started: true, ended: false },
        { match_id: id(2), started: false, ended: false },
        { match_id: id(3), started: true, ended: false },
      ]),
    });
  });
}

// The fan app follows the browser language; the federation's fans read Czech.
test.use({ locale: 'cs-CZ' });

for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }]) {
  test(`TEST-008: stream badges on the fan Matches list at ${vp.name} px`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const calls: string[][] = [];
    await fakeStreams(page, calls);
    await installConvexReplay(page, { list: LIST });
    await page.goto(`/${E2E_TEST_SLUG}/matches`);

    const badge = (n: number) => page.locator(`#match-item-${id(n)} [data-testid="fh-matchcard-youtube"]`);
    await expect(badge(1)).toHaveAttribute('data-state', 'live', { timeout: 15_000 });
    await expect(badge(1)).toHaveAttribute('aria-label', 'Živý přenos na YouTube');
    await expect(badge(2)).toHaveAttribute('data-state', 'planned');
    await expect(badge(2)).toHaveAttribute('title', 'Přenos na YouTube naplánován');
    await expect(badge(3)).toHaveAttribute('data-state', 'recording');
    await expect(badge(3)).toHaveAttribute('aria-label', 'Záznam přenosu na YouTube');
    await expect(badge(4)).toHaveCount(0);

    // One batched read for the whole list.
    expect(calls.length).toBe(1);
    expect(calls[0]).toEqual(expect.arrayContaining([id(1), id(2), id(3), id(4)]));
    // Nothing overflows the phone width.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await page.screenshot({ path: `../../docs/ai/reports/e2e-fh-mobile/match-list-stream-badge-${vp.name}.png`, fullPage: false });
  });
}
