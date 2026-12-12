import type { GenerationResult } from '@/types';
import { generateTimetable, type SchedulerInput } from '../scheduler';
import type { CoreProgress } from './core';

/**
 * Generates the timetable in a Web Worker so the page stays responsive while the
 * search and genetic optimisation run. Falls back to the main thread if workers are unavailable.
 */
export function generateInBackground(
  input: Omit<SchedulerInput, 'onProgress'>,
  onProgress?: (p: CoreProgress) => void,
): Promise<GenerationResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./generate.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      try { resolve(generateTimetable({ ...input, onProgress })); } catch (e) { reject(e); }
      return;
    }
    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg.type === 'progress') onProgress?.(msg.progress);
      else if (msg.type === 'done') { worker.terminate(); resolve(msg.result as GenerationResult); }
      else if (msg.type === 'error') { worker.terminate(); reject(new Error(msg.message)); }
    };
    worker.onerror = (event) => {
      worker.terminate();
      // Worker failed to load (e.g. old browser): run on the main thread instead.
      try { resolve(generateTimetable({ ...input, onProgress })); } catch (e) { reject(e instanceof Error ? e : new Error(event.message)); }
    };
    worker.postMessage(input);
  });
}
