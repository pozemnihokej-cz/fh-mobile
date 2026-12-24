/**
 * spec-fan-match-list-window-reset (ISSUE-369) TEST-004 — in the real fan app, at 390 px and at desktop width:
 * "Aktuálně" stays reachable in the sticky header while the reader is down in the list, covers no match card, and
 * brings the reader to today's matches with only `from` / `to` gone from the address.
 *
 * Convex data comes from the protocol-correct replay (`installConvexReplay`); the tenant lookup is the real
 * read-only Supabase call for the `e2e-test` slug. Nothing is written anywhere.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-window-reset.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-match-list-window-reset');

function localDay(offsetDays: number, hours = 15): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  d.setHours(hours);
  return d.getTime();
}

const TEAMS = ['Slavia', 'Praga', 'Kbely', 'Bohemka', 'Litice', 'Rakovník', 'Hostivař', 'Kolín'];
const uuid = (n: number) => `00000000-0000-4000-8000-0000abce${String(n).padStart(4, '0')}`;
// Four matches a day, so that both the default and the opened list are taller than either viewport.
const LIST = [-17, -10, -3, 0, 2, 5, 10].flatMap((dayOffset, day) =>
  [0, 1, 2, 3].map((i) => ({
    _id: `window_e2e_${day}_${i}`,
    supabaseId: uuid(day * 10 + i),
    dayOffset,
    homeTeamName: TEAMS[i * 2],
    awayTeamName: TEAMS[i * 2 + 1],
    homeClubName: null,
    awayClubName: null,
    homeClubLogo: null,
    awayClubLogo: null,
    status: dayOffset < 0 ? 'completed' : 'scheduled',
    score: { home: dayOffset < 0 ? 2 : 0, away: dayOffset < 0 ? 1 : 0 },
    date: localDay(dayOffset, 12 + i),
    location: 'Hostivař',
    venueId: 'window-v-hos',
    leagueName: i < 3 ? 'Extraliga' : 'Dorost',
    leagueId: i < 3 ? 'window-l-xl' : 'window-l-dor',
  })),
);
const card = (page: Page, dayOffset: number, i = 0) =>
  page.locator(`#match-item-${LIST.filter((m) => m.dayOffset === dayOffset)[i].supabaseId}`);
const search = (page: Page) => new URL(page.url()).search;
const params = (page: Page) => [...new URL(page.url()).searchParams.keys()];

async function openList(page: Page, query = '') {
  await installConvexReplay(page, { list: LIST.map(({ dayOffset: _dayOffset, ...row }) => row) });
  await page.goto(`/${E2E_TEST_SLUG}/matches${query}`);
  await expect(card(page, 0)).toBeVisible({ timeout: 15_000 });
}

test.use({ locale: 'cs-CZ' });

for (const viewport of [
  { name: '390', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
]) {
  test(`TEST-004 Aktuálně returns to today and keeps the filters (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openList(page, '?x=1');
    const now = page.getByRole('button', { name: 'Aktuálně' });
    const shot = (name: string) => page.screenshot({ path: path.join(EVIDENCE, `e2e-${name}-${viewport.name}.png`) });
    await expect(now).toHaveCount(0);
    await shot('1-default');

    await page.getByLabel('Filtrovat podle soutěže').click();
    await page.getByRole('option', { name: 'Extraliga', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect.poll(() => search(page)).toBe('?x=1&league=window-l-xl');
    await expect(now).toHaveCount(0);
    const historyBefore = await page.evaluate(() => window.history.length);

    await page.getByTestId('match-list-pull-previous').click();
    await expect(now).toBeVisible();
    await page.getByTestId('match-list-pull-previous').click();
    await page.getByTestId('match-list-pull-next').click();
    await expect.poll(() => params(page)).toEqual(['x', 'league', 'from', 'to']);
    await page.evaluate(() => document.getElementById('root')!.scrollTo(0, 0));
    await shot('2-window-open-top');

    // The app scrolls inside #root (index.html). Down in the list: the button is still on screen, inside the header, over no card, and big enough to touch.
    await card(page, 5).scrollIntoViewIfNeeded();
    await page.evaluate(() => document.getElementById('root')!.scrollTo(0, 1e6));
    expect(await page.evaluate(() => document.getElementById('root')!.scrollTop)).toBeGreaterThan(300);
    await expect(now).toBeInViewport({ ratio: 1 });
    const box = (await now.boundingBox())!;
    const header = await now.evaluate((el) => {
      let node: HTMLElement | null = el as HTMLElement;
      while (node && getComputedStyle(node).position !== 'sticky') node = node.parentElement;
      const r = node!.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });
    expect(header.top).toBe(0);
    expect(box.y + box.height).toBeLessThanOrEqual(header.bottom);
    if (viewport.width < 600) expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await shot('3-scrolled');

    await now.click();
    await expect.poll(() => search(page)).toBe('?x=1&league=window-l-xl');
    await expect(now).toHaveCount(0);
    await expect(card(page, -3)).toHaveCount(0);
    await expect(card(page, 10)).toHaveCount(0);
    await expect(card(page, 0, 3)).toHaveCount(0); // Dorost: the competition filter is still on
    await expect(card(page, 0)).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('league-filter-autocomplete').getByTestId('filter-selection-chip')).toHaveText('Extraliga');
    expect(await page.evaluate(() => document.getElementById('root')!.scrollTop)).toBe(0);
    expect(await page.evaluate(() => window.history.length)).toBe(historyBefore);
    await shot('4-after-press');

    await page.reload();
    await expect(card(page, 0)).toBeVisible({ timeout: 15_000 });
    expect(search(page)).toBe('?x=1&league=window-l-xl');
    await expect(card(page, -3)).toHaveCount(0);
    await expect(now).toHaveCount(0);
  });
}

test('TEST-004 after the press, a match opened and left returns to the default window (390)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openList(page);
  await page.getByTestId('match-list-pull-previous').click();
  await page.getByRole('button', { name: 'Aktuálně' }).click();
  await expect.poll(() => search(page)).toBe('');
  await card(page, 0).getByText('Slavia').click();
  await expect(page).toHaveURL(new RegExp(`/matches/${LIST.find((m) => m.dayOffset === 0)!.supabaseId}`));
  await page.goBack();
  await expect(card(page, 0)).toBeVisible();
  await expect(card(page, -3)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Aktuálně' })).toHaveCount(0);
  expect(search(page)).toBe('');
});

test('TEST-004 a long tenant name keeps its width beside the button (390)', async ({ page }) => {
  // Same read-only lookup answered with a full-length name as in sport-live-share-link.spec.ts.
  await page.route('**/rest/v1/tenants*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const name = 'Český svaz pozemního hokeje';
    const json = Array.isArray(body) ? body.map((t: Record<string, unknown>) => ({ ...t, name })) : { ...body, name };
    await route.fulfill({ response, json });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openList(page);
  const title = page.getByTestId('matches-title');
  const width = () => title.evaluate((el) => el.getBoundingClientRect().width);
  const before = await width();
  await page.getByTestId('match-list-pull-previous').click();
  await expect(page.getByRole('button', { name: 'Aktuálně' })).toBeVisible();
  expect(await width()).toBeGreaterThanOrEqual(before - 1);
  await page.evaluate(() => document.getElementById('root')!.scrollTo(0, 0));
  await page.screenshot({ path: path.join(EVIDENCE, 'e2e-5-long-title-390.png') });
});
