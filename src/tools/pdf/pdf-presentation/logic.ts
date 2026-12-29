export type FitMode = 'contain' | 'width';

export type PresentationCommand =
  | 'next'
  | 'prev'
  | 'first'
  | 'last'
  | 'fullscreen'
  | 'laser'
  | 'thumbnails'
  | 'timer'
  | 'blackout'
  | 'escape';

/** Clamps a 1-based slide number into `[1, totalSlides]`. */
export function clampSlide(slide: number, totalSlides: number): number {
  const total = Math.max(1, Math.floor(totalSlides));
  if (!Number.isFinite(slide)) return 1;
  return Math.min(total, Math.max(1, Math.floor(slide)));
}

/** Advances one slide without wrapping past the end. */
export function nextSlide(current: number, totalSlides: number): number {
  return clampSlide(clampSlide(current, totalSlides) + 1, totalSlides);
}

/** Steps back one slide without wrapping before slide 1. */
export function prevSlide(current: number, totalSlides: number): number {
  return clampSlide(clampSlide(current, totalSlides) - 1, totalSlides);
}

/** Formats elapsed seconds as `MM:SS` or `H:MM:SS` when >= 1 hour. */
export function formatElapsed(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Computes rendered slide CSS pixel dimensions for `contain` or `width` fit mode. */
export function computeSlideSize(
  pageShown: { width: number; height: number },
  viewport: { width: number; height: number },
  fitMode: FitMode,
): { width: number; height: number } {
  const pw = Math.max(1, pageShown.width);
  const ph = Math.max(1, pageShown.height);
  const vw = Math.max(200, viewport.width);
  const vh = Math.max(160, viewport.height);

  const scale = fitMode === 'width' ? vw / pw : Math.min(vw / pw, vh / ph);
  return {
    width: Math.max(1, Math.round(pw * scale)),
    height: Math.max(1, Math.round(ph * scale)),
  };
}

/** Normalizes pointer client coordinates to `[0, 1]` fractions within a slide rectangle. */
export function normalizePointer(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number } | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

/** Maps a keyboard event to a presentation command, ignoring modified browser chords. */
export function resolvePresentationKey(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): PresentationCommand | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  switch (event.key) {
    case 'ArrowRight':
    case ' ':
    case 'Spacebar':
    case 'PageDown':
      return 'next';
    case 'ArrowLeft':
    case 'PageUp':
      return 'prev';
    case 'Home':
      return 'first';
    case 'End':
      return 'last';
    case 'f':
    case 'F':
      return 'fullscreen';
    case 'l':
    case 'L':
      return 'laser';
    case 't':
    case 'T':
      return 'thumbnails';
    case 'p':
    case 'P':
      return 'timer';
    case 'b':
    case 'B':
      return 'blackout';
    case 'Escape':
      return 'escape';
    default:
      return null;
  }
}
