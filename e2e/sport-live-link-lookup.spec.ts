/**
 * spec-fan-link-keeps-filter TEST-006 — in the real fan app, at 390 px and at desktop width: a link and a reload keep a
 * venue, competition and team that only matches older than the loaded period have. Until they are found the page shows
 * placeholders and never, not even for one frame, a match the link does not ask for.
 *
 * Convex data comes from the protocol-correct replay; the tenant lookup is the real read-only Supabase call for the
 * `e2e-test` slug. Nothing is written anywhere.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-link-lookup.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-link-keeps-filter');

function localTime(dayOffset: number, hours: number): number {
  const d = new Date();
  d.setHours(hours, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}
const id = (n: number) => `00000000-0000-4000-8000-0000abf1${String(n).padStart(4, '0')}`;
const ROW = (n: number, dayOffset: number, league: string, location: string, home: string) => ({
  _id: `lookup_e2e_${n}`, supabaseId: id(n), homeTeamName: home, awayTeamName: `Hosté ${n}`,
  homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null,
  status: dayOffset < 0 ? 'completed' : 'scheduled', score: { home: 1, away: 0 },
  date: localTime(dayOffset, 12), location, venueId: `lookup-v-${location}`, leagueName: league, leagueId: `lookup-l-${league}`,
});
const LIST = [
  ROW(1, -500, 'Veteráni', 'Rača', 'Rača'), // the archive ends in the fourth window
  ROW(2, -300, 'Dorostenci', 'Kbely', 'Bohemians'), // only the third window has these three values
  ROW(3, -5, 'Extraliga', 'Hostivař', 'Slavia'),
  ROW(4, 2, 'Extraliga', 'Hostivař', 'Slavia'),
  ROW(5, 40, 'Hala', 'Hala Eden', 'Eden'),
];
const search = (page: Page) => decodeURIComponent(new URL(page.url()).search);
const venue = (page: Page) => page.getByLabel('Filtrovat podle hřiště');
const chips = (page: Page) => page.getByTestId('filter-selection-chip');
const IN_PERIOD = 'V načteném období nejsou pro zvolené filtry žádné zápasy.';

/** The replay with answers that wait for `answer()`, the windows asked for, and every match any DOM state showed. */
async function install(page: Page) {
  const windows: number[] = [];
  const waiting: Array<() => void> = [];
  let open = false;
  await installConvexReplay(page, {
    list: ({ fromDate }) => {
      windows.push(Math.round((localTime(0, 0) - fromDate) / 86_400_000));
      return LIST.filter((m) => m.date >= fromDate);
    },
    earliestDate: LIST[0].date,
    hold: () => (open ? Promise.resolve() : new Promise((resolve) => { waiting.push(resolve); })),
  });
  await page.addInitScript(() => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    new MutationObserver(() => {
      for (const card of document.querySelectorAll('[id^="match-item-"]')) if (!w.seen.includes(card.id)) w.seen.push(card.id);
    }).observe(document, { subtree: true, childList: true });
  });
  return {
    windows,
    seen: () => page.evaluate(() => (window as unknown as { seen: string[] }).seen),
    release: () => { open = true; waiting.splice(0).forEach((resolve) => resolve()); },
    hold: () => { open = false; windows.length = 0; },
  };
}

test.use({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' });

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });
    const shot = (page: Page, name: string) =>
      page.screenshot({ path: path.join(EVIDENCE, `e2e-${name}-${viewport.name}.png`), animations: 'disabled' });

    test('TEST-006 a link, a reload and a new tab keep the venue, the competition and the team', async ({ page }) => {
      const replay = await install(page);
      const opened = '?venue=lookup-v-Kbely&leagueName=Dorostenci&teamName=Bohemians';
      const written = '?venueName=Kbely&leagueName=Dorostenci&teamName=Bohemians';
      await page.goto(`/${E2E_TEST_SLUG}/matches${opened}`);
      for (const step of ['link', 'reload', 'new-tab']) {
        if (step !== 'link') {
          replay.hold();
          if (step === 'new-tab') await page.evaluate(() => sessionStorage.clear());
          await page.reload();
        }
        await expect(page.locator('.MuiSkeleton-root').first()).toBeVisible({ timeout: 30_000 });
        expect(search(page)).toBe(step === 'link' ? opened : written);
        if (step === 'link') await shot(page, '1-looking');
        replay.release();
        await expect(page.getByText(IN_PERIOD)).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('match-list-pull-previous')).toHaveText('Donačíst předchozí zápasy');
        await expect(venue(page)).toHaveValue('Kbely');
        await expect(chips(page)).toHaveText(['Dorostenci', 'Bohemians']);
        await expect.poll(() => search(page)).toBe(written);
        expect(replay.windows).toEqual([30, 210, 390]);
        expect(await replay.seen()).toEqual([]);
        await shot(page, `2-${step}`);
      }
      await page.getByTestId('match-list-pull-previous').click();
      await expect(page.locator(`#match-item-${id(2)}`)).toBeVisible();
      // The reader's own choice: the list at once, no other window asked for.
      const asked = replay.windows.length;
      await page.getByText('Zrušit filtry').click();
      await expect(page.locator(`#match-item-${id(4)}`)).toBeVisible();
      await expect.poll(() => search(page)).toBe('');
      expect(replay.windows).toHaveLength(asked);
    });

    test('TEST-006 beside a loaded value the nearest later day shows, and nothing before it', async ({ page }) => {
      const replay = await install(page);
      replay.release();
      await page.goto(`/${E2E_TEST_SLUG}/matches?leagueName=Dorostenci&league=lookup-l-Hala`);
      await expect(page.locator(`#match-item-${id(5)}`)).toBeVisible({ timeout: 30_000 });
      await expect(chips(page)).toHaveText(['Dorostenci', 'Hala']);
      await page.reload();
      await expect(page.locator(`#match-item-${id(5)}`)).toBeVisible({ timeout: 30_000 });
      await expect(chips(page)).toHaveText(['Dorostenci', 'Hala']);
      expect(await replay.seen()).toEqual([`match-item-${id(5)}`]);
      await shot(page, '3-later-day');
    });

    test('TEST-006 a value no match names is dropped, the rest of the link applies', async ({ page }) => {
      const replay = await install(page);
      replay.release();
      await page.goto(`/${E2E_TEST_SLUG}/matches?venueName=Nikde&league=lookup-l-Hala`);
      await expect(page.locator(`#match-item-${id(5)}`)).toBeVisible({ timeout: 30_000 });
      await expect(venue(page)).toHaveValue('Všechna hřiště');
      await expect(chips(page)).toHaveText(['Hala']);
      await expect.poll(() => search(page)).toBe('?league=lookup-l-Hala');
      expect(replay.windows).toEqual([30, 210, 390, 570]);
      expect(await replay.seen()).toEqual([`match-item-${id(5)}`]);
    });
  });
}
