/// <reference lib="webworker" />
import { generateTimetable, type SchedulerInput } from '../scheduler';

/** Runs the timetable engine off the main thread and streams progress back. */
self.onmessage = (event: MessageEvent<Omit<SchedulerInput, 'onProgress'>>) => {
  try {
    const result = generateTimetable({
      ...event.data,
      onProgress: (progress) => self.postMessage({ type: 'progress', progress }),
    });
    self.postMessage({ type: 'done', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
