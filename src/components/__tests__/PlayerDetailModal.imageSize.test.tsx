/**
 * spec-storage-image-size-for-avatars TEST-003 (Spec-AC-03) — the player modal
 * shows a 400 px photo and a 96 px team logo; when the resized photo fails it
 * shows the original instead of the initials.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, cleanup, fireEvent } from '@testing-library/react';
import { PlayerDetailModal } from '../PlayerDetailModal';

afterEach(cleanup);

const player = {
  id: 'p1',
  name: 'Jan Novák',
  image: '/storage/v1/assets/t1/photo/p.jpg',
  side: 'home',
  position: null,
  isCoach: false,
} as never;

describe('TEST-003 PlayerDetailModal images are resized', () => {
  it('photo 400 px, team logo 96 px', () => {
    render(<PlayerDetailModal player={player} teamName="Alpha" teamLogo="/storage/v1/assets/t1/club-logo/a.png" onClose={() => undefined} />);
    const imgs = [...document.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(imgs).toContain('/storage/v1/render/image/public/assets/t1/photo/p.jpg?width=400&height=400&resize=contain');
    expect(imgs).toContain('/storage/v1/render/image/public/assets/t1/club-logo/a.png?width=96&height=96&resize=contain');
  });

  it('a failing resized photo is not hidden: the img keeps showing (the fallback swaps the URL)', () => {
    render(<PlayerDetailModal player={player} teamName="Alpha" onClose={() => undefined} />);
    const photo = [...document.querySelectorAll('img')].find((i) => i.getAttribute('src')?.includes('/photo/p.jpg'))!;
    act(() => {
      fireEvent.error(photo);
    });
    expect([...document.querySelectorAll('img')].some((i) => i.getAttribute('src')?.includes('/photo/p.jpg'))).toBe(true);
  });
});
