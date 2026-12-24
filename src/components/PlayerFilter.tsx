import { useEffect, useState } from 'react';
import { Autocomplete, Avatar, Box, Paper, TextField, Typography, alpha, useTheme } from '@mui/material';
import { FhIcon, focusRing } from '@fh/ui';
import { supabase } from '../lib/supabase';
import {
  foldName,
  nameWords,
  PLAYER_SEARCH_MIN_LETTERS,
  searchPlayers,
  type PlayerOption,
  type PlayerSearchResult,
} from '../lib/adapters/playerMatches';
import { nameInitials } from '../lib/playerSeason';

const SEARCH_DELAY_MS = 300;
const MORE_ID = 'more';

/** The typed words marked at the word starts of a name (folding keeps the length, so positions agree). */
function HighlightedName({ name, words }: { name: string; words: readonly string[] }) {
  return (
    <>
      {name.split(/(\s+|-)/).map((part, i) => {
        const hit = words.filter((w) => foldName(part).startsWith(w)).sort((a, b) => b.length - a.length)[0];
        if (!hit) return part;
        return (
          <span key={i}>
            <Box component="span" sx={{ color: 'primary.light' }}>{part.slice(0, hit.length)}</Box>
            {part.slice(hit.length)}
          </span>
        );
      })}
    </>
  );
}

/** "Slavia · Extraliga mužů · č. 7" — tells people with the same name apart. */
function optionDetail(option: PlayerOption): string {
  if (!option.inSeason) return 'Bez zápasu v této sezoně';
  return [option.club, option.league, option.jersey ? `č. ${option.jersey}` : null].filter(Boolean).join(' · ');
}

/** spec-fan-match-list-player-filter Spec-AC-01 — the "Hráč" filter: a bounded, debounced search by name. */
export function PlayerFilter({
  tenantId,
  value,
  onChange,
}: {
  tenantId: string | null | undefined;
  value: { id: string; name: string } | null;
  onChange: (player: { id: string; name: string } | null) => void;
}): JSX.Element {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; result: PlayerSearchResult | null } | null>(null);
  const words = nameWords(query);
  const longEnough = words.join('').length >= PLAYER_SEARCH_MIN_LETTERS;

  useEffect(() => {
    if (!tenantId || !longEnough) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchPlayers(supabase, tenantId, query).then(
        (result) => !cancelled && setFound({ query, result }),
        () => !cancelled && setFound({ query, result: null }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tenantId, query, longEnough]);

  const settled = longEnough && found?.query === query ? found : null;
  const options: PlayerOption[] = settled?.result?.options ?? [];
  const more: PlayerOption[] = settled?.result?.more
    ? [{ id: MORE_ID, name: 'Další hráče najdete upřesněním jména', club: null, league: null, jersey: null, inSeason: false }]
    : [];

  return (
    <Autocomplete<PlayerOption | { id: string; name: string }, false, boolean, false>
      id="player-filter-autocomplete"
      data-testid="player-filter-autocomplete"
      size="small"
      options={[...options, ...more]}
      filterOptions={(list) => list}
      getOptionLabel={(option) => option.name}
      getOptionKey={(option) => option.id}
      getOptionDisabled={(option) => option.id === MORE_ID}
      isOptionEqualToValue={(option, current) => option.id === current.id}
      value={value}
      onChange={(_, next) => onChange(next ? { id: next.id, name: next.name } : null)}
      // Only typing searches; MUI also reports the text it writes itself after a choice or a blur.
      onInputChange={(_, text, reason) => setQuery(reason === 'input' ? text : '')}
      loading={longEnough && !settled}
      loadingText="Hledám hráče…"
      noOptionsText={
        !longEnough
          ? 'Napište alespoň 2 písmena jména'
          : settled && settled.result === null
            ? 'Hledání se nepodařilo. Zkuste to prosím znovu.'
            : 'Žádný hráč neodpovídá'
      }
      clearText="Zrušit výběr hráče"
      openText="Otevřít hledání hráče"
      closeText="Zavřít hledání hráče"
      renderInput={(params) => (
        <TextField
          {...params}
          placeholder="Hráč (hledat jméno)"
          variant="outlined"
          size="small"
          inputProps={{ ...params.inputProps, 'aria-label': 'Filtrovat podle hráče' }}
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <Box component="span" sx={{ display: 'inline-flex', mr: 0.75, color: 'primary.main', alignItems: 'center' }}>
                <FhIcon name="roster" inline />
              </Box>
            ),
          }}
          sx={{
            '& .MuiOutlinedInput-root': {
              minHeight: { xs: 44, sm: 'auto' },
              bgcolor: alpha(theme.palette.common.white, 0.05),
              borderRadius: '12px',
              color: 'common.white',
              fontSize: '0.85rem',
              '& fieldset': { borderColor: value ? 'primary.main' : alpha(theme.palette.common.white, 0.15) },
              '&:hover fieldset': { borderColor: alpha(theme.palette.primary.main, 0.5) },
              '&.Mui-focused fieldset': { borderColor: 'primary.main' },
            },
          }}
        />
      )}
      renderOption={(props, option) => {
        const { key: _key, ...rest } = props as typeof props & { key?: unknown };
        if (option.id === MORE_ID || !('inSeason' in option)) {
          return (
            <li {...rest} key={option.id}>
              <Typography sx={{ fontSize: '0.8rem' }}>{option.name}</Typography>
            </li>
          );
        }
        return (
          <li {...rest} key={option.id} data-testid="player-filter-option">
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minHeight: 44, minWidth: 0 }}>
              <Avatar aria-hidden sx={{ width: 34, height: 34, fontSize: '0.8rem', fontWeight: 800, bgcolor: 'primary.dark', color: 'common.white' }}>
                {nameInitials(option.name)}
              </Avatar>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: '0.9rem', fontWeight: 800, lineHeight: 1.25 }}>
                  <HighlightedName name={option.name} words={words} />
                </Typography>
                <Typography sx={{ fontSize: '0.76rem', color: alpha(theme.palette.common.white, 0.72) }}>
                  {optionDetail(option)}
                </Typography>
              </Box>
            </Box>
          </li>
        );
      }}
      PaperComponent={(props) => (
        <Paper
          {...props}
          sx={{
            bgcolor: alpha(theme.palette.background.paper, 0.96),
            backdropFilter: 'blur(16px)',
            border: `1px solid ${alpha(theme.palette.common.white, 0.15)}`,
            borderRadius: '12px',
            color: 'common.white',
            mt: 0.5,
            boxShadow: `0 8px 32px ${alpha(theme.palette.common.black, 0.5)}`,
          }}
        />
      )}
      sx={{ ...focusRing(theme) }}
    />
  );
}
