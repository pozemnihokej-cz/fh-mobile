/**
 * spec-fan-match-list-player-filter TEST-010 — the "Hráč" filter in the real fan app at 390 px and at desktop width:
 * search (diacritics, word order, two people with one name), the player's season, a goal opened in the video, the way
 * back, and the shared link.
 *
 * The player and video reads are REAL: anon PostgREST -> `public_player_matches` / `public_match_broadcast_starts` on
 * the local TEST stack. The rows they need are written for the `e2e-test` tenant only, under fixed ids of this spec,
 * and removed afterwards. Match rows of the list come from the Convex replay. YouTube is not contacted.
 *
 * Run from apps/fh-mobile against a dev server serving THIS tree (the database needs this ride's migration):
 *   E2E_BASE_URL=http://localhost:<port> npx playwright test e2e/sport-live-player-filter.spec.ts --workers=2
 */
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E_TEST_SLUG } from './utils/mockAuth';
import { installConvexReplay } from './utils/convexReplay';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(HERE, '../../../docs/ai/tdd/fan-match-list-player-filter');
const TENANT = '00000000-0000-4000-8000-000000000002';
const uuid = (kind: number, n: number) => `00000000-0000-4000-8000-0f17e2e${kind}${String(n).padStart(4, '0')}`;
const JAN = uuid(1, 1);
const JAN2 = uuid(1, 2);
const SLAVIA = uuid(4, 1);
const PRAGA = uuid(4, 2);
const LEAGUE = uuid(5, 1);
const m = (n: number) => uuid(2, n);
const VIDEO = 'e2ePlayer01';

/** Dates inside the active season of the e2e-test tenant (2025-2026), so its season is read, not changed. */
const at = (day: string, time = '15:00') => Date.parse(`${day}T${time}:00+02:00`);
const MATCHES = [
  { n: 1, date: at('2026-05-16'), away: 'Kbely', score: [3, 1], ours: true },
  { n: 2, date: at('2026-04-25'), away: 'Bohemka', score: [4, 0], ours: true },
  { n: 3, date: at('2025-10-11'), away: 'Litice', score: [1, 2], ours: true },
  { n: 4, date: at('2026-05-17'), away: 'Rakovník', score: [2, 2], ours: false },
];
const KICKOFF = MATCHES[0].date;
const RECORDING_START = KICKOFF - 600_000;
const GOAL = KICKOFF + 12 * 60_000;
const GOAL2 = KICKOFF + 50 * 60_000;
const CARD = KICKOFF + 60 * 60_000;
const AFTER_END = KICKOFF + 5 * 3_600_000;

/** The TEST database container's own credentials; nothing is read out of it. */
function sql(text: string) {
  execFileSync(
    'docker',
    ['exec', '-i', process.env.SUPABASE_DB_CONTAINER ?? 'docker-fh-postgres-1', 'sh', '-c',
      'PGPASSWORD="$POSTGRES_PASSWORD" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U supabase_admin -d supabase'],
    { input: text, stdio: ['pipe', 'pipe', 'pipe'] },
  );
}
const q = (v: unknown) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const insert = (table: string, rows: Record<string, unknown>[]) =>
  rows.map((r) => {
    const row = { tenant_id: TENANT, ...r };
    return `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')});`;
  }).join('\n');
