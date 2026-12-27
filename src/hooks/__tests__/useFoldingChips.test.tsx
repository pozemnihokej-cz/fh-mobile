/**
 * spec-fan-filter-press TEST-003 — when a filter field with more than three choices folds. The effect on a real press is
 * in e2e/sport-live-filter-press.spec.ts; here is every way a press can end.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Autocomplete, TextField } from '@mui/material';
import { useFoldingChips } from '../useFoldingChips';

function Field() {
  return (
    <Autocomplete
      multiple
      options={[]}
      value={['a', 'b', 'c', 'd', 'e']}
      {...useFoldingChips()}
      renderInput={(params) => <TextField {...params} />}
    />
  );
}
const input = () => screen.getByRole('combobox');
const chips = () => document.querySelectorAll('.MuiChip-root').length;
const folded = () => chips() === 3 && screen.queryByText('+2') !== null;
/** The press takes the focus on mousedown, as in a browser. */
const pressElsewhere = () => {
  fireEvent.mouseDown(document.body, { buttons: 1 });
  act(() => input().blur());
};
const settle = () => act(() => void vi.runAllTimers());

beforeEach(() => {
  vi.useFakeTimers();
  render(<Field />);
  expect(folded()).toBe(true);
  act(() => input().focus());
  expect(chips()).toBe(5);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TEST-003 (Spec-AC-03): the field folds when the press is over', () => {
  it('stays open until the click that follows mouseup', () => {
    pressElsewhere();
    settle();
    expect(chips()).toBe(5);
    fireEvent.mouseMove(document.body, { buttons: 1 });
    fireEvent.mouseUp(document.body);
    fireEvent.click(document.body);
    expect(chips()).toBe(5);
    settle();
    expect(folded()).toBe(true);
  });

  it.each([
    ['a cancelled pointer, as at the start of a native drag', () => fireEvent(window, new Event('pointercancel'))],
    ['a mouseup lost outside the window', () => fireEvent.mouseMove(document.body, { buttons: 0 })],
  ])('%s ends the press', (_, end) => {
    pressElsewhere();
    end();
    settle();
    expect(folded()).toBe(true);
  });

  it('folds at once when the focus leaves without a press, also after an earlier one', () => {
    act(() => input().blur());
    expect(folded()).toBe(true);
    act(() => input().focus());
    fireEvent.mouseDown(input());
    fireEvent.mouseUp(input());
    fireEvent.click(input());
    act(() => input().blur());
    expect(folded()).toBe(true);
  });

  it('a second press right after the first does not fold the field under it', () => {
    pressElsewhere();
    fireEvent.mouseUp(document.body);
    fireEvent.mouseDown(document.body);
    settle();
    expect(chips()).toBe(5);
    fireEvent.mouseUp(document.body);
    settle();
    expect(folded()).toBe(true);
  });

  it('also when the focus was on a choice, reached by a key', () => {
    fireEvent.keyDown(input(), { key: 'ArrowLeft' });
    expect(document.activeElement?.textContent).toBe('e');
    expect(chips()).toBe(5);
    fireEvent.mouseDown(document.body, { buttons: 1 });
    act(() => (document.activeElement as HTMLElement).blur());
    expect(chips()).toBe(5);
    fireEvent.mouseUp(document.body);
    settle();
    expect(folded()).toBe(true);
  });

  it('a press inside the field leaves it open', () => {
    fireEvent.mouseDown(input());
    fireEvent.mouseUp(input());
    settle();
    expect(chips()).toBe(5);
  });
});
