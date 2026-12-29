import { describe, expect, it } from 'vitest';
import { type Size } from '@/engines/image-canvas';
import { isIdentityLut, luma601, type Pixels } from '@/engines/image-tone';
import { ToolError } from '@/lib/errors';
import { defaultValues } from '@/lib/fields';
import {
  applyPhotoPipeline,
  applySaturation,
  aspectRatioOf,
  buildAdjustmentLuts,
  canRedo,
  canUndo,
  checkBounds,
  checkPipelineSize,
  clampCropRect,
  cloneEditState,
  createHistory,
  createInitialEditState,
  DEFAULT_ADJUST,
  DEFAULT_ANNOTATE,
  DEFAULT_FILTERS,
  editedFilename,
  editStatesEqual,
  fitCropAspect,
  hasPixelPipelineChanges,
  MAX_EDITOR_PIXELS,
  MAX_HISTORY_ENTRIES,
  mirrorTransform,
  orientedBounds,
  planPhotoExport,
  pushHistory,
  redoHistory,
  rotateTransform,
  setCropField,
  swapAspectChoice,
  toSourceCropRect,
  undoHistory,
  type EditState,
  type Rect,
  type TransformState,
} from './logic';
import { fields, type Options } from './options';

const PHOTO: Size = { width: 1200, height: 800 };

function px(colors: number[][], width = colors.length, height = colors.length ? 1 : 0): Pixels {
  return {
    width,
    height,
    data: Uint8ClampedArray.from(colors.flat()),
  };
}

function makeGrid(width: number, height: number): number[][] {
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => y * width + x),
  );
}

function orientGrid(
  grid: number[][],
  t: Pick<TransformState, 'quarters' | 'flipH' | 'flipV'>,
): number[][] {
  let out = grid.map((row) => [...row]);
  if (t.flipH) out = out.map((row) => [...row].reverse());
  if (t.flipV) out = [...out].reverse();
  for (let i = 0; i < t.quarters; i++) {
    const h = out.length;
    const w = out[0]?.length ?? 0;
    out = Array.from({ length: w }, (_, r) =>
      Array.from({ length: h }, (_, c) => out[h - 1 - c]![r]!),
    );
  }
  return out;
}

function cutGrid(grid: number[][], rect: Rect): number[][] {
  return grid
    .slice(rect.y, rect.y + rect.height)
    .map((row) => row.slice(rect.x, rect.x + rect.width));
}

