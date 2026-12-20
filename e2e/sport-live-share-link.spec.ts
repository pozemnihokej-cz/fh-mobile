/**
 * spec-fan-match-list-share-link (CHANGE-408) TEST-009 — in the real fan app, at 390 px and at desktop width: the
 * list title is the whole tenant name, a copy-link button sits right before "Živě", the address follows every filter
 * and date-window change without new history entries, the copied link reproduces the same view in a fresh browser
 * context, and "Zrušit filtry" clears the list parameters.
 *
 * Convex data comes from the protocol-correct replay (`installConvexReplay`); the tenant lookup is the real
 * read-only Supabase call for the `e2e-test` slug. Nothing is written anywhere.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-share-link.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-match-list-share-link');

function localDay(offsetDays: number, hours = 15): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  d.setHours(hours);
  return d.getTime();
}
function iso(offsetDays: number): string {
  const d = new Date(localDay(offsetDays, 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const id = (n: number) => `00000000-0000-4000-8000-0000abcd98${String(n).padStart(2, '0')}`;
const ROW = (n: number, dayOffset: number, over: Record<string, unknown>) => ({
  _id: `share_e2e_${n}`,
  supabaseId: id(n),
  homeClubName: null,
  awayClubName: null,
  homeClubLogo: null,
  awayClubLogo: null,
  status: dayOffset < 0 ? 'completed' : 'scheduled',
  score: { home: dayOffset < 0 ? 2 : 0, away: dayOffset < 0 ? 1 : 0 },
  date: dayOffset === 0 ? Date.now() + 2 * 3_600_000 : localDay(dayOffset),
  location: 'Hostivař',
  venueId: 'share-v-hos',
  leagueName: 'Extraliga',
  leagueId: 'share-l-xl',
  ...over,
});

const LIST = [
  ROW(1, -10, { homeTeamName: 'Slavia', homeTeamId: 'share-t-sla', awayTeamName: 'Kolín' }),
  ROW(2, -3, { homeTeamName: 'Praga', awayTeamName: 'Bohemka', leagueName: 'Dorost', leagueId: 'share-l-dor' }),
  ROW(3, 0, { homeTeamName: 'Kbely', awayTeamName: 'Slavia', awayTeamId: 'share-t-sla', location: 'Kbely', venueId: 'share-v-kb' }),
  ROW(4, 2, { homeTeamName: 'Eden', awayTeamName: 'Hostivař', leagueName: 'Žáci', leagueId: null }),
  ROW(5, 10, { homeTeamName: 'Slavia', homeTeamId: 'share-t-sla', awayTeamName: 'Litice' }),
];

async function visible(page: Page): Promise<number[]> {
  const out: number[] = [];
  for (const row of LIST) {
    const n = Number(row._id.split('_').pop());
    if ((await page.locator(`#match-item-${row.supabaseId}`).count()) > 0) out.push(n);
  }
  return out;
}

async function pick(page: Page, label: string, option: string) {
  await page.getByLabel(label).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await page.keyboard.press('Escape');
}

const chipTexts = (page: Page, filter: 'team' | 'league') =>
  page.getByTestId(`${filter}-filter-autocomplete`).getByTestId('filter-selection-chip').allTextContents();

const OWNED = ['venue', 'venueName', 'league', 'leagueName', 'team', 'teamName', 'from', 'to'];
const ownedParams = (page: Page) =>
  [...new URL(page.url()).searchParams.keys()].filter((k) => OWNED.includes(k));

async function openList(page: Page, url: string) {
  await installConvexReplay(page, { list: LIST });
  await page.goto(url);
  await expect(page.locator(`#match-item-${id(3)}`)).toBeVisible({ timeout: 15_000 });
}

async function freshPage(browser: Browser, viewport: { width: number; height: number }, baseURL: string | undefined) {
  const context = await browser.newContext({ viewport, baseURL, locale: 'cs-CZ' });
  return { context, page: await context.newPage() };
}

test.use({ locale: 'cs-CZ' });

for (const viewport of [
  { name: '390', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
]) {
  test(`TEST-009 share link of the filtered view (${viewport.name})`, async ({ page, context, browser, baseURL }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openList(page, `/${E2E_TEST_SLUG}/matches`);

    // Spec-AC-01: the whole tenant name, not cut, and no horizontal overflow.
    const title = page.getByTestId('matches-title');
    await expect(title).toHaveText('E2E Test Tenant');
    const clip = await title.evaluate((el) => {
      const heading = el.parentElement as HTMLElement;
      return { self: el.scrollWidth - el.clientWidth, heading: heading.scrollWidth - heading.clientWidth };
    });
    expect(clip.self).toBeLessThanOrEqual(0);
    expect(clip.heading).toBeLessThanOrEqual(0);

    // Spec-AC-02: the copy button sits right before the unchanged Živě link.
    const copy = page.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' });
    await expect(copy).toBeVisible();
    const live = page.getByRole('link', { name: 'Živě' });
    await expect(live).toHaveAttribute('href', `/${E2E_TEST_SLUG}/live`);
    expect(await copy.evaluate((el) => el.nextElementSibling?.textContent?.trim())).toBe('Živě');

    // Spec-AC-04: every change replaces the address; no new history entry.
    const historyBefore = await page.evaluate(() => window.history.length);
    await pick(page, 'Filtrovat podle soutěže', 'Extraliga');
    await expect.poll(() => new URL(page.url()).searchParams.getAll('league')).toEqual(['share-l-xl']);
    await pick(page, 'Filtrovat podle týmu', 'Slavia');
    await expect.poll(() => new URL(page.url()).searchParams.getAll('teamName')).toEqual(['Slavia']);
    await page.getByTestId('match-list-pull-next').click();
    await expect.poll(() => new URL(page.url()).searchParams.get('to')).toBe(iso(14));
    await page.getByTestId('match-list-pull-previous').click();
    await expect.poll(() => new URL(page.url()).searchParams.get('from')).toBe(iso(-10));
    await expect.poll(() => visible(page)).toEqual([1, 3, 5]);
    expect(await page.evaluate(() => window.history.length)).toBe(historyBefore);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(EVIDENCE, `e2e-filtered-${viewport.name}.png`) });

    // Spec-AC-03: the copied link is the absolute address of this view.
    await copy.click();
    await expect(page.getByText('Odkaz na tento výběr byl zkopírován.')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const copiedUrl = new URL(copied);
    expect(copiedUrl.pathname).toBe(`/${E2E_TEST_SLUG}/matches`);
    expect(copiedUrl.search).toBe(new URL(page.url()).search);
    expect([...copiedUrl.searchParams.entries()]).toEqual([
      ['league', 'share-l-xl'],
      ['teamName', 'Slavia'],
      ['from', iso(-10)],
      ['to', iso(14)],
    ]);
    await page.screenshot({ path: path.join(EVIDENCE, `e2e-copied-${viewport.name}.png`) });

    const before = { cards: await visible(page), leagues: await chipTexts(page, 'league'), teams: await chipTexts(page, 'team') };

    // Spec-AC-06: a fresh browser context opening the copied link shows the same view.
    const fresh = await freshPage(browser, { width: viewport.width, height: viewport.height }, baseURL);
    try {
      await openList(fresh.page, copiedUrl.pathname + copiedUrl.search);
      await expect.poll(() => visible(fresh.page)).toEqual(before.cards);
      expect(await chipTexts(fresh.page, 'league')).toEqual(before.leagues);
      expect(await chipTexts(fresh.page, 'team')).toEqual(before.teams);
      expect(new URL(fresh.page.url()).search).toBe(copiedUrl.search);
      await fresh.page.screenshot({ path: path.join(EVIDENCE, `e2e-reopened-${viewport.name}.png`) });
    } finally {
      await fresh.context.close();
    }

    // Spec-AC-05: reset leaves no list parameter in the address and the default view.
    await page.getByText('Zrušit filtry').click();
    await expect.poll(() => ownedParams(page)).toEqual([]);
    await expect.poll(() => visible(page)).toEqual([3, 4]);
    expect(await page.evaluate(() => window.history.length)).toBe(historyBefore);
  });
}

test('TEST-009 a clipboard failure is reported (390)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
  });
  await openList(page, `/${E2E_TEST_SLUG}/matches`);
  await page.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Odkaz se nepodařilo zkopírovat.' })).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, 'e2e-copy-failed-390.png') });
});

test('TEST-009 a long tenant name wraps instead of being cut (390)', async ({ page }) => {
  // The e2e-test tenant's real name is short; the read-only tenant lookup is answered with the union's full-length
  // name (same row shape) so the phone header is exercised with a name that does not fit on one line.
  const LONG = 'Český svaz pozemního hokeje';
  await page.route('**/rest/v1/tenants*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const renamed = Array.isArray(body)
      ? body.map((t: Record<string, unknown>) => ({ ...t, name: LONG }))
      : { ...body, name: LONG };
    await route.fulfill({ response, json: renamed });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openList(page, `/${E2E_TEST_SLUG}/matches`);
  const title = page.getByTestId('matches-title');
  await expect(title).toHaveText(LONG);
  const box = await title.evaluate((el) => {
    const heading = el.parentElement as HTMLElement;
    const lineHeight = parseFloat(getComputedStyle(heading).lineHeight);
    return {
      clipSelf: el.scrollWidth - el.clientWidth,
      clipHeading: heading.scrollWidth - heading.clientWidth,
      lines: Math.round(el.getBoundingClientRect().height / lineHeight),
    };
  });
  expect(box.clipSelf).toBeLessThanOrEqual(0);
  expect(box.clipHeading).toBeLessThanOrEqual(0);
  expect(box.lines).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('button', { name: 'Kopírovat odkaz na tento výběr' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Živě' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.locator('header, .MuiPaper-root').first().screenshot({ path: path.join(EVIDENCE, 'e2e-long-title-390.png') });
});
