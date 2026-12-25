import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@convex/_generated/api';
import { Box, Container, IconButton, Typography, Tooltip, Snackbar, Alert, alpha, useTheme } from '@mui/material';
import { StickyGlassHeader, FhIcon, focusRing } from '@fh/ui';
import { isMatchGenuinelyLive, MATCH_LIST_LABEL_TEXT, type MatchListLabel } from '@fh/schema';
import { MatchDetailView } from '../components/MatchDetailView';
import { useFanPreferences } from '../lib/useFanPreferences';
import { resolveDisplayTeamNames } from '../lib/teamNames';
import { useTenantContext } from './TenantContext';
import { childReadMatchId, isUuidShaped } from '../lib/matchReadId';
import { completedFanScore, isFanSingleTeam, liveFanScore } from '../lib/matchResult';
import { useTranslation } from '@fh/i18n';

/** Whether the match list of this tenant left its state with this player chosen. */
function sessionHasPlayer(tenantId: string | null | undefined, playerId: string): boolean {
  try {
    return JSON.parse(sessionStorage.getItem(`fh.matches.${tenantId || 'default'}.state`) ?? '{}').playerId === playerId;
  } catch {
    return false;
  }
}

/**
 * CHANGE-055 Spec-AC-07: `/<slug>/matches/<matchId>` direct deep link.
 *
 * Wraps the existing MatchDetailView, reads `matchId` from `useParams`,
 * and renders a back affordance that navigates to the parent list (NOT
 * the picker — browser back from the detail goes to `/<slug>/matches`).
 */
