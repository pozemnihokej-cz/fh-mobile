import { Avatar, Box, ButtonBase, Paper, Typography, alpha, useTheme } from '@mui/material';
import { Link } from 'react-router-dom';
import { CARD_COLORS, FhIcon, focusRing, normalizeCardColor } from '@fh/ui';
import type { PlayerEvent, PlayerMatch, PlayerSeason } from '../lib/adapters/playerMatches';
import { nameInitials, playerEventLabel, playerMatchNote, playerSummary } from '../lib/playerSeason';


function EventText({ event }: { event: PlayerEvent }) {
  const card = event.type === 'card' ? CARD_COLORS[normalizeCardColor(event.card ?? undefined) ?? ''] ?? 'grey.500' : null;
  return (
    <>
      {card && <Box component="span" aria-hidden sx={{ width: 11, height: 15, borderRadius: '2px', bgcolor: card, flexShrink: 0 }} />}
      {playerEventLabel(event)}
    </>
  );
}

const chipSx = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 0.75,
  minHeight: 44,
  px: 1.5,
  borderRadius: '10px',
  fontSize: '0.82rem',
  fontWeight: 800,
  lineHeight: 1.2,
} as const;

/**
 * One goal or card of the player. With `to` or `onPlay` it opens the video at the event; otherwise it is plain text,
 * marked "bez videa" when the match has no recording — never a link to a wrong place.
 */
export function PlayerEventChip({
  event,
  to,
  onPlay,
  onOpen,
  active = false,
  noVideo = false,
}: {
  event: PlayerEvent;
  to?: string;
  onPlay?: () => void;
  /** Runs before the link is followed (the list remembers its place). */
  onOpen?: () => void;
  active?: boolean;
  noVideo?: boolean;
}): JSX.Element {
  const theme = useTheme();
  if (!to && !onPlay) {
    return (
      <Box
        data-testid="player-event-text"
        sx={{ ...chipSx, border: `1px solid ${alpha(theme.palette.common.white, 0.18)}`, color: alpha(theme.palette.common.white, 0.8) }}
      >
        <EventText event={event} />
        {noVideo && ' · bez videa'}
      </Box>
    );
  }
  const target = to ? { component: Link, to, onClick: onOpen } : { onClick: onPlay, 'aria-pressed': active };
  return (
    <ButtonBase
      {...(target as object)}
      data-testid="player-event-play"
      aria-label={`Přehrát ve videu: ${playerEventLabel(event)}`}
      sx={{
        ...chipSx,
        // The chosen one is a white pill, as the chosen tab of the match detail is.
        color: active ? 'grey.900' : 'common.white',
        bgcolor: active ? 'common.white' : alpha(theme.palette.error.main, 0.18),
        border: `1px solid ${active ? theme.palette.common.white : alpha(theme.palette.error.main, 0.55)}`,
        '&:hover': { bgcolor: active ? 'common.white' : alpha(theme.palette.error.main, 0.3) },
        ...focusRing(theme),
      }}
    >
      <FhIcon name="play" inline sx={{ color: active ? 'inherit' : 'error.light' }} />
      <EventText event={event} />
    </ButtonBase>
  );
}

export const eventChipRowSx = { display: 'flex', flexWrap: 'wrap', gap: 1 } as const;

/** Under a match of the list: the player's goals and cards, or that the player played. */
export function PlayerMatchEvents({
  match,
  linkFor,
  noVideo,
  onOpen,
}: {
  match: PlayerMatch;
  /** The address of the match detail with the video at the event, or null when it cannot be placed. */
  linkFor: (event: PlayerEvent) => string | null;
  noVideo: boolean;
  onOpen: () => void;
}): JSX.Element {
  const theme = useTheme();
  return (
    <Box data-testid={`player-match-events-${match.matchId}`} sx={{ px: 0.5, pt: 1, pb: 0.5 }}>
      {match.events.length === 0 ? (
        <Typography sx={{ fontSize: '0.8rem', color: alpha(theme.palette.common.white, 0.72) }}>{playerMatchNote(match)}</Typography>
      ) : (
        <Box sx={eventChipRowSx}>
          {match.events.map((event, i) => (
            <PlayerEventChip key={i} event={event} to={linkFor(event) ?? undefined} onOpen={onOpen} noVideo={noVideo} />
          ))}
        </Box>
      )}
    </Box>
  );
}

/** The player's season in one line. */
export function PlayerSummary({ season }: { season: PlayerSeason }): JSX.Element {
  const theme = useTheme();
  const { line, note } = playerSummary(season);
  return (
    <Paper
      data-testid="player-summary"
      elevation={0}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        p: 1.5,
        mb: 2,
        borderRadius: '14px',
        bgcolor: alpha(theme.palette.common.white, 0.06),
        border: `1px solid ${alpha(theme.palette.common.white, 0.12)}`,
        color: 'common.white',
      }}
    >
      <Avatar aria-hidden sx={{ width: 40, height: 40, fontSize: '0.9rem', fontWeight: 800, bgcolor: 'primary.dark', color: 'common.white' }}>
        {nameInitials(season.name)}
      </Avatar>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 800, fontSize: '0.95rem', overflowWrap: 'anywhere' }}>{season.name}</Typography>
        <Typography data-testid="player-summary-line" sx={{ fontSize: '0.82rem', color: alpha(theme.palette.common.white, 0.8) }}>{line}</Typography>
        {note && <Typography sx={{ fontSize: '0.76rem', color: alpha(theme.palette.common.white, 0.7) }}>{note}</Typography>}
      </Box>
    </Paper>
  );
}
