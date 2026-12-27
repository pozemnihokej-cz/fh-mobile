import { useEffect, useRef, useState } from 'react';

/** How many choices a filter field shows without the focus; the rest is "+N". */
const TAG_LIMIT = 3;

/**
 * spec-fan-filter-press D-1: MUI folds the choices as soon as the field loses the focus, which a press elsewhere does on
 * mousedown. The page then moves under the pointer, mouseup meets another element and the press is lost. Here the field
 * folds when the press that took the focus is over; without a press (Tab) it folds at once.
 *
 * Only mouse events count: a tap sends them too, after its pointerup, and a touch that scrolls sends none and takes no
 * focus. Spread the result into the `Autocomplete`.
 */
export function useTagLimit(): { limitTags: number; onBlur: () => void } {
  const [held, setHeld] = useState(false);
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
      timer = setTimeout(() => setHeld(false)); // the click comes right after mouseup, in the same task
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
  return { limitTags: held ? -1 : TAG_LIMIT, onBlur: () => setHeld(pressedRef.current) };
}
