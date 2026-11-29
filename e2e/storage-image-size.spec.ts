/**
 * spec-storage-image-size-for-avatars TEST-008 (Spec-AC-08) — the fan match list
 * shows club crests from RESIZED storage URLs, and still shows them (from the
 * original object) when the resized URL fails.
 *
 * Read-only `e2e-test` tenant: the Convex list is replayed in-page and every
 * storage image request is answered by the test (page.route), so the run needs
 * neither imgproxy nor a stored logo, and `cz-field-hockey-union` is never used.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH } from './utils/convexReplay';

const T = '00000000-0000-4000-8000-000000000002';
const STORED = `/storage/v1/assets/${T}/club-logo/storage-image-size.png`;
const RESIZED = `/storage/v1/render/image/public/assets/${T}/club-logo/storage-image-size.png?width=96&height=96&resize=contain`;
const ORIGINAL = `/storage/v1/object/public/assets/${T}/club-logo/storage-image-size.png`;
// 1 x 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const MATCH = {
  ...REPLAY_MATCH,
  _id: 'storage_image_size_e2e_match',
  homeClubName: 'Alpha HC',
  awayClubName: 'Bravo HC',
  homeClubLogo: STORED,
  awayClubLogo: null,
  status: 'scheduled',
  // Upcoming: the list opens on today and later (past days load on demand).
  date: Date.now() + 2 * 3_600_000,
};

async function routeStorage(page: Page, render: 'image' | 500) {
  const seen = { render: [] as string[], original: [] as string[] };
  await page.route('**/storage/v1/render/image/public/**', async (route) => {
    const u = new URL(route.request().url());
    seen.render.push(u.pathname + u.search);
    if (render === 500) await route.fulfill({ status: 500, contentType: 'application/json', body: '{"statusCode":"500"}' });
    else await route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
  });
  await page.route('**/storage/v1/object/public/**', async (route) => {
    seen.original.push(new URL(route.request().url()).pathname);
    await route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
  });
  return seen;
}

async function crestState(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('img')]
      .filter((i) => (i.getAttribute('src') ?? '').includes('storage-image-size.png'))
      .map((i) => ({ src: i.getAttribute('src'), complete: i.complete, naturalWidth: i.naturalWidth })),
  );
}

test.describe('TEST-008 fan list crests are resized, with a fallback to the original', () => {
  test('resized URL answers: the crest is the 96 px render URL and it loaded', async ({ page }, testInfo) => {
    const seen = await routeStorage(page, 'image');
    await installConvexReplay(page, { list: [MATCH] });
    await page.goto(`/${E2E_TEST_SLUG}/matches`);
    await expect(page.getByText('Alpha HC').first()).toBeVisible({ timeout: 15_000 });

    await expect.poll(() => crestState(page), { timeout: 10_000 }).toEqual([{ src: RESIZED, complete: true, naturalWidth: 1 }]);
    expect(seen.render).toContain(RESIZED);
    expect(seen.original).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('storage-image-size-resized.png') });
  });

  test('resized URL fails (500): the crest falls back to the original object and loads', async ({ page }, testInfo) => {
    const seen = await routeStorage(page, 500);
    await installConvexReplay(page, { list: [MATCH] });
    await page.goto(`/${E2E_TEST_SLUG}/matches`);
    await expect(page.getByText('Alpha HC').first()).toBeVisible({ timeout: 15_000 });

    await expect.poll(() => crestState(page), { timeout: 10_000 }).toEqual([{ src: ORIGINAL, complete: true, naturalWidth: 1 }]);
    expect(seen.render).toContain(RESIZED);
    expect(seen.original).toContain(ORIGINAL);
    await page.screenshot({ path: testInfo.outputPath('storage-image-size-fallback.png') });
  });
});
