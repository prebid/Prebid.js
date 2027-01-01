import 'src/prebid.js';
import {
  appendGptSlots,
  _currentConfig,
  gptRequestHook,
  INTERNAL_REQUEST_SYM,
  makeBidRequestsHook,
  getAuctionsIdsFromTargeting,
  getSegments,
  getSignals,
  getSignalsArrayByAuctionsIds,
  getSignalsIntersection,
  REQUEST_HOOK_TIMEOUT_BUFFER_MS,
  requestBidsStub
} from 'modules/gptPreAuction.js';
import { auctionManager } from 'src/auctionManager.js';
import { config } from 'src/config.js';
import { getHook } from 'src/hook.js';
import { getGlobal } from 'src/prebidGlobal.js';
import * as utils from 'src/utils.js';
import { getTargetedAdIdsForSlot } from 'src/utils/gptTargeting.js';
import { makeSlot } from '../integration/faker/googletag.js';
import { taxonomies } from '../../../libraries/gptUtils/gptUtils.js';

describe('GPT pre-auction module', () => {
  let sandbox;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
  });
  afterEach(() => {
    sandbox.restore();
    config.setConfig({ gptPreAuction: { enabled: false } });
  });

  const testSlots = [
    makeSlot({ code: 'slotCode1', divId: 'div1' }),
    makeSlot({ code: 'slotCode2', divId: 'div2' }),
    makeSlot({ code: 'slotCode3', divId: 'div3' }),
    makeSlot({ code: 'slotCode4', divId: 'div4' }),
    makeSlot({ code: 'slotCode4', divId: 'div5' })
  ];

  const mockTargeting = { '/123456/header-bid-tag-0': { 'hb_deal_rubicon': '1234', 'hb_deal': '1234', 'hb_pb': '0.53', 'hb_adid': '148018fe5e', 'hb_bidder': 'rubicon', 'foobar': '300x250', 'hb_pb_rubicon': '0.53', 'hb_adid_rubicon': '148018fe5e', 'hb_bidder_rubicon': 'rubicon', 'hb_deal_appnexus': '4321', 'hb_pb_appnexus': '0.1', 'hb_adid_appnexus': '567891011', 'hb_bidder_appnexus': 'appnexus' } };

  const mockAuctionManager = {
    findBidByAdId(adId) {
      const bidsMap = {
        '148018fe5e': {
          auctionId: mocksAuctions[0].auctionId
        },
        '567891011': {
          auctionId: mocksAuctions[1].auctionId
        },
      };
      return bidsMap[adId];
    },
    index: {
      getAuction({ auctionId }) {
        return mocksAuctions.find(auction => auction.auctionId === auctionId);
      }
    }
  };

  const mocksAuctions = [
    {
      auctionId: '1111',
      getFPD: () => ({
        global: {
          user: {
            data: [{
              name: 'dataprovider.com',
              ext: {
                segtax: 4
              },
              segment: [{
                id: '1'
              }, {
                id: '2'
              }]
            }],
          }
        }
      })
    },
    {
      auctionId: '234234',
      getFPD: () => ({
        global: {
          user: {
            data: [{
              name: 'dataprovider.com',
              ext: {
                segtax: 4
              },
              segment: [{
                id: '2'
              }]
            }]
          }
        }
      }),
    }, {
      auctionId: '234324234',
      getFPD: () => ({
        global: {
          user: {
            data: [{
              name: 'dataprovider.com',
              ext: {
                segtax: 4
              },
              segment: [{
                id: '2'
              }, {
                id: '3'
              }]
            }]
          }
        }
      })
    },
  ];

  describe('appendGptSlots', () => {
    it('should not add adServer object to context if no slots defined', () => {
      const adUnit = { code: 'adUnitCode', ortb2Imp: { ext: { data: {} } } };
      appendGptSlots([adUnit]);
      expect(adUnit.ortb2Imp.ext.data.adserver).to.be.undefined;
    });

    it('should not add adServer object to context if no slot matches', () => {
      window.googletag.pubads().setSlots(testSlots);
      const adUnit = { code: 'adUnitCode', ortb2Imp: { ext: { data: {} } } };
      appendGptSlots([adUnit]);
      expect(adUnit.ortb2Imp.ext.data.adserver).to.be.undefined;
    });

    it('should add adServer object to context if matching slot is found', () => {
      window.googletag.pubads().setSlots(testSlots);
      const adUnit = { code: 'slotCode2', ortb2Imp: { ext: { data: {} } } };
      appendGptSlots([adUnit]);
      expect(adUnit.ortb2Imp.ext.data.adserver).to.be.an('object');
      expect(adUnit.ortb2Imp.ext.data.adserver).to.deep.equal({ name: 'gam', adslot: 'slotCode2' });
    });

    it('should add adServer object to context if matching slot is found (in case of twin ad unit)', () => {
      window.googletag.pubads().setSlots(testSlots);
      const adUnit1 = { code: 'slotCode2', ortb2Imp: { ext: { data: {} } } };
      const adUnit2 = { code: 'slotCode2', ortb2Imp: { ext: { data: {} } } };
      appendGptSlots([adUnit1, adUnit2]);
      expect(adUnit1.ortb2Imp.ext.data.adserver).to.be.an('object');
      expect(adUnit1.ortb2Imp.ext.data.adserver).to.deep.equal({ name: 'gam', adslot: 'slotCode2' });

      expect(adUnit2.ortb2Imp.ext.data.adserver).to.be.an('object');
      expect(adUnit2.ortb2Imp.ext.data.adserver).to.deep.equal({ name: 'gam', adslot: 'slotCode2' });
    });

    it('will trim child id if mcmEnabled is set to true', () => {
      config.setConfig({ gptPreAuction: { enabled: true, mcmEnabled: true } });
      window.googletag.pubads().setSlots([
        makeSlot({ code: '/12345,21212/slotCode1', divId: 'div1' }),
        makeSlot({ code: '/12345,21212/slotCode2', divId: 'div2' }),
        makeSlot({ code: '/12345,21212/slotCode3', divId: 'div3' })
      ]);
      const adUnit = { code: '/12345,21212/slotCode2', ortb2Imp: { ext: { data: {} } } };
      appendGptSlots([adUnit]);
      expect(adUnit.ortb2Imp.ext.data.adserver).to.be.an('object');
      expect(adUnit.ortb2Imp.ext.data.adserver).to.deep.equal({ name: 'gam', adslot: '/12345/slotCode2' });
    });

    it('returns full ad unit path even if mcmEnabled is true', () => {
      config.setConfig({ gptPreAuction: { enabled: true, mcmEnabled: true } });
      window.googletag.pubads().setSlots([
        makeSlot({ code: '/12345,21212/slot', divId: 'div1' }),
      ]);
      const adUnit = { code: '/12345,21212/slot' };
      expect(appendGptSlots([adUnit])).to.eql({
        '/12345,21212/slot': '/12345,21212/slot'
      });
    });

    it('will not trim child id if mcmEnabled is not set to true', () => {
      window.googletag.pubads().setSlots([
        makeSlot({ code: '/12345,21212/slotCode1', divId: 'div1' }),
        makeSlot({ code: '/12345,21212/slotCode2', divId: 'div2' }),
        makeSlot({ code: '/12345,21212/slotCode3', divId: 'div3' })
      ]);
      const adUnit = { code: '/12345,21212/slotCode2', ortb2Imp: { ext: { data: {} } } };
      appendGptSlots([adUnit]);
      expect(adUnit.ortb2Imp.ext.data.adserver).to.be.an('object');
      expect(adUnit.ortb2Imp.ext.data.adserver).to.deep.equal({ name: 'gam', adslot: '/12345,21212/slotCode2' });
    });

    it('should use the customGptSlotMatching function if one is given', () => {
      config.setConfig({
        customGptSlotMatching: slot => {
          return (adUnitCode) => adUnitCode.toUpperCase() === slot.getAdUnitPath().toUpperCase();
        }
      });

      window.googletag.pubads().setSlots(testSlots);
      const adUnit = { code: 'SlOtCoDe1', ortb2Imp: { ext: { data: {} } } };
      appendGptSlots([adUnit]);
      expect(adUnit.ortb2Imp.ext.data.adserver).to.be.an('object');
      expect(adUnit.ortb2Imp.ext.data.adserver).to.deep.equal({ name: 'gam', adslot: 'slotCode1' });
      config.resetConfig();
    });
  });

  describe('handleSetGptConfig', () => {
    it('should enable the module by default', () => {
      config.setConfig({ gptPreAuction: {} });
      expect(_currentConfig.enabled).to.equal(true);
    });

    it('should disable the module if told to in set config', () => {
      config.setConfig({ gptPreAuction: { enabled: false } });
      expect(_currentConfig).to.be.an('object').that.is.empty;
    });

    it('should check that custom functions in config are type function', () => {
      config.setConfig({
        gptPreAuction: {
          customPreAuction: 12345,
        }
      });
      expect(_currentConfig).to.deep.equal({
        enabled: true,
        customPreAuction: false,
        useDefaultPreAuction: true
      });
    });
  });

  describe('makeBidRequestsHook', () => {
    let returnedAdUnits;
    const runMakeBidRequests = adUnits => {
      const next = adUnits => {
        returnedAdUnits = adUnits;
      };
      makeBidRequestsHook(next, adUnits);
    };

    it('should use the passed customPreAuction logic', () => {
      let counter = 0;
      config.setConfig({
        gptPreAuction: {
          enabled: true,
          customPreAuction: (adUnit, slotName) => {
            counter += 1;
            return `${adUnit.code}-${slotName || counter}`;
          }
        }
      });
      const testAdUnits = [
        {
          code: 'adUnit1',
          ortb2Imp: { ext: { data: {} } }
        },
        {
          code: 'adUnit2',
        },
        {
          code: 'slotCode3',
        },
        {
          code: 'div4',
        }
      ];

      // all slots should be passed in same time and have slot-${index}
      const expectedAdUnits = [{
        code: 'adUnit1',
        ortb2Imp: {
          ext: {
            // no slotname match so uses adUnit.code-counter
            data: {},
            gpid: 'adUnit1-1'
          }
        }
      },
      // second adunit
      {
        code: 'adUnit2',
        ortb2Imp: {
          ext: {
            // no slotname match so uses adUnit.code-counter
            data: {},
            gpid: 'adUnit2-2'
          }
        }
      }, {
        code: 'slotCode3',
        ortb2Imp: {
          ext: {
            // slotname found, so uses code + slotname (which is same)
            data: {
              adserver: {
                name: 'gam',
                adslot: 'slotCode3'
              }
            },
            gpid: 'slotCode3-slotCode3'
          }
        }
      }, {
        code: 'div4',
        ortb2Imp: {
          ext: {
            // slotname found, so uses code + slotname
            data: {
              adserver: {
                name: 'gam',
                adslot: 'slotCode4'
              }
            },
            gpid: 'div4-slotCode4'
          }
        }
      }];

      window.googletag.pubads().setSlots(testSlots);
      runMakeBidRequests(testAdUnits);
      expect(returnedAdUnits).to.deep.equal(expectedAdUnits);
    });

    it('should pass full slot path to customPreAuction when mcmEnabled is true', () => {
      const customPreAuction = sinon.stub();
      config.setConfig({
        gptPreAuction: {
          enabled: true,
          mcmEnabled: true,
          customPreAuction
        }
      });
      window.googletag.pubads().setSlots([
        makeSlot({ code: '/12345,21212/slot', divId: 'div1' }),
      ]);
      const adUnit = { code: '/12345,21212/slot' };
      makeBidRequestsHook(sinon.stub(), [adUnit]);
      sinon.assert.calledWith(customPreAuction, adUnit, '/12345/slot', adUnit.code);
    });

    it('should not choke if gpt is not available', () => {
      config.setConfig({
        gptPreAuction: {
          enabled: true
        }
      });
      sandbox.stub(window, 'googletag').value(null);
      makeBidRequestsHook(sinon.stub(), [{}]);
    });

    it('should use useDefaultPreAuction logic', () => {
      config.setConfig({
        gptPreAuction: {
          enabled: true,
          useDefaultPreAuction: true
        }
      });
      const testAdUnits = [
        // First adUnit should use the preset pbadslot
        {
          code: 'adUnit1',
          ortb2Imp: { ext: { data: {} } }
        },
        // Second adUnit should not match a gam slot, so no slot set
        {
          code: 'adUnit2',
        },
        // third adunit matches a single slot so uses it
        {
          code: 'slotCode3',
        },
        // fourth adunit matches multiple slots so combination
        {
          code: 'div4',
        }
      ];

      const expectedAdUnits = [{
        code: 'adUnit1',
        ortb2Imp: {
          ext: {
            data: {},
          }
        }
      },
      // second adunit
      {
        code: 'adUnit2',
        ortb2Imp: {
          ext: {
            data: {
            },
          }
        }
      }, {
        code: 'slotCode3',
        ortb2Imp: {
          ext: {
            data: {
              adserver: {
                name: 'gam',
                adslot: 'slotCode3'
              }
            },
            gpid: 'slotCode3'
          }
        }
      }, {
        code: 'div4',
        ortb2Imp: {
          ext: {
            data: {
              adserver: {
                name: 'gam',
                adslot: 'slotCode4'
              }
            },
            gpid: 'slotCode4#div4'
          }
        }
      }];

      window.googletag.pubads().setSlots(testSlots);
      runMakeBidRequests(testAdUnits);
      expect(returnedAdUnits).to.deep.equal(expectedAdUnits);
    });

    it('sets gpid when mcmEnabled: true', () => {
      config.setConfig({ gptPreAuction: { enabled: true, mcmEnabled: true } });
      window.googletag.pubads().setSlots([
        makeSlot({ code: '/12345,21212/slot', divId: 'div1' }),
      ]);
      const adUnit = { code: '/12345,21212/slot' };
      makeBidRequestsHook(sinon.stub(), [adUnit]);
      expect(adUnit.ortb2Imp.ext.gpid).to.eql('/12345/slot');
    });
  });

  describe('pps gpt config', () => {
    it('should parse segments from fpd', () => {
      const twoSegments = getSegments(mocksAuctions[0].getFPD().global, ['user.data'], 4);
      expect(JSON.stringify(twoSegments)).to.equal(JSON.stringify(['1', '2']));
      const zeroSegments = getSegments(mocksAuctions[0].getFPD().global, ['user.data'], 6);
      expect(zeroSegments).to.length(0);
    });

    it('should return signals from fpd', () => {
      const signals = getSignals(mocksAuctions[0].getFPD().global);
      const expectedSignals = [{ taxonomy: taxonomies[0], values: ['1', '2'] }];
      expect(signals).to.eql(expectedSignals);
    });

    it('should properly get auctions ids from targeting', () => {
      const auctionsIds = getAuctionsIdsFromTargeting(mockTargeting, mockAuctionManager);
      expect(auctionsIds).to.eql([mocksAuctions[0].auctionId, mocksAuctions[1].auctionId]);
    });

    it('should filter out adIds that do not map to any auction', () => {
      const auctionsIds = getAuctionsIdsFromTargeting({
        ...mockTargeting,
        'au': { 'hb_adid': 'missing' },
      }, mockAuctionManager);
      expect(auctionsIds).to.eql([mocksAuctions[0].auctionId, mocksAuctions[1].auctionId]);
    });

    it('should properly return empty array of auction ids for invalid targeting', () => {
      let auctionsIds = getAuctionsIdsFromTargeting({}, mockAuctionManager);
      expect(Array.isArray(auctionsIds)).to.equal(true);
      expect(auctionsIds).to.length(0);
      auctionsIds = getAuctionsIdsFromTargeting({ '/123456/header-bid-tag-0/bg': { 'invalidContent': '123' } }, mockAuctionManager);
      expect(Array.isArray(auctionsIds)).to.equal(true);
      expect(auctionsIds).to.length(0);
    });

    it('should properly get signals from auctions', () => {
      const signals = getSignalsArrayByAuctionsIds(['1111', '234234', '234324234'], mockAuctionManager.index);
      const intersection = getSignalsIntersection(signals);
      const expectedResult = { IAB_AUDIENCE_1_1: { values: ['2'] }, IAB_CONTENT_2_2: { values: [] } };
      expect(JSON.stringify(intersection)).to.be.equal(JSON.stringify(expectedResult));
    });

    it('should return empty signals array for empty auctions ids array', () => {
      const signals = getSignalsArrayByAuctionsIds([], mockAuctionManager.index);
      expect(Array.isArray(signals)).to.equal(true);
      expect(signals).to.length(0);
    });

    it('should return properly formatted object for getSignalsIntersection invoked with empty array', () => {
      const signals = getSignalsIntersection([]);
      expect(Object.keys(signals)).to.contain.members(taxonomies);
    });
  });

  describe('requestHook integration', () => {
    let savedGoogletag;
    let savedAdUnits;
    let activeStartAuctionHook;

    const enableTestMode = () => {
      config.setConfig({ gptPreAuction: { enabled: true, requestHook: { mode: 'test' } } });
    };

    const stubStartAuction = (result = { bids: {}, timedOut: false, auctionId: 'auc-1' }) => {
      const spy = sinon.spy();
      activeStartAuctionHook = (next, opts) => {
        spy(opts);
        if (result) {
          opts.defer.resolve(result);
        }
        return next.bail(undefined);
      };
      getHook('startAuction').before(activeStartAuctionHook, 100);
      return spy;
    };

    beforeEach(() => {
      savedGoogletag = window.googletag;
      savedAdUnits = getGlobal().adUnits;
      window.googletag.pubads().setSlots(testSlots);
    });

    afterEach(() => {
      window.googletag = savedGoogletag;
      getGlobal().adUnits = savedAdUnits;
      if (activeStartAuctionHook) {
        getHook('startAuction').getHooks({ hook: activeStartAuctionHook }).remove();
        activeStartAuctionHook = null;
      }
      config.resetConfig();
    });

    it('does not register GPT request hook or stub requestBids when mode is disabled or invalid', () => {
      config.setConfig({ gptPreAuction: { enabled: true } });
      expect(window.googletag._requestHooks).to.have.length(0);
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(0);

      config.setConfig({ gptPreAuction: { enabled: true, requestHook: { mode: 'disabled' } } });
      expect(window.googletag._requestHooks).to.have.length(0);

      config.setConfig({ gptPreAuction: { enabled: true, requestHook: { mode: 'invalid' } } });
      expect(window.googletag._requestHooks).to.have.length(0);
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(0);
    });

    it('synchronously registers GPT request hook and avoids duplicate registrations when mode is test', () => {
      enableTestMode();
      enableTestMode();

      expect(window.googletag._requestHooks).to.have.length(1);
      expect(window.googletag._requestHooks[0].hook).to.equal(gptRequestHook);
      expect(window.googletag._requestHooks[0].hookId).to.match(/^gpt-pre-auction-v/);
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(1);
    });

    it('prepends hook registration to googletag.cmd when GPT is not yet ready', () => {
      const order = [];
      window.googletag = { cmd: [() => order.push('pendingDisplay')] };

      enableTestMode();
      expect(window.googletag.cmd).to.have.length(2);

      const queuedCmds = window.googletag.cmd.slice();
      window.googletag = savedGoogletag;
      window.googletag._requestHooks = [];

      queuedCmds.forEach(fn => {
        fn();
        if (window.googletag._requestHooks.length === 1 && order.length === 0) {
          order.push('hookRegistered');
        }
      });

      expect(order).to.deep.equal(['hookRegistered', 'pendingDisplay']);
      expect(window.googletag._requestHooks).to.have.length(1);
    });

    it('initializes googletag.cmd when googletag is undefined and skips registration if disabled before cmd runs', () => {
      window.googletag = undefined;

      enableTestMode();
      expect(window.googletag).to.be.an('object');
      expect(window.googletag.cmd).to.be.an('array').with.lengthOf(1);

      const queuedFn = window.googletag.cmd[0];
      config.setConfig({ gptPreAuction: { enabled: true, requestHook: { mode: 'disabled' } } });

      window.googletag = savedGoogletag;
      window.googletag._requestHooks = [];
      queuedFn();

      expect(window.googletag._requestHooks).to.have.length(0);
    });

    it('falls back to googletag.cmd.push when cmd is a non-array command queue', () => {
      const pushed = [];
      window.googletag = { cmd: { push: fn => pushed.push(fn) } };

      enableTestMode();
      expect(pushed).to.have.length(1);

      window.googletag = savedGoogletag;
      window.googletag._requestHooks = [];
      pushed[0]();
      expect(window.googletag._requestHooks).to.have.length(1);
    });

    it('maps slots via isAdUnitCodeMatchingSlot, deduplicates codes, requests bids, and applies GPT targeting', async () => {
      const pbjs = getGlobal();
      pbjs.adUnits = [
        { code: 'slotCode1' },
        { code: 'div2' },
        { code: 'div2' },
        { code: 'CUSTOM_SLOT_3' },
        { code: 'unmatchedCode' }
      ];
      config.setConfig({
        customGptSlotMatching: slot => adUnitCode =>
          adUnitCode === slot.getAdUnitPath() ||
          adUnitCode === slot.getSlotElementId() ||
          (slot.getAdUnitPath() === 'slotCode3' && adUnitCode === 'CUSTOM_SLOT_3')
      });

      const requestBidsSpy = sandbox.stub(pbjs, 'requestBids').resolves({ bids: {} });
      const setTargetingSpy = sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      await gptRequestHook({
        slots: [
          makeSlot({ code: 'slotCode1', divId: 'div1' }),
          makeSlot({ code: 'slotCode2', divId: 'div2' }),
          makeSlot({ code: 'slotCode2', divId: 'div2' }),
          makeSlot({ code: 'slotCode3', divId: 'div3' })
        ]
      });

      sinon.assert.calledOnce(requestBidsSpy);
      const reqOpts = requestBidsSpy.firstCall.args[0];
      expect(reqOpts.adUnitCodes).to.deep.equal(['slotCode1', 'div2', 'CUSTOM_SLOT_3']);
      expect(reqOpts[INTERNAL_REQUEST_SYM]).to.equal(true);
      sinon.assert.calledOnceWithExactly(setTargetingSpy, ['slotCode1', 'div2', 'CUSTOM_SLOT_3']);
    });

    it('early-returns without invoking requestBids when no ad units match the requested slots', async () => {
      const pbjs = getGlobal();
      pbjs.adUnits = [{ code: 'otherAdUnit' }];
      const requestBidsSpy = sandbox.stub(pbjs, 'requestBids').resolves({ bids: {} });
      const setTargetingSpy = sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      await gptRequestHook({
        slots: [makeSlot({ code: 'slotCode1', divId: 'div1' })]
      });

      sinon.assert.notCalled(requestBidsSpy);
      sinon.assert.notCalled(setTargetingSpy);
    });

    it('stubs external promise-based requestBids calls in test mode and resolves immediately', async () => {
      const pbjs = getGlobal();
      const warnSpy = sandbox.spy(utils, 'logWarn');
      const startAuctionSpy = stubStartAuction(null);

      enableTestMode();

      const result = await pbjs.requestBids({ adUnitCodes: ['div1'] });

      expect(result).to.deep.equal({
        bids: {},
        timedOut: false,
        auctionId: undefined
      });
      sinon.assert.calledOnce(warnSpy);
      sinon.assert.notCalled(startAuctionSpy);
    });

    it('invokes bidsBackHandler safely on external calls while allowing internal hook requestBids through', async () => {
      const pbjs = getGlobal();
      const errorSpy = sandbox.spy(utils, 'logError');
      const startAuctionSpy = stubStartAuction({ bids: { div1: { bids: [] } }, timedOut: false, auctionId: 'auc-1' });
      const setTargetingSpy = sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      pbjs.adUnits = [{ code: 'div1', bids: [] }];
      enableTestMode();

      // 1. Throwing bidsBackHandler is caught and logged without rejecting the stubbed promise
      const throwResult = await pbjs.requestBids({
        adUnitCodes: ['div1'],
        bidsBackHandler: () => {
          throw new Error('publisher callback boom');
        }
      });
      expect(throwResult).to.deep.equal({ bids: {}, timedOut: false, auctionId: undefined });
      sinon.assert.calledOnce(errorSpy);
      sinon.assert.notCalled(startAuctionSpy);

      // 2. Callback-based publisher flow runs asynchronously with ({}, false, undefined) and triggers GPT request hook
      let syncCallFinished = false;
      let observedSyncFlag;
      let hookPromise;
      const pubBidsBackHandler = sinon.spy(function (bids, timedOut, auctionId) {
        observedSyncFlag = syncCallFinished;
        expect(Object.keys(bids)).to.deep.equal([]);
        expect(timedOut).to.equal(false);
        expect(auctionId).to.equal(undefined);
        hookPromise = window.googletag._requestHooks[0].hook({
          slots: [makeSlot({ code: '/1111/home', divId: 'div1' })]
        });
      });

      const reqPromise = pbjs.requestBids({
        adUnitCodes: ['div1'],
        bidsBackHandler: pubBidsBackHandler
      });
      sinon.assert.notCalled(pubBidsBackHandler);
      syncCallFinished = true;
      await reqPromise;
      await hookPromise;

      expect(observedSyncFlag).to.equal(true);
      sinon.assert.calledOnceWithExactly(pubBidsBackHandler, {}, false, undefined);
      sinon.assert.calledOnce(startAuctionSpy);
      expect(startAuctionSpy.firstCall.args[0].adUnitCodes).to.deep.equal(['div1']);
      expect(startAuctionSpy.firstCall.args[0].bidsBackHandler).to.equal(undefined);
      sinon.assert.calledOnceWithExactly(setTargetingSpy, ['div1']);
    });

    it('unregisters GPT request hook and requestBids stub when disabled and supports toggling back on', async () => {
      const pbjs = getGlobal();
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-real' });

      enableTestMode();
      expect(window.googletag._requestHooks).to.have.length(1);
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(1);

      config.setConfig({ gptPreAuction: { enabled: true, requestHook: { mode: 'disabled' } } });
      expect(window.googletag._requestHooks).to.have.length(0);
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(0);

      const resAfterDisable = await pbjs.requestBids({ adUnitCodes: ['div1'] });
      expect(resAfterDisable.auctionId).to.equal('auc-real');
      sinon.assert.calledOnce(startAuctionSpy);

      enableTestMode();
      expect(window.googletag._requestHooks).to.have.length(1);
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(1);

      config.setConfig({ gptPreAuction: { enabled: false } });
      expect(window.googletag._requestHooks).to.have.length(0);
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(0);
    });

    it('observes removeAdUnit through a hook, and removes the hook when disabled', async () => {
      const pbjs = getGlobal();
      const removeAdUnitHooks = () => getHook('removeAdUnit').getHooks().length;
      const hooksBefore = removeAdUnitHooks();
      // a reference taken before test mode is enabled must still evict cached units
      const savedRemoveAdUnit = pbjs.removeAdUnit;
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-remove-hook' });

      pbjs.adUnits = [];
      enableTestMode();
      expect(removeAdUnitHooks()).to.equal(hooksBefore + 1);

      await pbjs.requestBids({
        adUnits: [{ code: 'div1', mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [] }]
      });
      savedRemoveAdUnit('div1');

      await window.googletag._requestHooks[0].hook({
        slots: [makeSlot({ code: 'slotCode1', divId: 'div1' })]
      });
      sinon.assert.notCalled(startAuctionSpy);

      config.setConfig({ gptPreAuction: { enabled: true, requestHook: { mode: 'disabled' } } });
      expect(removeAdUnitHooks()).to.equal(hooksBefore);
    });

    it('does not install requestBids stub when GPT is ready without registerRequestHook support', async () => {
      const pbjs = getGlobal();
      const warnSpy = sandbox.spy(utils, 'logWarn');
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-fallback' });
      sandbox.stub(window.googletag, 'pubads').returns({ getSlots: () => [] });

      enableTestMode();

      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(0);
      sinon.assert.calledOnce(warnSpy);

      const res = await pbjs.requestBids({ adUnitCodes: ['div1'] });
      expect(res.auctionId).to.equal('auc-fallback');
      sinon.assert.calledOnce(startAuctionSpy);
    });

    it('removes queued requestBids stub when GPT initializes without registerRequestHook support', () => {
      const warnSpy = sandbox.spy(utils, 'logWarn');
      window.googletag = { cmd: [] };
      enableTestMode();
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(1);

      const queuedFn = window.googletag.cmd[0];
      window.googletag = {
        ...savedGoogletag,
        pubads: () => ({ getSlots: () => [] })
      };
      queuedFn();
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(0);
      sinon.assert.calledOnce(warnSpy);
    });

    it('retains request-scoped adUnits from intercepted requestBids calls for the hook auction', async () => {
      const pbjs = getGlobal();
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-req-scoped' });
      const setTargetingSpy = sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      pbjs.adUnits = [];
      enableTestMode();

      await pbjs.requestBids({
        adUnits: [
          { code: 'div1', mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [] },
          { code: 'unmatchedDiv', mediaTypes: { banner: { sizes: [[728, 90]] } }, bids: [] }
        ]
      });
      sinon.assert.notCalled(startAuctionSpy);

      await window.googletag._requestHooks[0].hook({
        slots: [makeSlot({ code: '/1111/home', divId: 'div1' })]
      });

      sinon.assert.calledOnce(startAuctionSpy);
      const auctionOpts = startAuctionSpy.firstCall.args[0];
      expect(auctionOpts.adUnitCodes).to.deep.equal(['div1']);
      expect(auctionOpts.adUnits).to.have.length(1);
      expect(auctionOpts.adUnits[0].code).to.equal('div1');
      sinon.assert.calledOnceWithExactly(setTargetingSpy, ['div1']);
    });

    it('forwards request-scoped labels, ortb2, timeout, and ttlBuffer to the hook auction', async () => {
      const pbjs = getGlobal();
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-opts' });
      sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      pbjs.adUnits = [{ code: 'div1', mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [] }];
      enableTestMode();

      await pbjs.requestBids({
        adUnitCodes: ['div1'],
        labels: ['desktop', 'us'],
        ortb2: { site: { keywords: 'sports' } },
        timeout: 1350,
        ttlBuffer: 7
      });
      sinon.assert.notCalled(startAuctionSpy);

      await window.googletag._requestHooks[0].hook({
        slots: [makeSlot({ code: 'slotCode1', divId: 'div1' })]
      });

      sinon.assert.calledOnce(startAuctionSpy);
      const auctionOpts = startAuctionSpy.firstCall.args[0];
      expect(auctionOpts.labels).to.deep.equal(['desktop', 'us']);
      expect(auctionOpts.ortb2Fragments.global.site.keywords).to.equal('sports');
      expect(auctionOpts.timeout).to.equal(1350);
      expect(auctionOpts.ttlBuffer).to.equal(7);
    });

    it('invalidates cached request-scoped adUnits when a later request uses global definitions or removeAdUnit is called', async () => {
      const pbjs = getGlobal();
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-invalidate' });
      sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      pbjs.adUnits = [];
      enableTestMode();

      // 1. Intercept ad-hoc definition first, then switch to a new global definition
      await pbjs.requestBids({
        adUnits: [{ code: 'div1', mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [] }]
      });
      pbjs.adUnits = [{ code: 'div1', mediaTypes: { banner: { sizes: [[728, 90]] } }, bids: [] }];
      await pbjs.requestBids({ adUnitCodes: ['div1'] });

      await window.googletag._requestHooks[0].hook({
        slots: [makeSlot({ code: 'slotCode1', divId: 'div1' })]
      });

      sinon.assert.calledOnce(startAuctionSpy);
      expect(startAuctionSpy.firstCall.args[0].adUnits[0].mediaTypes.banner.sizes).to.deep.equal([[728, 90]]);

      // 2. Intercept ad-hoc definition again, then call removeAdUnit('div1') -> hook should not auction it
      startAuctionSpy.resetHistory();
      pbjs.adUnits = [];
      await pbjs.requestBids({
        adUnits: [{ code: 'div1', mediaTypes: { banner: { sizes: [[300, 600]] } }, bids: [] }]
      });
      pbjs.removeAdUnit('div1');

      await window.googletag._requestHooks[0].hook({
        slots: [makeSlot({ code: 'slotCode1', divId: 'div1' })]
      });
      sinon.assert.notCalled(startAuctionSpy);
    });

    it('allows non-GPT requestBids calls (instream video or unmatched ad units once GPT slots exist) through un-stubbed', async () => {
      const pbjs = getGlobal();
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-passthrough' });

      pbjs.adUnits = [];
      enableTestMode();

      // 1. Standalone outstream / non-GPT slot when GPT slots are defined
      const outstreamRes = await pbjs.requestBids({
        adUnits: [{ code: 'standalone-outstream', mediaTypes: { video: { context: 'outstream' } }, bids: [] }]
      });
      expect(outstreamRes.auctionId).to.equal('auc-passthrough');
      sinon.assert.calledOnce(startAuctionSpy);

      // 2. Instream-only video passes through even when no GPT slots are defined yet
      window.googletag.pubads().setSlots([]);
      const instreamRes = await pbjs.requestBids({
        adUnits: [{ code: 'div1', mediaTypes: { video: { context: 'instream', playerSize: [640, 480] } }, bids: [] }]
      });
      expect(instreamRes.auctionId).to.equal('auc-passthrough');
      sinon.assert.calledTwice(startAuctionSpy);
    });

    it('keeps requestBids stub active when a queued registerWhenReady callback runs after synchronous registration', () => {
      const warnSpy = sandbox.spy(utils, 'logWarn');
      window.googletag = { cmd: [] };
      enableTestMode();
      const queuedFn = window.googletag.cmd[0];

      // GPT becomes ready and a subsequent setConfig registers synchronously before cmd flushes
      window.googletag = savedGoogletag;
      window.googletag._requestHooks = [];
      enableTestMode();
      expect(window.googletag._requestHooks).to.have.length(1);

      queuedFn();
      expect(getHook('requestBids').getHooks({ hook: requestBidsStub }).length).to.equal(1);
      sinon.assert.notCalled(warnSpy);
    });

    it('caps requestBids timeout using GPT hook timeoutMs and warns only when shortened', async () => {
      const pbjs = getGlobal();
      pbjs.adUnits = [{ code: 'div1', mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [] }];
      const slot = makeSlot({ code: 'slotCode1', divId: 'div1' });
      const requestBidsSpy = sandbox.stub(pbjs, 'requestBids').resolves({ bids: {} });
      const warnSpy = sandbox.spy(utils, 'logWarn');
      sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      config.setConfig({ bidderTimeout: 3000 });

      // 1. Default 5000ms 'auto' leaves a 3000ms bidderTimeout unchanged without warning
      await gptRequestHook({ slots: [slot], timeoutMs: 5000 });
      expect(requestBidsSpy.lastCall.args[0].timeout).to.equal(3000);
      sinon.assert.notCalled(warnSpy);

      // 2. Tighter GPT timeoutMs caps the per-call auction timeout with a buffer and warns
      await gptRequestHook({ slots: [slot], timeoutMs: 1000 });
      expect(requestBidsSpy.lastCall.args[0].timeout).to.equal(1000 - REQUEST_HOOK_TIMEOUT_BUFFER_MS);
      sinon.assert.calledOnce(warnSpy);
      expect(warnSpy.lastCall.args[0]).to.include('3000ms to 900ms');
      expect(warnSpy.lastCall.args[1]).to.deep.equal({
        reason: 'requestHookTimeoutCapped',
        adUnitCodes: ['div1'],
        bidderTimeout: 3000,
        cappedTimeout: 900,
        timeoutMs: 1000
      });

      // 3. Non-positive or non-finite timeoutMs leaves timeout unset without warning
      warnSpy.resetHistory();
      for (const timeoutMs of [0, -1, Number.NaN, Infinity]) {
        await gptRequestHook({ slots: [slot], timeoutMs });
        expect(requestBidsSpy.lastCall.args[0].timeout).to.equal(undefined);
        sinon.assert.notCalled(warnSpy);
      }
    });

    it('skips requestBids and setTargetingForGPTAsync when the GPT timeout cannot cover the buffer', async () => {
      const pbjs = getGlobal();
      pbjs.adUnits = [{ code: 'div1' }];
      const requestBids = sandbox.stub(pbjs, 'requestBids').resolves({});
      const setTargeting = sandbox.stub(pbjs, 'setTargetingForGPTAsync');
      const warn = sandbox.spy(utils, 'logWarn');

      for (const timeoutMs of [50, REQUEST_HOOK_TIMEOUT_BUFFER_MS]) {
        await gptRequestHook({ slots: [testSlots[0]], timeoutMs });
        sinon.assert.notCalled(requestBids);
        sinon.assert.notCalled(setTargeting);
        sinon.assert.calledOnceWithExactly(warn, sinon.match.string, {
          reason: 'requestHookBudgetExhausted', adUnitCodes: ['div1'], timeoutMs
        });
        warn.resetHistory();
      }
    });

    it('clears expired and evicted bids on a skipped refresh and leaves live slots alone', async () => {
      const pbjs = getGlobal();
      window.googletag.pubads().setSlots([]);
      const slots = ['first', 'second', 'third'].map(divId => makeSlot({ code: divId, divId }));
      const bids = slots.map(slot => {
        const code = slot.getSlotElementId();
        return {
          adUnitCode: code,
          adId: code,
          cpm: 2,
          bidderCode: 'bidder',
          responseTimestamp: Date.now(),
          ttl: 60,
          adserverTargeting: { hb_adid: code, hb_pb: '2.00' }
        };
      });
      pbjs.adUnits = bids.map(({ adUnitCode }) => ({ code: adUnitCode }));
      config.setConfig({ useBidCache: true });
      sandbox.stub(auctionManager, 'getBidsReceived').returns(bids);
      sandbox.stub(auctionManager, 'setStatusForBids');
      pbjs.setTargetingForGPTAsync(['first', 'second', 'third']);
      slots[0].setConfig({ targeting: { page: 'sports' } });
      expect(slots[0].targeting.hb_adid).to.deep.equal(['first']);

      const requestBids = sandbox.stub(pbjs, 'requestBids');
      const setTargeting = sandbox.stub(pbjs, 'setTargetingForGPTAsync');
      expect(slots[2].targeting.hb_adid).to.deep.equal(['third']);
      bids[0].responseTimestamp -= 120000;
      bids.pop();
      sandbox.stub(utils, 'logWarn').callsFake((message, details) => {
        details.adUnitCodes.length = 0;
      });
      await gptRequestHook({ slots, timeoutMs: 50 });

      sinon.assert.notCalled(requestBids);
      sinon.assert.notCalled(setTargeting);
      expect(slots[0].targeting).to.deep.equal({ page: ['sports'] });
      expect(slots[1].targeting.hb_adid).to.deep.equal(['second']);
      expect(slots[2].targeting).to.deep.equal({});
    });

    [
      { expired: 'loser', ttlA: 300, ttlB: 60, survivor: 'a', price: '5.00' },
      { expired: 'winner', ttlA: 60, ttlB: 300, survivor: 'b', price: '1.00' }
    ].forEach(({ expired, ttlA, ttlB, survivor, price }) => {
      it(`preserves the live bid on a skipped refresh with an expired ${expired} on the same slot`, async () => {
        const pbjs = getGlobal();
        window.googletag.pubads().setSlots([]);
        const slot = makeSlot({ code: 'div1', divId: 'div1' });
        const bid = (bidderCode, cpm, ttl) => ({
          adUnitCode: 'div1',
          adId: `ad-${bidderCode}`,
          bidderCode,
          cpm,
          ttl,
          responseTimestamp: Date.now(),
          adserverTargeting: { hb_adid: `ad-${bidderCode}`, hb_pb: cpm.toFixed(2) }
        });
        const bids = [bid('a', 5, ttlA), bid('b', 1, ttlB)];
        pbjs.adUnits = [{ code: 'div1' }];
        config.setConfig({ useBidCache: true, enableSendAllBids: true, targetingControls: { version: false } });
        sandbox.stub(auctionManager, 'getBidsReceived').returns(bids);
        sandbox.stub(auctionManager, 'setStatusForBids');
        pbjs.setTargetingForGPTAsync(['div1']);
        slot.setConfig({ targeting: { page: 'sports' } });
        expect(slot.targeting).to.deep.equal({
          page: ['sports'],
          hb_adid: ['ad-a'],
          hb_pb: ['5.00'],
          hb_adid_a: ['ad-a'],
          hb_pb_a: ['5.00'],
          hb_adid_b: ['ad-b'],
          hb_pb_b: ['1.00']
        });

        const requestBids = sandbox.stub(pbjs, 'requestBids');
        const setTargeting = sandbox.stub(pbjs, 'setTargetingForGPTAsync');
        bids.forEach(b => { b.responseTimestamp -= 90000; });
        bids.push(bid('late', 10, 300));
        await gptRequestHook({ slots: [slot], timeoutMs: 50 });

        sinon.assert.notCalled(requestBids);
        sinon.assert.notCalled(setTargeting);
        expect(Array.from(getTargetedAdIdsForSlot(slot))).to.deep.equal([`ad-${survivor}`]);
        expect(slot.targeting).to.deep.equal({
          page: ['sports'],
          hb_adid: [`ad-${survivor}`],
          hb_pb: [price],
          [`hb_adid_${survivor}`]: [`ad-${survivor}`],
          [`hb_pb_${survivor}`]: [price]
        });
      });
    });

    it('emits auctionDebug only when the auction finishes after the GPT deadline', async () => {
      const pbjs = getGlobal();
      pbjs.adUnits = [{ code: 'div1' }];
      config.setConfig({ bidderTimeout: 500 });
      let now = 100;
      sandbox.stub(utils, 'getPerformanceNow').callsFake(() => now);
      sandbox.stub(pbjs, 'requestBids').callsFake(async () => {
        now += 1000;
        return { auctionId: 'late-auction' };
      });
      const setTargeting = sandbox.stub(pbjs, 'setTargetingForGPTAsync');
      const onDebug = sinon.spy();
      pbjs.onEvent('auctionDebug', onDebug);
      try {
        await gptRequestHook({ slots: [testSlots[0]], timeoutMs: 1000 });
        sinon.assert.notCalled(onDebug);

        await gptRequestHook({ slots: [testSlots[0]], timeoutMs: 999 });
        sinon.assert.calledOnce(onDebug);
        const warning = onDebug.firstCall.args[0];
        expect(warning.type).to.equal('WARNING');
        expect(warning.arguments[1]).to.deep.equal({
          reason: 'requestHookDeadlineExceeded',
          auctionId: 'late-auction',
          adUnitCodes: ['div1'],
          timeoutMs: 999,
          elapsedMs: 1000
        });
        sinon.assert.calledTwice(setTargeting);
      } finally {
        pbjs.offEvent('auctionDebug', onDebug);
      }
    });

    it('caps intercepted per-call timeout against GPT hook timeoutMs in test mode', async () => {
      const pbjs = getGlobal();
      const startAuctionSpy = stubStartAuction({ bids: {}, timedOut: false, auctionId: 'auc-timeout-cap' });
      const warnSpy = sandbox.spy(utils, 'logWarn');
      sandbox.stub(pbjs, 'setTargetingForGPTAsync');

      pbjs.adUnits = [{ code: 'div1', mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [] }];
      enableTestMode();

      await pbjs.requestBids({ adUnitCodes: ['div1'], timeout: 1500 });
      warnSpy.resetHistory();

      const slot = makeSlot({ code: 'slotCode1', divId: 'div1' });

      // Wider GPT timeout preserves intercepted 1500ms timeout without warning
      await window.googletag._requestHooks[0].hook({ slots: [slot], timeoutMs: 5000 });
      expect(startAuctionSpy.lastCall.args[0].timeout).to.equal(1500);
      sinon.assert.notCalled(warnSpy);

      // Tighter GPT timeout caps intercepted 1500ms timeout to timeoutMs - buffer and warns
      await window.googletag._requestHooks[0].hook({ slots: [slot], timeoutMs: 1000 });
      expect(startAuctionSpy.lastCall.args[0].timeout).to.equal(1000 - REQUEST_HOOK_TIMEOUT_BUFFER_MS);
      sinon.assert.calledOnce(warnSpy);
      expect(warnSpy.lastCall.args[0]).to.include('1500ms to 900ms');
      expect(warnSpy.lastCall.args[1].bidderTimeout).to.equal(1500);
    });
  });
});
