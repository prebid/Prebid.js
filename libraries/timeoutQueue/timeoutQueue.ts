import { urgentDelay } from '../../src/utils/promise.js';

export type AuctionDelayScheduling = 'timer' | 'urgent';

export interface TimeoutQueueItem {
  onResume: () => void;
  timerId?: ReturnType<typeof setTimeout>;
}

export interface TimeoutQueue {
  submit(timeout: number, onResume: () => void, onTimeout: () => void, scheduling?: AuctionDelayScheduling): void;
  resume(): void;
}

export function timeoutQueue(): TimeoutQueue {
  const queue = new Set<TimeoutQueueItem>();
  return {
    submit(timeout, onResume, onTimeout, scheduling = 'urgent') {
      const item: TimeoutQueueItem = { onResume };
      queue.add(item);
      const expire = () => {
        // An urgent task can still run after the auction has resumed.
        if (queue.delete(item)) {
          onTimeout();
        }
      };
      if (scheduling === 'urgent') {
        urgentDelay(timeout).then(expire);
      } else {
        item.timerId = setTimeout(expire, timeout);
      }
    },
    resume() {
      for (const item of queue) {
        queue.delete(item);
        if (item.timerId != null) {
          clearTimeout(item.timerId);
        }
        item.onResume();
      }
    }
  };
}
