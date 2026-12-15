import { timeoutQueue } from '../../../libraries/timeoutQueue/timeoutQueue.js';
import { expect } from 'chai/index.js';
import { stubTimeoutQueueDelay } from '../../helpers/timeoutQueue.js';

describe('timeoutQueue', () => {
  let clock, sandbox, urgentDelay;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers();
    urgentDelay = stubTimeoutQueueDelay(sandbox);
  });
  afterEach(() => {
    sandbox.restore();
  });

  it('calls onTimeout when not resumed', () => {
    const q = timeoutQueue();
    const spyResume = sinon.spy();
    const spyTimeout = sinon.spy();
    q.submit(50, spyResume, spyTimeout);
    clock.tick(60);
    expect(spyTimeout.calledOnce).to.equal(true);
    expect(spyResume.called).to.equal(false);
  });

  it('calls onResume when resumed before timeout', () => {
    const q = timeoutQueue();
    const spyResume = sinon.spy();
    const spyTimeout = sinon.spy();
    q.submit(50, spyResume, spyTimeout);
    q.resume();
    expect(spyResume.calledOnce).to.equal(true);
    expect(spyTimeout.called).to.equal(false);
  });

  it('does not call onTimeout once resumed', () => {
    const q = timeoutQueue();
    const spyTimeout = sinon.spy();
    q.submit(50, () => {}, spyTimeout);
    q.resume();
    clock.tick(60);
    expect(spyTimeout.called).to.equal(false);
  });

  it('resumes items in order', () => {
    const q = timeoutQueue();
    const order = [];
    q.submit(100, () => order.push(1), () => {});
    q.submit(100, () => order.push(2), () => {});
    q.resume();
    expect(order).to.deep.equal([1, 2]);
  });

  it('can schedule ordinary and urgent timeouts in the same queue', () => {
    const queue = timeoutQueue();
    const timeout = sandbox.spy();
    queue.submit(20, () => {}, timeout, 'timer');
    queue.submit(30, () => {}, timeout, 'urgent');

    sinon.assert.calledOnceWithExactly(urgentDelay, 30);
    clock.tick(20);
    sinon.assert.calledOnce(timeout);
    queue.resume();
    clock.tick(10);
    sinon.assert.calledOnce(timeout);
  });

  it('requests user-blocking priority for an urgent timeout', () => {
    urgentDelay.restore();
    const scheduler = window.scheduler;
    const postTask = sandbox.stub().returns(new Promise(() => {}));
    window.scheduler = { postTask };
    try {
      const queue = timeoutQueue();
      queue.submit(50, () => {}, () => {}, 'urgent');
      sinon.assert.calledOnceWithExactly(postTask, sinon.match.func, sinon.match({ priority: 'user-blocking', delay: 50 }));
      queue.resume();
    } finally {
      if (scheduler == null) {
        delete window.scheduler;
      } else {
        window.scheduler = scheduler;
      }
    }
  });
});
