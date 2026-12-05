import { useState, useEffect } from 'react';
import {
  Dialog,
  Box,
  Typography,
  Avatar,
  Chip,
  IconButton,
  Stack,
  ButtonBase,
  alpha,
  useTheme,
} from '@mui/material';
import { FhIcon, focusRing, useImageFallback } from '@fh/ui';
import { IMAGE_SIZE, isResizedImageUrl } from '@fh/runtime-urls';
import { toImageUrl } from '../lib/runtimeUrls';
import { formatPositionCz } from '../lib/playerUtils';
import { isGuestSide, type LineupPlayer } from '../lib/adapters/lineup';

export interface PlayerDetailModalProps {
  player: LineupPlayer | null;
  context?: 'player' | 'referee';
  teamName?: string | null;
  teamLogo?: string | null;
  onClose: () => void;
}

export function PlayerDetailModal({
  player,
  context = 'player',
  teamName,
  teamLogo,
  onClose,
}: PlayerDetailModalProps): JSX.Element | null {
  const theme = useTheme();
  const [imageError, setImageError] = useState(false);
  // spec-fan-player-photo-fullscreen: the photo opens a full-screen viewer.
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerFallback, setViewerFallback] = useState(false);

  useEffect(() => {
    setImageError(false);
    setViewerOpen(false);
    setViewerFallback(false);
  }, [player?.id, player?.image]);

  // spec-storage-image-size-for-avatars D5/D6: a 400 px copy; the original when
  // the resized one cannot be loaded (hooks run before the early return).
  const imageUrl = useImageFallback(toImageUrl(player?.image, IMAGE_SIZE.photo));
  const teamLogoUrl = useImageFallback(toImageUrl(teamLogo, IMAGE_SIZE.logoList));
  // D-4: the viewer loads the original stored image; the 400 px copy if it fails.
  const originalUrl = toImageUrl(player?.image) ?? undefined;
  const viewerUrl = viewerFallback || !originalUrl ? imageUrl : originalUrl;

  if (!player) return null;

  const isReferee = context === 'referee';
  const positionLabel = formatPositionCz(player.position, player.isCoach);
  const isGuest = isGuestSide(player.side);
  const accentColor = isGuest ? theme.palette.info.main : theme.palette.primary.main;

  return (
    <Dialog
      open={!!player}
      aria-labelledby="person-detail-name"
      onClose={onClose}
      data-testid="player-detail-modal"
      PaperProps={{
        sx: {
          borderRadius: '28px',
          overflow: 'hidden',
          bgcolor: alpha(theme.palette.background.paper, 0.94),
          backdropFilter: 'blur(24px)',
          border: `1px solid ${alpha(theme.palette.common.white, 0.12)}`,
          boxShadow: `0 24px 64px ${alpha(theme.palette.common.black, 0.75)}`,
          maxWidth: 360,
          width: '90%',
          m: 2,
        },
      }}
    >
      <Box
        sx={{
          position: 'relative',
          pt: 4,
          pb: 3.5,
          px: 3,
          textAlign: 'center',
          background: `radial-gradient(circle at 50% 0%, ${alpha(accentColor, 0.15)} 0%, transparent 70%)`,
        }}
      >
        {/* Close Button */}
        <IconButton
          onClick={onClose}
          aria-label={isReferee ? 'Zavřít detail rozhodčího' : 'Zavřít detail hráče'}
          size="small"
          sx={{
            position: 'absolute',
            top: 12,
            right: 12,
            color: alpha(theme.palette.common.white, 0.6),
            bgcolor: alpha(theme.palette.common.white, 0.06),
            '&:hover': {
              bgcolor: alpha(theme.palette.common.white, 0.12),
              color: 'common.white',
            },
            ...focusRing(theme),
          }}
        >
          <FhIcon name="close" sx={{ fontSize: '1.25rem' }} />
        </IconButton>

        {/* Player Photo (rounded portrait card) or fallback Avatar */}
        {imageUrl && !imageError ? (
          <ButtonBase
            onClick={() => setViewerOpen(true)}
            aria-label="Zobrazit fotku na celou obrazovku"
            data-testid="person-photo-button"
            focusRipple
            sx={{
              display: 'flex',
              cursor: 'zoom-in',
              ...focusRing(theme),
              width: 136,
              height: 168,
              mx: 'auto',
              mb: 2.5,
              borderRadius: '18px',
              overflow: 'hidden',
              bgcolor: alpha(theme.palette.common.white, 0.06),
              border: `1px solid ${alpha(theme.palette.common.white, 0.14)}`,
              boxShadow: `0 12px 32px ${alpha(theme.palette.common.black, 0.5)}`,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Box
              component="img"
              src={imageUrl}
              alt={player.name}
              // A failing resized copy is replaced by useImageFallback; only a failing
              // original hides the photo.
              onError={() => {
                if (!isResizedImageUrl(imageUrl)) setImageError(true);
              }}
              sx={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'center 20%',
                display: 'block',
              }}
            />
          </ButtonBase>
        ) : (
          <Avatar
            variant="rounded"
            sx={{
              width: 136,
              height: 168,
              borderRadius: '18px',
              mx: 'auto',
              mb: 2.5,
              bgcolor: alpha(theme.palette.common.white, 0.08),
              color: accentColor,
              fontSize: '3rem',
              fontWeight: 900,
              border: `1px solid ${alpha(theme.palette.common.white, 0.14)}`,
              boxShadow: `0 12px 32px ${alpha(theme.palette.common.black, 0.5)}`,
            }}
          >
            {!isReferee && player.jersey ? (
              player.jersey
            ) : (
              <FhIcon name="roster" sx={{ fontSize: '3.5rem', color: alpha(theme.palette.common.white, 0.5) }} />
            )}
          </Avatar>
        )}

        {/* Jersey Number Tag */}
        {!isReferee && player.jersey && (
          <Typography
            sx={{
              display: 'inline-block',
              fontVariantNumeric: 'tabular-nums',
              fontWeight: 900,
              fontSize: '1rem',
              color: accentColor,
              bgcolor: alpha(accentColor, 0.15),
              px: 1.25,
              py: 0.25,
              borderRadius: '8px',
              mb: 1,
              letterSpacing: '0.04em',
            }}
          >
            #{player.jersey}
          </Typography>
        )}

        {/* Player Name */}
        <Typography
          id="person-detail-name"
          variant="h5"
          sx={{
            fontWeight: 900,
            color: 'common.white',
            mb: 0.5,
            lineHeight: 1.2,
          }}
        >
          {player.name}
        </Typography>

        {/* Team Name and Logo */}
        {!isReferee && teamName && (
          <Stack
            direction="row"
            spacing={0.75}
            alignItems="center"
            justifyContent="center"
            sx={{ mb: 2 }}
          >
            {teamLogoUrl && (
              <Box
                component="img"
                src={teamLogoUrl}
                alt=""
                sx={{ width: 18, height: 18, objectFit: 'contain' }}
              />
            )}
            <Typography
              variant="body2"
              sx={{
                fontWeight: 700,
                color: alpha(theme.palette.common.white, 0.7),
                fontSize: '0.85rem',
              }}
            >
              {teamName}
            </Typography>
          </Stack>
        )}

        {/* Tags / Chips (Position, Captain, Coach) */}
        <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" sx={{ gap: 1 }}>
          {!isReferee && player.isCaptain && (
            <Chip
              label="Kapitán (C)"
              size="small"
              sx={{
                height: 24,
                fontWeight: 800,
                fontSize: '0.72rem',
                bgcolor: alpha(accentColor, 0.2),
                color: accentColor,
                border: `1px solid ${alpha(accentColor, 0.4)}`,
              }}
            />
          )}
          {!isReferee && positionLabel && (
            <Chip
              label={positionLabel}
              size="small"
              sx={{
                height: 24,
                fontWeight: 700,
                fontSize: '0.72rem',
                bgcolor: alpha(theme.palette.common.white, 0.08),
                color: 'common.white',
                border: `1px solid ${alpha(theme.palette.common.white, 0.12)}`,
              }}
            />
          )}
        </Stack>
      </Box>
      {/* D-2/D-3: full-screen photo viewer; closes by button, tap or Escape. */}
      <Dialog
        open={viewerOpen && !!viewerUrl}
        onClose={() => setViewerOpen(false)}
        fullScreen
        data-testid="person-photo-viewer"
        // The accessible name belongs on the element with role="dialog" (the Paper).
        PaperProps={{ 'aria-label': player.name, sx: { bgcolor: 'common.black', backgroundImage: 'none' } }}
      >
        <Box
          onClick={() => setViewerOpen(false)}
          sx={{
            position: 'relative',
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'zoom-out',
            // A tap target only; keyboard users close with Escape or the close button.
            ...focusRing(theme),
          }}
        >
          <Box
            component="img"
            src={viewerUrl}
            alt={player.name}
            data-testid="person-photo-viewer-image"
            onError={() => {
              if (!viewerFallback) setViewerFallback(true);
            }}
            sx={{
              maxWidth: '100vw',
              maxHeight: '100dvh',
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              display: 'block',
            }}
          />
          <IconButton
            onClick={(e) => {
              e.stopPropagation();
              setViewerOpen(false);
            }}
            aria-label="Zavřít fotku"
            sx={{
              position: 'absolute',
              top: 'max(12px, env(safe-area-inset-top))',
              right: 12,
              color: 'common.white',
              bgcolor: alpha(theme.palette.common.black, 0.55),
              '&:hover': { bgcolor: alpha(theme.palette.common.black, 0.75) },
              ...focusRing(theme),
            }}
          >
            <FhIcon name="close" sx={{ fontSize: '1.5rem' }} />
          </IconButton>
        </Box>
      </Dialog>
    </Dialog>
  );
}
