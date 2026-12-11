import { dep, timeoutQueue } from '../../../libraries/timeoutQueue/timeoutQueue.js';
import { expect } from 'chai/index.js';
import { stubTimeoutQueueDelay } from '../../helpers/timeoutQueue.js';

describe('timeoutQueue', () => {
  let clock, sandbox;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers();
    stubTimeoutQueueDelay(sandbox);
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

  describe('by default', () => {
    let scheduler;
    beforeEach(() => {
      dep.delay.restore();
      scheduler = window.scheduler;
    });
    afterEach(() => {
      if (scheduler == null) {
        delete window.scheduler;
      } else {
        window.scheduler = scheduler;
      }
    });

    it('bounds the timeout at user-blocking priority', () => {
      const postTask = sinon.stub().returns(new Promise(() => {}));
      window.scheduler = { postTask };
      timeoutQueue().submit(50, () => {}, () => {});
      sinon.assert.calledWith(postTask, sinon.match.func, { priority: 'user-blocking', delay: 50 });
    });
  });
});
