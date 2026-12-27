/**
 * PRD-072 / spec-fan-match-list-venue-league-and-maps — the deep-link contract of the fan match list and the
 * Google Maps destination of a venue.
 *
 * `/<slug>/matches?venue=<venueId>` / `?league=<leagueId>` (stable ids). Only a match without an id is linked by its
 * display name, `?venueName=` / `?leagueName=`. The list still filters by display name, so a deep link is resolved
 * against rows into the option name; anything not among them resolves to "all". What the loaded rows do not name, the
 * page looks up in older ones first (spec-fan-link-keeps-filter).
 *
 * spec-fan-match-list-share-link (CHANGE-408) — the same contract covers the whole view: any number of competitions
 * (`league` / `leagueName`, repeated) and teams (`team` / `teamName`, repeated), and the visible date window as local
 * calendar days (`from`, `to`). The list writes it back on every change, so the address always reproduces the screen.
 *
 * spec-fan-match-list-player-filter D-6/D-7 — `player=<persons.id>` shows one player's season; it has no date window,
 * so `from` / `to` are neither read nor written beside it.
 */
import { parseGps } from '../hooks/useNearestVenue';
import { isUuidShaped } from './matchReadId';
import { resolveDisplayTeamNames, type MatchWithTeamAndClubNames } from './teamNames';

export interface MatchListLinkTarget {
  venueId?: string | null;
  venueName?: string | null;
  leagueId?: string | null;
  leagueName?: string | null;
}

export interface MatchListLinkValue {
  id?: string;
  name?: string;
}

/** The view a URL carries. */
export interface MatchListViewLink {
  venueId?: string;
  venueName?: string;
  leagues: MatchListLinkValue[];
  teams: MatchListLinkValue[];
  /** `persons.id` of the chosen player; a value that is not a UUID is dropped. */
  player?: string;
  /** `YYYY-MM-DD`, before today: the earliest revealed past day. */
  from?: string;
  /** `YYYY-MM-DD`, today or later: the last day of the future window. */
  to?: string;
}

const PARAMS = {
  venueId: 'venue',
  venueName: 'venueName',
  leagueId: 'league',
  leagueName: 'leagueName',
  teamId: 'team',
  teamName: 'teamName',
  player: 'player',
  from: 'from',
  to: 'to',
} as const;

/** Every search parameter the contract owns; the list rewrites exactly these and keeps any other parameter. */
export const MATCH_LIST_DEEP_LINK_PARAMS: readonly string[] = Object.values(PARAMS);
const OWNED = new Set<string>(MATCH_LIST_DEEP_LINK_PARAMS);

/** The future window the list shows by default (calendar days after today). */
export const DEFAULT_DAYS_FORWARD = 7;
/** How far from today a linked `from` / `to` may lie before it is ignored. */
export const MAX_LINK_DAYS = 3650;
const DAY_MS = 86_400_000;

