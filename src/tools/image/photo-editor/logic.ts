import { checkOutputSize, fitScale, type EncodeType, type Size } from '@/engines/image-canvas';
import {
  applyEffect as applyFilterEffect,
  type LookName,
  type Pixels as FilterPixels,
} from '@/engines/image-filters';
import type { FontFamily, Position, TextAlign } from '@/engines/image-text-layer';
import {
  applyLuts,
  composeLuts,
  curveLut,
  gainLuts,
  isIdentityLut,
  levelsLut,
  luma601,
  type ChannelLuts,
  type Pixels,
} from '@/engines/image-tone';
import { sepia as applySepia, sharpen as applySharpen } from '@/engines/pixel-effects';
import { ToolError } from '@/lib/errors';
import { clamp } from '@/lib/format';
import { s } from './strings';

export type AspectPreset = 'free' | '1:1' | '4:3' | '3:2' | '16:9' | '4:5' | '9:16';
export const ASPECT_PRESETS: readonly AspectPreset[] = [
  'free',
  '1:1',
  '4:3',
  '3:2',
  '16:9',
  '4:5',
  '9:16',
];

export type Rect = { x: number; y: number; width: number; height: number };

export type TransformState = {
  quarters: 0 | 1 | 2 | 3;
  flipH: boolean;
  flipV: boolean;
  aspect: AspectPreset;
  swapped: boolean;
  crop: Rect;
};

export type AdjustState = {
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  exposure: number; // -100..100
  temperature: number; // -100..100
  gamma: number; // 0.2..3.0
};

export type FilterPreset = 'none' | LookName;

export type FiltersState = {
  preset: FilterPreset;
  presetIntensity: number; // 0..100
  grayscale: boolean;
  sepia: number; // 0..100
  duotone: boolean;
  duotoneShadow: string;
  duotoneHighlight: string;
  blur: number; // 0..20
  sharpen: number; // 0..100
  vignette: number; // 0..100
};

export type AnnotateState = {
  text: string;
  font: FontFamily;
  fontSize: number; // 12..160
  color: string;
  bold: boolean;
  italic: boolean;
  position: Position;
  align: TextAlign;
  backdrop: boolean;
  backdropColor: string;
};

export type EditState = {
  transform: TransformState;
  adjust: AdjustState;
  filters: FiltersState;
  annotate: AnnotateState;
};

export type EditHistory = {
  past: EditState[];
  present: EditState;
  future: EditState[];
};

export const DEFAULT_ADJUST: AdjustState = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  temperature: 0,
  gamma: 1,
};

export const DEFAULT_FILTERS: FiltersState = {
  preset: 'none',
  presetIntensity: 100,
  grayscale: false,
  sepia: 0,
  duotone: false,
  duotoneShadow: '#1d2b64',
  duotoneHighlight: '#f8cdda',
  blur: 0,
  sharpen: 0,
  vignette: 0,
};

export const DEFAULT_ANNOTATE: AnnotateState = {
  text: '',
  font: 'sans',
  fontSize: 48,
  color: '#ffffff',
  bold: true,
  italic: false,
  position: 'bottom',
  align: 'center',
  backdrop: false,
  backdropColor: '#000000',
};

export function createInitialEditState(bounds: Size): EditState {
  const checked = checkBounds(bounds);
  return {
    transform: {
      quarters: 0,
      flipH: false,
      flipV: false,
      aspect: 'free',
      swapped: false,
      crop: { x: 0, y: 0, width: checked.width, height: checked.height },
    },
    adjust: { ...DEFAULT_ADJUST },
    filters: { ...DEFAULT_FILTERS },
    annotate: { ...DEFAULT_ANNOTATE },
  };
}

/* -------------------------------------------------------------------------- */
/* Undo / Redo History                                                        */
/* -------------------------------------------------------------------------- */

export const MAX_HISTORY_ENTRIES = 50;

export function cloneEditState(state: EditState): EditState {
  return {
    transform: { ...state.transform, crop: { ...state.transform.crop } },
    adjust: { ...state.adjust },
    filters: { ...state.filters },
    annotate: { ...state.annotate },
  };
}

