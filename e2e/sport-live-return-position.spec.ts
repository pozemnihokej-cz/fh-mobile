/**
 * spec-fan-list-return-position TEST-001 and TEST-003 — in the real fan app, at 390 px and at desktop width: a match
 * opened from deep in the list is, after the arrow and after the browser's back button, where it was on the screen.
 * A list opened from a link in the same tab starts at its top.
 *
 * Convex data comes from the protocol-correct replay, the player's season and the video reads are answered by
 * `page.route`; the tenant lookup is the real read-only Supabase call for the `e2e-test` slug. Nothing is written.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-return-position.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH_DETAIL } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-list-return-position');
const PLAYER = '00000000-0000-4000-8000-0f17e2e10001';
const LIST_URL = `/${E2E_TEST_SLUG}/matches`;
const VIDEO = 'e2eReturn01';

function localTime(dayOffset: number, hours: number): number {
  const d = new Date();
  d.setHours(hours, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}
const id = (day: number, i: number) => `00000000-0000-4000-8000-0000abcf${String(day * 10 + i).padStart(4, '0')}`;
// Six matches a day: every view is several screens long at both sizes.
const LIST = [-17, -10, -3, 0, 1, 2, 3, 4, 5, 6].flatMap((dayOffset, day) =>
  [0, 1, 2, 3, 4, 5].map((i) => ({
    _id: `return_e2e_${day}_${i}`, supabaseId: id(day, i),
    homeTeamName: `Domácí ${day}${i}`, awayTeamName: `Hosté ${day}${i}`,
    homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null,
    status: dayOffset < 0 ? 'completed' : 'scheduled', score: { home: dayOffset < 0 ? 2 : 0, away: 0 },
    date: localTime(dayOffset, 10 + i), location: 'Hostivař', venueId: 'return-v',
    leagueName: i < 4 ? 'Extraliga' : 'Dorost', leagueId: i < 4 ? 'return-l-xl' : 'return-l-dor',
  })),
);
const LATER = id(7, 1); // in four days
const PLAYED = id(2, 1); // three days ago
const GOAL = LIST.find((m) => m.supabaseId === PLAYED)!.date + 600_000;

const card = (page: Page, match: string) => page.locator(`#match-item-${match}`);
const topOf = async (page: Page, match: string) => (await card(page, match).boundingBox())!.y;
const rootTop = (page: Page) => page.evaluate(() => document.getElementById('root')!.scrollTop);

async function install(page: Page, opened: string) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('https://www.youtube.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<body>video</body>' }));
  await page.route(/\/rpc\/public_match_youtube/, (r) => r.fulfill(json([])));
  await page.route(/\/rpc\/public_match_broadcast_starts\b/, (r) =>
    r.fulfill(json([{ match_id: PLAYED, broadcast_id: VIDEO, started_at: GOAL - 900_000, recorded_event_times: [GOAL] }])));
  await page.route(/\/rpc\/public_player_matches\b/, (r) =>
    r.fulfill(json(LIST.map((m) => ({
      person_id: PLAYER, first_name: 'Jan', last_name: 'Vzoroň', season_start: '2026-08-01', season_end: '2027-07-31',
      match_id: m.supabaseId, match_date: m.date, match_status: m.status, club_name: 'Slavia', league_name: 'Extraliga',
      jersey_number: '7', has_timeline: true, events: m.supabaseId === PLAYED ? [{ type: 'goal', minute: 10, card: null, at: GOAL }] : [],
    })))));
  await installConvexReplay(page, { list: LIST, detail: { ...REPLAY_MATCH_DETAIL, supabaseId: opened }, timeline: [], roster: [], liveState: null });
}

const VIEWS: Array<{ name: string; query?: string; earlier?: number; match: string; eventLink?: boolean }> = [
  { name: 'default', match: LATER },
  { name: 'filter', query: '?league=return-l-xl', match: LATER },
  { name: 'earlier days', earlier: 3, match: LATER },
  { name: 'later days from a link', query: `?to=${new Date(localTime(14, 12)).toLocaleDateString('sv-SE')}`, match: LATER },
  { name: 'player', query: `?player=${PLAYER}`, match: PLAYED },
  { name: 'player, event link', query: `?player=${PLAYER}`, match: PLAYED, eventLink: true },
];

test.use({ locale: 'cs-CZ' });

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  for (const view of VIEWS) {
    for (const way of ['arrow', 'browser'] as const) {
      test(`TEST-001 ${view.name}, back by ${way} (${viewport.name})`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await install(page, view.match);
        await page.goto(`${LIST_URL}${view.query ?? ''}`);
        await expect(card(page, view.match)).toBeVisible({ timeout: 30_000 });
        for (let i = 0; i < (view.earlier ?? 0); i++) await page.getByTestId('match-list-pull-previous').click();
        if (view.earlier) await expect(card(page, id(0, 0))).toBeVisible();

        // Once high and once low on the screen: the middle is where it was put before.
        for (const place of [0.25, 0.7]) {
          await card(page, view.match).evaluate((el, at) => {
            document.getElementById('root')!.scrollTop += el.getBoundingClientRect().top - window.innerHeight * at;
          }, place);
          await page.waitForTimeout(150);
          expect(await rootTop(page)).toBeGreaterThan(100);
          const before = await topOf(page, view.match);
          const shot = (when: string) => page.screenshot({
            path: path.join(EVIDENCE, `e2e-${view.name.replace(/\W+/g, '-')}-${way}-${place}-${when}-${viewport.name}.png`),
          });
          if (view.earlier) await shot('1-before');

          // By the mouse: `locator.click()` may scroll the list first, and then the place is another one.
          const target = card(page, view.match);
          const box = (await (view.eventLink ? target.getByTestId('player-event-play') : target.getByText('Domácí')).boundingBox())!;
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await expect(page.getByTestId('match-detail-back')).toBeVisible();
          await page.waitForTimeout(200);
          if (way === 'arrow') await page.getByTestId('match-detail-back').click();
          else await page.goBack();

          await expect(card(page, view.match)).toBeVisible();
          await page.waitForTimeout(600); // everything that arrives late has arrived
          expect(Math.abs((await topOf(page, view.match)) - before)).toBeLessThanOrEqual(2);
          if (view.earlier) await shot('2-after');
        }
      });
    }
  }

  test(`TEST-003 the list opened from the navigation starts at the top (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: 500 });
    await install(page, LATER);
    await page.goto(LIST_URL);
    await card(page, LATER).scrollIntoViewIfNeeded({ timeout: 30_000 });
    await card(page, LATER).getByText('Domácí').click();
    await expect(page.getByTestId('match-detail-back')).toBeVisible();
    await page.evaluate(() => document.getElementById('root')!.scrollTo(0, 1e6));
    expect(await rootTop(page)).toBeGreaterThan(0);
    await page.getByTestId('fan-nav-matches').click();
    await expect(card(page, LATER)).toBeVisible();
    await page.waitForTimeout(600);
    expect(await rootTop(page)).toBe(0);
  });

  test(`TEST-003 a link opened in the same tab starts at the top (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await install(page, LATER);
    await page.goto(LIST_URL);
    await card(page, LATER).scrollIntoViewIfNeeded({ timeout: 30_000 });
    await card(page, LATER).getByText('Domácí').click();
    await expect(page.getByTestId('match-detail-back')).toBeVisible();
    await page.goto(`${LIST_URL}?league=return-l-xl`);
    await expect(card(page, LATER)).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(600);
    expect(await rootTop(page)).toBe(0);
  });
}