describe('bounds, initial state, and filenames', () => {
  it('validates and rounds bounds and rejects invalid dimensions', () => {
    expect(checkBounds({ width: 120.4, height: 79.6 })).toEqual({ width: 120, height: 80 });
    for (const bad of [
      { width: 0, height: 10 },
      { width: 10, height: 0 },
      { width: -5, height: 10 },
      { width: Number.NaN, height: 10 },
      { width: 10, height: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => checkBounds(bad)).toThrow(ToolError);
    }
  });

  it('creates an initial non-destructive edit state covering the full picture', () => {
    const state = createInitialEditState({ width: 640.2, height: 480.8 });
    expect(state).toEqual({
      transform: {
        quarters: 0,
        flipH: false,
        flipV: false,
        aspect: 'free',
        swapped: false,
        crop: { x: 0, y: 0, width: 640, height: 481 },
      },
      adjust: { ...DEFAULT_ADJUST },
      filters: { ...DEFAULT_FILTERS },
      annotate: { ...DEFAULT_ANNOTATE },
    });
    expect(() => createInitialEditState({ width: 0, height: 100 })).toThrow(ToolError);
  });

  it('computes oriented bounds for all quarter turns', () => {
    expect(orientedBounds(PHOTO, 0)).toEqual({ width: 1200, height: 800 });
    expect(orientedBounds(PHOTO, 1)).toEqual({ width: 800, height: 1200 });
    expect(orientedBounds(PHOTO, 2)).toEqual({ width: 1200, height: 800 });
    expect(orientedBounds(PHOTO, 3)).toEqual({ width: 800, height: 1200 });
    expect(() => orientedBounds({ width: -1, height: 100 }, 1)).toThrow(ToolError);
  });

  it('builds edited filenames for PNG, JPEG, WebP, and edge-case names', () => {
    expect(editedFilename('vacation.heic', 'image/png')).toBe('vacation-edited.png');
    expect(editedFilename('portrait.raw.png', 'image/jpeg')).toBe('portrait.raw-edited.jpg');
    expect(editedFilename('shot.jpg', 'image/webp')).toBe('shot-edited.webp');
    expect(editedFilename('avatar', 'image/png')).toBe('avatar-edited.png');
    expect(editedFilename('', 'image/jpeg')).toBe('photo-edited.jpg');
    expect(editedFilename('.hidden', 'image/webp')).toBe('.hidden-edited.webp');
  });
});

describe('undo and redo history', () => {
  it('initializes cloned history and skips duplicate pushes', () => {
    const base = createInitialEditState(PHOTO);
    const history = createHistory(base);
    base.adjust.brightness = 99;
    expect(history.present.adjust.brightness).toBe(0);
    expect(canUndo(history)).toBe(false);
    expect(canRedo(history)).toBe(false);

    const cloned = cloneEditState(history.present);
    expect(editStatesEqual(history.present, cloned)).toBe(true);
    expect(pushHistory(history, cloned)).toBe(history);
  });

  it('clones states, clears future on push, and navigates undo/redo', () => {
    const s0 = createInitialEditState(PHOTO);
    const s1: EditState = { ...cloneEditState(s0), adjust: { ...s0.adjust, brightness: 20 } };
    const s2: EditState = { ...cloneEditState(s1), filters: { ...s1.filters, grayscale: true } };
    const s3: EditState = { ...cloneEditState(s2), annotate: { ...s2.annotate, text: 'Hi' } };

    let history = createHistory(s0);
    history = pushHistory(history, s1);
    history = pushHistory(history, s2);
    expect(canUndo(history)).toBe(true);
    expect(canRedo(history)).toBe(false);
    expect(history.past).toHaveLength(2);

    // Mutating the pushed object afterward does not mutate stored history.
    s2.adjust.contrast = 77;
    expect(history.present.adjust.contrast).toBe(0);

    history = undoHistory(history);
    expect(history.present.adjust.brightness).toBe(20);
    expect(history.present.filters.grayscale).toBe(false);
    expect(canUndo(history)).toBe(true);
    expect(canRedo(history)).toBe(true);

    history = redoHistory(history);
    expect(history.present.filters.grayscale).toBe(true);
    expect(canRedo(history)).toBe(false);
    expect(redoHistory(history)).toBe(history);

    // Undoing twice then pushing a new branch clears future.
    history = undoHistory(undoHistory(history));
    expect(history.present.adjust.brightness).toBe(0);
    expect(canUndo(history)).toBe(false);
    expect(undoHistory(history)).toBe(history);

    history = pushHistory(history, s3);
    expect(canRedo(history)).toBe(false);
    expect(history.future).toEqual([]);
    expect(history.present.annotate.text).toBe('Hi');
  });

  it('caps past entries at MAX_HISTORY_ENTRIES and respects custom limits', () => {
    expect(MAX_HISTORY_ENTRIES).toBe(50);
    let history = createHistory(createInitialEditState(PHOTO));
    for (let i = 1; i <= 5; i++) {
      const next = cloneEditState(history.present);
      next.adjust.brightness = i;
      history = pushHistory(history, next, 3);
    }
    expect(history.past.map((entry) => entry.adjust.brightness)).toEqual([2, 3, 4]);
    expect(history.present.adjust.brightness).toBe(5);

    let defaultCapped = createHistory(createInitialEditState(PHOTO));
    for (let i = 1; i <= MAX_HISTORY_ENTRIES + 5; i++) {
      const next = cloneEditState(defaultCapped.present);
      next.adjust.exposure = i;
      defaultCapped = pushHistory(defaultCapped, next);
    }
    expect(defaultCapped.past).toHaveLength(MAX_HISTORY_ENTRIES);
    expect(defaultCapped.past[0]?.adjust.exposure).toBe(5);
  });
});

describe('crop and transform geometry', () => {
  it('computes aspect ratios and swaps presets cleanly', () => {
    expect(aspectRatioOf('free', false)).toBeNull();
    expect(aspectRatioOf('1:1', true)).toBe(1);
    expect(aspectRatioOf('4:3', false)).toBeCloseTo(4 / 3, 12);
    expect(aspectRatioOf('4:3', true)).toBeCloseTo(3 / 4, 12);
    expect(aspectRatioOf('16:9', false)).toBeCloseTo(16 / 9, 12);
    expect(aspectRatioOf('16:9', true)).toBeCloseTo(9 / 16, 12);

    expect(swapAspectChoice('free', true)).toEqual({ aspect: 'free', swapped: false });
    expect(swapAspectChoice('1:1', true)).toEqual({ aspect: '1:1', swapped: false });
    expect(swapAspectChoice('16:9', false)).toEqual({ aspect: '9:16', swapped: false });
    expect(swapAspectChoice('9:16', false)).toEqual({ aspect: '16:9', swapped: false });
    expect(swapAspectChoice('4:3', false)).toEqual({ aspect: '4:3', swapped: true });
    expect(swapAspectChoice('4:3', true)).toEqual({ aspect: '4:3', swapped: false });
  });

  it('clamps crop rectangles inside bounds', () => {
    expect(clampCropRect({ x: 1100, y: 700, width: 200, height: 200 }, PHOTO)).toEqual({
      x: 1000,
      y: 600,
      width: 200,
      height: 200,
    });
    expect(clampCropRect({ x: -20, y: -10, width: 0, height: 9999 }, PHOTO)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 800,
    });
    expect(
      clampCropRect(
        { x: Number.NaN, y: Number.POSITIVE_INFINITY, width: Number.NaN, height: 100.6 },
        PHOTO,
      ),
    ).toEqual({ x: 0, y: 0, width: 1200, height: 101 });
  });

  it('fits crop rectangles to locked and free aspect ratios', () => {
    const full = { x: 0, y: 0, width: 1200, height: 800 };
    expect(fitCropAspect(full, PHOTO, 1)).toEqual({ x: 200, y: 0, width: 800, height: 800 });
    expect(fitCropAspect(full, PHOTO, 16 / 9)).toEqual({
      x: 0,
      y: 63,
      width: 1200,
      height: 675,
    });
    expect(fitCropAspect({ x: 1150, y: 750, width: 200, height: 200 }, PHOTO, null)).toEqual({
      x: 1000,
      y: 600,
      width: 200,
      height: 200,
    });
    expect(fitCropAspect(full, PHOTO, 0)).toEqual(full);
  });

  it('updates crop fields with free and locked aspect ratios', () => {
    const start: Rect = { x: 100, y: 100, width: 400, height: 300 };
    expect(setCropField(start, 'x', 950, PHOTO, null)).toEqual({
      x: 800,
      y: 100,
      width: 400,
      height: 300,
    });
    expect(setCropField(start, 'y', -20, PHOTO, null)).toEqual({
      x: 100,
      y: 0,
      width: 400,
      height: 300,
    });
    expect(setCropField(start, 'width', 600, PHOTO, null)).toEqual({
      x: 100,
      y: 100,
      width: 600,
      height: 300,
    });
    expect(setCropField(start, 'height', 750, PHOTO, null)).toEqual({
      x: 100,
      y: 50,
      width: 400,
      height: 750,
    });
    expect(setCropField(start, 'width', Number.NaN, PHOTO, null)).toEqual(start);

    // Locked 16:9 ratio adjusts the dependent dimension and caps within bounds.
    expect(setCropField(start, 'width', 320, PHOTO, 16 / 9)).toEqual({
      x: 100,
      y: 100,
      width: 320,
      height: 180,
    });
    expect(setCropField(start, 'height', 450, PHOTO, 16 / 9)).toEqual({
      x: 100,
      y: 100,
      width: 800,
      height: 450,
    });
    expect(setCropField(start, 'width', 9999, PHOTO, 1)).toEqual({
      x: 100,
      y: 0,
      width: 800,
      height: 800,
    });
  });

  it('rotates and mirrors transforms while keeping source pixel correspondence', () => {
    const base = createInitialEditState({ width: 7, height: 4 }).transform;
    const cropped: TransformState = {
      ...base,
      aspect: '16:9',
      crop: { x: 1, y: 0, width: 3, height: 2 },
    };
    const cw = rotateTransform(cropped, { width: 7, height: 4 }, 1);
    expect(cw.quarters).toBe(1);
    expect(cw.aspect).toBe('9:16');
    expect(cw.crop).toEqual({ x: 2, y: 1, width: 2, height: 3 });

    const ccw = rotateTransform(cw, { width: 7, height: 4 }, -1);
    expect(ccw).toEqual(cropped);

    // Mirroring at 0 deg toggles flipH/flipV; at 90 deg horizontal screen mirror toggles flipV.
    const mirroredH = mirrorTransform(cropped, { width: 7, height: 4 }, 'h');
    expect(mirroredH.flipH).toBe(true);
    expect(mirroredH.flipV).toBe(false);
    expect(mirroredH.crop).toEqual({ x: 3, y: 0, width: 3, height: 2 });

    const mirrored90H = mirrorTransform(cw, { width: 7, height: 4 }, 'h');
    expect(mirrored90H.flipH).toBe(false);
    expect(mirrored90H.flipV).toBe(true);
    expect(mirrored90H.crop).toEqual({ x: 0, y: 1, width: 2, height: 3 });

    const grid = makeGrid(7, 4);
    for (const quarters of [0, 1, 2, 3] as const) {
      for (const flipH of [false, true]) {
        for (const flipV of [false, true]) {
          const bounds = orientedBounds({ width: 7, height: 4 }, quarters);
          const crop = { x: 1, y: 1, width: 2, height: 2 };
          const transform: TransformState = {
            quarters,
            flipH,
            flipV,
            aspect: 'free',
            swapped: false,
            crop,
          };
          const piece = toSourceCropRect({ width: 7, height: 4 }, transform);
          expect(orientGrid(cutGrid(grid, piece), transform)).toEqual(
            cutGrid(orientGrid(grid, transform), crop),
          );
          expect(piece.x + piece.width).toBeLessThanOrEqual(7);
          expect(piece.y + piece.height).toBeLessThanOrEqual(4);
          expect(bounds.width * bounds.height).toBe(28);
        }
      }
    }
  });

  it('plans exports at full size or scaled down when exceeding maxPixels', () => {
    const base = createInitialEditState(PHOTO).transform;
    const rotated = rotateTransform(
      { ...base, crop: { x: 100, y: 50, width: 600, height: 400 } },
      PHOTO,
      1,
    );
    const fullPlan = planPhotoExport(PHOTO, rotated, 10_000_000);
    expect(fullPlan).toEqual({
      piece: { x: 100, y: 50, width: 600, height: 400 },
      rotate: 90,
      flipH: false,
      flipV: false,
      width: 400,
      height: 600,
      reduced: false,
    });

    const cappedPlan = planPhotoExport(PHOTO, base, 1200 * 800 * 0.25);
    expect(cappedPlan.reduced).toBe(true);
    expect(cappedPlan.width).toBe(600);
    expect(cappedPlan.height).toBe(400);
  });
});