const REMOVE = `
  DELETE FROM youtube_streams WHERE tenant_id = '${TENANT}' AND id::text LIKE '00000000-0000-4000-8000-0f17e2e%';
  DELETE FROM match_timeline WHERE tenant_id = '${TENANT}' AND match_id::text LIKE '00000000-0000-4000-8000-0f17e2e%';
  DELETE FROM match_players WHERE tenant_id = '${TENANT}' AND match_id::text LIKE '00000000-0000-4000-8000-0f17e2e%';
  DELETE FROM matches WHERE tenant_id = '${TENANT}' AND id::text LIKE '00000000-0000-4000-8000-0f17e2e%';
  DELETE FROM person_external_identities WHERE tenant_id = '${TENANT}' AND person_id::text LIKE '00000000-0000-4000-8000-0f17e2e%';
  DELETE FROM persons WHERE tenant_id = '${TENANT}' AND id::text LIKE '00000000-0000-4000-8000-0f17e2e%';
  DELETE FROM teams WHERE tenant_id = '${TENANT}' AND id::text LIKE '00000000-0000-4000-8000-0f17e2e%';
  DELETE FROM leagues WHERE tenant_id = '${TENANT}' AND id::text LIKE '00000000-0000-4000-8000-0f17e2e%';`;

const roster = (n: number, person: string, name: string, jersey: string, extra = {}) =>
  ({ match_id: m(n), external_player_id: `e2e-${person}`, team_id: SLAVIA, side: 'home', name, jersey_number: jersey, role: 'player', ...extra });
const event = (n: number, extra: Record<string, unknown>) =>
  ({ id: uuid(3, (event.seq += 1)), match_id: m(n), phase: 'Q1', side: 'home', type: 'G', ...extra });
event.seq = 0;

const FIXTURE = [
  'BEGIN;',
  REMOVE,
  insert('leagues', [{ id: LEAGUE, name: 'E2E Extraliga mužů', active: 'true' }]),
  insert('teams', [{ id: SLAVIA, name: 'E2E Slavia', short_name: 'Slavia' }, { id: PRAGA, name: 'E2E Praga', short_name: 'Praga' }]),
  insert('persons', [
    { id: JAN, first_name: 'Jan', last_name: 'Vzoroň', is_active: 'true' },
    { id: JAN2, first_name: 'Jan', last_name: 'Vzoroň', is_active: 'true' },
  ]),
  insert('person_external_identities', [JAN, JAN2].map((id) => ({ person_id: id, provider: 'sportspress', external_id: `e2e-${id}` }))),
  insert('matches', MATCHES.map((x) => ({ id: m(x.n), home_team_id: SLAVIA, away_team_id: PRAGA, league_id: LEAGUE, date: x.date, location: 'Hostivař', status: 'completed' }))),
  insert('match_players', [
    roster(1, JAN, 'Vzoroň Jan', '7'), roster(2, JAN, 'Vzoroň Jan', '7'), roster(3, JAN, 'Vzoroň Jan', '7'),
    roster(4, JAN2, 'Vzoroň Jan', '14', { team_id: PRAGA, side: 'guest' }),
  ]),
  insert('match_timeline', [
    event(1, { minute: 12, player_name: '7 - Jan Vzoroň', timestamp: GOAL }),
    event(1, { minute: 41, player_name: '7 - Jan Vzoroň', timestamp: GOAL2 }),
    event(1, { minute: 48, type: 'C', player_name: '7 - Jan Vzoroň', timestamp: CARD, event: '{"card":"yellow","duration":300}' }),
    event(1, { minute: 25, side: 'guest', player_name: '9 - Příklad Adam', timestamp: KICKOFF + 25 * 60_000 }),
    event(1, { minute: 55, player_name: '7 - Jan Vzoroň', timestamp: AFTER_END }),
    event(2, { minute: 27, player_name: '7 - Jan Vzoroň', timestamp: MATCHES[1].date + 1_600_000 }),
    event(3, { minute: 5, side: 'guest', player_name: '9 - Příklad Adam', timestamp: null }),
  ]),
  insert('youtube_streams', [{
    id: uuid(6, 1), match_id: m(1), broadcast_id: VIDEO, status: 'complete', is_current: 'true', stream_started_at: RECORDING_START, ended_at: KICKOFF + 2 * 3_600_000,
  }]),
  'COMMIT;',
].join('\n');

