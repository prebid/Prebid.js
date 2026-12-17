import { expect } from 'chai';
import * as gptUtils from '../../../libraries/gptUtils/gptUtils.js';
import * as mockGpt from 'test/spec/integration/faker/googletag.js';

describe('gptUtils', () => {
  afterEach(() => {
    gptUtils.clearSlotInfoCache();
  });

  it('caches slot info for adUnitCode', () => {
    mockGpt.reset();
    mockGpt.makeSlot({ code: 'code', divId: 'div-id' });
    const first = gptUtils.getGptSlotInfoForAdUnitCode('code');
    const second = gptUtils.getGptSlotInfoForAdUnitCode('code');
    expect(first).to.deep.equal({ gptSlot: 'code', divId: 'div-id' });
    expect(second).to.deep.equal(first);
    const third = gptUtils.getGptSlotInfoForAdUnitCode('code1'); // not found
    expect(third).to.deep.equal({});
  });

  describe('getGptSlots', () => {
    let originalGoogletag;

    beforeEach(() => {
      originalGoogletag = window.googletag;
    });

    afterEach(() => {
      window.googletag = originalGoogletag;
    });

    it('returns the page slots when GPT has loaded', () => {
      const slots = [{}];
      window.googletag = { pubads: () => ({ getSlots: () => slots }) };
      expect(gptUtils.getGptSlots()).to.equal(slots);
    });

    it('returns an empty array before GPT has loaded', () => {
      window.googletag = undefined;
      expect(gptUtils.getGptSlots()).to.deep.equal([]);
    });
  });

  describe('registerRequestHook', () => {
    let originalGoogletag;
    const hook = () => Promise.resolve();

    beforeEach(() => {
      originalGoogletag = window.googletag;
    });

    afterEach(() => {
      window.googletag = originalGoogletag;
    });

    function makePubads(pubads = {}) {
      return { getSlots: () => [], ...pubads };
    }

    it('registers right away when pubads is defined', () => {
      const registerRequestHook = sinon.spy();
      const pubads = makePubads({ registerRequestHook });
      window.googletag = { pubads: () => pubads, cmd: [] };
      gptUtils.registerRequestHook(hook, 'hookId');
      sinon.assert.calledOnceWithExactly(registerRequestHook, hook, 'hookId');
      expect(window.googletag.cmd).to.have.length(0);
    });

    it('queues the registration on googletag.cmd until GPT loads', () => {
      window.googletag = undefined;
      gptUtils.registerRequestHook(hook, 'hookId');
      expect(window.googletag.cmd).to.have.length(1);
      const registerRequestHook = sinon.spy();
      const pubads = makePubads({ registerRequestHook });
      window.googletag.pubads = () => pubads;
      window.googletag.cmd.forEach((fn) => fn());
      sinon.assert.calledOnceWithExactly(registerRequestHook, hook, 'hookId');
    });

    it('does nothing when GPT has no registerRequestHook', () => {
      const pubads = makePubads();
      window.googletag = { pubads: () => pubads, cmd: [] };
      const unregister = gptUtils.registerRequestHook(hook, 'hookId');
      expect(() => unregister()).to.not.throw();
    });

    it('returns a function that calls GPT\'s unregister', () => {
      const gptUnregister = sinon.spy();
      const pubads = makePubads({ registerRequestHook: () => gptUnregister });
      window.googletag = { pubads: () => pubads, cmd: [] };
      gptUtils.registerRequestHook(hook, 'hookId')();
      sinon.assert.calledOnce(gptUnregister);
    });

    it('skips the queued registration when unregistered before GPT loads', () => {
      window.googletag = undefined;
      const unregister = gptUtils.registerRequestHook(hook, 'hookId');
      unregister();
      const registerRequestHook = sinon.spy();
      const pubads = makePubads({ registerRequestHook });
      window.googletag.pubads = () => pubads;
      window.googletag.cmd.forEach((fn) => fn());
      sinon.assert.notCalled(registerRequestHook);
    });
  });
});
