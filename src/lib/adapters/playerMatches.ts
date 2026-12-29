import { foldSearchText, searchLevels, type SearchLevel } from '@fh/schema';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isUuidShaped } from '../matchReadId';
import { unwrap } from './supabaseRead';
import { YOUTUBE_BROADCAST_ID_RE } from './youtubeStreams';

/**
 * spec-fan-match-list-player-filter — the public reads behind the "Hráč" filter. A player is a `persons.id`; the
 * database function finds the matches by identity (two people with one name stay two), never by name. Every read
 * throws on failure, so the screen can say so.
 */
export type PlayerReadClient = Pick<SupabaseClient, 'from' | 'rpc'>;

export interface PlayerEvent {
  type: 'goal' | 'card';
  minute: number;
  /** The stored card colour (either writer's dialect), null for a goal. */
  card: string | null;
  /** When the operator entered the event (ms); null when that was not stored. */
  at: number | null;
}

export interface PlayerMatch {
  matchId: string;
  date: number;
  status: string;
  /** False when the course of the match is not stored, so the player's goals and cards are not known. */
  hasTimeline: boolean;
  events: PlayerEvent[];
}

export interface PlayerSeason {
  id: string;
  name: string;
  /** Season bounds, `YYYY-MM-DD`. */
  seasonStart: string | null;
  seasonEnd: string | null;
  /** Newest first. */
  matches: PlayerMatch[];
}

export interface PlayerOption {
  id: string;
  name: string;
  club: string | null;
  league: string | null;
  jersey: string | null;
  /** False when the player is on no roster of the current season. */
  inSeason: boolean;
}

interface PlayerMatchRow {
  person_id: string;
  first_name: string | null;
  last_name: string | null;
  season_start: string | null;
  season_end: string | null;
  match_id: string | null;
  match_date: number | string | null;
  match_status: string | null;
  club_name: string | null;
  league_name: string | null;
  jersey_number: string | null;
  has_timeline: boolean | null;
  events: Array<{ type?: unknown; minute?: unknown; card?: unknown; at?: unknown }> | null;
}

export const PLAYER_SEARCH_MIN_LETTERS = 2;
export const PLAYER_SEARCH_LIMIT = 20;
/** Names read per column, and persons whose club is then looked up (the function's own cap). */
const NAME_READ_LIMIT = 200;
const DETAIL_READ_LIMIT = 60;

/**
 * Base letter → its accented forms (á ä … → a), from the shared fold. Only one letter for one letter (not ß, æ), because
 * the filter marks the typed part in the name by its length.
 */
const VARIANTS: Record<string, string> = {};
for (const ch of [...Array.from({ length: 0x180 - 0xdf }, (_, i) => String.fromCodePoint(0xdf + i)), 'ș', 'ț']) {
  const base = foldSearchText(ch);
  if (base.length === 1 && base !== ch && ch === ch.toLowerCase()) VARIANTS[base] = (VARIANTS[base] ?? '') + ch;
}
const BASE = new Map(Object.entries(VARIANTS).flatMap(([base, list]) => [...list].map((ch) => [ch, base] as const)));

/** Lower case without diacritics, letter for letter (same length as the composed input). */
export function foldName(value: string): string {
  return [...value.normalize('NFC').toLowerCase()].map((ch) => BASE.get(ch) ?? ch).join('');
}