export function editStatesEqual(a: EditState, b: EditState): boolean {
  return (
    a.transform.quarters === b.transform.quarters &&
    a.transform.flipH === b.transform.flipH &&
    a.transform.flipV === b.transform.flipV &&
    a.transform.aspect === b.transform.aspect &&
    a.transform.swapped === b.transform.swapped &&
    a.transform.crop.x === b.transform.crop.x &&
    a.transform.crop.y === b.transform.crop.y &&
    a.transform.crop.width === b.transform.crop.width &&
    a.transform.crop.height === b.transform.crop.height &&
    a.adjust.brightness === b.adjust.brightness &&
    a.adjust.contrast === b.adjust.contrast &&
    a.adjust.saturation === b.adjust.saturation &&
    a.adjust.exposure === b.adjust.exposure &&
    a.adjust.temperature === b.adjust.temperature &&
    a.adjust.gamma === b.adjust.gamma &&
    a.filters.preset === b.filters.preset &&
    a.filters.presetIntensity === b.filters.presetIntensity &&
    a.filters.grayscale === b.filters.grayscale &&
    a.filters.sepia === b.filters.sepia &&
    a.filters.duotone === b.filters.duotone &&
    a.filters.duotoneShadow === b.filters.duotoneShadow &&
    a.filters.duotoneHighlight === b.filters.duotoneHighlight &&
    a.filters.blur === b.filters.blur &&
    a.filters.sharpen === b.filters.sharpen &&
    a.filters.vignette === b.filters.vignette &&
    a.annotate.text === b.annotate.text &&
    a.annotate.font === b.annotate.font &&
    a.annotate.fontSize === b.annotate.fontSize &&
    a.annotate.color === b.annotate.color &&
    a.annotate.bold === b.annotate.bold &&
    a.annotate.italic === b.annotate.italic &&
    a.annotate.position === b.annotate.position &&
    a.annotate.align === b.annotate.align &&
    a.annotate.backdrop === b.annotate.backdrop &&
    a.annotate.backdropColor === b.annotate.backdropColor
  );
}

export function createHistory(initial: EditState): EditHistory {
  return { past: [], present: cloneEditState(initial), future: [] };
}

export function pushHistory(
  history: EditHistory,
  next: EditState,
  limit = MAX_HISTORY_ENTRIES,
): EditHistory {
  if (editStatesEqual(history.present, next)) return history;
  const maxPast = Math.max(1, limit);
  const nextPast = [...history.past, cloneEditState(history.present)];
  if (nextPast.length > maxPast) nextPast.splice(0, nextPast.length - maxPast);
  return {
    past: nextPast,
    present: cloneEditState(next),
    future: [],
  };
}

export function canUndo(history: EditHistory): boolean {
  return history.past.length > 0;
}

export function canRedo(history: EditHistory): boolean {
  return history.future.length > 0;
}

export function undoHistory(history: EditHistory): EditHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1]!;
  return {
    past: history.past.slice(0, -1),
    present: cloneEditState(previous),
    future: [cloneEditState(history.present), ...history.future],
  };
}

export function redoHistory(history: EditHistory): EditHistory {
  if (history.future.length === 0) return history;
  const next = history.future[0]!;
  return {
    past: [...history.past, cloneEditState(history.present)],
    present: cloneEditState(next),
    future: history.future.slice(1),
  };
}

/* -------------------------------------------------------------------------- */
/* Crop & Transform Geometry                                                  */
/* -------------------------------------------------------------------------- */

function side(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1;
}

function whole(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

export function checkBounds(size: Size): Size {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width < 1 ||
    size.height < 1
  ) {
    throw new ToolError(s.invalidDimensions);
  }
  return { width: Math.round(size.width), height: Math.round(size.height) };
}

export function orientedBounds(source: Size, quarters: 0 | 1 | 2 | 3): Size {
  const checked = checkBounds(source);
  return quarters % 2 === 1
    ? { width: checked.height, height: checked.width }
    : { width: checked.width, height: checked.height };
}

export function aspectRatioOf(aspect: AspectPreset, swapped: boolean): number | null {
  if (aspect === 'free') return null;
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  return swapped && w !== h ? h / w : w / h;
}

