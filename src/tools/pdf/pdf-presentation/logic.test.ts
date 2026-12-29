import { describe, expect, it } from 'vitest';
import {
  clampSlide,
  computeSlideSize,
  formatElapsed,
  nextSlide,
  normalizePointer,
  prevSlide,
  resolvePresentationKey,
} from './logic';

describe('pdf-presentation slide navigation and timer', () => {
  it('clamps, advances, and retreats slide numbers without wrapping', () => {
    expect(clampSlide(0, 5)).toBe(1);
    expect(clampSlide(9, 5)).toBe(5);
    expect(clampSlide(Number.NaN, 5)).toBe(1);

    expect(nextSlide(1, 3)).toBe(2);
    expect(nextSlide(3, 3)).toBe(3);
    expect(prevSlide(3, 3)).toBe(2);
    expect(prevSlide(1, 3)).toBe(1);
  });

  it('formats elapsed seconds in MM:SS and H:MM:SS', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(9)).toBe('00:09');
    expect(formatElapsed(65)).toBe('01:05');
    expect(formatElapsed(3661)).toBe('1:01:01');
    expect(formatElapsed(-5)).toBe('00:00');
    expect(formatElapsed(Number.NaN)).toBe('00:00');
  });

  it('computes slide dimensions for contain and width fit modes', () => {
    const slide = { width: 960, height: 540 };
    expect(computeSlideSize(slide, { width: 800, height: 600 }, 'contain')).toEqual({
      width: 800,
      height: 450,
    });
    expect(computeSlideSize(slide, { width: 1200, height: 540 }, 'contain')).toEqual({
      width: 960,
      height: 540,
    });
    expect(computeSlideSize(slide, { width: 480, height: 300 }, 'width')).toEqual({
      width: 480,
      height: 270,
    });
  });

  it('normalizes laser pointer coordinates within the slide rectangle', () => {
    const rect = { left: 100, top: 50, width: 400, height: 200 };
    expect(normalizePointer(300, 150, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizePointer(50, 150, rect)).toBeNull();
    expect(normalizePointer(300, 300, rect)).toBeNull();
    expect(normalizePointer(100, 50, { left: 0, top: 0, width: 0, height: 200 })).toBeNull();
  });

  it('maps presentation keyboard shortcuts and ignores modified browser chords', () => {
    expect(resolvePresentationKey({ key: 'ArrowRight' })).toBe('next');
    expect(resolvePresentationKey({ key: ' ' })).toBe('next');
    expect(resolvePresentationKey({ key: 'PageDown' })).toBe('next');
    expect(resolvePresentationKey({ key: 'ArrowLeft' })).toBe('prev');
    expect(resolvePresentationKey({ key: 'PageUp' })).toBe('prev');
    expect(resolvePresentationKey({ key: 'Home' })).toBe('first');
    expect(resolvePresentationKey({ key: 'End' })).toBe('last');
    expect(resolvePresentationKey({ key: 'f' })).toBe('fullscreen');
    expect(resolvePresentationKey({ key: 'F' })).toBe('fullscreen');
    expect(resolvePresentationKey({ key: 'l' })).toBe('laser');
    expect(resolvePresentationKey({ key: 't' })).toBe('thumbnails');
    expect(resolvePresentationKey({ key: 'p' })).toBe('timer');
    expect(resolvePresentationKey({ key: 'b' })).toBe('blackout');
    expect(resolvePresentationKey({ key: 'Escape' })).toBe('escape');

    expect(resolvePresentationKey({ key: 'f', ctrlKey: true })).toBeNull();
    expect(resolvePresentationKey({ key: 'l', metaKey: true })).toBeNull();
    expect(resolvePresentationKey({ key: 'ArrowRight', altKey: true })).toBeNull();
  });
});
