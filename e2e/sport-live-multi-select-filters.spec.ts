/**
 * spec-sport-live-multi-select-filters TEST-003 (Spec-AC-01, 03, 04, 05) — in the real fan app, on a phone
 * viewport: two teams and a competition selected as chips narrow the Matches list (OR inside a group, AND
 * across groups), one chip can be removed, the selections survive opening a match and going back, the
 * reset clears them, and an existing single-value `?league=` link still selects one competition.
 *
 * Convex data comes from the protocol-correct replay (`installConvexReplay`); the tenant lookup is the
 * real read-only Supabase call for the `e2e-test` slug. Nothing is written anywhere.
 */
import { test, expect, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const SOON = Date.now() + 2 * 3_600_000;
const id = (n: number) => `00000000-0000-4000-8000-0000abcd97${String(n).padStart(2, '0')}`;
const ROW = (n: number, over: Record<string, unknown>) => ({
  _id: `msel_e2e_${n}`,
  supabaseId: id(n),
  homeClubName: null,
  awayClubName: null,
  homeClubLogo: null,
  awayClubLogo: null,
  status: 'scheduled',
  score: { home: 0, away: 0 },
  date: SOON + n * 60_000,
  ...over,
});

const LIST = [
  ROW(1, { homeTeamName: 'Slavia', awayTeamName: 'Bohemka', leagueName: 'Extraliga', leagueId: 'msel-xl', location: 'Hostivař' }),
  ROW(2, { homeTeamName: 'Praga', awayTeamName: 'Slavia', leagueName: '1. liga', leagueId: 'msel-l1', location: 'Hostivař' }),
  ROW(3, { homeTeamName: 'Kbely', awayTeamName: 'Praga', leagueName: 'Extraliga', leagueId: 'msel-xl', location: 'Kbely' }),
  ROW(4, { homeTeamName: 'Eden', awayTeamName: 'Hostivař', leagueName: 'Dorost', leagueId: 'msel-dor', location: 'Eden' }),
];

async function visible(page: Page): Promise<number[]> {
  const out: number[] = [];
  for (const n of [1, 2, 3, 4]) if ((await page.locator(`#match-item-${id(n)}`).count()) > 0) out.push(n);
  return out;
}

async function pick(page: Page, label: string, option: string) {
  await page.getByLabel(label).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await page.keyboard.press('Escape');
}

const chips = (page: Page, filter: 'team' | 'league') =>
  page.getByTestId(`${filter}-filter-autocomplete`).getByTestId('filter-selection-chip');

test.use({ locale: 'cs-CZ' });

test('TEST-003: several teams and competitions on the Sport Live Matches list (390 px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installConvexReplay(page, { list: LIST });
  await page.goto(`/${E2E_TEST_SLUG}/matches`);
  await expect(page.locator(`#match-item-${id(4)}`)).toBeVisible({ timeout: 15_000 });

  // Spec-AC-01: two teams → either team, home or away.
  await pick(page, 'Filtrovat podle týmu', 'Slavia');
  await pick(page, 'Filtrovat podle týmu', 'Kbely');
  await expect(chips(page, 'team')).toHaveText(['Slavia', 'Kbely']);
  await expect.poll(() => visible(page)).toEqual([1, 2, 3]);

  // Spec-AC-03: AND a competition.
  await pick(page, 'Filtrovat podle soutěže', 'Extraliga');
  await expect.poll(() => visible(page)).toEqual([1, 3]);

  // Spec-AC-04: removing one chip keeps the rest.
  await chips(page, 'team').filter({ hasText: 'Kbely' }).getByTestId('CancelIcon').click();
  await expect(chips(page, 'team')).toHaveText(['Slavia']);
  await expect(chips(page, 'league')).toHaveText(['Extraliga']);
  await expect.poll(() => visible(page)).toEqual([1]);

  // Nothing overflows the phone width with chips in the fields.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: '../../docs/ai/tdd/sport-live-multi-select-filters/e2e-390.png' });

  // Spec-AC-05: open the match and come back — both selections are restored.
  await page.locator(`#match-item-${id(1)}`).click();
  await expect(page).toHaveURL(new RegExp(`/${E2E_TEST_SLUG}/matches/${id(1)}`));
  await page.goBack();
  await expect(chips(page, 'team')).toHaveText(['Slavia'], { timeout: 15_000 });
  await expect(chips(page, 'league')).toHaveText(['Extraliga']);
  await expect.poll(() => visible(page)).toEqual([1]);

  // Spec-AC-04: the reset control clears every selection.
  await page.getByText('Zrušit filtry').click();
  await expect(chips(page, 'team')).toHaveCount(0);
  await expect(chips(page, 'league')).toHaveCount(0);
  await expect.poll(() => visible(page)).toEqual([1, 2, 3, 4]);
});

test('TEST-003: an existing single-value ?league= link still selects one competition', async ({ page }) => {
  await installConvexReplay(page, { list: LIST });
  await page.goto(`/${E2E_TEST_SLUG}/matches?league=msel-xl`);
  await expect(chips(page, 'league')).toHaveText(['Extraliga'], { timeout: 15_000 });
  await expect.poll(() => visible(page)).toEqual([1, 3]);
});