export function swapAspectChoice(
  aspect: AspectPreset,
  swapped: boolean,
): { aspect: AspectPreset; swapped: boolean } {
  if (aspect === 'free' || aspect === '1:1') return { aspect, swapped: false };
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  const curW = swapped ? h : w;
  const curH = swapped ? w : h;
  const turned = `${curH}:${curW}`;
  const matched = ASPECT_PRESETS.find((p) => p === turned);
  if (matched) return { aspect: matched, swapped: false };
  return { aspect, swapped: !swapped };
}

export function clampCropRect(rect: Rect, bounds: Size): Rect {
  const W = side(bounds.width);
  const H = side(bounds.height);
  const width = clamp(whole(rect.width, W), 1, W);
  const height = clamp(whole(rect.height, H), 1, H);
  return {
    x: clamp(whole(rect.x, 0), 0, W - width),
    y: clamp(whole(rect.y, 0), 0, H - height),
    width,
    height,
  };
}

function lockedCropSize(
  want: number,
  ratio: number,
  maxW: number,
  maxH: number,
  by: 'width' | 'height',
): Size {
  const asked = Number.isFinite(want) ? want : 0;
  const widest = Math.min(maxW, maxH * ratio);
  const wantWidth = by === 'width' ? asked : asked * ratio;
  if (wantWidth >= widest) {
    return maxH * ratio <= maxW
      ? { width: clamp(Math.round(maxH * ratio), 1, maxW), height: maxH }
      : { width: maxW, height: clamp(Math.round(maxW / ratio), 1, maxH) };
  }
  if (by === 'width') {
    const width = clamp(Math.round(asked), 1, maxW);
    return { width, height: clamp(Math.round(width / ratio), 1, maxH) };
  }
  const height = clamp(Math.round(asked), 1, maxH);
  return { width: clamp(Math.round(height * ratio), 1, maxW), height };
}

export function fitCropAspect(rect: Rect, bounds: Size, ratio: number | null): Rect {
  const cur = clampCropRect(rect, bounds);
  if (ratio === null || !Number.isFinite(ratio) || ratio <= 0) return cur;
  const W = side(bounds.width);
  const H = side(bounds.height);
  const size = lockedCropSize(Math.sqrt(cur.width * cur.height * ratio), ratio, W, H, 'width');
  return {
    x: clamp(Math.round(cur.x + cur.width / 2 - size.width / 2), 0, W - size.width),
    y: clamp(Math.round(cur.y + cur.height / 2 - size.height / 2), 0, H - size.height),
    ...size,
  };
}

export function setCropField(
  rect: Rect,
  field: keyof Rect,
  value: number,
  bounds: Size,
  ratio: number | null,
): Rect {
  const cur = clampCropRect(rect, bounds);
  if (!Number.isFinite(value)) return cur;
  const W = side(bounds.width);
  const H = side(bounds.height);
  if (field === 'x') return clampCropRect({ ...cur, x: value }, bounds);
  if (field === 'y') return clampCropRect({ ...cur, y: value }, bounds);
  const size =
    ratio === null || !Number.isFinite(ratio) || ratio <= 0
      ? field === 'width'
        ? { width: clamp(Math.round(value), 1, W), height: cur.height }
        : { width: cur.width, height: clamp(Math.round(value), 1, H) }
      : lockedCropSize(value, ratio, W, H, field);
  return {
    x: Math.min(cur.x, W - size.width),
    y: Math.min(cur.y, H - size.height),
    ...size,
  };
}

export function rotateTransform(
  transform: TransformState,
  source: Size,
  direction: 1 | -1,
): TransformState {
  const oldBounds = orientedBounds(source, transform.quarters);
  const { x, y, width, height } = clampCropRect(transform.crop, oldBounds);
  const nextQuarters = ((transform.quarters + direction + 4) % 4) as 0 | 1 | 2 | 3;
  const nextCrop: Rect =
    direction === 1
      ? { x: oldBounds.height - (y + height), y: x, width: height, height: width }
      : { x: y, y: oldBounds.width - (x + width), width: height, height: width };
  const swapped = swapAspectChoice(transform.aspect, transform.swapped);
  return {
    ...transform,
    quarters: nextQuarters,
    aspect: swapped.aspect,
    swapped: swapped.swapped,
    crop: clampCropRect(nextCrop, orientedBounds(source, nextQuarters)),
  };
}

