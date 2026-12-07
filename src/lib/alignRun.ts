import type { JSONContent } from '@tiptap/core';
import { alignDrafts, type AlignOptions, type Alignment } from './align';

export interface RunningAlignment {
  result: Promise<Alignment>;
  /** Stops work that's no longer wanted. Its result then never arrives. */
  cancel: () => void;
}

const onThisThread = async (base: JSONContent[], other: JSONContent[], options: AlignOptions) => alignDrafts(base, other, options);

/** Matches in a Web Worker. Where one can't start, it's done here instead: slower to respond, but it still works. */
export function runAlignment(base: JSONContent[], other: JSONContent[], options: AlignOptions): RunningAlignment {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./align.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return { result: onThisThread(base, other, options), cancel: () => {} };
  }
  const result = new Promise<Alignment>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Alignment>) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      onThisThread(base, other, options).then(resolve, reject);
    };
  });
  worker.postMessage({ base, other, options });
  return { result, cancel: () => worker.terminate() };
}
