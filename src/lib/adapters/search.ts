import type { SupabaseClient } from '@supabase/supabase-js';
import { unwrap } from './supabaseRead';
import { toImageUrl } from '../runtimeUrls';
import { IMAGE_SIZE } from '@fh/runtime-urls';

/**
 * PRD-055 Phase 2 — Search adapter. The fan search asks `search_public` (migrations 00330 and 00331), which reads, as the
 * caller, the already-anon `clubs` / `teams` tables and the fan-safe `persons_public` view (migration 00195), never
 * the PII base table. One function because PostgREST filters cannot ignore diacritics.
 */

export interface SearchClubRow {
  id: string;
  official_name: string | null;
  short_name: string | null;
  marketing_name: string | null;
  logo_url: string | null;
}

export interface SearchTeamRow {
  id: string;
  name: string | null;
  short_name: string | null;
  logo_url: string | null;
  club_id: string | null;
}

export interface SearchPersonRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  jersey_number: number | null;
  photo_url: string | null;
}

export type SearchResultKind = 'club' | 'team' | 'player';

export interface SearchResult {
  kind: SearchResultKind;
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
}

export interface SearchResults {
  clubs: SearchResult[];
  teams: SearchResult[];
  players: SearchResult[];
  total: number;
}

/** Pure mapper: raw rows from the three sources → grouped search results. */
export function toSearchResults(
  clubs: SearchClubRow[],
  teams: SearchTeamRow[],
  persons: SearchPersonRow[],
): SearchResults {
  const clubResults: SearchResult[] = clubs.map((c) => ({
    kind: 'club',
    id: c.id,
    title: c.marketing_name || c.short_name || c.official_name || '—',
    subtitle: null,
    imageUrl: toImageUrl(c.logo_url, IMAGE_SIZE.logoList), // CHANGE-194 Bug 1
  }));
  const teamResults: SearchResult[] = teams.map((t) => ({
    kind: 'team',
    id: t.id,
    title: t.short_name || t.name || '—',
    subtitle: null,
    imageUrl: toImageUrl(t.logo_url, IMAGE_SIZE.logoList), // CHANGE-194 Bug 1
  }));
  const playerResults: SearchResult[] = persons.map((p) => {
    const name = [p.first_name, p.last_name].filter(Boolean).join(' ').trim() || '—';
    const bits = [p.position, p.jersey_number != null ? `#${p.jersey_number}` : null].filter(Boolean);
    return {
      kind: 'player',
      id: p.id,
      title: name,
      subtitle: bits.length ? bits.join(' · ') : null,
      imageUrl: toImageUrl(p.photo_url, IMAGE_SIZE.photo), // CHANGE-194 Bug 1
    };
  });
  return {
    clubs: clubResults,
    teams: teamResults,
    players: playerResults,
    total: clubResults.length + teamResults.length + playerResults.length,
  };
}

/**
 * Clean a raw fan query: `,` `(` `)` `.` `:` `*` `%` `_` `"` and `\` become a space, runs of spaces one, and the length is
 * capped (the database caps it too). They were significant in the PostgREST filters used before; the text is now
 * compared literally, but `Novák, J.` must keep finding what it found.
 */
export function sanitizeSearchQuery(raw: string): string {
  return raw
    .replace(/[,().*:"\\%_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

/** Run the search of clubs, teams and people for a query string within a tenant. */
export async function fetchSearch(
  supabase: Pick<SupabaseClient, 'rpc'>,
  tenantId: string,
  query: string,
): Promise<SearchResults> {
  const q = sanitizeSearchQuery(query);
  if (q.length < 2) return { clubs: [], teams: [], players: [], total: 0 };
  const { clubs, teams, persons } = unwrap<{ clubs: SearchClubRow[]; teams: SearchTeamRow[]; persons: SearchPersonRow[] }>(
    await supabase.rpc('search_public', { p_tenant_id: tenantId, p_search: q }),
  );
  return toSearchResults(clubs, teams, persons);
}
