import type { DocumentQuad, ProcessImageRequest, ProcessImageResult } from '../types';
import { detectQuadFromRgba, runImagePipeline } from './imageWorker';
import type { ImageWorkerReply } from './imageWorker';

interface Job {
  req: ProcessImageRequest;
  resolve: (result: ProcessImageResult) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

let worker: Worker | undefined;
let fallback = false;
let nextId = 0;
let active: number | undefined;
const jobs = new Map<number, Job>();

function finish(id: number, outcome: ProcessImageResult | Error) {
  const job = jobs.get(id);
  if (!job || id !== active) return;
  clearTimeout(job.timer);
  jobs.delete(id);
  active = undefined;
  if (outcome instanceof Error) job.reject(outcome);
  else job.resolve(outcome);
  dispatch();
}

function useMainThread(id: number) {
  const job = jobs.get(id);
  if (!job || active !== id) return;
  worker?.terminate();
  worker = undefined;
  fallback = true;
  void runImagePipeline(job.req).then(
    result => finish(id, result),
    error => finish(id, error instanceof Error ? error : new Error(String(error))),
  );
}

function createWorker() {
  const instance = new Worker(new URL('./imageWorker.ts', import.meta.url), { type: 'module' });
  instance.onmessage = ({ data }: MessageEvent<ImageWorkerReply>) => {
    if (worker !== instance || data.id !== active) return;
    if ('result' in data) finish(data.id, data.result);
    else if (data.unsupported) useMainThread(data.id);
    else finish(data.id, new Error(data.error));
  };
  const unavailable = () => {
    if (worker === instance && active !== undefined) useMainThread(active);
  };
  instance.onerror = event => { event.preventDefault(); unavailable(); };
  instance.onmessageerror = unavailable;
  return instance;
}

// Accept concurrent callers, but decode one camera image at a time: loading
// 100 full-resolution bitmaps concurrently would exhaust a mobile WebView.
function dispatch() {
  if (active !== undefined || jobs.size === 0) return;
  const [id, job] = jobs.entries().next().value!;
  active = id;
  job.timer = setTimeout(() => {
    if (active !== id) return;
    worker?.terminate();
    worker = undefined;
    finish(id, new Error('掃描處理逾時，請重試。'));
  }, 60_000);
  if (fallback || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' ||
      typeof createImageBitmap !== 'function' || typeof OffscreenCanvas.prototype.convertToBlob !== 'function') {
    useMainThread(id);
    return;
  }
  try {
    worker ??= createWorker();
    worker.postMessage({ id, req: job.req });
  } catch {
    useMainThread(id);
  }
}

export function processScanImage(req: ProcessImageRequest): Promise<ProcessImageResult> {
  return new Promise((resolve, reject) => {
    jobs.set(++nextId, { req, resolve, reject });
    dispatch();
  });
}

export function detectQuadPreview(imageData: ImageData): DocumentQuad | undefined {
  return detectQuadFromRgba(imageData.data, imageData.width, imageData.height);
}

export function disposeImageProcessor(): void {
  worker?.terminate();
  worker = undefined;
  fallback = false;
  active = undefined;
  for (const job of jobs.values()) {
    clearTimeout(job.timer);
    job.reject(new DOMException('掃描已取消。', 'AbortError'));
  }
  jobs.clear();
}
