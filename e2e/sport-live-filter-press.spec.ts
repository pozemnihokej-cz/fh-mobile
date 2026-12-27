/**
 * spec-fan-filter-press — in the real fan app, at 390 px and at desktop width: with the focus in a competition or team
 * filter that shows more than three choices, the first press on anything outside the field works, by mouse and by touch.
 * The field folds to three choices and "+N" once the press is over. jsdom has no layout, so only a browser shows this.
 *
 * Also the empty list: filters that no loaded match passes offer the older matches.
 *
 * Convex data comes from the protocol-correct replay; the tenant lookup is the real read-only Supabase call for the
 * `e2e-test` slug. Nothing is written anywhere.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-filter-press.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-filter-press');

function localTime(dayOffset: number, hours: number): number {
  const d = new Date();
  d.setHours(hours, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}
const iso = (dayOffset: number) => new Date(localTime(dayOffset, 12)).toLocaleDateString('sv-SE');
const id = (n: number) => `00000000-0000-4000-8000-0000abf0${String(n).padStart(4, '0')}`;
const LEAGUES = ['Extraliga mužů', 'Extraliga žen', '1. liga mužů', 'Dorostenci', 'Mladší žáci'];
const TEAMS = LEAGUES.map((_, i) => `Domácí oddíl ${i + 1}`);
const ROW = (n: number, dayOffset: number, league: number, location = 'Hostivař') => ({
  _id: `press_e2e_${n}`, supabaseId: id(n),
  homeTeamName: TEAMS[league], awayTeamName: `Hosté ${n}`,
  homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null,
  status: dayOffset < 0 ? 'completed' : 'scheduled', score: { home: 1, away: 0 },
  date: localTime(dayOffset, 9 + league), location, venueId: `press-v-${location}`,
  leagueName: LEAGUES[league], leagueId: `press-l-${league}`,
});
const LIST = [
  ROW(1, -300, 1, 'Kbely'), // "Extraliga žen" in Kbely: only here, two windows further back
  ...LEAGUES.map((_, i) => ROW(10 + i, -5, i)),
  ...LEAGUES.map((_, i) => ROW(20 + i, 2, i)),
  ROW(30, 3, 0, 'Kbely'),
];

const field = (page: Page, filter: 'league' | 'team') => page.getByTestId(`${filter}-filter-autocomplete`);
const input = (page: Page, filter: 'league' | 'team') => field(page, filter).getByRole('combobox');
const chips = (page: Page, filter: 'league' | 'team') => field(page, filter).getByTestId('filter-selection-chip');
const earlier = (page: Page) => page.getByTestId('match-list-pull-previous');
const search = (page: Page) => new URL(page.url()).search;

async function openList(page: Page, query = '') {
  let gate = Promise.resolve();
  await installConvexReplay(page, {
    list: ({ fromDate }) => LIST.filter((m) => m.date >= fromDate), earliestDate: LIST[0].date, hold: () => gate,
  });
  await page.goto(`/${E2E_TEST_SLUG}/matches${query}`);
  await expect(page.getByTestId('timeline-day').first()).toBeVisible({ timeout: 30_000 });
  return {
    close: () => {
      let open!: () => void;
      gate = new Promise<void>((resolve) => { open = resolve; });
      return () => { gate = Promise.resolve(); open(); };
    },
  };
}

type Pointer = 'mouse' | 'touch';
const centre = async (target: Locator) => {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** One press at the place where the target is seen before it, without Playwright's waiting and retrying. */
async function press(page: Page, pointer: Pointer, target: Locator) {
  return pressAt(page, pointer, await centre(target));
}
async function pressAt(page: Page, pointer: Pointer, { x, y }: { x: number; y: number }) {
  if (pointer === 'touch') return page.touchscreen.tap(x, y);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

/** All five values of one filter chosen, the focus still in it: every chip shows. */
async function pickAll(page: Page, filter: 'league' | 'team') {
  for (const option of filter === 'league' ? LEAGUES : TEAMS) {
    await input(page, filter).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  }
  await expect(input(page, filter)).toBeFocused();
  await expect(chips(page, filter)).toHaveCount(5);
  await expect(page.getByRole('listbox')).toHaveCount(0);
}
async function expectFolded(page: Page, filter: 'league' | 'team') {
  await expect(chips(page, filter)).toHaveCount(3);
  await expect(field(page, filter).getByText('+2', { exact: true })).toBeVisible();
}

test.use({ locale: 'cs-CZ', timezoneId: 'Europe/Prague' });

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  for (const pointer of ['mouse', 'touch'] as const) {
    test.describe(`${viewport.name}, ${pointer}`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: pointer === 'touch' });

      test('TEST-001 the first press on the button below the filters opens the day', async ({ page }) => {
        await openList(page);
        await pickAll(page, 'league');
        await page.screenshot({ path: path.join(EVIDENCE, `e2e-focused-${viewport.name}-${pointer}.png`) });
        await press(page, pointer, earlier(page));
        await expect(page.locator(`#match-item-${id(10)}`)).toBeVisible({ timeout: 2_000 });
        await expect.poll(() => search(page)).toContain(`from=${iso(-5)}`);
        await expectFolded(page, 'league');
        await page.screenshot({ path: path.join(EVIDENCE, `e2e-folded-${viewport.name}-${pointer}.png`) });
      });

      test('TEST-001 the first press on a match opens it', async ({ page }) => {
        await openList(page);
        await pickAll(page, 'league');
        // Near the lower edge of the card: a shift of the page by one line of chips is enough to miss it.
        const card = page.locator(`#match-item-${id(20)}`);
        await card.scrollIntoViewIfNeeded();
        const box = (await card.boundingBox())!;
        await pressAt(page, pointer, { x: box.x + box.width / 2, y: box.y + box.height - 8 });
        await expect(page).toHaveURL(new RegExp(`/matches/${id(20)}`));
      });

      test('TEST-002 the field folds after a press that opens nothing, and at once after Tab', async ({ page }) => {
        await openList(page);
        await pickAll(page, 'league');
        if (pointer === 'mouse') {
          // Pressed on the button, released beside it.
          const { x, y } = await centre(earlier(page));
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x, y + 120, { steps: 3 });
          await expect(chips(page, 'league')).toHaveCount(5);
          await page.mouse.up();
          await expectFolded(page, 'league');
          // A native drag of a link has no mouseup.
          await input(page, 'league').click();
          await page.keyboard.press('Escape');
          await expect(chips(page, 'league')).toHaveCount(5);
          await page.getByRole('link', { name: 'Živě' }).first().hover();
          await page.mouse.down();
          await page.mouse.move(x, y, { steps: 5 });
          await page.mouse.up();
          await page.mouse.move(x + 5, y);
          await expectFolded(page, 'league');
          expect(new URL(page.url()).pathname).toBe(`/${E2E_TEST_SLUG}/matches`);
        } else {
          // A touch that scrolls is no press: the focus and the open field stay.
          await page.setViewportSize({ width: viewport.width, height: 500 }); // short enough for the page to scroll
          const { x, y } = await centre(earlier(page));
          const client = await page.context().newCDPSession(page);
          const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
            client.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
          await touch('touchStart', y);
          for (let i = 1; i <= 8; i++) await touch('touchMove', y - i * 20);
          await touch('touchEnd');
          await expect.poll(() => page.evaluate(() => document.getElementById('root')!.scrollTop)).toBeGreaterThan(0);
          await expect(input(page, 'league')).toBeFocused();
          await expect(chips(page, 'league')).toHaveCount(5);
        }
        await expect(page.locator(`#match-item-${id(10)}`)).toHaveCount(0);
        // The keyboard leads from the text to a choice; the press after it works and folds the field as well.
        await input(page, 'league').focus();
        await page.keyboard.press('ArrowLeft');
        await expect(chips(page, 'league').last()).toBeFocused();
        await press(page, pointer, earlier(page));
        await expect(page.locator(`#match-item-${id(10)}`)).toBeVisible();
        await expectFolded(page, 'league');
        await input(page, 'league').focus();
        await expect(chips(page, 'league')).toHaveCount(5);
        await page.keyboard.press('Tab');
        await expect(input(page, 'league')).not.toBeFocused();
        await expectFolded(page, 'league');
      });

      test('TEST-002 a press from one filter into the other', async ({ page }) => {
        await openList(page);
        await pickAll(page, 'team');
        await pickAll(page, 'league');
        await expectFolded(page, 'team');
        await press(page, pointer, input(page, 'team'));
        await expect(input(page, 'team')).toBeFocused();
        await expect(chips(page, 'team')).toHaveCount(5);
        await expectFolded(page, 'league');
        // Its options are open and stand at the field, also after the other field has folded.
        const list = page.getByRole('listbox');
        await expect(list).toBeVisible();
        const [fieldBox, listBox] = [(await field(page, 'team').boundingBox())!, (await list.boundingBox())!];
        const gap = Math.min(
          Math.abs(listBox.y - fieldBox.y - fieldBox.height),
          Math.abs(fieldBox.y - listBox.y - listBox.height),
        );
        expect(gap).toBeLessThan(12);
        expect(search(page).match(/teamName=/g)).toHaveLength(5); // no chip was removed by the press
      });
    });
  }
  test(`TEST-006 filters without a loaded match offer the older one (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const answers = await openList(page);
    const card = page.locator(`#match-item-${id(1)}`);
    const text = page.getByText('V načteném období nejsou pro zvolené filtry žádné zápasy.');
    const shot = (name: string) =>
      page.screenshot({ path: path.join(EVIDENCE, `e2e-empty-${name}-${viewport.name}.png`), animations: 'disabled' });
    await page.getByLabel('Filtrovat podle hřiště').click();
    await page.getByRole('option', { name: 'Kbely', exact: true }).click();
    await input(page, 'league').click();
    await page.getByRole('option', { name: LEAGUES[1], exact: true }).click();
    await expect(text).toBeVisible();
    await page.reload(); // the same view from the address and the session
    await expect(text).toBeVisible({ timeout: 30_000 });
    await expect(earlier(page)).toHaveText('Donačíst předchozí zápasy');
    await shot('1');

    // From here to the found day the page is never without the text or a day, not even for one frame.
    await page.evaluate(() => {
      const w = window as unknown as { gaps: number };
      w.gaps = 0;
      new MutationObserver(() => {
        const shown = document.querySelector('[data-testid="timeline-day"]') ?? document.body.innerText.includes('V načteném období');
        if (!shown) w.gaps += 1;
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    const release = answers.close();
    const before = [await earlier(page).boundingBox(), await text.boundingBox()];
    await press(page, 'mouse', earlier(page));
    await expect(earlier(page)).toHaveText('Načítám předchozí zápasy…');
    expect([await earlier(page).boundingBox(), await text.boundingBox()]).toEqual(before);
    await shot('2-loading');
    release();
    await expect(card).toBeVisible();
    await expect(text).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { gaps: number }).gaps)).toBe(0);
    await expect.poll(() => search(page)).toContain(`&from=${iso(-300)}`);
    await page.reload();
    await expect(card).toBeVisible({ timeout: 30_000 });
  });

  test(`TEST-006 filters without any match: a notice, then no button (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openList(page);
    await page.goto(`/${E2E_TEST_SLUG}/matches?venue=press-v-Kbely&league=press-l-4`);
    await expect(earlier(page)).toHaveText('Donačíst předchozí zápasy', { timeout: 30_000 });
    await press(page, 'mouse', earlier(page));
    await expect(page.getByText('Starší zápasy už nejsou.')).toBeVisible();
    await expect(earlier(page)).toHaveCount(0);
    await expect(page.getByText('Pro zvolenou kombinaci filtrů se nekonají žádné zápasy.')).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, `e2e-empty-3-none-${viewport.name}.png`), animations: 'disabled' });
  });
}
