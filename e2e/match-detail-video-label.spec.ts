/**
 * spec-fan-detail-video-label TEST-004 (Spec-AC-04) — in the real fan app, at 390 px and at desktop width, the chip
 * beside "Video přenos" names the state of the broadcast: ZÁZNAM, ŽIVĚ (red), NAPLÁNOVÁNO, or no chip.
 *
 * Tenant safety: only the `e2e-test` slug, whose tenant lookup is a real read-only Supabase call. The match, clock and
 * timeline come from the Convex replay and the stream reads are answered by `page.route`: nothing is written anywhere
 * and YouTube is not contacted. The stored status is `ready` in every case, as on production.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree:
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/match-detail-video-label.spec.ts --workers=2
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay, REPLAY_MATCH_DETAIL } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-detail-video-label');
const ID = REPLAY_MATCH_DETAIL.supabaseId;
const MIN = 60_000;
const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

const playing = { status: 'in_progress', date: now - 70 * MIN, startedAt: now - 70 * MIN, config: { partType: 'Q', gameTime: 15 } };
const clock = (sinceMin: number) => ({ matchId: ID, phase: '4Q', time: 900, running: true, started: iso(now - sinceMin * MIN), updatedAt: now - sinceMin * MIN });
const CASES = [
  { name: 'recording', label: 'ZÁZNAM', match: {}, facts: { started: true, ended: true }, live: null },
  { name: 'recording-no-end', label: 'ZÁZNAM', match: {}, facts: { started: true, ended: false }, live: null },
  { name: 'live', label: 'ŽIVĚ', match: playing, facts: { started: true, ended: false }, live: clock(5) },
  { name: 'after-play', label: 'ZÁZNAM', match: playing, facts: { started: true, ended: false }, live: clock(40) },
  { name: 'planned', label: 'NAPLÁNOVÁNO', match: { status: 'scheduled', date: now + 90 * MIN, startedAt: null, score: { home: 0, away: 0 } }, facts: { started: false, ended: false }, live: null },
  { name: 'never-started', label: null, match: {}, facts: { started: false, ended: false }, live: null },
];

async function openDetail(page: Page, c: (typeof CASES)[number]) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('https://www.youtube.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<body style="background:#111;color:#fff">video</body>' }));
  await page.route(/\/rpc\/public_match_youtube_streams\b/, (r) => r.fulfill(json([{ match_id: ID, broadcast_id: 'e2eVideo001', youtube_url: null, status: 'ready' }])));
  await page.route(/\/rpc\/public_match_youtube_stream_states\b/, (r) => r.fulfill(json([{ match_id: ID, ...c.facts }])));
  await page.route(/\/rpc\/public_match_broadcast_starts\b/, (r) => r.fulfill(json([])));
  await installConvexReplay(page, { detail: { ...REPLAY_MATCH_DETAIL, ...c.match }, liveState: c.live, timeline: [], roster: [] });
  await page.goto(`/${E2E_TEST_SLUG}/matches/${ID}`);
  await expect(page.getByTestId('match-youtube-iframe')).toBeVisible({ timeout: 30_000 });
}

test.use({ locale: 'cs-CZ' });

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  for (const c of CASES) {
    test(`TEST-004 ${c.name} (${viewport.name})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const facts = page.waitForResponse(/public_match_youtube_stream_states/);
      await openDetail(page, c);
      await facts;
      const chip = page.getByTestId('match-youtube-status');
      if (c.label) {
        await expect(chip).toHaveText(c.label);
        const box = (await chip.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        const [r, g, b] = await chip.evaluate((el) => getComputedStyle(el).color.match(/[\d.]+/g)!.map(Number));
        expect(r > g + 40 && r > b + 40).toBe(c.label === 'ŽIVĚ');
      } else {
        await page.waitForTimeout(500);
        await expect(chip).toHaveCount(0);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.getByTestId('match-youtube-preview').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(EVIDENCE, `e2e-${c.name}-${viewport.name}.png`) });
    });
  }
}
