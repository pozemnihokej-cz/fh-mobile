import { useEffect, useRef, useState, type FocusEvent } from 'react';
import { Chip, type AutocompleteRenderGetTagProps } from '@mui/material';

/** How many choices a filter field shows without the focus; the rest is "+N". */
const FOLDED_CHIPS = 3;

/**
 * The chips of a filter field with several choices: all of them while the field is used, three and "+N" at rest. Spread
 * the result into the `Autocomplete`, without `limitTags`.
 *
 * spec-fan-filter-press D-1: `limitTags` folds the field as soon as it loses the focus, which a press elsewhere does on
 * mousedown. The page then moves under the pointer, mouseup meets another element and the press is lost. Here the field
 * folds when the press is over; without a press (Tab) it folds at once.
 *
 * Only mouse events count: a tap sends them too, after its pointerup, and a touch that scrolls sends none and takes no
 * focus.
 */
export function useFoldingChips() {
  const [open, setOpen] = useState(false);
  const fieldRef = useRef<Element | null>(null);
  const pressedRef = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      clearTimeout(timer);
      pressedRef.current = true;
    };
    const end = () => {
      if (!pressedRef.current) return;
      pressedRef.current = false;
      // The click comes right after mouseup, in the same task.
      timer = setTimeout(() => setOpen(fieldRef.current?.contains(document.activeElement) ?? false));
    };
    // A mouseup outside the window, or after a native drag, never arrives; the next move without a button tells.
    const move = (e: MouseEvent) => e.buttons === 0 && end();
    window.addEventListener('mousedown', start, true);
    window.addEventListener('mouseup', end, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('mousemove', move, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousedown', start, true);
      window.removeEventListener('mouseup', end, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('mousemove', move, true);
    };
  }, []);

  return {
    onFocus: (e: FocusEvent) => {
      fieldRef.current = e.currentTarget;
      setOpen(true);
    },
    onBlur: () => {
      if (!pressedRef.current) setOpen(false);
    },
    renderTags: (values: string[], getTagProps: AutocompleteRenderGetTagProps) => {
      const shown = open ? values : values.slice(0, FOLDED_CHIPS);
      const more = values.length - shown.length;
      return (
        <>
          {shown.map((value, index) => {
            const { key, ...tagProps } = getTagProps({ index });
            return (
              <Chip
                key={key}
                {...tagProps}
                data-testid="filter-selection-chip"
                label={value}
                size="small"
                sx={{ height: 22, fontSize: '0.75rem', fontWeight: 700, maxWidth: 160 }}
              />
            );
          })}
          {more > 0 && <span className="MuiAutocomplete-tag">{`+${more}`}</span>}
        </>
      );
    },
  };
}