const replayRow = (x: (typeof MATCHES)[number]) => ({
  _id: `player_e2e_${x.n}`, supabaseId: m(x.n), date: x.date, status: 'completed',
  homeTeamName: 'Slavia', awayTeamName: x.away, homeClubName: null, awayClubName: null, homeClubLogo: null, awayClubLogo: null, homeTeamLogo: null, awayTeamLogo: null,
  score: { home: x.score[0], away: x.score[1] }, hasPlayRecord: false, resultHomeScore: x.score[0], resultAwayScore: x.score[1], location: 'Hostivař', venueId: 'player-v', leagueName: 'Extraliga mužů', leagueId: LEAGUE,
});
const timelineRow = (id: string, minute: number, playerName: string, timestamp: number, extra = {}) =>
  ({ _id: id, type: 'goal', side: 'home', minute, playerName, phase: minute > 30 ? '3Q' : '1Q', time: minute * 60, timestamp, ...extra });

async function open(page: Page, url: string) {
  // The recording itself is not the subject: the frame's address is.
  await page.route('https://www.youtube.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<body style="background:#111;color:#fff">video</body>' }));
  await installConvexReplay(page, {
    list: MATCHES.map(replayRow),
    detail: { ...replayRow(MATCHES[0]), externalId: null },
    timeline: [
      timelineRow('t1', 12, '7 - Jan Vzoroň', GOAL),
      timelineRow('t2', 25, '9 - Příklad Adam', KICKOFF + 25 * 60_000, { side: 'away' }),
      timelineRow('t3', 41, '7 - Jan Vzoroň', GOAL2),
      timelineRow('t4', 48, '7 - Jan Vzoroň', CARD, { type: 'card', event: { card: 'yellow', duration: 300 } }),
      timelineRow('t5', 55, '7 - Jan Vzoroň', AFTER_END),
    ],
    roster: [],
  });
  await page.goto(`/${E2E_TEST_SLUG}${url}`);
}
const listed = (page: Page) => page.locator('[id^="match-item-"]').evaluateAll((els) => els.map((el) => Number(el.id.slice(-4))));
const search = (page: Page) => new URL(page.url()).search;
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test.use({ locale: 'cs-CZ' });
test.describe.configure({ mode: 'serial' });
test.beforeAll(() => sql(FIXTURE));
test.afterAll(() => sql(REMOVE));

