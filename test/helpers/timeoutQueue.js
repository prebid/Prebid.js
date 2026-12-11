import { dep } from '../../libraries/timeoutQueue/timeoutQueue.js';

/**
 * Replaces the timeoutQueue delay with a timer the fake clock drives, whose continuation runs in the timer callback.
 */
export function stubTimeoutQueueDelay(sandbox) {
  return sandbox.stub(dep, 'delay').callsFake((delayMs) => ({ then: (callback) => setTimeout(callback, delayMs) }));
}
