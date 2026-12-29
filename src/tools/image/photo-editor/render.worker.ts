import { exposeWorker, transfer } from '@/lib/worker';
import { applyPhotoPipeline, type AdjustState, type FiltersState } from './logic';
import type { Pixels } from '@/engines/image-tone';

const api = {
  process(pixels: Pixels, adjust: AdjustState, filters: FiltersState): Pixels {
    const result = applyPhotoPipeline(pixels, adjust, filters);
    return transfer(result, [result.data.buffer]);
  },
};

export type PhotoRenderWorkerApi = typeof api;

exposeWorker(api);
