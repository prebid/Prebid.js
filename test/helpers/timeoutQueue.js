import * as promises from '../../src/utils/promise.js';

export const schedulingCases = [
  { scheduling: undefined, urgent: false },
  { scheduling: 'timer', urgent: false },
  { scheduling: 'urgent', urgent: true }
];

// The fake clock cannot advance the browser's task scheduler.
export function stubTimeoutQueueDelay(sandbox) {
  return sandbox.stub(promises, 'urgentDelay').callsFake((delayMs) => ({ then: (callback) => setTimeout(callback, delayMs) }));
}
