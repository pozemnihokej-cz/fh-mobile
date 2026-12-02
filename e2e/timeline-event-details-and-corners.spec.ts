import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { installConvexReplay } from './utils/convexReplay';

const MATCH = '00000000-0000-4000-8000-00000000d001';
const TENANT = '00000000-0000-4000-8000-00000000d002';
const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:4318';
const reason = `<img src=x onerror=alert(1)> & ${'C'.repeat(500)}`;
const injury = `<script>alert(1)</script> & ${'I'.repeat(500)}`;
let server: ChildProcess | undefined;

test.beforeAll(async () => {
  if (process.env.E2E_BASE_URL) return;
  server = spawn('pnpm', ['exec', 'vite', '--host', '127.0.0.1', '--port', '4318', '--strictPort'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, VITE_SUPABASE_URL: `${BASE}`, VITE_SUPABASE_ANON_KEY: 'synthetic-anon-key', VITE_CONVEX_URL: 'http://127.0.0.1:4320', VITE_ENABLE_FAN_YOUTUBE_PREVIEW: 'false' },
    stdio: 'pipe',
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Fixture Vite server exited ${server.exitCode}`);
    try { if ((await fetch(BASE)).ok) return; } catch { /* Wait for the local fixture server. */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Fixture Vite server did not start');
});
test.afterAll(() => { server?.kill('SIGTERM'); });

for (const lng of ['cs', 'en'] as const) for (const width of [390, 1280]) {
  test.describe(`TEST-007 timeline event details ${lng} ${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, locale: lng === 'cs' ? 'cs-CZ' : 'en-US' });
    test('literal descriptions wrap below localized captions without hiding metadata', async ({ page }) => {
      test.setTimeout(60_000);
      await page.addInitScript((language) => localStorage.setItem('i18nextLng', language), lng);
      // Every backend read is a synthetic response; the Convex socket is a protocol replay sink.
      await page.route('**/rest/v1/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        await route.fulfill({ json: path.endsWith('/tenants') ? { id: TENANT, slug: 'e2e-test', name: 'Synthetic timeline' } : [] });
      });
      await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
      await page.route('**/auth/v1/**', (route) => route.fulfill({ json: {} }));
      const now = Date.now();
      const row = (id: string, type: string, side: string, minute: number, event?: Record<string, unknown>) => ({
        _id: id, _creationTime: now, matchId: MATCH, type, side, minute, phase: '1Q', time: minute * 60, createdAt: now,
        ...(event ? { event, playerName: id === 'card' ? '7 - Synthetic Player' : '8 - Fixture Player' } : {}),
      });
      await installConvexReplay(page, {
        detail: { _id: 'synthetic-detail', supabaseId: MATCH, homeTeamName: 'Alpha', awayTeamName: 'Bravo',
          homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null, homeTeamLogo: null, awayTeamLogo: null,
          leagueName: 'Synthetic league', location: 'Fixture pitch', date: now, startedAt: now - 60_000, status: 'in_progress',
          homeScore: 0, awayScore: 0, hasPlayRecord: true, config: { partType: 'Q', gameTime: 15, pauseTimes: [2, 10, 2] } },
        liveState: { phase: '1Q', time: 600, running: false, cornerRunning: false }, roster: [],
        timeline: [row('home-corner', 'corner', 'home', 2), row('away-corner', 'corner', 'away', 3), row('card', 'card', 'home', 4, { card: 'yellow', duration: 300, reason }), row('injury', 'injury', 'away', 5, { note: injury }), row('permanent', 'card', 'away', 3, { card: 'red', duration: 3600 })],
      });
      await page.goto(`${BASE}/e2e-test/matches/${MATCH}`);
      const card = page.getByTestId('timeline-event-card');
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('timeline-description-card')).toHaveText(reason);
      await expect(page.getByTestId('timeline-description-injury')).toHaveText(injury);
      await expect(page.getByTestId('timeline-caption-card')).toHaveText(lng === 'cs' ? 'Žlutá karta, 5′' : 'Yellow card, 5′');
      await expect(page.getByTestId('timeline-caption-injury')).toHaveText(lng === 'cs' ? 'ÚRAZ' : 'INJURY');
      await expect(page.getByTestId('timeline-phase-1Q')).toHaveText(lng === 'cs' ? '1. ČTVRTINA' : '1ST QUARTER');
      for (const [id, initial, team, minute] of [['home-corner', 'A', 'Alpha', "2'"], ['away-corner', 'B', 'Bravo', "3'"]]) {
        const corner = page.getByTestId(`timeline-event-${id}`);
        await expect(corner).toContainText(lng === 'cs' ? 'Trestný roh' : 'Penalty corner');
        await expect(page.getByTestId(`timeline-team-${id}`)).toHaveText(initial);
        const accessible = await corner.ariaSnapshot();
        expect(accessible).toContain(lng === 'cs' ? 'Trestný roh' : 'Penalty corner');
        expect(accessible).toContain(team);
        expect(accessible).toContain(minute);
        await expect(page.getByTestId(`timeline-team-${id}`)).toHaveAttribute('aria-label', team);
        await expect(corner.getByRole('button')).toHaveCount(0);
      }
      await expect(card).toContainText(lng === 'cs' ? 'BĚŽÍ TREST: zbývá 4:00' : 'SUSPENSION: 4:00 left');
      const permanent = page.getByTestId('timeline-event-permanent');
      const permanentLabel = lng === 'cs' ? 'TRVALÉ VYLUČENÍ' : 'PERMANENT EXCLUSION';
      await expect(permanent).toContainText(permanentLabel);
      expect(await permanent.ariaSnapshot()).toContain(permanentLabel);
      expect(await card.ariaSnapshot()).toContain(lng === 'cs' ? 'BĚŽÍ TREST: zbývá 4:00' : 'SUSPENSION: 4:00 left');
      for (const id of ['card', 'injury']) {
        const bounds = await page.getByTestId(`timeline-event-${id}`).evaluate((el) => {
          const box = el.getBoundingClientRect();
          const description = el.querySelector('[data-testid^="timeline-description-"]')!;
          const caption = el.querySelector('[data-testid^="timeline-caption-"]')!;
          const minute = el.querySelector('[data-testid^="timeline-minute-"]')!;
          const details = description.getBoundingClientRect();
          return { row: box.toJSON(), details: details.toJSON(), caption: caption.getBoundingClientRect().toJSON(), minute: minute.getBoundingClientRect().toJSON(), overflow: el.scrollWidth > el.clientWidth, textOverflow: description.scrollWidth > description.clientWidth, injected: description.querySelectorAll('img,script').length, chips: Array.from(el.querySelectorAll('.MuiChip-root')).map(chip => chip.getBoundingClientRect().toJSON()) };
        });
        console.log(`[TEST-007] ${lng} ${width}px ${id}: ${JSON.stringify(bounds)}`);
        expect(bounds.overflow).toBe(false); expect(bounds.textOverflow).toBe(false); expect(bounds.injected).toBe(0);
        expect(bounds.details.top).toBeGreaterThanOrEqual(bounds.caption.bottom);
        expect(bounds.details.right).toBeLessThanOrEqual(bounds.row.right);
        expect(bounds.minute.left).toBeGreaterThanOrEqual(bounds.row.left);
        expect(bounds.minute.right).toBeLessThanOrEqual(bounds.row.right);
        for (const chip of bounds.chips) { expect(chip.left).toBeGreaterThanOrEqual(bounds.row.left); expect(chip.right).toBeLessThanOrEqual(bounds.row.right); }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: fileURLToPath(new URL(`../../../docs/ai/tdd/live-timeline-event-details-and-corners/e2e-${lng}-${width}.png`, import.meta.url)), fullPage: true });
    });
  });
}