/** The words of a query or a name, folded. Everything but letters and digits separates. */
export function nameWords(value: string): string[] {
  return foldName(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The words of a query or a name as written, in the order of `nameWords`. */
function wordsAsTyped(value: string): string[] {
  return value.normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * A Postgres regular expression for "a word starts with `word`". Without a level in any case and with any diacritics (the
 * reader matches without case); on a stricter level of the search it spells out what each letter stands for, case included.
 */
export function wordStartPattern(word: string, level?: Pick<SearchLevel, 'accents' | 'capitals'>): string {
  const letters = level?.accents
    ? [...word.normalize('NFC')].map((typed) => {
        const lower = typed.toLowerCase();
        const forms = BASE.has(lower) ? lower : lower + (VARIANTS[lower] ?? '');
        // İ and ẞ have no small letter that leads back to them.
        const upper = forms.toUpperCase() + (lower === 'i' ? 'İ' : lower === 'ß' ? 'ẞ' : '');
        if ([...lower].length > 1 || forms === upper) return typed;
        return level.capitals && typed !== lower ? `[${upper}]` : `[${forms}${upper}]`;
      })
    : [...foldName(word)].map((ch) => {
        const variants = VARIANTS[ch];
        return variants ? `[${ch}${variants}${ch.toUpperCase()}${variants.toUpperCase()}]` : ch;
      });
  return `(^|[^[:alnum:]])${letters.join('')}`;
}

function nameMatches(name: string, words: readonly string[]): boolean {
  const own = nameWords(name);
  return words.every((word) => own.some((w) => w.startsWith(word)));
}

function fullName(first: string | null, last: string | null): string {
  return [last, first].map((part) => (part ?? '').trim()).filter(Boolean).join(' ') || '—';
}

export interface PlayerSearchResult {
  options: PlayerOption[];
  /** More people match than the list shows. */
  more: boolean;
}

/**
 * People of this tenant whose name holds every typed word at a word start, players of the season first. A typed accent or
 * capital counts as long as somebody of the tenant has it (the shared search rule): each level is asked in turn, because
 * the reads are cut and the tenant is known only at the end. A text of small letters without accents has one level.
 */
export async function searchPlayers(client: PlayerReadClient, tenantId: string, query: string): Promise<PlayerSearchResult> {
  const typed = query.slice(0, 64);
  if (nameWords(typed).join('').length < PLAYER_SEARCH_MIN_LETTERS) return { options: [], more: false };
  const levels = searchLevels(wordsAsTyped(typed).join(' '));
  for (const level of levels.slice(0, -1)) {
    const result = await searchPlayersOnLevel(client, tenantId, typed, level);
    if (result.options.length > 0) return result;
  }
  return searchPlayersOnLevel(client, tenantId, typed, levels[levels.length - 1]);
}

async function searchPlayersOnLevel(client: PlayerReadClient, tenantId: string, typed: string, level: SearchLevel): Promise<PlayerSearchResult> {
  const words = nameWords(typed);
  const asTyped = wordsAsTyped(typed);
  const holdsAll = (name: string) => {
    if (!nameMatches(name, words)) return false;
    const own = level.accents ? wordsAsTyped(name) : [];
    return !level.accents || asTyped.every((word) => own.some((w) => level.holds(w, word, true)));
  };

  // The longest word narrows the read; the others are checked here, so their order and column do not matter.
  // Its first letters are enough, and keep the address of the request short.
  const longest = [...(level.accents ? asTyped : words)].sort((a, b) => b.length - a.length)[0].slice(0, 20);
  const pattern = wordStartPattern(longest, level);
  const operator = level.accents ? 'match' : 'imatch';
  type Row = { id: string; first_name: string | null; last_name: string | null };
  const [byLast, byFirst] = await Promise.all([
    client.from('persons_public').select('id,first_name,last_name').filter('last_name', operator, pattern)
      .order('last_name').order('first_name').order('id').limit(NAME_READ_LIMIT),
    client.from('persons_public').select('id,first_name,last_name').filter('first_name', operator, pattern)
      .order('last_name').order('first_name').order('id').limit(NAME_READ_LIMIT),
  ]);
  const reads = [unwrap<Row[]>(byLast), unwrap<Row[]>(byFirst)];
  // A read that was cut may hide people who match all the words.
  const cut = reads.some((rows) => rows.length >= NAME_READ_LIMIT);
  const found = new Map<string, string>();
  for (const row of reads.flat()) {
    const name = fullName(row.first_name, row.last_name);
    if (!found.has(row.id) && holdsAll(name)) found.set(row.id, name);
  }
  if (found.size === 0) return { options: [], more: cut };

  // Club, competition and number from the player's latest match; persons of other tenants get no row.
  const ids = [...found.keys()].slice(0, DETAIL_READ_LIMIT);
  const rows = unwrap<PlayerMatchRow[]>(
    await client.rpc('public_player_matches', { p_tenant_id: tenantId, p_person_ids: ids, p_with_events: false }),
  );
  const options = rows
    .filter((row) => found.has(row.person_id))
    .map((row) => ({
      id: row.person_id,
      name: found.get(row.person_id)!,
      club: row.club_name,
      league: row.league_name,
      jersey: row.jersey_number,
      inSeason: row.match_id !== null,
    }))
    .sort((a, b) => Number(b.inSeason) - Number(a.inSeason) || a.name.localeCompare(b.name, 'cs') || a.id.localeCompare(b.id));
  return {
    options: options.slice(0, PLAYER_SEARCH_LIMIT),
    more: options.length > PLAYER_SEARCH_LIMIT || found.size > DETAIL_READ_LIMIT || cut,
  };
}

function toEvents(raw: PlayerMatchRow['events']): PlayerEvent[] {
  return (raw ?? []).flatMap((e): PlayerEvent[] => {
    if ((e.type !== 'goal' && e.type !== 'card') || typeof e.minute !== 'number') return [];
    return [{
      type: e.type,
      minute: e.minute,
      card: typeof e.card === 'string' ? e.card : null,
      at: typeof e.at === 'number' && Number.isFinite(e.at) ? e.at : null,
    }];
  });
}

/** The player's current season, or null when the tenant has no such public person. */
export async function fetchPlayerSeason(client: PlayerReadClient, tenantId: string, playerId: string): Promise<PlayerSeason | null> {
  const rows = unwrap<PlayerMatchRow[]>(
    await client.rpc('public_player_matches', { p_tenant_id: tenantId, p_person_ids: [playerId], p_with_events: true }),
  );
  if (rows.length === 0) return null;
  const [first] = rows;
  return {
    id: first.person_id,
    name: fullName(first.first_name, first.last_name),
    seasonStart: first.season_start,
    seasonEnd: first.season_end,
    matches: rows
      .filter((row) => row.match_id !== null)
      .map((row) => ({
        matchId: row.match_id!,
        date: Number(row.match_date),
        status: row.match_status ?? '',
        hasTimeline: row.has_timeline === true,
        events: toEvents(row.events),
      }))
      .sort((a, b) => b.date - a.date),
  };
}

export interface BroadcastStart {
  broadcastId: string;
  startedAt: number | null;
  /** Event times that lie inside the finished recording; empty when nothing can be played yet. */
  playable: ReadonlySet<number>;
}

/** The current public broadcast of each match; a match without one is not in the map. */
export async function fetchBroadcastStarts(
  client: PlayerReadClient,
  tenantId: string,
  matchIds: readonly string[],
): Promise<Map<string, BroadcastStart>> {
  const ids = [...new Set(matchIds.filter((id) => isUuidShaped(id)))];
  const out = new Map<string, BroadcastStart>();
  if (ids.length === 0) return out;
  type Row = { match_id: string; broadcast_id: string; started_at: number | string | null; recorded_event_times: Array<number | string> | null };
  const rows = unwrap<Row[]>(
    await client.rpc('public_match_broadcast_starts', { p_tenant_id: tenantId, p_match_ids: ids }),
  );
  for (const row of rows) {
    if (!YOUTUBE_BROADCAST_ID_RE.test(row.broadcast_id ?? '')) continue;
    out.set(row.match_id, {
      broadcastId: row.broadcast_id,
      startedAt: row.started_at === null ? null : Number(row.started_at),
      playable: new Set((row.recorded_event_times ?? []).map(Number)),
    });
  }
  return out;
}
