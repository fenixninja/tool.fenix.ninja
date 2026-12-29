import { exposeWorker, transfer } from '@/lib/worker';
import { flattenVectorPdf } from './logic';

const api = {
  async flatten(file: Blob) {
    const result = await flattenVectorPdf(new Uint8Array(await file.arrayBuffer()));
    return transfer(result, [result.bytes.buffer]);
  },
};

export type FlattenWorkerApi = typeof api;
exposeWorker(api);