describe('tone and filter pipeline', () => {
  it('builds identity LUTs for default adjustments and responds to tone controls', () => {
    const neutral = buildAdjustmentLuts(DEFAULT_ADJUST);
    expect(isIdentityLut(neutral.red)).toBe(true);
    expect(isIdentityLut(neutral.green)).toBe(true);
    expect(isIdentityLut(neutral.blue)).toBe(true);

    const brighter = buildAdjustmentLuts({ ...DEFAULT_ADJUST, brightness: 50 });
    expect(brighter.red[128]).toBeGreaterThan(128);

    const highContrast = buildAdjustmentLuts({ ...DEFAULT_ADJUST, contrast: 60 });
    expect(highContrast.red[64]).toBeLessThan(64);
    expect(highContrast.red[192]).toBeGreaterThan(192);

    const exposed = buildAdjustmentLuts({ ...DEFAULT_ADJUST, exposure: 50 });
    expect(exposed.green[100]).toBeGreaterThan(100);

    const warm = buildAdjustmentLuts({ ...DEFAULT_ADJUST, temperature: 60 });
    expect(warm.red[128]!).toBeGreaterThan(warm.blue[128]!);

    const cool = buildAdjustmentLuts({ ...DEFAULT_ADJUST, temperature: -60 });
    expect(cool.blue[128]!).toBeGreaterThan(cool.red[128]!);

    const gammaAdjusted = buildAdjustmentLuts({ ...DEFAULT_ADJUST, gamma: 2 });
    expect(gammaAdjusted.red[64]).not.toBe(64);
  });

  it('applies saturation and preserves alpha', () => {
    const neutral = px([[200, 100, 50, 123]]);
    expect(Array.from(applySaturation(neutral, 0).data)).toEqual([200, 100, 50, 123]);

    const desaturated = applySaturation(px([[200, 100, 50, 123]]), -100);
    const expectedGray = Math.round(luma601(200, 100, 50));
    expect(Array.from(desaturated.data)).toEqual([expectedGray, expectedGray, expectedGray, 123]);

    const saturated = applySaturation(px([[200, 100, 50, 123]]), 100);
    expect(saturated.data[0]!).toBeGreaterThan(200);
    expect(saturated.data[2]!).toBeLessThan(50);
    expect(saturated.data[3]).toBe(123);
  });

  it('detects whether any pixel pipeline setting differs from defaults', () => {
    expect(hasPixelPipelineChanges(DEFAULT_ADJUST, DEFAULT_FILTERS)).toBe(false);
    expect(
      hasPixelPipelineChanges(DEFAULT_ADJUST, {
        ...DEFAULT_FILTERS,
        preset: 'noir',
        presetIntensity: 0,
      }),
    ).toBe(false);

    const adjustMutations: Partial<typeof DEFAULT_ADJUST>[] = [
      { brightness: 1 },
      { contrast: -1 },
      { saturation: 10 },
      { exposure: -5 },
      { temperature: 15 },
      { gamma: 1.2 },
    ];
    for (const patch of adjustMutations) {
      expect(hasPixelPipelineChanges({ ...DEFAULT_ADJUST, ...patch }, DEFAULT_FILTERS)).toBe(true);
    }

    const filterMutations: Partial<typeof DEFAULT_FILTERS>[] = [
      { preset: 'vivid', presetIntensity: 50 },
      { grayscale: true },
      { sepia: 25 },
      { duotone: true },
      { blur: 1 },
      { sharpen: 20 },
      { vignette: 30 },
    ];
    for (const patch of filterMutations) {
      expect(hasPixelPipelineChanges(DEFAULT_ADJUST, { ...DEFAULT_FILTERS, ...patch })).toBe(true);
    }
  });

  it('runs the full photo pipeline across adjust and filter options including sharpen', () => {
    expect(() =>
      applyPhotoPipeline(
        { data: new Uint8ClampedArray(0), width: 0, height: 1 },
        DEFAULT_ADJUST,
        DEFAULT_FILTERS,
      ),
    ).toThrow(ToolError);

    const source = px([
      [220, 80, 40, 200],
      [60, 180, 120, 150],
    ]);
    const copy = applyPhotoPipeline(source, DEFAULT_ADJUST, DEFAULT_FILTERS);
    expect(copy.data).not.toBe(source.data);
    expect(Array.from(copy.data)).toEqual(Array.from(source.data));

    const gray = applyPhotoPipeline(source, DEFAULT_ADJUST, {
      ...DEFAULT_FILTERS,
      grayscale: true,
    });
    expect(gray.data[0]).toBe(gray.data[1]);
    expect(gray.data[1]).toBe(gray.data[2]);
    expect(gray.data[3]).toBe(200);
    expect(gray.data[7]).toBe(150);

    // Build an 8x8 step edge with mixed alpha to test blur, sharpen, sepia, duotone, look, and vignette.
    const edgeColors: number[][] = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        edgeColors.push(x < 4 ? [60, 90, 140, 255] : [200, 170, 120, 210]);
      }
    }
    const edge = px(edgeColors, 8, 8);

    const sharpened = applyPhotoPipeline(edge, DEFAULT_ADJUST, { ...DEFAULT_FILTERS, sharpen: 60 });
    expect(sharpened.width).toBe(8);
    expect(sharpened.height).toBe(8);
    expect(sharpened.data[3]).toBe(255);
    expect(sharpened.data[(3 * 8 + 5) * 4 + 3]).toBe(210);
    // Sharpening amplifies the step boundary: dark side gets darker, light side gets lighter.
    expect(sharpened.data[(3 * 8 + 3) * 4]!).toBeLessThan(60);
    expect(sharpened.data[(3 * 8 + 4) * 4]!).toBeGreaterThan(200);

    const blurred = applyPhotoPipeline(edge, DEFAULT_ADJUST, { ...DEFAULT_FILTERS, blur: 2 });
    expect(blurred.data[(3 * 8 + 3) * 4]!).toBeGreaterThan(60);
    expect(blurred.data[(3 * 8 + 4) * 4]!).toBeLessThan(200);

    const styled = applyPhotoPipeline(
      edge,
      {
        ...DEFAULT_ADJUST,
        brightness: 10,
        contrast: 15,
        saturation: 20,
        exposure: 10,
        temperature: -15,
        gamma: 1.1,
      },
      {
        ...DEFAULT_FILTERS,
        preset: 'warm',
        presetIntensity: 50,
        sepia: 30,
        duotone: true,
        vignette: 70,
      },
    );
    expect(styled.width).toBe(8);
    expect(styled.height).toBe(8);
    expect(styled.data[3]).toBe(255);
    expect(styled.data[(3 * 8 + 5) * 4 + 3]).toBe(210);
    expect(Array.from(styled.data)).not.toEqual(Array.from(edge.data));
  });

  it('validates output pixel budgets via checkPipelineSize', () => {
    expect(() => checkPipelineSize({ width: 4000, height: 4000 }, MAX_EDITOR_PIXELS)).not.toThrow();
    expect(() => checkPipelineSize({ width: 5000, height: 5000 }, 4096 * 4096)).toThrow(ToolError);
    expect(() => checkPipelineSize({ width: 8000, height: 6000 }, 100_000_000)).toThrow(ToolError);
  });
});

describe('options', () => {
  it('provides expected defaults and shows quality only for lossy formats', () => {
    const defaults = defaultValues(fields) as Options;
    expect(defaults).toEqual({ tab: 'crop', format: 'png', quality: 90 });

    expect(fields.quality.when?.(defaults)).toBe(false);
    expect(fields.quality.when?.({ ...defaults, format: 'jpeg' })).toBe(true);
    expect(fields.quality.when?.({ ...defaults, format: 'webp' })).toBe(true);
  });
});
