/**
 * spec-search-ignores-diacritics-everywhere TEST-009 (Spec-AC-08): the public search in the real fan app, not signed in,
 * against the real function of migrations 00330 and 00331 through PostgREST as anon.
 * spec-search-precision-accents-capitals TEST-012: a typed accent or capital counts as soon as a result has it.
 *
 * Throwaway stack only (own database, PostgREST, gateway and Vite on loopback; all people invented):
 *   bash scripts/person-role-access-scratch.sh test-e2e search-diacritics.spec.ts fh-mobile
 */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import * as path from 'node:path';
import { expect, test } from '@playwright/test';

const gateway = process.env.PERSON_ACCESS_GATEWAY_URL!;
const evidence = path.resolve(process.cwd(), '../../docs/ai/reports/search-precision-accents-capitals');

test.skip(process.env.PERSON_ACCESS_SCRATCH !== '1', 'throwaway stack only: scripts/person-role-access-scratch.sh test-e2e search-diacritics.spec.ts fh-mobile');

test('TEST-009 the fan search finds clubs, teams and players without diacritics, a typed accent counts', async ({ page, request }) => {
  expect(new URL(gateway).hostname).toBe('127.0.0.1');
  const tenant = randomUUID(), club = randomUUID(), team = randomUUID();
  const slug = `e2e-test-${tenant}`;
  const headers = { Authorization: `Bearer ${process.env.SERVICE_ROLE_KEY}`, apikey: process.env.SERVICE_ROLE_KEY! };
  const seed = async (table: string, row: Record<string, unknown>) => {
    const res = await request.post(`${gateway}/rest/v1/${table}`, { headers, data: row });
    expect(res.ok(), `seed ${table}: ${res.status()} ${await res.text()}`).toBe(true);
  };
  const times = { created_at: Date.now(), updated_at: Date.now() };
  await seed('tenants', { id: tenant, slug, name: 'E2E fan search', type: 'union', is_active: true, synthetic_test: true, ...times });
  await seed('clubs', { id: club, tenant_id: tenant, official_name: 'HC Žlutá Plzeň', registration_country: 'CZ', ...times });
  await seed('clubs', { id: randomUUID(), tenant_id: tenant, official_name: 'HC Zluta Plzen', registration_country: 'CZ', ...times });
  await seed('teams', { id: team, tenant_id: tenant, club_id: club, name: 'Žlutá Plzeň muži', ...times });
  const match = randomUUID();
  await seed('matches', { id: match, tenant_id: tenant, home_team_id: team, away_team_id: team, status: 'scheduled', date: Date.now(), location: 'Hřiště', ...times });
  // The view shows people with a line-up row; the last one has none and must not appear.
  const surname = `Žluťoučký${tenant.slice(0, 6)}`;
  for (const [first_name, last_name, played] of [
    ['Řehoř', surname, true], ['Rehor', surname.replace('Žluťoučký', 'Zlutoucky'), true], ['Skrytý', surname, false],
  ] as Array<[string, string, boolean]>) {
    const person = randomUUID();
    await seed('persons', { id: person, tenant_id: tenant, first_name, last_name, lifecycle_status: 'active', is_active: true, ...times });
    if (!played) continue;
    await seed('person_external_identities', { person_id: person, tenant_id: tenant, provider: 'e2e', external_id: person });
    await seed('match_players', { match_id: match, tenant_id: tenant, team_id: team, side: 'home', name: last_name, external_player_id: person });
  }

  const origins = [new URL(gateway).origin, new URL(process.env.E2E_BASE_URL!).origin];
  await page.route('**/*', (route) => (origins.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort()));
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'cs'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${slug}/search`);
  const input = page.getByTestId('search-input');
  await expect(input).toBeVisible({ timeout: 30_000 });
  const results = page.getByTestId('search-result');

  for (const typed of ['žlutá plzeň', 'ŽLUTÁ PLZEŇ', 'Žlutá']) {
    await input.fill(typed);
    await expect(results, typed).toHaveText(['HC Žlutá Plzeň', 'Žlutá Plzeň muži']);
    await input.fill('');
    await expect(results).toHaveCount(0);
  }
  for (const typed of ['zluta plzen', 'žlúta plzen']) {
    await input.fill(typed);
    await expect(results, typed).toHaveText([/^HC (Žlutá Plzeň|Zluta Plzen)$/, /^HC (Žlutá Plzeň|Zluta Plzen)$/, 'Žlutá Plzeň muži']);
    await input.fill('');
    await expect(results).toHaveCount(0);
  }
  for (const typed of [surname, surname.toUpperCase()]) {
    await input.fill(typed);
    await expect(results, typed).toHaveCount(1);
    await expect(results, typed).toContainText('Řehoř');
  }
  for (const typed of [surname.replace('Žluťoučký', 'zlutoucky'), surname.replace('Žluťoučký', 'Zlútoucky')]) {
    await input.fill(typed);
    await expect(results, typed).toHaveCount(2);
    await expect(results.filter({ hasText: 'Skrytý' })).toHaveCount(0);
    await expect(results.filter({ hasText: 'Řehoř' })).toHaveCount(1);
    await expect(results.filter({ hasText: 'Rehor' })).toHaveCount(1);
  }
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, 'fan-search.png') });
});
