/**
 * spec-fan-player-photo-fullscreen TEST-001..003 (Spec-AC-01..03): the person
 * detail's photo opens a full-screen viewer with the original image, closes by
 * button, image tap or Escape (focus back on the photo), falls back to the
 * 400 px copy, and never appears without a photo.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { PlayerDetailModal } from '../PlayerDetailModal';

afterEach(cleanup);

const ORIGINAL = '/storage/v1/object/public/assets/t1/photo/p.jpg';
const RESIZED = '/storage/v1/render/image/public/assets/t1/photo/p.jpg?width=400&height=400&resize=contain';

const player = {
  id: 'p1',
  name: 'Jan Novák',
  image: '/storage/v1/assets/t1/photo/p.jpg',
  side: 'home',
  position: null,
  isCoach: false,
} as never;

const OPEN = 'Zobrazit fotku na celou obrazovku';

function viewer() {
  return screen.queryByTestId('person-photo-viewer');
}

describe('TEST-001 (Spec-AC-01): the photo opens and closes a full-screen viewer', () => {
  it('opens on click with the original image and closes by the close button', async () => {
    render(<PlayerDetailModal player={player} onClose={() => undefined} />);
    const button = screen.getByRole('button', { name: OPEN });
    button.focus(); // a real tap or click focuses the button before it opens the viewer
    fireEvent.click(button);
    const dialog = await screen.findByTestId('person-photo-viewer');
    const img = dialog.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(ORIGINAL);
    expect(img.getAttribute('alt')).toBe('Jan Novák');
    expect(dialog.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe('Jan Novák');
    fireEvent.click(screen.getByRole('button', { name: 'Zavřít fotku' }));
    await waitFor(() => expect(viewer()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: OPEN })));
  });

  it('opens by keyboard and closes by Escape', async () => {
    render(<PlayerDetailModal player={player} onClose={() => undefined} />);
    const button = screen.getByRole('button', { name: OPEN });
    button.focus();
    fireEvent.keyDown(button, { key: 'Enter', code: 'Enter' });
    fireEvent.click(button); // ButtonBase turns Enter into a click in the browser; jsdom needs the click
    await screen.findByTestId('person-photo-viewer');
    fireEvent.keyDown(screen.getByTestId('person-photo-viewer'), { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(viewer()).toBeNull());
  });

  it('closes when the photo itself is tapped, and the person detail stays open', async () => {
    render(<PlayerDetailModal player={player} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: OPEN }));
    const dialog = await screen.findByTestId('person-photo-viewer');
    fireEvent.click(dialog.querySelector('img')!);
    await waitFor(() => expect(viewer()).toBeNull());
    expect(screen.getByTestId('player-detail-modal')).toBeDefined();
  });

  it('works the same for a referee', async () => {
    render(<PlayerDetailModal player={player} context="referee" onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: OPEN }));
    expect((await screen.findByTestId('person-photo-viewer')).querySelector('img')!.getAttribute('src')).toBe(ORIGINAL);
  });
});

describe('TEST-002 (Spec-AC-02): no photo, no viewer', () => {
  it('renders no viewer button when the person has no photo', () => {
    render(<PlayerDetailModal player={{ ...(player as object), image: null } as never} onClose={() => undefined} />);
    expect(screen.queryByRole('button', { name: OPEN })).toBeNull();
  });
});

describe('TEST-003 (Spec-AC-03): the viewer falls back to the 400 px copy', () => {
  it('shows the resized copy when the original fails', async () => {
    render(<PlayerDetailModal player={player} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: OPEN }));
    const img = (await screen.findByTestId('person-photo-viewer')).querySelector('img')!;
    act(() => {
      fireEvent.error(img);
    });
    await waitFor(() =>
      expect(screen.getByTestId('person-photo-viewer').querySelector('img')!.getAttribute('src')).toBe(RESIZED),
    );
  });
});