export function mirrorTransform(
  transform: TransformState,
  source: Size,
  axis: 'h' | 'v',
): TransformState {
  const bounds = orientedBounds(source, transform.quarters);
  const crop = clampCropRect(transform.crop, bounds);
  const ownAxis = transform.quarters % 2 === 1 ? (axis === 'h' ? 'v' : 'h') : axis;
  const nextCrop =
    axis === 'h'
      ? { ...crop, x: bounds.width - (crop.x + crop.width) }
      : { ...crop, y: bounds.height - (crop.y + crop.height) };
  return {
    ...transform,
    flipH: ownAxis === 'h' ? !transform.flipH : transform.flipH,
    flipV: ownAxis === 'v' ? !transform.flipV : transform.flipV,
    crop: nextCrop,
  };
}

function unrotateRect(rect: Rect, bounds: Size): { rect: Rect; bounds: Size } {
  return {
    rect: {
      x: rect.y,
      y: bounds.width - (rect.x + rect.width),
      width: rect.height,
      height: rect.width,
    },
    bounds: { width: bounds.height, height: bounds.width },
  };
}

export function toSourceCropRect(source: Size, transform: TransformState): Rect {
  let bounds = orientedBounds(source, transform.quarters);
  let out = clampCropRect(transform.crop, bounds);
  for (let i = 0; i < transform.quarters; i++) {
    ({ rect: out, bounds } = unrotateRect(out, bounds));
  }
  if (transform.flipV) out = { ...out, y: bounds.height - (out.y + out.height) };
  if (transform.flipH) out = { ...out, x: bounds.width - (out.x + out.width) };
  return clampCropRect(out, source);
}

export type RenderExportPlan = {
  piece: Rect;
  rotate: number;
  flipH: boolean;
  flipV: boolean;
  width: number;
  height: number;
  reduced: boolean;
};

export function planPhotoExport(
  source: Size,
  transform: TransformState,
  maxPixels: number,
): RenderExportPlan {
  const checked = checkBounds(source);
  const oriented = orientedBounds(checked, transform.quarters);
  const selection = clampCropRect(transform.crop, oriented);
  const scale = fitScale(selection, maxPixels);
  return {
    piece: toSourceCropRect(checked, transform),
    rotate: transform.quarters * 90,
    flipH: transform.flipH,
    flipV: transform.flipV,
    width: scale < 1 ? Math.max(1, Math.round(selection.width * scale)) : selection.width,
    height: scale < 1 ? Math.max(1, Math.round(selection.height * scale)) : selection.height,
    reduced: scale < 1,
  };
}

/* -------------------------------------------------------------------------- */
/* Tone & Filter Pipeline                                                     */
/* -------------------------------------------------------------------------- */

export const MAX_EDITOR_PIXELS = 40_000_000;
export const MAIN_THREAD_PIXELS = 1_000_000;

export function checkPipelineSize(size: Size, maxCanvas: number): void {
  checkOutputSize(size, Math.min(MAX_EDITOR_PIXELS, maxCanvas));
}

export function buildAdjustmentLuts(adjust: AdjustState): ChannelLuts {
  const brightness = clamp(adjust.brightness, -100, 100);
  const contrast = clamp(adjust.contrast, -100, 100);
  const exposure = clamp(adjust.exposure, -100, 100);
  const temperature = clamp(adjust.temperature, -100, 100);
  const gamma = clamp(adjust.gamma, 0.2, 3);

  // Contrast slope factor around 128, plus brightness offset.
  const contrastFactor = Math.pow((contrast + 100) / 100, 2);
  const brightnessShift = (brightness / 100) * 128;
  const mapTone = (v: number) =>
    clamp(Math.round((v - 128) * contrastFactor + 128 + brightnessShift), 0, 255);
  const toneLut = curveLut([
    [0, mapTone(0)],
    [64, mapTone(64)],
    [128, mapTone(128)],
    [192, mapTone(192)],
    [255, mapTone(255)],
  ]);

  const gammaLut = levelsLut({
    inBlack: 0,
    inWhite: 255,
    gamma,
    outBlack: 0,
    outWhite: 255,
  });

  // Exposure in stops (-2 to +2) + warm/cool temperature multipliers in linear light.
  const expGain = Math.pow(2, exposure / 50);
  const temp = temperature / 100;
  const redGain = expGain * (temp >= 0 ? 1 + temp * 0.35 : 1 + temp * 0.25);
  const greenGain = expGain;
  const blueGain = expGain * (temp >= 0 ? 1 - temp * 0.25 : 1 - temp * 0.35);
  const gains = gainLuts([redGain, greenGain, blueGain]);

  return {
    red: composeLuts(gains.red, gammaLut, toneLut),
    green: composeLuts(gains.green, gammaLut, toneLut),
    blue: composeLuts(gains.blue, gammaLut, toneLut),
  };
}

