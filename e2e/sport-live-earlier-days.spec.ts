/**
 * spec-fan-list-earlier-days TEST-007 — in the real fan app, at 390 px and at desktop width: one press of "Donačíst
 * předchozí zápasy" shows the previous match day, however far back it is, or says that there is none. The list stays on
 * the screen while the rows load; a reload keeps the days.
 *
 * Convex data comes from the protocol-correct replay, which honours the floor of the query and can answer late; the
 * tenant lookup is the real read-only Supabase call for the `e2e-test` slug. Nothing is written anywhere.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-earlier-days.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-list-earlier-days');

function localTime(dayOffset: number, hours: number): number {
  const d = new Date();
  d.setHours(hours, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}
const iso = (dayOffset: number) => new Date(localTime(dayOffset, 12)).toLocaleDateString('sv-SE');
const id = (day: number, i: number) => `00000000-0000-4000-8000-0000abe0${String(day * 10 + i).padStart(4, '0')}`;
// The first window reaches 30 days back, each further one 180 more: day 2 is two windows back, day 1 two more, and the
// oldest match, a cancelled one, lies in the last of them. "Ženy" have no past match.
const DAYS: Array<[offset: number, league: string]> = [
  [-740, 'Hala'], [-700, 'Dorost'], [-300, 'Hala'], [-6, 'Hala'], [-5, 'Hala'], [2, 'Hala'], [3, 'Dorost'], [4, 'Zeny'],
];
const LIST = DAYS.flatMap(([dayOffset, league], day) =>
  [0, 1, 2].map((i) => ({
    _id: `earlier_e2e_${day}_${i}`, supabaseId: id(day, i),
    homeTeamName: `Domácí ${day}${i}`, awayTeamName: `Hosté ${day}${i}`,
    homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null,
    status: day === 0 ? 'cancelled' : dayOffset < 0 ? 'completed' : 'scheduled',
    score: { home: 1, away: 0 }, date: localTime(dayOffset, 10 + i),
    location: 'Hostivař', venueId: 'earlier-v', leagueName: league, leagueId: `earlier-l-${league}`,
  })),
);

const LABEL = 'Donačíst předchozí zápasy';
const card = (page: Page, day: number) => page.locator(`#match-item-${id(day, 0)}`);
const earlier = (page: Page) => page.getByTestId('match-list-pull-previous');
const notice = (page: Page) => page.getByText('Starší zápasy už nejsou.');
const search = (page: Page) => new URL(page.url()).search;
const scrollTop = (page: Page) => page.evaluate(() => document.getElementById('root')!.scrollTop);

/** Opens the list; the answers wait while the returned gate is closed. */
async function openList(page: Page, query: string, firstDay: number) {
  let gate = Promise.resolve();
  await installConvexReplay(page, {
    list: ({ fromDate }) => LIST.filter((m) => m.date >= fromDate), earliestDate: LIST[0].date, hold: () => gate,
  });
  await page.goto(`/${E2E_TEST_SLUG}/matches${query}`);
  await expect(card(page, firstDay)).toBeVisible({ timeout: 30_000 });
  return {
    close: () => {
      let open!: () => void;
      gate = new Promise<void>((resolve) => { open = resolve; });
      return () => { gate = Promise.resolve(); open(); };
    },
  };
}

test.use({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' });

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  test(`TEST-007 every press shows the previous match day, and the list stays meanwhile (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const answers = await openList(page, '?x=1', 5);
    const days = page.getByTestId('timeline-day');
    const shot = (name: string) =>
      page.screenshot({ path: path.join(EVIDENCE, `e2e-${name}-${viewport.name}.png`), animations: 'disabled' });

    // A loaded day is named; a held Enter opens one day, not one per repeat.
    await expect(earlier(page)).toHaveText(/^Donačíst předchozí zápasy \(.+ .+\)$/);
    await earlier(page).focus();
    for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(card(page, 4)).toBeVisible();
    await expect(days).toHaveCount(4);
    await earlier(page).click();
    await expect(card(page, 3)).toBeVisible();

    // The previous day is two windows further: the label names no day, and the rows stay while the answers are late.
    await expect(earlier(page)).toHaveText(LABEL);
    await shot('1-unknown-day');
    const release = answers.close();
    const before = { box: await card(page, 3).boundingBox(), top: await scrollTop(page) };
    await earlier(page).click();
    await expect(earlier(page)).toHaveAttribute('aria-busy', 'true');
    await expect(earlier(page)).toHaveText('Načítám předchozí zápasy…');
    await earlier(page).click({ force: true }); // it says it is disabled; a real pointer can still press it
    await expect(days).toHaveCount(5);
    expect({ box: await card(page, 3).boundingBox(), top: await scrollTop(page) }).toEqual(before);
    expect(search(page)).toBe(`?x=1&from=${iso(-6)}`);
    await shot('2-loading');
    release();
    await expect(card(page, 2)).toBeVisible();
    await expect(days).toHaveCount(6);
    await expect.poll(() => search(page)).toBe(`?x=1&from=${iso(-300)}`);
    await expect(earlier(page)).toHaveText(LABEL);

    await earlier(page).press('Space');
    await expect(card(page, 1)).toBeVisible();
    await expect.poll(() => search(page)).toBe(`?x=1&from=${iso(-700)}`);
    await expect(earlier(page)).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);

    await page.reload();
    await expect(card(page, 1)).toBeVisible({ timeout: 30_000 });
    await expect(days).toHaveCount(7);
    expect(search(page)).toBe(`?x=1&from=${iso(-700)}`);
  });

  test(`TEST-007 nothing older for the filter: a notice, and Space does not scroll (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: 500 }); // short enough for the page to scroll
    await openList(page, '?league=earlier-l-Zeny', 7);
    await expect(earlier(page)).toHaveText(LABEL);
    await earlier(page).focus();
    const top = await scrollTop(page);
    await page.keyboard.press('Space');
    await expect(notice(page)).toBeVisible();
    await expect(earlier(page)).toHaveCount(0);
    expect(await scrollTop(page)).toBe(top);
    await expect(page.getByTestId('timeline-day')).toHaveCount(1);
    expect(search(page)).toBe('?league=earlier-l-Zeny');
    await page.setViewportSize(viewport);
    await page.screenshot({ path: path.join(EVIDENCE, `e2e-3-nothing-older-${viewport.name}.png`), animations: 'disabled' });

    await page.getByText('Zrušit filtry').click();
    await expect(notice(page)).toHaveCount(0);
    await expect(earlier(page)).toHaveText(/\(.+\)$/);
  });
}
