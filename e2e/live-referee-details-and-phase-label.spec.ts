import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { installConvexReplay } from './utils/convexReplay';

const MATCH = '00000000-0000-4000-8000-00000000b140';
const TENANT = '00000000-0000-4000-8000-00000000b141';
const NAME = 'Novák Jan';
const evidence = (name: string) => fileURLToPath(new URL(`../../../docs/ai/tdd/live-referee-details-and-phase-label/${name}`, import.meta.url));
const photo = (color: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="136" height="168"><rect width="136" height="168" fill="${color}"/></svg>`)}`;

for (const viewport of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
  test.describe(`TEST-007 referee details and phase geometry ${viewport.width}px`, () => {
    test.use({ viewport, locale: 'cs-CZ' });
    test('keyboard selection, aligned clubs and stable elapsed digits', async ({ page }) => {
      const photos = [photo('#277d64'), photo('#745ac4')];
      const details = [
        { roster_id: 'roster-a', external_player_id: 'person-a', club_name: 'Třetí klub', photo_url: photos[0] },
        { roster_id: 'roster-b', external_player_id: 'person-b', club_name: 'Jiný klub', photo_url: photos[1] },
      ];
      await page.route('**/rest/v1/**', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/tenants')) {
          expect(url.searchParams.get('slug')).toBe('eq.e2e-test');
          await route.fulfill({ json: { id: TENANT, slug: 'e2e-test', name: 'E2E test' } });
        } else if (url.pathname.endsWith('/rpc/public_match_referee_details')) {
          expect(route.request().postDataJSON()).toEqual({ p_tenant_id: TENANT, p_match_id: MATCH });
          await route.fulfill({ json: details });
        } else if (url.pathname.endsWith('/match_players')) {
          // Supply a harmless fallback; the Convex roster remains authoritative.
          await route.fulfill({ json: [{ id: 'fallback', name: 'Fallback player', role: 'player', side: 'home' }] });
        } else {
          await route.fulfill({ json: [] });
        }
      });
      await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
      const now = Date.now();
      const live = { matchId: MATCH, phase: '1Q', time: 732, running: false, cornerRunning: false };
      const replay = await installConvexReplay(page, {
        detail: {
          _id: 'e2e-referee-detail', supabaseId: MATCH, homeTeamName: 'Domácí', awayTeamName: 'Hosté',
          homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null,
          homeTeamLogo: null, awayTeamLogo: null, leagueName: 'Extraliga', location: 'Praha',
          date: now, startedAt: now - 60_000, status: 'in_progress', liveRunning: true,
          homeScore: 0, awayScore: 0, hasPlayRecord: true,
          config: { partType: 'Q', gameTime: 15, pauseTimes: [2, 10, 2] },
        },
        timeline: [], liveState: live,
        roster: [
          { _id: 'a', name: NAME, externalPlayerId: 'person-a', role: 'referee', side: 'neutral' },
          { _id: 'b', name: NAME, externalPlayerId: 'person-b', role: 'official', side: 'neutral' },
        ],
      });
      await page.goto(`/e2e-test/matches/${MATCH}`);
      await page.getByRole('button', { name: 'Přehled', exact: true }).click();
      const rows = page.getByTestId('referee-row');
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText('Třetí klub');
      await expect(rows.nth(1)).toContainText('Jiný klub');
      for (let i = 0; i < 2; i++) {
        const row = rows.nth(i);
        await expect(row).toHaveAttribute('type', 'button');
        await expect(row).toHaveAccessibleName(`Detail rozhodčího ${NAME}`);
        const bounds = await row.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const club = el.querySelector('[data-testid="referee-club"]')!.getBoundingClientRect();
          const style = getComputedStyle(el);
          return { row: box.toJSON(), club: club.toJSON(), inset: box.right - club.right, expectedInset: parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth) };
        });
        console.log(`[TEST-007] ${viewport.width}px referee ${i}: ${JSON.stringify(bounds)}`);
        expect(Math.abs(bounds.inset - bounds.expectedInset)).toBeLessThanOrEqual(1);
      }
      // Reach the first native button by keyboard from the selected tab.
      await page.getByRole('button', { name: 'Přehled', exact: true }).focus();
      for (let i = 0; i < 20 && !(await rows.nth(0).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
      await expect(rows.nth(0)).toBeFocused();
      const focus = await rows.nth(0).evaluate((el) => {
        const s = getComputedStyle(el);
        return { visible: el.matches(':focus-visible'), outline: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor, shadow: s.boxShadow };
      });
      console.log(`[TEST-007] ${viewport.width}px focus: ${JSON.stringify(focus)}`);
      expect(focus.visible).toBe(true);
      expect(focus.width > 0 && focus.outline !== 'none' || focus.shadow !== 'none').toBe(true);
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: NAME });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('img', { name: NAME })).toHaveAttribute('src', photos[0]);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(rows.nth(0)).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(rows.nth(1)).toBeFocused();
      await page.keyboard.press('Space');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('img', { name: NAME })).toHaveAttribute('src', photos[1]);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(rows.nth(1)).toBeFocused();

      const clock = page.getByTestId('match-clock');
      await clock.scrollIntoViewIfNeeded();
      let baseline: { x: number; y: number; width: number; height: number } | undefined;
      for (const phase of ['1Q', '2Q', 'HT', 'B3', '4Q', '1H', '2H', 'SO']) {
        replay.updateLiveState({ ...live, phase });
        // ISSUE-322 / SPEC-432: quarters display as Q1..Q4 whatever the stored vocabulary.
        await expect(clock.locator('.MuiTypography-root').first()).toHaveText(phase.replace(/^([1-4])Q$/, 'Q$1'));
        const metrics = await clock.evaluate((el) => {
          const [phaseEl, timeEl] = Array.from(el.querySelectorAll('.MuiTypography-root'));
          const box = el.getBoundingClientRect();
          const label = phaseEl.getBoundingClientRect();
          const digits = timeEl.getBoundingClientRect();
          return { clock: box.toJSON(), phase: label.toJSON(), elapsed: digits.toJSON(), font: parseFloat(getComputedStyle(phaseEl).fontSize), clipped: el.scrollWidth > el.clientWidth };
        });
        console.log(`[TEST-007] ${viewport.width}px ${phase}: ${JSON.stringify(metrics)}`);
        expect(metrics.font).toBeGreaterThanOrEqual(14);
        expect(metrics.clipped).toBe(false);
        expect(metrics.phase.bottom).toBeLessThanOrEqual(metrics.elapsed.top);
        expect(metrics.elapsed.left).toBeGreaterThanOrEqual(metrics.clock.left);
        expect(metrics.elapsed.right).toBeLessThanOrEqual(metrics.clock.right);
        expect(metrics.elapsed.bottom).toBeLessThanOrEqual(metrics.clock.bottom);
        expect(metrics.phase.left).toBeGreaterThanOrEqual(metrics.clock.left);
        expect(metrics.phase.right).toBeLessThanOrEqual(metrics.clock.right);
        baseline ??= metrics.elapsed;
        for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(metrics.elapsed[key] - baseline[key])).toBeLessThanOrEqual(1);
      }
      await page.screenshot({ path: evidence(`e2e-${viewport.width}-overview.png`), fullPage: true });
    });
  });
}