export function applySaturation(pixels: Pixels, saturation: number): Pixels {
  const sat = clamp(saturation, -100, 100);
  if (sat === 0) return pixels;
  const factor = 1 + sat / 100;
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const y = luma601(r, g, b);
    data[i] = y + (r - y) * factor;
    data[i + 1] = y + (g - y) * factor;
    data[i + 2] = y + (b - y) * factor;
  }
  return pixels;
}

export function hasPixelPipelineChanges(adjust: AdjustState, filters: FiltersState): boolean {
  return (
    adjust.brightness !== 0 ||
    adjust.contrast !== 0 ||
    adjust.saturation !== 0 ||
    adjust.exposure !== 0 ||
    adjust.temperature !== 0 ||
    Math.abs(adjust.gamma - 1) > 1e-6 ||
    (filters.preset !== 'none' && filters.presetIntensity > 0) ||
    filters.grayscale ||
    filters.sepia > 0 ||
    filters.duotone ||
    filters.blur > 0 ||
    filters.sharpen > 0 ||
    filters.vignette > 0
  );
}

function asTonePixels(pixels: FilterPixels): Pixels {
  if (pixels.data.buffer instanceof ArrayBuffer) {
    return {
      data: new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.length),
      width: pixels.width,
      height: pixels.height,
    };
  }
  return {
    data: new Uint8ClampedArray(pixels.data),
    width: pixels.width,
    height: pixels.height,
  };
}

/**
 * Pure non-destructive pixel pipeline: runs tone LUTs, saturation, look presets,
 * grayscale/sepia/duotone, blur, sharpen, and vignette on straight RGBA pixels.
 */
export function applyPhotoPipeline(
  pixels: Pixels,
  adjust: AdjustState,
  filters: FiltersState,
): Pixels {
  checkBounds({ width: pixels.width, height: pixels.height });
  const luts = buildAdjustmentLuts(adjust);
  let out: Pixels =
    isIdentityLut(luts.red) && isIdentityLut(luts.green) && isIdentityLut(luts.blue)
      ? { data: new Uint8ClampedArray(pixels.data), width: pixels.width, height: pixels.height }
      : applyLuts(pixels, luts);

  if (adjust.saturation !== 0) {
    out = applySaturation(out, adjust.saturation);
  }

  if (filters.preset !== 'none' && filters.presetIntensity > 0) {
    out = asTonePixels(
      applyFilterEffect(out, {
        kind: 'look',
        look: filters.preset,
        intensity: filters.presetIntensity,
      }),
    );
  }

  if (filters.grayscale) {
    out = asTonePixels(applyFilterEffect(out, { kind: 'grayscale', mix: 'rec709' }));
  }

  if (filters.sepia > 0) {
    out = applySepia(out, filters.sepia);
  }

  if (filters.duotone) {
    out = asTonePixels(
      applyFilterEffect(out, {
        kind: 'duotone',
        shadow: filters.duotoneShadow,
        highlight: filters.duotoneHighlight,
      }),
    );
  }

  if (filters.blur > 0) {
    out = asTonePixels(applyFilterEffect(out, { kind: 'blur', radius: filters.blur }));
  }

  if (filters.sharpen > 0) {
    out = applySharpen(out, { amount: filters.sharpen * 2, radius: 1.5, threshold: 0 });
  }

  if (filters.vignette > 0) {
    out = asTonePixels(
      applyFilterEffect(out, {
        kind: 'vignette',
        amount: filters.vignette,
        size: 50,
        softness: 50,
        light: false,
      }),
    );
  }

  return out;
}

export function editedFilename(inputName: string, type: EncodeType): string {
  const ext = type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png';
  const dot = inputName.lastIndexOf('.');
  const stem = dot > 0 ? inputName.slice(0, dot) : inputName;
  return `${stem || 'photo'}-edited.${ext}`;
}