function clean(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Local calendar day of `dayStart` as `YYYY-MM-DD`. */
export function formatLocalDay(dayStart: number): string {
  const d = new Date(dayStart);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local midnight of a `YYYY-MM-DD` calendar day, or null when it is not one. */
export function parseLocalDay(value: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d.getTime();
}

/** Whole calendar days from `fromDayStart` to `toDayStart` (both local midnights, so DST shifts round away). */
export function daysBetween(fromDayStart: number, toDayStart: number): number {
  return Math.round((toDayStart - fromDayStart) / DAY_MS);
}

/** Local midnight `days` calendar days after `dayStart`. */
export function addLocalDays(dayStart: number, days: number): number {
  const d = new Date(dayStart);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** Href of the tenant's match list filtered to one venue or one competition, or null when nothing identifies it. */
export function buildMatchListHref(slug: string | null | undefined, target: MatchListLinkTarget): string | null {
  if (!slug) return null;
  const params = new URLSearchParams();
  const venueId = clean(target.venueId);
  const venueName = clean(target.venueName);
  const leagueId = clean(target.leagueId);
  const leagueName = clean(target.leagueName);
  if (venueId) params.set(PARAMS.venueId, venueId);
  else if (venueName) params.set(PARAMS.venueName, venueName);
  if (leagueId) params.set(PARAMS.leagueId, leagueId);
  else if (leagueName) params.set(PARAMS.leagueName, leagueName);
  const query = params.toString();
  if (!query) return null;
  return `/${encodeURIComponent(slug)}/matches?${query}`;
}

/** The owned parameters of a URL, in URL order, as one comparable string. */
export function matchListOwnedKey(search: URLSearchParams): string {
  const owned = new URLSearchParams();
  for (const [key, value] of search) if (OWNED.has(key)) owned.append(key, value);
  return owned.toString();
}

/** `current` with every owned parameter replaced by `owned`; parameters the contract does not own are kept. */
export function withMatchListView(current: URLSearchParams, owned: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams();
  for (const [key, value] of current) if (!OWNED.has(key)) next.append(key, value);
  for (const [key, value] of owned) next.append(key, value);
  return next;
}

/** A linked day on the given side of today, normalised, or undefined when it is malformed or out of range. */
function linkedDay(value: string, todayStart: number, side: 'past' | 'future'): string | undefined {
  const day = parseLocalDay(value);
  if (day === null) return undefined;
  const diff = side === 'past' ? daysBetween(day, todayStart) : daysBetween(todayStart, day);
  const min = side === 'past' ? 1 : 0;
  return diff >= min && diff <= MAX_LINK_DAYS ? formatLocalDay(day) : undefined;
}

/**
 * The view a URL carries, or null when it carries no owned parameter at all. A malformed or out-of-range date is
 * dropped (that bound keeps its default); a repeated value is kept once; the first venue wins.
 */
export function readMatchListView(search: URLSearchParams, todayStart: number): MatchListViewLink | null {
  let present = false;
  const link: MatchListViewLink = { leagues: [], teams: [] };
  const seen = new Set<string>();
  const add = (list: MatchListLinkValue[], key: string, entry: MatchListLinkValue, value: string) => {
    if (seen.has(`${key}=${value}`)) return;
    seen.add(`${key}=${value}`);
    list.push(entry);
  };
  for (const [key, raw] of search) {
    if (!OWNED.has(key)) continue;
    const value = clean(raw);
    if (!value) continue;
    present = true;
    switch (key) {
      case PARAMS.venueId:
        if (!link.venueId && !link.venueName) link.venueId = value;
        break;
      case PARAMS.venueName:
        if (!link.venueId && !link.venueName) link.venueName = value;
        break;
      case PARAMS.leagueId:
        add(link.leagues, key, { id: value }, value);
        break;
      case PARAMS.leagueName:
        add(link.leagues, key, { name: value }, value);
        break;
      case PARAMS.teamId:
        add(link.teams, key, { id: value }, value);
        break;
      case PARAMS.teamName:
        add(link.teams, key, { name: value }, value);
        break;
      case PARAMS.player:
        if (!link.player && isUuidShaped(value)) link.player = value.toLowerCase();
        break;
      case PARAMS.from: {
        const day = link.from ?? linkedDay(value, todayStart, 'past');
        if (day) link.from = day;
        break;
      }
      case PARAMS.to: {
        const day = link.to ?? linkedDay(value, todayStart, 'future');
        if (day) link.to = day;
        break;
      }
    }
  }
  if (link.player) {
    delete link.from;
    delete link.to;
  }
  return present ? link : null;
}

export interface MatchListRow extends MatchWithTeamAndClubNames {
  venueId?: string | null;
  venue?: string | null;
  location?: string | null;
  leagueId?: string | null;
  leagueName?: string | null;
  homeTeamId?: string | null;
  awayTeamId?: string | null;
}

export interface MatchListViewFilters {
  venue: string;
  leagues: string[];
  teams: string[];
}

/** The venue name the list filters and offers options by (MatchesPage: `venue ?? location`, trimmed). */
export function matchVenueLabel(row: MatchListRow): string | null {
  return clean(row.venue ?? row.location);
}

/** Id and card label of both sides — the label is the team option the list offers (`resolveDisplayTeamNames`). */
function teamSides(row: MatchListRow): Array<{ id: string | null; label: string | null }> {
  const { home, away } = resolveDisplayTeamNames(row);
  return [
    { id: clean(row.homeTeamId), label: clean(home) },
    { id: clean(row.awayTeamId), label: clean(away) },
  ];
}

/** First id per name and first name per id, for venues, competitions and teams of the loaded rows. */
function indexRows(rows: readonly MatchListRow[]) {
  const group = () => ({
    byId: new Map<string, string>(),
    idOf: new Map<string, string>(),
    namesOfId: new Map<string, Set<string>>(),
    names: new Set<string>(),
  });
  const index = { venue: group(), league: group(), team: group() };
  const note = (g: (typeof index)['venue'], id: string | null, name: string | null) => {
    if (!name) return;
    g.names.add(name);
    if (!id) return;
    if (!g.byId.has(id)) g.byId.set(id, name);
    if (!g.idOf.has(name)) g.idOf.set(name, id);
    const names = g.namesOfId.get(id) ?? new Set<string>();
    names.add(name);
    g.namesOfId.set(id, names);
  };
  for (const row of rows) {
    note(index.venue, clean(row.venueId), matchVenueLabel(row));
    note(index.league, clean(row.leagueId), clean(row.leagueName));
    for (const side of teamSides(row)) note(index.team, side.id, side.label);
  }
  return index;
}

type NameIndex = ReturnType<typeof indexRows>['venue'];
/** The name a linked value has in the indexed rows, or undefined when no row names it. */
const nameOf = (value: MatchListLinkValue, group: NameIndex): string | undefined =>
  value.id !== undefined ? group.byId.get(value.id) : value.name && group.names.has(value.name) ? value.name : undefined;
const linkedVenue = (link: MatchListViewLink): MatchListLinkValue[] =>
  link.venueId ? [{ id: link.venueId }] : link.venueName ? [{ name: link.venueName }] : [];

/** Whether the rows name every venue, competition and team of the link, so that resolving it drops nothing. */
export function isMatchListViewResolved(link: MatchListViewLink, rows: readonly MatchListRow[]): boolean {
  const index = indexRows(rows);
  const named = (values: MatchListLinkValue[], group: NameIndex) => values.every((value) => nameOf(value, group));
  return named(linkedVenue(link), index.venue) && named(link.leagues, index.league) && named(link.teams, index.team);
}

/**
 * Filters a link selects over the loaded rows. Ids resolve to the name the list filters by; a name counts only when
 * it is one of the options; anything else is dropped, so an unknown value means "all". Every filter the link does
 * not name is "all", so no stale session filter survives a link.
 */
export function resolveMatchListView(link: MatchListViewLink, rows: readonly MatchListRow[]): MatchListViewFilters {
  const index = indexRows(rows);
  const resolveAll = (values: MatchListLinkValue[], group: NameIndex) => {
    const out: string[] = [];
    for (const value of values) {
      const name = nameOf(value, group);
      if (name && !out.includes(name)) out.push(name);
    }
    return out;
  };
  return {
    venue: resolveAll(linkedVenue(link), index.venue)[0] ?? 'all',
    leagues: resolveAll(link.leagues, index.league),
    teams: resolveAll(link.teams, index.team),
  };
}

export interface MatchListViewState extends MatchListViewFilters {
  /** Local midnight of the earliest revealed past day, or null when no past day is revealed. */
  earliestPastDay: number | null;
  daysForward: number;
  playerId?: string | null;
}

/**
 * The owned parameters that reproduce `view`: venue and competitions (by id where the loaded rows give that id this
 * one name, else by name), teams (by label), then `from` / `to`. The default view writes nothing.
 */
export function serializeMatchListView(
  view: MatchListViewState,
  rows: readonly MatchListRow[],
  todayStart: number,
): URLSearchParams {
  const index = indexRows(rows);
  const params = new URLSearchParams();
  // A venue or competition is written by id only when that id carries this one name in every loaded row, so the id
  // reads back as the same name whichever rows the reader has loaded; otherwise by name.
  const write = (value: string, group: (typeof index)['venue'], idParam: string, nameParam: string) => {
    const id = group.idOf.get(value);
    if (id && group.namesOfId.get(id)?.size === 1) params.append(idParam, id);
    else params.append(nameParam, value);
  };
  if (view.venue !== 'all') write(view.venue, index.venue, PARAMS.venueId, PARAMS.venueName);
  for (const league of view.leagues) write(league, index.league, PARAMS.leagueId, PARAMS.leagueName);
  // A team choice is a card label, not a team: one label can cover several teams (their club's name) and one team
  // shows another label in a same-club derby, so no id reproduces it. Teams are written by label (`team=<id>` links
  // are still read).
  for (const team of view.teams) params.append(PARAMS.teamName, team);
  if (view.playerId) {
    params.append(PARAMS.player, view.playerId);
    return params;
  }
  if (view.earliestPastDay !== null) params.append(PARAMS.from, formatLocalDay(view.earliestPastDay));
  if (view.daysForward !== DEFAULT_DAYS_FORWARD) {
    params.append(PARAMS.to, formatLocalDay(addLocalDays(todayStart, view.daysForward)));
  }
  return params;
}

/** How many past match days (`pastDayKeys`, local midnights) lie on or after `fromDayStart` and before today. */
export function daysBackFromDay(pastDayKeys: readonly number[], fromDayStart: number, todayStart: number): number {
  return pastDayKeys.filter((key) => key >= fromDayStart && key < todayStart).length;
}

export interface VenueDestination {
  gps?: string | null;
  address?: string | null;
}

/** Google Maps directions to the venue: coordinates when they parse, else the address, else null. */
export function googleMapsDirectionsHref(venue: VenueDestination | null | undefined): string | null {
  if (!venue) return null;
  const coords = parseGps(venue.gps);
  const destination = coords ? `${coords[0]},${coords[1]}` : clean(venue.address);
  if (!destination) return null;
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination }).toString()}`;
}
