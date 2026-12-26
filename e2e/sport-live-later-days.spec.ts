/**
 * spec-fan-list-next-day TEST-004 — in the real fan app, at 390 px and at desktop width: one press of "Donačíst další
 * zápasy (<day>)" shows the named day, however far away it is; a reload and the return from a match keep it.
 *
 * Convex data comes from the protocol-correct replay; the tenant lookup is the real read-only Supabase call for the
 * `e2e-test` slug. Nothing is written anywhere.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-later-days.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH_DETAIL } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-list-next-day');

function localTime(dayOffset: number, hours: number): number {
  const d = new Date();
  d.setHours(hours, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}
const iso = (dayOffset: number) => new Date(localTime(dayOffset, 12)).toLocaleDateString('sv-SE');
const id = (day: number, i: number) => `00000000-0000-4000-8000-0000abd0${String(day * 10 + i).padStart(4, '0')}`;
// The default week holds one match day; the next ones are weeks and months away. The changes of the clocks are covered by
// the unit tests (MatchesPage.laterDays.test.tsx): whether these days cross one depends on the day of the run.
const DAYS = [2, 21, 36, 99, 102, 400];
const LIST = DAYS.flatMap((dayOffset, day) =>
  [0, 1].map((i) => ({
    _id: `later_e2e_${day}_${i}`, supabaseId: id(day, i),
    homeTeamName: `Domácí ${day}${i}`, awayTeamName: `Hosté ${day}${i}`,
    homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null,
    status: 'scheduled', score: { home: 0, away: 0 }, date: localTime(dayOffset, 10 + i),
    location: 'Hostivař', venueId: 'later-v',
    leagueName: dayOffset < 99 ? 'Hala' : 'Dorost', leagueId: dayOffset < 99 ? 'later-l-hala' : 'later-l-dorost',
  })),
);

const card = (page: Page, day: number) => page.locator(`#match-item-${id(day, 0)}`);
const later = (page: Page) => page.getByTestId('match-list-pull-next');
const search = (page: Page) => new URL(page.url()).search;

async function openList(page: Page, query: string, firstDay: number) {
  await installConvexReplay(page, {
    list: LIST, detail: { ...REPLAY_MATCH_DETAIL, supabaseId: id(1, 0) }, timeline: [], roster: [], liveState: null,
  });
  await page.goto(`/${E2E_TEST_SLUG}/matches${query}`);
  await expect(card(page, firstDay)).toBeVisible({ timeout: 30_000 });
}

test.use({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' });

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  test(`TEST-004 every press shows the named day, to the last one (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openList(page, '?x=1', 0);
    const shot = (name: string) =>
      page.screenshot({ path: path.join(EVIDENCE, `e2e-${name}-${viewport.name}.png`), animations: 'disabled' });
    await later(page).scrollIntoViewIfNeeded();
    await shot('1-before');
    // Days 99 and 102: the second one comes with the seven days a press adds at least.
    for (const [day, to] of [[1, 21], [2, 36], [3, 99], [4, 106], [5, 400]] as const) {
      const named = /\((.+)\)/.exec((await later(page).textContent())!)![1];
      await expect(page.getByTestId('timeline-day').filter({ hasText: named })).toHaveCount(0);
      // By turns the mouse, Enter and Space.
      if (day % 3 === 1) await later(page).click();
      else await later(page).press(day % 3 === 2 ? 'Enter' : 'Space');
      await expect(card(page, day)).toBeVisible();
      await expect(page.getByTestId('timeline-day').filter({ hasText: named })).toHaveCount(1);
      await expect.poll(() => search(page)).toBe(`?x=1&to=${iso(to)}`);
      if (day === 1) await shot('2-after-one-press');
    }
    await expect(later(page)).toHaveCount(0);

    await page.reload();
    await expect(card(page, 5)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('timeline-day')).toHaveCount(DAYS.length);
    expect(search(page)).toBe(`?x=1&to=${iso(400)}`);
  });

  test(`TEST-004 with a filter and no match in the window; back from a match (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openList(page, '?league=later-l-dorost', 3);
    await expect(page.getByTestId('timeline-day')).toHaveCount(1);
    await later(page).click();
    await expect(card(page, 4)).toBeVisible();
    await expect.poll(() => search(page)).toBe(`?league=later-l-dorost&to=${iso(102)}`);

    await card(page, 4).getByText('Domácí').click();
    await expect(page.getByTestId('match-detail-back')).toBeVisible();
    await page.goBack();
    await expect(card(page, 4)).toBeVisible();
    await expect(page.getByTestId('timeline-day')).toHaveCount(2);
    expect(search(page)).toBe(`?league=later-l-dorost&to=${iso(102)}`);

    await page.getByRole('button', { name: 'Aktuálně' }).click();
    await expect(card(page, 4)).toHaveCount(0);
    await expect(card(page, 3)).toBeVisible();
    expect(search(page)).toBe('?league=later-l-dorost');
  });
}
