/**
 * lineup-no-guess AC-003 (e2e). A match without its own lineup shows "lineup not available" and never a lineup
 * assembled from the two teams' earlier matches.
 *
 * Runs anonymously against the local TEST stack, `e2e-test` tenant ONLY, read-only. The lineup reads are faked with
 * `page.route`: the match's own `match_players` read and the Convex `roster:list` query both answer empty, while a
 * read by `team_id` (the removed guess) would answer two players, so any guess would show on screen.
 */
import { test, expect } from '@playwright/test';

const E2E_TEST_SLUG = 'e2e-test';
const EXTERNAL_ID = '23111';

test.describe('lineup-no-guess AC-003 — no lineup, no guessed players', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the lineup screen says the lineup is not available and reads no other matches', async ({ page }) => {
    const teamReads: string[] = [];
    await page.route('**/rest/v1/match_players*', async (route) => {
      const url = decodeURIComponent(route.request().url());
      if (url.includes('team_id=')) {
        teamReads.push(url);
        await route.fulfill({
          json: [
            { id: 'g1', name: 'Hádaná Hráčka', role: 'player', team_id: 'x' },
            { id: 'g2', name: 'Stará Sestava', role: 'player', team_id: 'y' },
          ],
        });
        return;
      }
      await route.fulfill({ json: [] });
    });
    await page.route('**/api/query', async (route) => {
      const body = route.request().postData() ?? '';
      if (body.includes('roster')) {
        await route.fulfill({ json: { status: 'success', value: [], logLines: [] } });
        return;
      }
      await route.fallback();
    });

    await page.goto(`/${E2E_TEST_SLUG}/matches/${EXTERNAL_ID}/lineup`);
    await expect(page.getByTestId('lineup-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Sestava není k dispozici|Lineup not available/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('lineup-player')).toHaveCount(0);
    await expect(page.getByText('Hádaná Hráčka')).toHaveCount(0);
    expect(teamReads).toEqual([]);

    await page.screenshot({
      path: '../../docs/ai/tdd/lineup-no-guess/e2e-lineup-empty-390.png',
      fullPage: true,
    });
  });
});
