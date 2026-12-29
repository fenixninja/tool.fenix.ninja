import { exposeWorker } from '@/lib/worker';
import { compareJsonDocuments, runJsonPathQuery } from './logic';

const api = {
  runJsonPathQuery,
  compareJsonDocuments,
};

export type JsonStudioWorkerApi = typeof api;

exposeWorker(api);