for (const viewport of [{ name: '390', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
  const shot = (page: Page, name: string) => page.screenshot({ path: path.join(EVIDENCE, `e2e-${name}-${viewport.name}.png`) });

  test(`TEST-010 player to season to video and back (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const rpc: string[] = [];
    page.on('request', (r) => {
      if (/rpc\/public_(player_matches|match_broadcast_starts)|persons_public/.test(r.url())) rpc.push(new URL(r.url()).pathname.split('/').pop()!);
    });
    await open(page, '/matches');
    const field = page.getByLabel('Filtrovat podle hráče');
    await expect(field).toBeVisible({ timeout: 30_000 });
    await shot(page, '1-default');
    expect(rpc).toEqual([]);

    await field.click();
    await expect(page.getByText('Napište alespoň 2 písmena jména')).toBeVisible();
    await field.pressSequentially('jan vzoron', { delay: 30 });
    const options = page.getByTestId('player-filter-option');
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).toContainText('Vzoroň Jan');
    await expect(options.filter({ hasText: 'Slavia · E2E Extraliga mužů · č. 7' })).toHaveCount(1);
    await expect(options.filter({ hasText: 'Praga · E2E Extraliga mužů · č. 14' })).toHaveCount(1);
    expect(rpc.length).toBeLessThanOrEqual(9);
    if (viewport.width < 600) {
      expect((await page.getByTestId('player-filter-autocomplete').boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect((await options.nth(0).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await noOverflow(page);
    await shot(page, '2-search');

    await options.filter({ hasText: 'č. 7' }).click();
    await expect(page.getByTestId('player-summary-line')).toHaveText('Sezona 2025/26: 3 zápasy · 4 góly · 1 karta');
    await expect.poll(() => listed(page)).toEqual([1, 2, 3]);
    await expect.poll(() => search(page)).toBe(`?player=${JAN}`);
    const under = (n: number) => page.getByTestId(`player-match-events-${m(n)}`);
    await expect(under(1).getByTestId('player-event-play')).toHaveText(['Gól 12′', 'Gól 41′', 'Žlutá 48′']);
    await expect(under(1).getByTestId('player-event-text')).toHaveText(['Gól 55′']); // entered after the recording ended
    await expect(under(2)).toHaveText('Gól 27′ · bez videa');
    await expect(under(3)).toHaveText('Odehráno, bez gólu a karty');
    for (const chip of await under(1).getByTestId('player-event-play').all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noOverflow(page);
    await shot(page, '3-season');

    await under(1).getByTestId('player-event-play').nth(1).click();
    await expect.poll(() => search(page)).toBe(`?player=${JAN}&event=${GOAL2}`);
    const frame = page.getByTestId('match-youtube-iframe');
    const second = (GOAL2 - RECORDING_START) / 1000 - 15;
    await expect(frame).toHaveAttribute('src', `https://www.youtube.com/embed/${VIDEO}?autoplay=0&start=${second}`);
    await expect(page.locator('[data-highlighted]')).toHaveCount(4);
    await expect(page.getByTestId('timeline-play-t5')).toHaveCount(0);
    await noOverflow(page);
    await shot(page, '4-detail-event');

    const play = page.getByTestId('timeline-play-t2');
    await page.getByTestId('timeline-event-t3').scrollIntoViewIfNeeded();
    await page.getByTestId('timeline-event-t3').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500); // the blurred rows repaint after the jump
    await shot(page, '4b-detail-timeline');
    expect((await play.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await play.click();
    const other = (KICKOFF + 25 * 60_000 - RECORDING_START) / 1000 - 15;
    await expect(frame).toHaveAttribute('src', `https://www.youtube.com/embed/${VIDEO}?autoplay=1&start=${other}`);
    await expect(frame).toBeInViewport({ ratio: 0.5 });
    await expect(page.getByTestId('match-youtube-open')).toHaveAttribute('href', `https://www.youtube.com/watch?v=${VIDEO}&t=${other}s`);
    await page.waitForTimeout(600); // the smooth scroll to the video
    await shot(page, '5-detail-play');

    await page.getByTestId('match-detail-back').click();
    await expect.poll(() => listed(page)).toEqual([1, 2, 3]);
    await expect.poll(() => search(page)).toBe(`?player=${JAN}`);
    await page.getByText('Zrušit filtry').click();
    await expect.poll(() => search(page)).toBe('');
    await expect(page.getByTestId('player-summary')).toHaveCount(0);
  });

  test(`TEST-010 shared link, reload, namesake and unknown player (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page, `/matches?player=${JAN2}`);
    await expect(page.getByTestId('player-summary-line')).toHaveText('Sezona 2025/26: 1 zápas · 0 gólů · 0 karet');
    await expect.poll(() => listed(page)).toEqual([4]);
    await page.reload();
    await expect.poll(() => listed(page)).toEqual([4]);
    expect(search(page)).toBe(`?player=${JAN2}`);

    await open(page, `/matches?player=${uuid(9, 9)}`);
    await expect(page.getByText('Hráč z odkazu nebyl nalezen.')).toBeVisible();
    await expect.poll(() => search(page)).toBe('');
    await page.waitForTimeout(400); // the notice fades in
    await shot(page, '6-unknown-player');

    await page.route('**/rpc/public_player_matches*', (route) => route.fulfill({ status: 500, json: { message: 'down' } }));
    await open(page, `/matches?player=${JAN}`);
    await expect(page.getByTestId('player-error')).toBeVisible();
    await shot(page, '7-read-error');
  });
}
