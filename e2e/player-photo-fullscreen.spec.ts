/**
 * spec-fan-player-photo-fullscreen TEST-004 (Spec-AC-04): on a phone viewport
 * the referee detail's photo opens a full-screen viewer whose image fills the
 * screen on one axis and stays inside it; Escape closes it and the detail stays.
 * Harness: the CHANGE-331 referee replay (live-referee-details-and-phase-label.spec.ts).
 */
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { installConvexReplay } from './utils/convexReplay';

const MATCH = '00000000-0000-4000-8000-00000000b150';
const TENANT = '00000000-0000-4000-8000-00000000b151';
const NAME = 'Novák Jan';
const evidence = (name: string) =>
  fileURLToPath(new URL(`../../../docs/ai/tdd/fan-player-photo-fullscreen/${name}`, import.meta.url));
// A portrait photo (3:4) so the viewer must fit it by height on a tall phone.
const PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#277d64"/></svg>')}`;

test.describe('TEST-004 person photo full screen on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, locale: 'cs-CZ' });

  test('tap the referee photo: the viewer fills the screen, Escape closes it', async ({ page }) => {
    await page.route('**/rest/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/tenants')) {
        await route.fulfill({ json: { id: TENANT, slug: 'e2e-test', name: 'E2E test' } });
      } else if (url.pathname.endsWith('/rpc/public_match_referee_details')) {
        await route.fulfill({ json: [{ roster_id: 'roster-a', external_player_id: 'person-a', club_name: 'Klub', photo_url: PHOTO }] });
      } else {
        await route.fulfill({ json: [] });
      }
    });
    await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
    const now = Date.now();
    await installConvexReplay(page, {
      detail: {
        _id: 'e2e-photo-viewer', supabaseId: MATCH, homeTeamName: 'Domácí', awayTeamName: 'Hosté',
        homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null,
        homeTeamLogo: null, awayTeamLogo: null, leagueName: 'Extraliga', location: 'Praha',
        date: now, startedAt: now - 60_000, status: 'in_progress', liveRunning: true,
        homeScore: 0, awayScore: 0, hasPlayRecord: true,
        config: { partType: 'Q', gameTime: 15, pauseTimes: [2, 10, 2] },
      },
      timeline: [],
      liveState: { matchId: MATCH, phase: '1Q', time: 300, running: false, cornerRunning: false },
      roster: [{ _id: 'a', name: NAME, externalPlayerId: 'person-a', role: 'referee', side: 'neutral' }],
    });

    await page.goto(`/e2e-test/matches/${MATCH}`);
    await page.getByRole('button', { name: 'Přehled', exact: true }).click();
    await page.getByTestId('referee-row').first().click();
    const detail = page.getByTestId('player-detail-modal');
    await expect(detail).toBeVisible();

    await page.getByRole('button', { name: 'Zobrazit fotku na celou obrazovku' }).click();
    const viewer = page.getByTestId('person-photo-viewer');
    await expect(viewer).toBeVisible();
    const img = page.getByTestId('person-photo-viewer-image');
    await expect(img).toHaveAttribute('src', PHOTO);
    // Wait for the image to decode, then measure the painted photo (object-fit: contain).
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0)).toBe(true);
    const box = await img.evaluate((el) => {
      const im = el as HTMLImageElement;
      const r = im.getBoundingClientRect();
      const scale = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight);
      const w = im.naturalWidth * scale;
      const h = im.naturalHeight * scale;
      return { box: r.toJSON(), painted: { width: w, height: h }, vw: window.innerWidth, vh: window.innerHeight };
    });
    console.log(`[TEST-004] ${JSON.stringify(box)}`);
    expect(box.box.left).toBeGreaterThanOrEqual(-1);
    expect(box.box.top).toBeGreaterThanOrEqual(-1);
    expect(box.box.right).toBeLessThanOrEqual(box.vw + 1);
    expect(box.box.bottom).toBeLessThanOrEqual(box.vh + 1);
    const fillsWidth = Math.abs(box.painted.width - box.vw) <= 2;
    const fillsHeight = Math.abs(box.painted.height - box.vh) <= 2;
    expect(fillsWidth || fillsHeight).toBe(true);
    // The painted photo is far larger than the 136 px card in the detail.
    expect(box.painted.width).toBeGreaterThan(300);
    // Let the dialog's fade-in finish before the evidence screenshot.
    await expect.poll(() => viewer.evaluate((el) => getComputedStyle(el.querySelector('.MuiDialog-container')!).opacity)).toBe('1');
    await page.screenshot({ path: evidence('e2e-390-viewer.png') });

    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
    await expect(detail).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zobrazit fotku na celou obrazovku' })).toBeFocused();
  });
});