export default function MatchDetailPage(): JSX.Element {
  const { matchId } = useParams<{ matchId: string }>();
  const theme = useTheme();
  const { t } = useTranslation();
  const { isMatchSaved, toggleMatch } = useFanPreferences();
  const [copied, setCopied] = useState(false);

  // ISSUE-199: `/<slug>/live/<SportsPress number>` resolves inside the URL tenant, never across tenants.
  const { tenantId } = useTenantContext();
  const match = useQuery(
    api.functions.matches.getBySupabaseId,
    matchId ? { supabaseId: matchId, ...(tenantId ? { tenantId } : {}) } : 'skip',
  );
  const canonicalMatchId = match?.supabaseId ?? matchId ?? '';
  // spec-mobile-lineup-tenant-read D5: the fan star keys by the resolved UUID, never the raw URL number. While the
  // match read is unresolved (loading, or null for a number) there is no key and the star is a no-op.
  const starMatchId = childReadMatchId(matchId, match);

  // spec-fan-match-list-player-filter D-7: whose events to highlight, and which one the video is prepared at.
  const [searchParams] = useSearchParams();
  const playerParam = searchParams.get('player') ?? '';
  const playerId = isUuidShaped(playerParam) ? playerParam.toLowerCase() : null;
  const eventParam = searchParams.get('event') ?? '';
  const eventAt = /^\d{1,15}$/.test(eventParam) ? Number(eventParam) : null;
  // The list restores its own state on the way back; only a detail opened from a shared link has to name the player.
  const backTo = playerId && !sessionHasPlayer(tenantId, playerId) ? { pathname: '..', search: `?player=${playerId}` } : '..';

  // spec-fan-header-state D-1: decided in the view by the rule of the match list; undefined = not known yet.
  const [stateLabel, setStateLabel] = useState<MatchListLabel | null>();
  const isLive = stateLabel === 'playing' || stateLabel === 'broadcasting';

  const handleShare = async () => {
    try {
      const shareId = match?.externalId || canonicalMatchId;
      const shareUrl = `${window.location.origin}/live/${shareId}`;
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        setCopied(true);
      }
    } catch {
      // ignore
    }
  };

  if (!matchId) {
    return (
      <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', color: 'common.white', p: 4 }}>
        <Typography>Chybí ID zápasu.</Typography>
      </Box>
    );
  }

  // D-5: three hours from kickoff the score is shown whatever the status says. This names no state.
  const hasClock = match
    ? isMatchGenuinelyLive({
        status: match.status,
        scheduledDate: match.date,
        startedAt: match.startedAt,
        now: Date.now(),
      })
    : false;

  const isPlayedOrLive = match ? hasClock || match.status === 'completed' || match.status === 'in_progress' : false;
  const { home: homeName, away: awayName } = resolveDisplayTeamNames(match);
  // spec-match-display-no-score-one-team-shootout D5/D6: a completed match shows
  // its final score (timeline for an OM-run match, the mirrored result
  // otherwise) with the shootout marker, or the played label when it has no
  // result — never a made-up "0 : 0". Live / in-progress show liveFanScore, the
  // same value the scoreboard card renders (spec-fan-live-score-header-card-mismatch).
  const isFinal = match?.status === 'completed';
  const finalScore = match && isFinal ? completedFanScore(match) : null;
  const singleTeam = match ? isFanSingleTeam(match) : false;
  const liveScore = liveFanScore(match ?? {});
  const scoreStr = isFinal
    ? finalScore
      ? `${finalScore.home} : ${finalScore.away}${finalScore.shootout ? ` ${t('matchResult.shootoutShort')}` : ''}`
      : t('matchResult.played')
    : `${liveScore.home} : ${liveScore.away}`;

  const headerTitle = match ? (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
      <Typography variant="body1" noWrap sx={{ fontWeight: 800, color: 'common.white', fontSize: { xs: '0.88rem', sm: '0.98rem' } }}>
        {homeName}
      </Typography>
      {isPlayedOrLive ? (
        <Typography
          data-testid="match-detail-header-score"
          title={finalScore?.shootout ? t('matchResult.shootoutLong') : undefined}
          sx={{
            fontWeight: 900,
            fontSize: { xs: '0.88rem', sm: '1rem' },
            color: isLive ? 'error.main' : 'primary.main',
            px: 0.75,
            py: 0.1,
            bgcolor: isLive ? alpha(theme.palette.error.main, 0.15) : alpha(theme.palette.primary.main, 0.15),
            borderRadius: '6px',
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1.2,
            whiteSpace: 'nowrap',
          }}
        >
          {scoreStr}
        </Typography>
      ) : singleTeam ? null : (
        <Typography sx={{ color: 'text.secondary', fontWeight: 700, fontSize: '0.8rem', mx: 0.25 }}>
          vs
        </Typography>
      )}
      {/* A one-team event names its team once (spec-match-display D6). */}
      {!singleTeam && (
        <Typography variant="body1" noWrap sx={{ fontWeight: 800, color: 'common.white', fontSize: { xs: '0.88rem', sm: '0.98rem' } }}>
          {awayName}
        </Typography>
      )}
    </Box>
  ) : (
    'Detail zápasu'
  );

  const headerSubtitle = match
    ? [
        match.leagueName || 'LIGA',
        match.externalId ? `#${match.externalId}` : null,
        match.status === 'completed' ? 'KONEC ZÁPASU' : stateLabel && MATCH_LIST_LABEL_TEXT[stateLabel],
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Statistiky a průběh';

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'transparent', color: 'common.white' }}>
      {/* Shared @fh/ui sticky glass bar with persistent score and league (leading = back affordance) */}
      <StickyGlassHeader
        title={headerTitle}
        subtitle={headerSubtitle}
        leading={
          <IconButton
            data-testid="match-detail-back"
            aria-label="Zpět na zápasy"
            component={Link}
            to={backTo}
            relative="path"
            // spec-fan-list-return-position D-2: tells the list which match the reader comes back from.
            state={{ openedMatch: canonicalMatchId }}
            sx={{
              color: 'common.white',
              width: 44,
              height: 44,
              bgcolor: alpha(theme.palette.common.white, 0.05),
              '&:hover': { bgcolor: alpha(theme.palette.common.white, 0.1) },
              ...focusRing(theme),
            }}
          >
            <FhIcon name="back" />
          </IconButton>
        }
        action={
          <Tooltip title={copied ? 'Odkaz zkopírován' : 'Kopírovat odkaz na zápas'}>
            <IconButton
              data-testid="match-detail-share"
              aria-label="Kopírovat odkaz na zápas"
              onClick={handleShare}
              sx={{
                color: copied ? 'success.main' : 'common.white',
                width: 44,
                height: 44,
                bgcolor: alpha(theme.palette.common.white, 0.05),
                '&:hover': { bgcolor: alpha(theme.palette.common.white, 0.1) },
                ...focusRing(theme),
              }}
            >
              {copied ? <FhIcon name="confirm" inline /> : <FhIcon name="share" inline />}
            </IconButton>
          </Tooltip>
        }
      />
      <Container maxWidth="md" sx={{ py: 3 }}>
        <MatchDetailView
          matchId={canonicalMatchId}
          playerId={playerId}
          initialEventAt={eventAt}
          onStateLabel={setStateLabel}
          starred={starMatchId ? isMatchSaved(starMatchId) : false}
          onToggleStar={(e) => {
            e.stopPropagation();
            if (starMatchId) toggleMatch(starMatchId);
          }}
        />
      </Container>
      <Snackbar
        open={copied}
        autoHideDuration={2000}
        onClose={() => setCopied(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="success" variant="filled" sx={{ width: '100%', fontWeight: 700 }}>
          Odkaz na zápas byl zkopírován do schránky!
        </Alert>
      </Snackbar>
    </Box>
  );
}
