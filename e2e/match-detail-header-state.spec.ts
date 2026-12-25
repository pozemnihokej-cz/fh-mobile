/**
 * spec-fan-header-state TEST-004 (Spec-AC-05) — in the real fan app, at 390 px and at desktop width, the header of the
 * match detail names the state of the match as the list does, and agrees with the video chip after the end of play.
 *
 * Tenant safety as in match-detail-video-label.spec.ts: only the `e2e-test` slug (a real read-only lookup); the match,
 * clock and timeline come from the Convex replay, the stream reads are answered here. Nothing is written.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/match-detail-header-state.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH_DETAIL } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-header-state');
const ID = REPLAY_MATCH_DETAIL.supabaseId;
const MIN = 60_000;
const now = Date.now();
const started = (min: number) => ({ status: 'in_progress', date: now - min * MIN, startedAt: now - min * MIN, homeScore: 2, awayScore: 1, config: { partType: 'Q', gameTime: 15 } });
const clock = (sinceMin: number) => ({ matchId: ID, phase: '4Q', time: 900, running: true, started: new Date(now - sinceMin * MIN).toISOString(), updatedAt: now - sinceMin * MIN });

/** `slot`: the chip in the place of the clock, null = the clock itself. */
const CASES = [
  { name: 'playing', match: started(70), live: clock(5), facts: null, header: 'HRAJE SE', slot: null, video: null },
  { name: 'on-air', match: started(70), live: clock(5), facts: { started: true, ended: false }, header: 'ŽIVĚ', slot: null, video: 'ŽIVĚ' },
  { name: 'play-over', match: started(80), live: clock(40), facts: { started: true, ended: false }, header: 'ČEKÁ NA UZAVŘENÍ', slot: null, video: 'ZÁZNAM' },
  { name: 'play-over-no-video', match: started(80), live: clock(40), facts: null, header: 'ČEKÁ NA UZAVŘENÍ', slot: null, video: null },
  { name: 'never-closed', match: started(300), live: clock(200), facts: null, header: 'UKONČENO', slot: 'UKONČENO', video: null },
  { name: 'closed', match: {}, live: null, facts: { started: true, ended: true }, header: 'KONEC ZÁPASU', slot: 'KONEC ZÁPASU', video: 'ZÁZNAM' },
];

test.use({ locale: 'cs-CZ' });

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  for (const c of CASES) {
    test(`TEST-004 ${c.name} (${viewport.name})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      await page.route('https://www.youtube.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<body style="background:#111;color:#fff">video</body>' }));
      await page.route(/\/rpc\/public_match_youtube_streams\b/, (r) => r.fulfill(json(c.facts ? [{ match_id: ID, broadcast_id: 'e2eVideo001', youtube_url: null, status: 'ready' }] : [])));
      await page.route(/\/rpc\/public_match_youtube_stream_states\b/, (r) => r.fulfill(json([{ match_id: ID, ...c.facts }])));
      await page.route(/\/rpc\/public_match_broadcast_starts\b/, (r) => r.fulfill(json([])));
      await installConvexReplay(page, {
        detail: { ...REPLAY_MATCH_DETAIL, leagueName: 'Extraliga mužů hala', externalId: '80129', ...c.match }, liveState: c.live, timeline: [], roster: [],
      });
      // Every state the header ever shows, from the first draw on.
      await page.addInitScript(() => {
        const seen: string[] = ((window as unknown as { __states: string[] }).__states = []);
        new MutationObserver(() => {
          const line = [...document.querySelectorAll('span')].find((el) => el.textContent?.startsWith('Extraliga mužů hala · #80129'));
          const state = line?.textContent?.split(' · ')[2];
          if (state && !seen.includes(state)) seen.push(state);
        }).observe(document, { childList: true, subtree: true, characterData: true });
      });
      await page.goto(`/${E2E_TEST_SLUG}/matches/${ID}`);

      const header = page.getByText('Extraliga mužů hala · #80129');
      await expect.poll(() => header.evaluate((el: HTMLElement) => el.innerText), { timeout: 30_000 })
        .toBe(`EXTRALIGA MUŽŮ HALA · #80129 · ${c.header}`);
      const box = (await header.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      const [r, g, b] = await page.getByTestId('match-detail-header-score').evaluate((el) => getComputedStyle(el).color.match(/[\d.]+/g)!.map(Number));
      expect(r > g + 40 && r > b + 40).toBe(c.header === 'HRAJE SE' || c.header === 'ŽIVĚ');

      const card = page.getByTestId('match-detail-scoreboard');
      if (c.slot === null) await expect(card.getByTestId('match-clock')).toBeVisible();
      else expect((await card.innerText()).split('\n')).toContain(c.slot);
      const video = page.getByTestId('match-youtube-status');
      if (c.video) await expect(video).toHaveText(c.video);
      else await expect(video).toHaveCount(0);

      expect(await page.evaluate(() => (window as unknown as { __states: string[] }).__states.map((s) => s.toUpperCase()))).toEqual([c.header]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: path.join(EVIDENCE, `e2e-${c.name}-${viewport.name}.png`) });
    });
  }
}
