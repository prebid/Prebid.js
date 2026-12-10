import { urgentDelay } from '../../src/utils/promise.js';

export const dep = {
  delay: urgentDelay
};

export interface TimeoutQueueItem {
  onResume: () => void;
}

export interface TimeoutQueue {
  submit(timeout: number, onResume: () => void, onTimeout: () => void): void;
  resume(): void;
}

export function timeoutQueue(): TimeoutQueue {
  const queue = new Set<TimeoutQueueItem>();
  return {
    submit(timeout: number, onResume: () => void, onTimeout: () => void) {
      const item: TimeoutQueueItem = { onResume };
      queue.add(item);
      // the delay cannot be cancelled: once the item is resumed, its timeout does nothing
      dep.delay(timeout).then(() => {
        if (queue.delete(item)) {
          onTimeout();
        }
      });
    },
    resume() {
      for (const item of queue) {
        queue.delete(item);
        item.onResume();
      }
    }
  };
}
