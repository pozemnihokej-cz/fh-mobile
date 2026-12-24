import { normalizeCardColor } from '@fh/ui';
import { eventVideoSecond, videoLeadSeconds } from '@fh/schema';
import type { BroadcastStart, PlayerEvent, PlayerMatch, PlayerSeason } from './adapters/playerMatches';

/** spec-fan-match-list-player-filter — the texts and counts of a player's season. Pure. */

/** Czech plural: 1 zápas, 2-4 zápasy, 0 and 5+ zápasů. */
export function pluralCs(n: number, one: string, few: string, many: string): string {
  if (n === 1) return `${n} ${one}`;
  return `${n} ${n >= 2 && n <= 4 ? few : many}`;
}

/** "2026/27", or "2026" for a season inside one calendar year. */
export function seasonLabel(start: string | null, end: string | null): string {
  const from = start?.slice(0, 4) ?? '';
  const to = end?.slice(0, 4) ?? '';
  return from && to && from !== to ? `${from}/${to.slice(2)}` : from || to;
}

export interface PlayerSummaryText {
  line: string;
  /** Set when goals and cards of some completed matches are not known. */
  note: string | null;
}

export function playerSummary(season: PlayerSeason): PlayerSummaryText {
  const events = season.matches.flatMap((m) => m.events);
  const goals = events.filter((e) => e.type === 'goal').length;
  const unknown = season.matches.filter((m) => m.status === 'completed' && !m.hasTimeline).length;
  const label = seasonLabel(season.seasonStart, season.seasonEnd);
  return {
    line: `Sezona${label ? ` ${label}` : ''}: ${[
      pluralCs(season.matches.filter((m) => m.status === 'completed').length, 'zápas', 'zápasy', 'zápasů'),
      pluralCs(goals, 'gól', 'góly', 'gólů'),
      pluralCs(events.length - goals, 'karta', 'karty', 'karet'),
    ].join(' · ')}`,
    note: unknown > 0 ? `Góly a karty chybí u ${pluralCs(unknown, 'zápasu', 'zápasů', 'zápasů')}, kde není k dispozici průběh.` : null,
  };
}

const CARD_LABEL: Record<string, string> = { green: 'Zelená', yellow: 'Žlutá', red: 'Červená' };

/** "Gól 12′", "Žlutá 48′"; a card of an unknown colour reads "Karta". */
export function playerEventLabel(event: PlayerEvent): string {
  const kind = event.type === 'goal' ? 'Gól' : CARD_LABEL[normalizeCardColor(event.card ?? undefined) ?? ''] ?? 'Karta';
  return `${kind} ${event.minute}′`;
}

/** What to say under a match in which the player has no goal or card. */
export function playerMatchNote(match: PlayerMatch): string {
  if (match.status === 'scheduled') return 'V sestavě';
  if (match.status !== 'completed') return 'Zápas ještě neskončil';
  return match.hasTimeline ? 'Odehráno, bez gólu a karty' : 'Odehráno, průběh zápasu není k dispozici';
}

/** Two letters for the avatar. */
export function nameInitials(name: string): string {
  return name.split(/\s+/).slice(0, 2).map((word) => word[0] ?? '').join('').toUpperCase();
}

/** The same lead the YouTube chapters have (YOUTUBE_CHAPTER_LEAD_SECONDS), given to the build. */
export function fanVideoLeadSeconds(): number {
  return videoLeadSeconds(import.meta.env.VITE_YOUTUBE_CHAPTER_LEAD_SECONDS);
}

/** The second to open the video at, or null when the event has no usable place in the recording. */
export function playableSecond(at: number | null | undefined, broadcast: BroadcastStart | undefined): number | null {
  if (at == null || !broadcast || broadcast.startedAt === null || !broadcast.playable.has(at)) return null;
  return eventVideoSecond(at, broadcast.startedAt, fanVideoLeadSeconds());
}
