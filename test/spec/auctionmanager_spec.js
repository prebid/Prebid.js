import {
  getKeyValueTargetingPairs,
  auctionCallbacks,
  AUCTION_COMPLETED,
  AUCTION_IN_PROGRESS,
  AUCTION_STARTED,
  adjustBids,
  getMediaTypeGranularity,
  getPriceByGranularity,
  addBidResponse, resetAuctionState, responsesReady, newAuction
} from 'src/auction.js';
import { BID_STATUS, EVENTS, TARGETING_KEYS, S2S, REJECTION_REASON } from 'src/constants.js';
import * as auctionModule from 'src/auction.js';
import { registerBidder } from 'src/adapters/bidderFactory.js';
import { createBid } from 'src/bidfactory.js';
import { config } from 'src/config.js';
import { Renderer } from 'src/Renderer.js';
import { _internal as store, updateVast, vastLocalCache } from 'src/videoCache.js';
import * as ajaxLib from 'src/ajax.js';
import { server } from 'test/mocks/xhr.js';
import { hook } from '../../src/hook.js';
import { auctionManager } from '../../src/auctionManager.js';
import 'modules/debugging/index.js'; // some tests look for debugging side effects
import { AuctionIndex } from '../../src/auctionIndex.js';
import { expect } from 'chai';
import { deepClone } from '../../src/utils.js';
import { DEFAULT_PRIORITY, PRIORITY_INCREMENT } from '../../src/utils/desirability.js';
import { IMAGE as ortbNativeRequest } from 'src/native.js';
import { PrebidServer } from '../../modules/prebidServerBidAdapter/index.js';

import { setDocumentHidden } from './unit/utils/focusTimeout_spec.js';

import { getEffectiveMinBidCacheTTL, getMinBidCacheTTL, getMinTargetedBidCacheTTL, onMinBidCacheTTLChange } from '../../src/bidTTL.js';
import { getGlobal } from '../../src/prebidGlobal.js';

/**
 * @typedef {import('../src/adapters/bidderFactory.js').BidRequest} BidRequest
 * @typedef {import('../src/adapters/bidderFactory.js').Bid} Bid
 */

var assert = require('assert');

/* use this method to test individual files instead of the whole prebid.js project */

// TODO refactor to use the spec files
var utils = require('../../src/utils.js');
var fixtures = require('../fixtures/fixtures.js');
var adapterManager = require('src/adapterManager').default;
var events = require('src/events');

const BIDDER_CODE = 'sampleBidder';
const BIDDER_CODE1 = 'sampleBidder1';

const ADUNIT_CODE = 'adUnit-code';
const ADUNIT_CODE1 = 'adUnit-code-1';

/**
 * @param {Object} [opts]
 * @returns {Bid}
 */
function mockBid(opts) {
  const bidderCode = opts && opts.bidderCode;

  return {
    adUnitCode: opts?.adUnitCode || ADUNIT_CODE,
    'ad': 'creative',
    'cpm': '1.99',
    'width': 300,
    'height': 250,
    'bidderCode': bidderCode || BIDDER_CODE,
    'requestId': utils.getUniqueIdentifierStr(),
    'transactionId': (opts && opts.transactionId) || ADUNIT_CODE,
    adUnitId: (opts && opts.adUnitId) || ADUNIT_CODE,
    'creativeId': 'id',
    'currency': 'USD',
    'netRevenue': true,
    'ttl': 360,
    getSize: () => '300x250',
    getIdentifiers() {
      return {
        src: this.source,
        bidder: this.bidderCode,
        bidId: this.requestId,
        transactionId: this.transactionId,
        auctionId: this.auctionId
      };
    },
    _ctx: {
      adUnits: opts?.adUnits,
      src: opts?.src,
      uniquePbsTid: opts?.uniquePbsTid,
    }
  };
}

/**
 * @param {Bid} bid
 * @param {Object} [opts]
 * @returns {BidRequest}
 */
function mockBidRequest(bid, opts) {
  if (!bid) {
    throw new Error('bid required');
  }
  const bidderCode = opts && opts.bidderCode;
  const adUnitCode = opts && opts.adUnitCode;
  const defaultMediaType = {
    banner: {
      sizes: [[300, 250], [300, 600]]
    },
    video: {
      context: 'outstream',
      renderer: { render() {} }
    }
  };
  const mediaType = (opts && opts.mediaType) ? opts.mediaType : defaultMediaType;

  const requestId = utils.getUniqueIdentifierStr();

  return {
    'bidderCode': bidderCode || bid.bidderCode,
    'auctionId': opts && opts.auctionId,
    'bidderRequestId': requestId,
    src: bid?._ctx?.src,
    adUnitsS2SCopy: bid?._ctx?.src === S2S.SRC ? bid?._ctx?.adUnits : undefined,
    uniquePbsTid: bid?._ctx?.src === S2S.SRC ? bid?._ctx?.uniquePbsTid : undefined,
    'bids': [
      {
        'bidder': bidderCode || bid.bidderCode,
        'params': {
          'placementId': 'id'
        },
        'adUnitCode': adUnitCode || ADUNIT_CODE,
        'transactionId': bid.transactionId,
        adUnitId: bid.adUnitId,
        'sizes': [[300, 250], [300, 600]],
        'bidId': bid.requestId,
        'bidderRequestId': requestId,
        'auctionId': opts && opts.auctionId,
        'mediaTypes': mediaType,
        src: bid?._ctx?.src
      }
    ],
    'auctionStart': 1505250713622,
    'timeout': 3000
  };
}

function mockBidder(bidderCode, bids) {
  const spec = {
    code: bidderCode,
    isBidRequestValid: sinon.stub(),
    buildRequests: sinon.stub(),
    interpretResponse: sinon.stub(),
    getUserSyncs: sinon.stub()
  };

  spec.buildRequests.returns([{ 'id': 123, 'method': 'POST' }]);
  spec.isBidRequestValid.returns(true);
  spec.interpretResponse.returns(bids);

  return spec;
}

function mockAjaxBuilder() {
  return function(url, callback) {
    const fakeResponse = sinon.stub();
    fakeResponse.returns('headerContent');
    callback.success('response body', { getResponseHeader: fakeResponse });
  };
}

describe('auctionmanager.js', function () {
  let indexAuctions, indexStub;

  before(() => {
    // hooks are global and their side effects depend on what has been loaded
    [
      auctionModule.addBidResponse,
      auctionModule.addBidderRequests,
      auctionModule.bidsBackCallback
    ].forEach((h) => h.getHooks().remove());
    hook.ready();
  });

  beforeEach(() => {
    indexAuctions = [];
    indexStub = sinon.stub(auctionManager, 'index');
    indexStub.get(() => new AuctionIndex(() => indexAuctions));
    resetAuctionState();
  });

  afterEach(() => {
    indexStub.restore();
  });

  describe('getKeyValueTargetingPairs', function () {
    const DEFAULT_BID = {
      cpm: 5.578,
      pbLg: 5.50,
      pbMg: 5.50,
      pbHg: 5.57,
      pbAg: 5.50,

      height: 300,
      width: 250,
      getSize() {
        return this.height + 'x' + this.width;
      },

      adUnitCode: '12345',
      bidderCode: 'appnexus',
      adId: '1adId',
      source: 'client',
      mediaType: 'banner',
      creativeId: 'monkeys',
      meta: {
        advertiserDomains: ['adomain'],
        primaryCatId: 'IAB-test',
        networkId: '123987'
      }
    };

    /* return the expected response for a given bid, filter by keys if given */
    function getDefaultExpected(bid, keys) {
      var expected = {};
      expected[TARGETING_KEYS.BIDDER] = bid.bidderCode;
      expected[TARGETING_KEYS.AD_ID] = bid.adId;
      expected[TARGETING_KEYS.PRICE_BUCKET] = bid.pbMg;
      expected[TARGETING_KEYS.SIZE] = bid.getSize();
      expected[TARGETING_KEYS.SOURCE] = bid.source;
      expected[TARGETING_KEYS.FORMAT] = bid.mediaType;
      expected[TARGETING_KEYS.ADOMAIN] = bid.meta.advertiserDomains[0];
      expected[TARGETING_KEYS.ACAT] = bid.meta.primaryCatId;
      expected[TARGETING_KEYS.DSP] = bid.meta.networkId;
      expected[TARGETING_KEYS.CRID] = bid.creativeId;
      if (bid.mediaType === 'video') {
        expected[TARGETING_KEYS.UUID] = bid.videoCacheKey;
        expected[TARGETING_KEYS.CACHE_ID] = bid.videoCacheKey;
        expected[TARGETING_KEYS.CACHE_HOST] = 'test.cache.url';
      }
      if (!keys) {
        return expected;
      }

      return keys.reduce((map, key) => {
        map[key] = expected[key];
        return map;
      }, {});
    }

    var bid = {};

    before(function () {
      bid = Object.assign({}, DEFAULT_BID);
    });

    it('No bidder level configuration defined - default', function () {
      getGlobal().bidderSettings = {};
      const expected = getDefaultExpected(bid);
      // remove hb_cache_host from expected
      delete expected.hb_cache_host;
      const response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    it('should suppress acat if undefined', function () {
      const noAcatBid = deepClone(DEFAULT_BID);
      noAcatBid.meta.primaryCatId = '';
      const expected = getDefaultExpected(noAcatBid);
      delete expected.hb_acat;
      const response = getKeyValueTargetingPairs(noAcatBid.bidderCode, noAcatBid);
      assert.deepEqual(response, expected);
    });

    it('sets hb_seat from meta.seat', function () {
      getGlobal().bidderSettings = {};
      const seatBid = deepClone(DEFAULT_BID);
      seatBid.meta.seat = 'buyerSeat';
      const response = getKeyValueTargetingPairs(seatBid.bidderCode, seatBid);
      expect(response[TARGETING_KEYS.SEAT]).to.equal('buyerSeat');
    });

    it('should suppress hb_seat if meta.seat is not set', function () {
      getGlobal().bidderSettings = {};
      const response = getKeyValueTargetingPairs(DEFAULT_BID.bidderCode, deepClone(DEFAULT_BID));
      expect(response).to.not.have.property(TARGETING_KEYS.SEAT);
    });

    if (FEATURES.VIDEO) {
      it('No bidder level configuration defined - default for video', function () {
        config.setConfig({
          cache: {
            url: 'ignored'
          }
        });
        getGlobal().bidderSettings = {};
        const videoBid = utils.deepClone(bid);
        videoBid.mediaType = 'video';
        videoBid.videoCacheKey = 'abc123def';
        videoBid.cacheUrl = 'https://test.cache.url/endpoint';

        const expected = getDefaultExpected(videoBid);
        const response = getKeyValueTargetingPairs(videoBid.bidderCode, videoBid);
        assert.deepEqual(response, expected);
      });
    }

    it('Custom configuration for all bidders', function () {
      getGlobal().bidderSettings =
        {
          standard: {
            adserverTargeting: [
              {
                key: TARGETING_KEYS.BIDDER,
                val: function (bidResponse) {
                  return bidResponse.bidderCode;
                }
              }, {
                key: TARGETING_KEYS.AD_ID,
                val: function (bidResponse) {
                  return bidResponse.adId;
                }
              }, {
                key: TARGETING_KEYS.PRICE_BUCKET,
                val: function (bidResponse) {
                  // change default here
                  return bidResponse.pbHg;
                }
              }, {
                key: TARGETING_KEYS.SIZE,
                val: function (bidResponse) {
                  return bidResponse.size;
                }
              },
              {
                key: TARGETING_KEYS.SOURCE,
                val: function (bidResponse) {
                  return bidResponse.source;
                }
              },
              {
                key: TARGETING_KEYS.FORMAT,
                val: function (bidResponse) {
                  return bidResponse.mediaType;
                }
              },
              {
                key: TARGETING_KEYS.ADOMAIN,
                val: function (bidResponse) {
                  return bidResponse.meta.advertiserDomains[0];
                }
              },
              {
                key: TARGETING_KEYS.CRID,
                val: function (bidResponse) {
                  return bidResponse.creativeId;
                }
              },
              {
                key: TARGETING_KEYS.DSP,
                val: function (bidResponse) {
                  return bidResponse.meta.networkId;
                }
              },
              {
                key: TARGETING_KEYS.ACAT,
                val: function (bidResponse) {
                  return bidResponse.meta.primaryCatId;
                }
              }
            ]

          }
        };

      var expected = getDefaultExpected(bid);
      expected[TARGETING_KEYS.PRICE_BUCKET] = bid.pbHg;

      var response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    if (FEATURES.VIDEO) {
      it('Custom configuration for all bidders with video bid', function () {
        config.setConfig({
          cache: {
            url: 'ignored'
          }
        });
        const videoBid = utils.deepClone(bid);
        videoBid.mediaType = 'video';
        videoBid.videoCacheKey = 'abc123def';
        videoBid.cacheUrl = 'https://test.cache.url/endpoint';

        getGlobal().bidderSettings =
          {
            standard: {
              adserverTargeting: [
                {
                  key: TARGETING_KEYS.BIDDER,
                  val: function (bidResponse) {
                    return bidResponse.bidderCode;
                  }
                }, {
                  key: TARGETING_KEYS.AD_ID,
                  val: function (bidResponse) {
                    return bidResponse.adId;
                  }
                }, {
                  key: TARGETING_KEYS.PRICE_BUCKET,
                  val: function (bidResponse) {
                    return bidResponse.pbMg;
                  }
                }, {
                  key: TARGETING_KEYS.SIZE,
                  val: function (bidResponse) {
                    return bidResponse.size;
                  }
                },
                {
                  key: TARGETING_KEYS.SOURCE,
                  val: function (bidResponse) {
                    return bidResponse.source;
                  }
                },
                {
                  key: TARGETING_KEYS.FORMAT,
                  val: function (bidResponse) {
                    return bidResponse.mediaType;
                  }
                },
                {
                  key: TARGETING_KEYS.UUID,
                  val: function (bidResponse) {
                    return bidResponse.videoCacheKey;
                  }
                },
                {
                  key: TARGETING_KEYS.CACHE_ID,
                  val: function (bidResponse) {
                    return bidResponse.videoCacheKey;
                  }
                },
                {
                  key: TARGETING_KEYS.ADOMAIN,
                  val: function (bidResponse) {
                    return bidResponse.meta.advertiserDomains[0];
                  }
                },
                {
                  key: TARGETING_KEYS.CRID,
                  val: function (bidResponse) {
                    return bidResponse.creativeId;
                  }
                },
                {
                  key: TARGETING_KEYS.DSP,
                  val: function (bidResponse) {
                    return bidResponse.meta.networkId;
                  }
                },
                {
                  key: TARGETING_KEYS.ACAT,
                  val: function (bidResponse) {
                    return bidResponse.meta.primaryCatId;
                  }
                }
              ]

            }
          };

        const expected = getDefaultExpected(videoBid);

        const response = getKeyValueTargetingPairs(videoBid.bidderCode, videoBid);
        assert.deepEqual(response, expected);
      });
    }

    it('Custom configuration for one bidder', function () {
      getGlobal().bidderSettings =
        {
          appnexus: {
            adserverTargeting: [
              {
                key: TARGETING_KEYS.BIDDER,
                val: function (bidResponse) {
                  return bidResponse.bidderCode;
                }
              }, {
                key: TARGETING_KEYS.AD_ID,
                val: function (bidResponse) {
                  return bidResponse.adId;
                }
              }, {
                key: TARGETING_KEYS.PRICE_BUCKET,
                val: function (bidResponse) {
                  // change default here
                  return bidResponse.pbHg;
                }
              }, {
                key: TARGETING_KEYS.SIZE,
                val: function (bidResponse) {
                  return bidResponse.size;
                }
              }
            ]

          }
        };

      var expected = getDefaultExpected(bid);
      expected[TARGETING_KEYS.PRICE_BUCKET] = bid.pbHg;

      var response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    it('Custom configuration for one bidder - not matched', function () {
      getGlobal().bidderSettings =
        {
          nonExistentBidder: {
            adserverTargeting: [
              {
                key: TARGETING_KEYS.BIDDER,
                val: function (bidResponse) {
                  return bidResponse.bidderCode;
                }
              }, {
                key: TARGETING_KEYS.AD_ID,
                val: function (bidResponse) {
                  return bidResponse.adId;
                }
              }, {
                key: TARGETING_KEYS.PRICE_BUCKET,
                val: function (bidResponse) {
                  // change default here
                  return bidResponse.pbHg;
                }
              }, {
                key: TARGETING_KEYS.SIZE,
                val: function (bidResponse) {
                  return bidResponse.size;
                }
              }
            ]

          }
        };
      var expected = getDefaultExpected(bid);

      var response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    it('Should set targeting as expecting when pbs is enabled', function () {
      config.setConfig({
        s2sConfig: {
          accountId: '1',
          enabled: true,
          defaultVendor: 'appnexuspsp',
          bidders: ['appnexus'],
          timeout: 1000,
          adapter: 'prebidServer'
        }
      });

      getGlobal().bidderSettings = {};
      const expected = getDefaultExpected(bid);
      const response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    it('Custom bidCpmAdjustment for one bidder and inherit standard but doesn\'t use standard bidCpmAdjustment', function () {
      getGlobal().bidderSettings =
        {
          appnexus: {
            bidCpmAdjustment: function (bidCpm) {
              return bidCpm * 0.7;
            },
          },
          standard: {
            bidCpmAdjustment: function (bidCpm) {
              return 200;
            },
            adserverTargeting: [
              {
                key: TARGETING_KEYS.BIDDER,
                val: function (bidResponse) {
                  return bidResponse.bidderCode;
                }
              }, {
                key: TARGETING_KEYS.AD_ID,
                val: function (bidResponse) {
                  return bidResponse.adId;
                }
              }, {
                key: TARGETING_KEYS.PRICE_BUCKET,
                val: function (bidResponse) {
                  // change default here
                  return 10.00;
                }
              }
            ]

          }
        };
      var expected = getDefaultExpected(bid, [TARGETING_KEYS.BIDDER, TARGETING_KEYS.AD_ID]);
      expected[TARGETING_KEYS.PRICE_BUCKET] = 10.0;

      var response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    it('Standard bidCpmAdjustment changes the bid of any bidder', function () {
      const bid = Object.assign({},
        createBid(),
        fixtures.getBidResponses()[5]
      );

      assert.equal(bid.cpm, 0.5);

      getGlobal().bidderSettings =
        {
          standard: {
            bidCpmAdjustment: function (bidCpm) {
              return bidCpm * 0.5;
            }
          }
        };

      adjustBids(bid);
      assert.equal(bid.cpm, 0.25);
    });

    it('Custom bidCpmAdjustment AND custom configuration for one bidder and inherit standard settings', function () {
      getGlobal().bidderSettings =
        {
          appnexus: {
            bidCpmAdjustment: function (bidCpm) {
              return bidCpm * 0.7;
            },
            adserverTargeting: [
              {
                key: TARGETING_KEYS.BIDDER,
                val: function (bidResponse) {
                  return bidResponse.bidderCode;
                }
              }, {
                key: TARGETING_KEYS.AD_ID,
                val: function (bidResponse) {
                  return bidResponse.adId;
                }
              }, {
                key: TARGETING_KEYS.PRICE_BUCKET,
                val: function (bidResponse) {
                  // change default here
                  return 15.00;
                }
              }
            ]
          },
          standard: {
            adserverTargeting: [
              {
                key: TARGETING_KEYS.BIDDER,
                val: function (bidResponse) {
                  return bidResponse.bidderCode;
                }
              }, {
                key: TARGETING_KEYS.AD_ID,
                val: function (bidResponse) {
                  return bidResponse.adId;
                }
              }, {
                key: TARGETING_KEYS.PRICE_BUCKET,
                val: function (bidResponse) {
                  // change default here
                  return 10.00;
                },
              },
              {
                key: TARGETING_KEYS.SIZE,
                val: function (bidResponse) {
                  return bidResponse.size;
                }
              }
            ]

          }
        };
      var expected = getDefaultExpected(bid, [TARGETING_KEYS.BIDDER, TARGETING_KEYS.AD_ID, TARGETING_KEYS.SIZE]);
      expected[TARGETING_KEYS.PRICE_BUCKET] = 15.0;

      var response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    it('sendStandardTargeting=false, and inherit custom', function () {
      getGlobal().bidderSettings =
        {
          appnexus: {
            sendStandardTargeting: false,
            adserverTargeting: [
              {
                key: TARGETING_KEYS.BIDDER,
                val: function (bidResponse) {
                  return bidResponse.bidderCode;
                }
              }, {
                key: TARGETING_KEYS.AD_ID,
                val: function (bidResponse) {
                  return bidResponse.adId;
                }
              }, {
                key: TARGETING_KEYS.PRICE_BUCKET,
                val: function (bidResponse) {
                  return bidResponse.pbHg;
                }
              }
            ]
          }
        };
      var expected = getDefaultExpected(bid);
      expected[TARGETING_KEYS.PRICE_BUCKET] = 5.57;

      var response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
      assert.equal(bid.sendStandardTargeting, false);
    });

    it('suppressEmptyKeys=true', function() {
      getGlobal().bidderSettings =
        {
          standard: {
            suppressEmptyKeys: true,
            adserverTargeting: [
              {
                key: 'aKeyWithAValue',
                val: 42
              },
              {
                key: 'aKeyWithAnEmptyValue',
                val: ''
              }
            ]
          }
        };

      var expected = {
        'aKeyWithAValue': 42
      };

      var response = getKeyValueTargetingPairs(bid.bidderCode, bid);
      assert.deepEqual(response, expected);
    });

    describe('when a value function throws', () => {
      function throwingVal() {
        throw new Error('targeting value error');
      }

      it('does not set the key', function () {
        getGlobal().bidderSettings = {
          standard: {
            adserverTargeting: [
              { key: 'aKey', val: 'aValue' },
              { key: 'aThrowingKey', val: throwingVal }
            ]
          }
        };
        const response = getKeyValueTargetingPairs(bid.bidderCode, bid);
        assert.deepEqual(response, { aKey: 'aValue' });
      });

      it('keeps the standard value when a bidder override throws', function () {
        getGlobal().bidderSettings = {
          standard: {
            adserverTargeting: [{ key: 'aKey', val: 'aValue' }]
          },
          [bid.bidderCode]: {
            adserverTargeting: [{ key: 'aKey', val: throwingVal }]
          }
        };
        const response = getKeyValueTargetingPairs(bid.bidderCode, bid);
        assert.equal(response.aKey, 'aValue');
      });
    });
  });

  describe('adjustBids', function () {
    it('should adjust bids if greater than zero and pass copy of bid object', function () {
      const bid = Object.assign({},
        createBid(),
        fixtures.getBidResponses()[5]
      );

      assert.equal(bid.cpm, 0.5);

      getGlobal().bidderSettings =
        {
          brealtime: {
            bidCpmAdjustment: function (bidCpm, bidObj) {
              assert.deepEqual(bidObj, bid);
              if (bidObj.adUnitCode === 'negative') {
                return bidCpm * -0.5;
              }
              if (bidObj.adUnitCode === 'zero') {
                return 0;
              }
              return bidCpm * 0.5;
            },
          },
          standard: {
            adserverTargeting: [
            ]
          }
        };

      // negative
      bid.adUnitCode = 'negative';
      adjustBids(bid);
      assert.equal(bid.cpm, 0.5);

      // positive
      bid.adUnitCode = 'normal';
      adjustBids(bid);
      assert.equal(bid.cpm, 0.25);

      // zero
      bid.adUnitCode = 'zero';
      adjustBids(bid);
      assert.equal(bid.cpm, 0);

      // reset bidderSettings so we don't mess up further tests
      getGlobal().bidderSettings = {};
    });

    it('should rank bids answering a request with allowPriorityBids on meta.deal.priorityAdjustedCpm', function () {
      const bid = Object.assign({}, createBid(), fixtures.getBidResponses()[5], {
        meta: { deal: { type: 2, priorityAdjustedCpm: 4 } }
      });
      const index = (bidderRequest) => ({ getBidRequest: () => undefined, getBidderRequest: () => bidderRequest });

      adjustBids(bid, { index: index({ src: 's2s', bidderCode: bid.bidderCode, allowPriorityBids: true }) });
      assert.equal(bid.cpm, 0.5);
      assert.equal(bid.desirability, 4);

      adjustBids(bid, { index: index({ src: 's2s', bidderCode: bid.bidderCode, allowPriorityBids: false }) });
      assert.equal(bid.desirability, 0.5);
    });

    describe('sets .priority', () => {
      const index = (bidderRequest) => ({ getBidRequest: () => undefined, getBidderRequest: () => bidderRequest });
      const HIGH_PRIORITY = DEFAULT_PRIORITY + PRIORITY_INCREMENT;

      function mkBid(meta) {
        return Object.assign({}, createBid(), fixtures.getBidResponses()[5], { meta });
      }

      afterEach(() => {
        getGlobal().bidderSettings = {};
      });

      Object.entries({
        'there is no bidder request': undefined,
        'the bidder request does not set allowPriorityBids': { bidderCode: 'brealtime' },
        'the bidder request sets allowPriorityBids = false': { bidderCode: 'brealtime', allowPriorityBids: false },
      }).forEach(([t, bidderRequest]) => {
        describe(`when ${t}`, () => {
          Object.entries({
            'no meta': undefined,
            'no meta.deal.priority': { deal: {} },
            'meta.deal.priority': { deal: { priority: HIGH_PRIORITY } },
          }).forEach(([t, meta]) => {
            it(`to the default on bids with ${t}`, () => {
              const bid = mkBid(meta);
              adjustBids(bid, { index: index(bidderRequest) });
              expect(bid.priority).to.equal(DEFAULT_PRIORITY);
            });
          });
        });
      });

      describe('when the bidder request sets allowPriorityBids = true', () => {
        const bidderRequest = { src: 's2s', bidderCode: 'brealtime', allowPriorityBids: true };

        Object.entries({
          'no meta': undefined,
          'no meta.deal.priority': { deal: {} },
          'non-numeric meta.deal.priority': { deal: { priority: 'high' } },
        }).forEach(([t, meta]) => {
          it(`to the default on bids with ${t}`, () => {
            const bid = mkBid(meta);
            adjustBids(bid, { index: index(bidderRequest) });
            expect(bid.priority).to.equal(DEFAULT_PRIORITY);
          });
        });

        it('to meta.deal.priority', () => {
          const bid = mkBid({ deal: { priority: HIGH_PRIORITY } });
          adjustBids(bid, { index: index(bidderRequest) });
          expect(bid.priority).to.equal(HIGH_PRIORITY);
        });

        it('replacing any .priority the adapter set', () => {
          const bid = Object.assign(mkBid({ deal: { priority: HIGH_PRIORITY } }), { priority: 0 });
          adjustBids(bid, { index: index(bidderRequest) });
          expect(bid.priority).to.equal(HIGH_PRIORITY);
        });
      });

      it('to the default, replacing any .priority the adapter set, when priority bids are not allowed', () => {
        const bid = Object.assign(mkBid(), { priority: 0 });
        adjustBids(bid, { index: index({ bidderCode: 'brealtime' }) });
        expect(bid.priority).to.equal(DEFAULT_PRIORITY);
      });

      Object.entries({
        'discarded for being negative': (cpm) => cpm * -1,
        'zero': () => 0,
        'positive': (cpm) => cpm * 2,
      }).forEach(([t, bidCpmAdjustment]) => {
        it(`even when the cpm adjustment is ${t}`, () => {
          getGlobal().bidderSettings = { brealtime: { bidCpmAdjustment } };
          const bid = mkBid({ deal: { priority: HIGH_PRIORITY } });
          adjustBids(bid, { index: index({ bidderCode: 'brealtime', allowPriorityBids: true }) });
          expect(bid.priority).to.equal(HIGH_PRIORITY);
        });
      });

      it('even when bidDesirabilityAdjustment throws', () => {
        const logError = sinon.stub(utils, 'logError');
        try {
          getGlobal().bidderSettings = { brealtime: { bidDesirabilityAdjustment: () => { throw new Error(); } } };
          const bid = mkBid({ deal: { priority: HIGH_PRIORITY } });
          adjustBids(bid, { index: index({ bidderCode: 'brealtime', allowPriorityBids: true }) });
          expect(bid.priority).to.equal(HIGH_PRIORITY);
        } finally {
          logError.restore();
        }
      });
    });

    describe('house bids', () => {
      const index = (bidderRequest) => ({ getBidRequest: () => undefined, getBidderRequest: () => bidderRequest });
      function mkHouseBid(deal = {}) {
        return Object.assign({}, createBid(), fixtures.getBidResponses()[5], { cpm: 0, meta: { deal: { priority: 14, ...deal } } });
      }
      function allowHouseBids(bid) {
        getGlobal().bidderSettings = { [bid.bidderCode]: { allowHouseBids: true } };
      }

      afterEach(() => {
        getGlobal().bidderSettings = {};
      });

      it('are flagged when the adapter is allowed house and priority bids and the trusted priority is above the default', () => {
        const bid = mkHouseBid();
        allowHouseBids(bid);
        adjustBids(bid, { index: index({ bidderCode: bid.bidderCode, allowPriorityBids: true }) });
        expect(bid.houseBid).to.be.true;
        expect(bid.priority).to.equal(14);
      });

      it('are not flagged when the adapter is not allowed house bids', () => {
        const bid = mkHouseBid();
        adjustBids(bid, { index: index({ bidderCode: bid.bidderCode, allowPriorityBids: true }) });
        expect(bid.houseBid).to.be.false;
      });

      it('are not flagged when the bidder request does not allow priority bids', () => {
        const bid = mkHouseBid();
        allowHouseBids(bid);
        adjustBids(bid, { index: index({ bidderCode: bid.bidderCode }) });
        expect(bid.houseBid).to.be.false;
      });

      it('are not flagged for declaring the house deal type without a low priority', () => {
        const bid = mkHouseBid({ type: 4, priority: undefined });
        allowHouseBids(bid);
        adjustBids(bid, { index: index({ bidderCode: bid.bidderCode, allowPriorityBids: true }) });
        expect(bid.houseBid).to.be.false;
        expect(bid.priority).to.equal(DEFAULT_PRIORITY);
      });

      it('overwrite a houseBid flag set by the adapter', () => {
        const bid = Object.assign(mkHouseBid({ priority: DEFAULT_PRIORITY }), { houseBid: true });
        allowHouseBids(bid);
        adjustBids(bid, { index: index({ bidderCode: bid.bidderCode, allowPriorityBids: true }) });
        expect(bid.houseBid).to.be.false;
      });
    });
  });

  describe('createAuction', () => {
    let adUnits, stubMakeBidRequests, stubCallAdapters, bids;

    beforeEach(() => {
      bids = [];
      stubMakeBidRequests = sinon.stub(adapterManager, 'makeBidRequests').returns([{
        bidderCode: BIDDER_CODE,
        bids: [{
          bidder: BIDDER_CODE
        }]
      }]);
      stubCallAdapters = sinon.stub(adapterManager, 'callBids').callsFake((au, reqs, addBid, done) => {
        bids.forEach(bid => addBid(bid.adUnitCode, bid));
        reqs.forEach(r => done.apply(r));
      });
      adUnits = [{
        code: ADUNIT_CODE,
        adUnitId: ADUNIT_CODE,
        bids: [
          { bidder: BIDDER_CODE },
        ]
      }];
    });

    afterEach(() => {
      stubMakeBidRequests.restore();
      stubCallAdapters.restore();
      auctionManager.clearAllAuctions();
    });

    it('passes global and bidder ortb2 to the auction', () => {
      const ortb2Fragments = {
        global: {},
        bidder: {}
      };
      const auction = auctionManager.createAuction({ adUnits, ortb2Fragments });
      auction.callBids();
      const anyArgs = [...Array(7).keys()].map(() => sinon.match.any);
      sinon.assert.calledWith(stubMakeBidRequests, ...anyArgs.slice(0, 5).concat([sinon.match.same(ortb2Fragments)]));
      sinon.assert.calledWith(stubCallAdapters, ...anyArgs.slice(0, 7).concat([sinon.match.same(ortb2Fragments)]));
    });

    it('correctly adds nonbids when they are emitted', () => {
      const ortb2Fragments = {
        global: {},
        bidder: {}
      };
      const auction = auctionManager.createAuction({ adUnits, ortb2Fragments });
      expect(auction.getNonBids()[0]).to.equal(undefined);
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: auction.getAuctionId(),
        seatnonbid: ['test']
      });
      expect(auction.getNonBids()[0]).to.equal('test');
    });

    it('does not register a listener per auction', () => {
      const q = () => (events.get()[EVENTS.PBS_ANALYTICS]?.que ?? []).length;
      const before = q();
      auctionManager.createAuction({ adUnits });
      auctionManager.createAuction({ adUnits });
      expect(q()).to.equal(before);
    });

    it('adds nonbids emitted after the auction cache is cleared mid-flight', () => {
      const auction = auctionManager.createAuction({ adUnits });
      auctionManager.clearAllAuctions();
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: auction.getAuctionId(),
        seatnonbid: ['test']
      });
      expect(auction.getNonBids()).to.eql(['test']);
    });

    it('adds nonbids emitted after the auction ends while it is still retained', async () => {
      const auction = auctionManager.createAuction({ adUnits });
      auction.callBids();
      await auction.end;
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: auction.getAuctionId(),
        seatnonbid: ['late']
      });
      expect(auction.getNonBids()).to.eql(['late']);
    });

    it('ignores PBS_ANALYTICS events naming an unknown auction, without throwing', () => {
      const auction = auctionManager.createAuction({ adUnits });
      expect(() => {
        events.emit(EVENTS.PBS_ANALYTICS, {
          auctionId: 'no-such-auction',
          seatnonbid: ['test']
        });
      }).to.not.throw();
      expect(auction.getNonBids()).to.eql([]);
    });

    it('does not add nonbids when seatnonbid is null or absent', () => {
      const auction = auctionManager.createAuction({ adUnits });
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: auction.getAuctionId()
      });
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: auction.getAuctionId(),
        seatnonbid: null
      });
      expect(auction.getNonBids()).to.eql([]);
    });

    it('routes nonbids to the auction they belong to when multiple auctions are live', () => {
      const auction1 = auctionManager.createAuction({ adUnits });
      const auction2 = auctionManager.createAuction({ adUnits });
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: auction2.getAuctionId(),
        seatnonbid: ['nonbid2']
      });
      expect(auction1.getNonBids()).to.eql([]);
      expect(auction2.getNonBids()).to.eql(['nonbid2']);
    });

    it('routes nonbids to every live auction sharing the same auctionId', () => {
      const auction1 = auctionManager.createAuction({ adUnits, auctionId: 'shared-auction-id' });
      const auction2 = auctionManager.createAuction({ adUnits, auctionId: 'shared-auction-id' });
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: 'shared-auction-id',
        seatnonbid: ['nonbid']
      });
      expect(auction1.getNonBids()).to.eql(['nonbid']);
      expect(auction2.getNonBids()).to.eql(['nonbid']);
    });

    it('routes nonbids to every ended-but-retained auction sharing an auctionId', async () => {
      const auction1 = auctionManager.createAuction({ adUnits, auctionId: 'shared-auction-id' });
      const auction2 = auctionManager.createAuction({ adUnits, auctionId: 'shared-auction-id' });
      auction1.callBids();
      auction2.callBids();
      await auction1.end;
      await auction2.end;
      events.emit(EVENTS.PBS_ANALYTICS, {
        auctionId: 'shared-auction-id',
        seatnonbid: ['late']
      });
      expect(auction1.getNonBids()).to.eql(['late']);
      expect(auction2.getNonBids()).to.eql(['late']);
    });

    describe('when auctions share an auctionId', () => {
      let auction1, auction2, bid, sandbox;

      beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(adapterManager, 'callBidWonBidder');
        sandbox.stub(adapterManager, 'triggerBilling');
        sandbox.stub(adapterManager, 'callSetTargetingBidder');
        ['first', 'second'].forEach((name, i) => {
          stubMakeBidRequests.onCall(i).returns([{
            bidderCode: BIDDER_CODE,
            auctionId: 'shared-auction-id',
            bids: [{ bidder: BIDDER_CODE, bidId: `${name}-bid-request`, adUnitCode: ADUNIT_CODE }]
          }]);
        });
        auction1 = auctionManager.createAuction({ adUnits, auctionId: 'shared-auction-id' });
        auction2 = auctionManager.createAuction({ adUnits: deepClone(adUnits), auctionId: 'shared-auction-id' });
        auction1.callBids();
        auction2.callBids();
        bid = {
          bidder: BIDDER_CODE,
          adUnitCode: ADUNIT_CODE,
          adId: 'second-auction-ad',
          auctionId: 'shared-auction-id',
          requestId: 'second-bid-request'
        };
        auction2.addBidReceived(bid);
      });

      afterEach(() => {
        sandbox.restore();
      });

      it('records a won bid on the auction that requested it', () => {
        auctionManager.addWinningBid(bid);
        expect(auction1.getWinningBids()).to.eql([]);
        expect(auction2.getWinningBids()).to.eql([bid]);
      });

      it('passes the bid\'s own auction ad units to the bidder', () => {
        auctionManager.addWinningBid(bid);
        sinon.assert.calledWith(adapterManager.callBidWonBidder, BIDDER_CODE, bid, sinon.match.same(auction2.getAdUnits()));
      });

      it('looks up the request through originalRequestId when it is set', () => {
        bid.originalRequestId = bid.requestId;
        bid.requestId = 'multibid-request';
        auctionManager.addWinningBid(bid);
        expect(auction2.getWinningBids()).to.eql([bid]);
      });

      it('falls back to the first matching auction when no request matches', () => {
        bid.requestId = 'unknown-request';
        auctionManager.addWinningBid(bid);
        expect(auction1.getWinningBids()).to.eql([bid]);
        expect(auction2.getWinningBids()).to.eql([]);
      });

      it('sets targeting on the auction that requested the bid', () => {
        const setBidTargeting1 = sandbox.spy(auction1, 'setBidTargeting');
        const setBidTargeting2 = sandbox.spy(auction2, 'setBidTargeting');
        auctionManager.setStatusForBids(bid.adId, BID_STATUS.BID_TARGETING_SET);
        sinon.assert.notCalled(setBidTargeting1);
        sinon.assert.calledOnceWithExactly(setBidTargeting2, bid);
      });

      it('resolves the auction for index lookups by request', () => {
        indexAuctions.push(auction1, auction2);
        expect(auctionManager.index.getAuction(bid)).to.equal(auction2);
        expect(auctionManager.index.getAuction({ auctionId: 'shared-auction-id' })).to.equal(auction1);
      });
    });

    it('resolves .requestsDone', async () => {
      const auction = auctionManager.createAuction({ adUnits });
      stubCallAdapters.resetHistory();
      auction.callBids();
      await auction.requestsDone;
    });

    [true, false].forEach(noAdUnits => {
      it(`resolves .requestsDone and .end when ${noAdUnits ? 'there are no ad units' : 'no valid bidder requests remain'}`, async () => {
        stubMakeBidRequests.returns([]);
        const callback = sinon.spy();
        const units = noAdUnits ? [] : adUnits;
        const auction = auctionManager.createAuction({
          adUnits: units,
          adUnitCodes: units.map(unit => unit.code),
          callback
        });
        const requestsDone = sinon.spy();
        auction.requestsDone.then(requestsDone);
        auction.callBids();

        await auction.end;

        sinon.assert.calledOnce(requestsDone);
        sinon.assert.notCalled(stubCallAdapters);
        sinon.assert.calledOnceWithExactly(callback, {}, false, auction.getAuctionId());
        expect(auction.getAuctionStatus()).to.equal(AUCTION_COMPLETED);
        expect(auction.getProperties().timedOutRequests).to.eql([]);
      });
    });

    describe('setConfig(minBidCacheTTL)', () => {
      it('should update getMinBidCacheTTL', () => {
        expect(getMinBidCacheTTL()).to.eql(null);
        config.setConfig({ minBidCacheTTL: 123 });
        expect(getMinBidCacheTTL()).to.eql(123);
      });

      it('should run listeners registered with onMinBidCacheTTLChange', () => {
        config.setConfig({ minBidCacheTTL: 1 });
        let newTTL = null;
        onMinBidCacheTTLChange((ttl) => { newTTL = ttl; });
        config.setConfig({ minBidCacheTTL: 2 });
        expect(newTTL).to.eql(2);
      });
    });

    describe('setConfig(minTargetedBidCacheTTL)', () => {
      it('should update getMinTargetedBidCacheTTL', () => {
        expect(getMinTargetedBidCacheTTL()).to.eql(null);
        config.setConfig({ minTargetedBidCacheTTL: 3600 });
        expect(getMinTargetedBidCacheTTL()).to.eql(3600);
      });

      it('getEffectiveMinBidCacheTTL uses minTargetedBidCacheTTL for bids with targeting set', () => {
        config.setConfig({ minBidCacheTTL: 30, minTargetedBidCacheTTL: 3600 });
        const bidWithTargeting = { status: BID_STATUS.BID_TARGETING_SET };
        const bidWithoutTargeting = { status: 'other' };
        expect(getEffectiveMinBidCacheTTL(bidWithTargeting)).to.eql(3600);
        expect(getEffectiveMinBidCacheTTL(bidWithoutTargeting)).to.eql(30);
      });

      it('getEffectiveMinBidCacheTTL uses minBidCacheTTL when minTargetedBidCacheTTL not set', () => {
        config.resetConfig();
        config.setConfig({ minBidCacheTTL: 30 });
        const bidWithTargeting = { status: BID_STATUS.BID_TARGETING_SET };
        expect(getEffectiveMinBidCacheTTL(bidWithTargeting)).to.eql(30);
      });
    });

    describe('minBidCacheTTL', () => {
      let clock, auction;
      beforeEach(() => {
        clock = sinon.useFakeTimers();
        auction = auctionManager.createAuction({ adUnits });
        indexAuctions.push(auction);
      });
      afterEach(() => {
        clock.restore();
        config.resetConfig();
      });

      describe('individual bids', () => {
        beforeEach(() => {
          bids = [
            {
              adUnitCode: ADUNIT_CODE,
              adUnitId: ADUNIT_CODE,
              ttl: 10
            }, {
              adUnitCode: ADUNIT_CODE,
              adUnitId: ADUNIT_CODE,
              ttl: 100
            }
          ];
        });
        it('are dropped when stale (if minBidCacheTTL is set)', async () => {
          config.setConfig({
            minBidCacheTTL: 30
          });
          auction.callBids();
          await auction.end;
          await clock.tick(20 * 1000);
          expect(auctionManager.getBidsReceived().length).to.equal(2);
          await clock.tick(50 * 1000);
          expect(auctionManager.getBidsReceived().length).to.equal(1);
        });

        it('pick up updates to minBidCacheTTL that happen during bid lifetime', async () => {
          auction.callBids();
          await auction.end;
          clock.tick(10 * 1000);
          config.setConfig({
            minBidCacheTTL: 20
          });
          await clock.tick(0);
          await clock.tick(20 * 1000);
          expect(auctionManager.getBidsReceived().length).to.equal(1);
        });

        it('pick up updates to minBidCacheTTL on every live auction', async () => {
          const auction2 = auctionManager.createAuction({ adUnits });
          indexAuctions.push(auction2);
          auction.callBids();
          auction2.callBids();
          await auction.end;
          await auction2.end;
          clock.tick(10 * 1000);
          expect(auctionManager.getBidsReceived().length).to.equal(4);
          config.setConfig({
            minBidCacheTTL: 20
          });
          await clock.tick(0);
          await clock.tick(20 * 1000);
          // each auction had one ttl=10 bid (now stale) and one ttl=100 bid
          expect(auctionManager.getBidsReceived().length).to.equal(2);
        });

        it('exposes refreshBidTTLs on the auction, and repeated calls retain the same bids as one', async () => {
          config.setConfig({
            minBidCacheTTL: 30
          });
          auction.callBids();
          await auction.end;
          expect(auction.refreshBidTTLs).to.be.a('function');
          auction.refreshBidTTLs();
          expect(auctionManager.getBidsReceived().length).to.equal(2);
          auction.refreshBidTTLs();
          expect(auctionManager.getBidsReceived().length).to.equal(2);
        });

        it('do not expire targeted bids when minTargetedBidCacheTTL is set', async () => {
          config.setConfig({
            minBidCacheTTL: 30,
            minTargetedBidCacheTTL: 3600
          });
          bids = [
            {
              adUnitCode: ADUNIT_CODE,
              adUnitId: ADUNIT_CODE,
              ttl: 10,
              adId: utils.getUniqueIdentifierStr(),
              auctionId: auction.getAuctionId()
            }, {
              adUnitCode: ADUNIT_CODE,
              adUnitId: ADUNIT_CODE,
              ttl: 100,
              adId: utils.getUniqueIdentifierStr(),
              auctionId: auction.getAuctionId()
            }
          ];
          auction.callBids();
          await auction.end;
          const shortTtlBid = auctionManager.getBidsReceived().find(b => b.ttl === 10);
          auctionManager.setStatusForBids(shortTtlBid.adId, BID_STATUS.BID_TARGETING_SET);
          await clock.tick(105 * 1000);
          await clock.tick(0);
          const bidsReceived = auctionManager.getBidsReceived();
          expect(bidsReceived.length).to.equal(1);
          expect(bidsReceived[0].adId).to.equal(shortTtlBid.adId);
        });
      });

      describe('stale auctions', () => {
        it('are dropped after their last bid becomes stale (if minBidCacheTTL is set)', async () => {
          config.setConfig({
            minBidCacheTTL: 90
          });
          bids = [
            {
              adUnitCode: ADUNIT_CODE,
              adUnitId: ADUNIT_CODE,
              ttl: 10
            }, {
              adUnitCode: ADUNIT_CODE,
              adUnitId: ADUNIT_CODE,
              ttl: 100
            }
          ];
          auction.callBids();
          await auction.end;
          clock.tick(50 * 1000);
          expect(auctionManager.getBidsReceived().length).to.equal(2);
          clock.tick(56 * 1000);
          expect(auctionManager.getBidsReceived()).to.eql([]);
        });

        it('are dropped after `minBidCacheTTL` seconds if they had no bid', async () => {
          auction.callBids();
          config.setConfig({
            minBidCacheTTL: 2
          });
          await auction.end;
          await clock.tick(0);
          expect(auctionManager.getNoBids().length).to.eql(1);
          clock.tick(10 * 10000);
          expect(auctionManager.getNoBids().length).to.eql(0);
        });

        it('are not dropped after `minBidCacheTTL` seconds if the page was hidden', () => {
          auction.callBids();
          config.setConfig({
            minBidCacheTTL: 10
          });
          return auction.end.then(() => {
            expect(auctionManager.getNoBids().length).to.eql(1);
            setDocumentHidden(true);
            clock.tick(10 * 10000);
            setDocumentHidden(false);
            expect(auctionManager.getNoBids().length).to.eql(1);
          });
        });

        it('sets timeToRespond on noBid entries', async () => {
          auction.callBids();
          await auction.end;
          const noBids = auction.getNoBids();
          expect(noBids.length).to.equal(1);

          const noBid = noBids[0];
          expect(noBid).to.have.property('timeToRespond');
          expect(noBid.timeToRespond).to.be.a('number');
        });

        Object.entries({
          'bids': {
            bd: [{
              adUnitCode: ADUNIT_CODE,
              adUnitId: ADUNIT_CODE,
              ttl: 10
            }],
            entries: () => auctionManager.getBidsReceived()
          },
          'no bids': {
            bd: [],
            entries: () => auctionManager.getNoBids()
          }
        }).forEach(([t, { bd, entries }]) => {
          it(`with ${t} are never dropped if minBidCacheTTL is not set`, () => {
            bids = bd;
            auction.callBids();
            return auction.end.then(() => {
              clock.tick(100 * 1000);
              expect(entries().length > 0).to.be.true;
            });
          });
        });
      });
    });
  });

  describe('addBidResponse #1', function () {
    let createAuctionStub;
    let adUnits;
    let adUnitCodes;
    let spec;
    let auction;
    let ajaxStub;
    let bids;
    let bidderRequests;
    let makeRequestsStub;

    before(function () {
      makeRequestsStub = sinon.stub(adapterManager, 'makeBidRequests');
    });

    after(function () {
      adapterManager.makeBidRequests.restore();
    });

    describe('when auction timeout is 3000', function () {
      beforeEach(function () {
        ajaxStub = sinon.stub(ajaxLib, 'qualifiedAjaxBuilder').callsFake(mockAjaxBuilder);
        adUnits = [{
          mediaTypes: {
            banner: {
              sizes: []
            }
          },
          code: ADUNIT_CODE,
          adUnitId: ADUNIT_CODE,
          bids: [
            { bidder: BIDDER_CODE, params: { placementId: 'id' } },
          ]
        }];
        adUnitCodes = [ADUNIT_CODE];
        auction = auctionModule.newAuction({ adUnits, adUnitCodes, callback: function() {}, cbTimeout: 3000 });
        bids = [mockBid()];
        bidderRequests = bids.map(b => mockBidRequest(b, { auctionId: auction.getAuctionId() }));
        makeRequestsStub.returns(bidderRequests);
        indexAuctions = [auction];
        createAuctionStub = sinon.stub(auctionModule, 'newAuction');
        createAuctionStub.returns(auction);

        spec = mockBidder(BIDDER_CODE, bids);
        registerBidder(spec);
      });

      afterEach(function () {
        ajaxStub.restore();
        auctionModule.newAuction.restore();
      });

      function checkPbDg(cpm, expected, msg) {
        return function() {
          bids[0].cpm = cpm;
          auction.callBids();

          const registeredBid = auction.getBidsReceived().pop();
          assert.equal(registeredBid.pbDg, expected, msg);
        };
      };

      it('should return proper price bucket increments for dense mode when cpm is in range 0-3',
        checkPbDg('1.99', '1.99', '0 - 3 hits at to 1 cent increment'));

      it('should return proper price bucket increments for dense mode when cpm is in range 3-8',
        checkPbDg('4.39', '4.35', '3 - 8 hits at 5 cent increment'));

      it('should return proper price bucket increments for dense mode when cpm is in range 8-20',
        checkPbDg('19.99', '19.50', '8 - 20 hits at 50 cent increment'));

      it('should return proper price bucket increments for dense mode when cpm is 20+',
        checkPbDg('73.07', '20.00', '20+ caps at 20.00'));

      it('should place dealIds in adserver targeting', function () {
        bids[0].dealId = 'test deal';
        auction.callBids();

        const registeredBid = auction.getBidsReceived().pop();
        assert.equal(registeredBid.adserverTargeting[TARGETING_KEYS.DEAL], 'test deal', 'dealId placed in adserverTargeting');
      });

      it('should pass through default adserverTargeting sent from adapter', function () {
        bids[0].adserverTargeting = {};
        bids[0].adserverTargeting.extra = 'stuff';
        auction.callBids();

        const registeredBid = auction.getBidsReceived().pop();
        assert.equal(registeredBid.adserverTargeting[TARGETING_KEYS.BIDDER], BIDDER_CODE);
        assert.equal(registeredBid.adserverTargeting.extra, 'stuff');
      });

      if (FEATURES.VIDEO) {
        describe('BID_ACCEPTED', () => {
          let updateVastHook, sandbox;
          before(() => {
            sandbox = sinon.createSandbox();
            sandbox.stub(events, 'emit');
            updateVastHook = sinon.stub();
            updateVast.before(updateVastHook);
            config.setConfig({
              cache: {
                useLocal: true,
              }
            });
          });
          after(() => {
            updateVast.getHooks({ hook: updateVastHook }).remove();
            sandbox.restore();
          });
          it('should be fired before video caching', () => {
            bids = [Object.assign(bids[0], {
              mediaType: 'video',
              vastXml: 'mock-vast'
            })];
            spec.interpretResponse.returns(bids);
            const pm = new Promise((resolve, reject) => {
              updateVastHook.callsFake((next, bid) => {
                try {
                  sinon.assert.calledWith(events.emit, EVENTS.BID_ACCEPTED, bid);
                  resolve();
                } catch (e) {
                  reject(e);
                }
              });
            });
            auction.callBids();
            return pm;
          });
        });
      }

      it('should add the bidResponse to the collection before calling BID_RESPONSE', function () {
        let hasBid = false;
        const eventHandler = function(bid) {
          const storedBid = auction.getBidsReceived().pop();
          hasBid = storedBid === bid;
        };
        events.on(EVENTS.BID_RESPONSE, eventHandler);
        auction.callBids();
        events.off(EVENTS.BID_RESPONSE, eventHandler);
        assert.ok(hasBid, 'Bid not available');
      });

      describe('install publisher-defined renderers', () => {
        Object.entries({
          'on adUnit': () => adUnits[0],
          'on bid': () => bidderRequests[0].bids[0],
          'on mediatype': () => bidderRequests[0].bids[0].mediaTypes.banner,
        }).forEach(([t, getObj]) => {
          let renderer;
          beforeEach(() => {
            renderer = {
              url: 'renderer.js',
              render: (bid) => bid
            };
          });

          function getBid() {
            const bid = Object.assign({},
              bids[0],
              {
                bidderCode: BIDDER_CODE,
                mediaType: 'banner',
              }
            );
            Object.assign(getObj(), { renderer });
            spec.interpretResponse.returns(bid);
            auction.callBids();
            return auction.getBidsReceived().pop();
          }

          it(t, () => {
            expect(getBid().renderer.url).to.eql('renderer.js');
          });

          it(`preserves requiresVastUrl ${t}`, () => {
            renderer.requiresVastUrl = true;
            expect(getBid().renderer.requiresVastUrl).to.be.true;
          });

          it('allows renderers without URL', () => {
            delete renderer.url;
            expect(getBid().renderer.renderNow).to.be.true;
          });

          it(`renders through the publisher's render function ${t}`, () => {
            delete renderer.url;
            renderer.render = sinon.stub();
            const bid = getBid();
            bid.renderer.render(bid);
            sinon.assert.calledWith(renderer.render, bid);
          });
        });

        // Regression: a bid can be accepted when its ad unit is no longer
        // resolvable (e.g. the originating auction has expired out of the
        // auctionManager TTL collection, or the bid carries an adUnitId that
        // matches no held ad unit). getPreparedBidForAuction must not throw
        // while reading the publisher-defined renderer off the (missing) ad unit.
        it('does not throw when the bid has no matching ad unit', () => {
          const index = {
            getAdUnit: () => undefined,
            getBidRequest: () => undefined,
            getMediaTypes: () => undefined,
          };
          const bid = {
            cpm: 1.0,
            bidderCode: BIDDER_CODE,
            mediaType: 'banner',
          };
          let prepared;
          expect(() => {
            prepared = auctionModule.getPreparedBidForAuction(bid, { index });
          }).to.not.throw();
          expect(prepared.renderer).to.not.exist;
        });

        describe('bid-level configuration', () => {
          function makeBidRequest(adUnitProps, bidProps) {
            const adUnit = {
              code: 'precedence',
              mediaTypes: { banner: { sizes: [[300, 250]] } },
              bids: [{ bidder: BIDDER_CODE, params: {}, ...bidProps }],
              ...adUnitProps,
            };
            const auctionStart = Date.now();
            const [bidderRequest] = adapterManager.makeBidRequests.wrappedMethod([adUnit], auctionStart, 'precedence-auction', 1000);
            expect(bidderRequest.auctionStart).to.equal(auctionStart);
            expect(bidderRequest.auctionId).to.equal('precedence-auction');
            return { bidderRequest, adUnit };
          }

          function prepareResponse({ adUnit, bidderRequest }) {
            const index = {
              getAdUnit: () => adUnit,
              getBidRequest: () => bidderRequest.bids[0],
              getMediaTypes: () => bidderRequest.bids[0].mediaTypes,
            };
            return auctionModule.getPreparedBidForAuction({ cpm: 1, bidderCode: BIDDER_CODE, mediaType: 'banner' }, { index });
          }

          ['renderer', 'safeRenderer'].forEach(prop => {
            describe(`for ${prop}`, () => {
              Object.entries({
                'defined only on adUnit': {
                  adUnitProps: {
                    [prop]: {
                      url: 'target.js',
                      render() {}
                    }
                  }
                },
                'defined on adUnit bid': {
                  adUnitProps: {
                    [prop]: {
                      url: 'noise.js',
                      render() {}
                    }
                  },
                  bidProps: {
                    [prop]: {
                      url: 'target.js',
                      render() {}
                    }
                  }
                }
              }).forEach(([desc, { adUnitProps, bidProps }]) => {
                describe(desc, () => {
                  let adUnit, bidderRequest, bidResponse;
                  beforeEach(() => {
                    ({ adUnit, bidderRequest } = makeBidRequest(adUnitProps, bidProps));
                    bidResponse = prepareResponse({ adUnit, bidderRequest });
                  });
                  it('should be set on the request', () => {
                    expect(bidderRequest.bids[0][prop].url).to.eql('target.js');
                  });
                  it('should be set on the response', () => {
                    expect(bidResponse[prop].url).to.eql('target.js');
                  });
                });
              });
            });
          });

          describe('allowTopWindowRenderers', () => {
            afterEach(() => {
              config.resetConfig();
            });

            function prepareOutsideBidderContext() {
              const { adUnit, bidderRequest } = makeBidRequest();
              const index = {
                getAdUnit: () => adUnit,
                getBidRequest: () => bidderRequest.bids[0],
                getMediaTypes: () => bidderRequest.bids[0].mediaTypes,
              };
              const bidderRenderer = Renderer.install({ renderNow: true });
              const bidResponse = config.runWithBidder(null, () => auctionModule.getPreparedBidForAuction({
                cpm: 1, bidderCode: BIDDER_CODE, mediaType: 'banner', renderer: bidderRenderer
              }, { index }));
              return { support: bidderRequest.bids[0].rendererSupport.banner, bidResponse, bidderRenderer };
            }

            it('keeps bidder renderers when allowed only by bidder config', () => {
              config.setConfig({ allowTopWindowRenderers: false });
              config.setBidderConfig({ bidders: [BIDDER_CODE], config: { allowTopWindowRenderers: true } });
              const { support, bidResponse, bidderRenderer } = prepareOutsideBidderContext();
              expect(support.renderer).to.be.true;
              expect(bidResponse.renderer).to.equal(bidderRenderer);
            });

            it('drops bidder renderers when disallowed only by bidder config', () => {
              config.setBidderConfig({ bidders: [BIDDER_CODE], config: { allowTopWindowRenderers: false } });
              const { support, bidResponse } = prepareOutsideBidderContext();
              expect(support.renderer).to.be.false;
              expect(bidResponse.renderer).to.be.null;
            });
          });
        });
      });

      it('installs publisher-defined backup renderers on bids', function () {
        const renderer = {
          url: 'renderer.js',
          backupOnly: true,
          render: (bid) => bid
        };
        Object.assign(adUnits[0], { renderer });
        delete bidderRequests[0].bids[0].mediaTypes.video.renderer;

        const bids1 = Object.assign({},
          bids[0],
          {
            bidderCode: BIDDER_CODE,
            mediaType: 'video',
          }
        );
        spec.interpretResponse.returns(bids1);
        auction.callBids();
        const addedBid = auction.getBidsReceived().pop();
        assert.equal(addedBid.renderer.url, 'renderer.js');
      });

      it('installs publisher-defined renderers for a media type', function () {
        const renderer = {
          url: 'videoRenderer.js',
          render: (bid) => bid
        };
        const myBid = mockBid();
        const bidRequest = mockBidRequest(myBid);

        bidRequest.bids[0] = {
          ...bidRequest.bids[0],
          mediaTypes: {
            banner: {
              sizes: [[300, 250], [300, 600]]
            },
            video: {
              context: 'outstream',
              renderer
            }
          }
        };
        makeRequestsStub.returns([bidRequest]);

        myBid.mediaType = 'video';
        spec.interpretResponse.returns(myBid);
        auction.callBids();

        const addedBid = auction.getBidsReceived().pop();
        assert.equal(addedBid.renderer.url, renderer.url);
      });

      it('installs bidder-defined renderer when onlyBackup is true in mediaTypes.video options ', function () {
        const renderer = {
          url: 'videoRenderer.js',
          backupOnly: true,
          requiresVastUrl: true,
          render: (bid) => bid
        };
        const myBid = mockBid();
        const bidRequest = mockBidRequest(myBid);

        bidRequest.bids[0] = {
          ...bidRequest.bids[0],
          mediaTypes: {
            video: {
              context: 'outstream',
              renderer
            }
          }
        };
        makeRequestsStub.returns([bidRequest]);

        myBid.mediaType = 'video';
        myBid.renderer = {
          url: 'renderer.js',
          requiresVastUrl: false,
          render: sinon.spy()
        };
        spec.interpretResponse.returns(myBid);
        auction.callBids();

        const addedBid = auction.getBidsReceived().pop();
        assert.strictEqual(addedBid.renderer.url, myBid.renderer.url);
        assert.strictEqual(addedBid.renderer.requiresVastUrl, false);
      });

      describe('bid for a regular unit and a video unit', () => {
        beforeEach(() => {
          const renderer = {
            url: 'renderer.js',
            render: (bid) => bid
          };
          Object.assign(adUnits[0], { renderer });
          // make sure that if the renderer is only on the second ad unit, prebid
          // still correctly uses it
          const bid = mockBid();
          const bidRequests = [mockBidRequest(bid, { auctionId: auction.getAuctionId() })];

          bidRequests[0].bids[1] = {
            ...bidRequests[0].bids[0],
            bidId: utils.getUniqueIdentifierStr(),
            mediaTypes: { video: { context: 'outstream' } }
          };
          bid.requestId = bidRequests[0].bids[1].bidId;
          Object.assign(bidRequests[0].bids[0], {
            adUnitCode: ADUNIT_CODE1,
            adUnitId: ADUNIT_CODE1,
            mediaTypes: { banner: { sizes: [[300, 250]] } }
          });

          makeRequestsStub.returns(bidRequests);

          // this should correspond with the second bid in the bidReq because of the ad unit code
          bid.mediaType = 'video';
          spec.interpretResponse.returns(bid);
        });

        it('should use renderers on bid response', () => {
          auction.callBids();

          const addedBid = auction.getBidsReceived().find(bid => bid.adUnitCode === ADUNIT_CODE);
          const matchedRequest = auctionManager.index.getBidRequest(addedBid);
          expect(matchedRequest).to.equal(auction.getBidRequests()[0].bids[1]);
          assert.equal(addedBid.renderer.url, 'renderer.js');
        });

        it('should resolve .end', () => {
          auction.callBids();
          return auction.end.then(() => {
            expect(auction.getBidsReceived().length).to.eql(1);
          });
        });
      });

      it('sets bidResponse.ttlBuffer from adUnit.ttlBuffer', () => {
        adUnits[0].ttlBuffer = 0;
        auction.callBids();
        expect(auction.getBidsReceived()[0].ttlBuffer).to.eql(0);
      });

      it('sets bidResponse.element from adUnit.element', () => {
        adUnits[0].element = 'test';
        auction.callBids();
        expect(auction.getBidsReceived()[0].element).to.equal('test');
      });

      [
        {
          request: 1,
          response: true
        },
        {
          request: 0,
          response: false
        },
        {
          request: 2,
          response: false
        },
        {
          request: undefined,
          response: false
        }
      ].forEach(({ request, response }) => {
        it(`sets bidResponse.instl to ${response} if adUnit.ortb2Imp.instl is ${request}`, () => {
          adUnits[0].ortb2Imp = { instl: request };
          auction.callBids();
          expect(auction.getBidsReceived()[0].instl).to.equal(response);
        });
      });
    });

    describe('when auction timeout is 20', function () {
      let eventsEmitSpy, auctionDone, bidsBackCallback;

      function respondToRequest(discriminator) {
        const request = typeof discriminator === 'function' ? server.requests.find(discriminator) : server.requests[discriminator];
        request.respond(200, {}, 'response body');
      }

      function runAuction() {
        const bidRequests = bids.map(bid => mockBidRequest(bid, { auctionId: auction.getAuctionId() }));
        makeRequestsStub.returns(bidRequests);
        return new Promise((resolve) => {
          auctionDone = resolve;
          auction.callBids();
        });
      }

      beforeEach(function () {
        adUnits = [{
          code: ADUNIT_CODE,
          transactionId: ADUNIT_CODE,
          adUnitId: ADUNIT_CODE,
          bids: [
            { bidder: BIDDER_CODE, params: { placementId: 'id' } },
            { bidder: BIDDER_CODE1, params: { placementId: 'id' } },
          ]
        }];
        adUnitCodes = [ADUNIT_CODE];

        eventsEmitSpy = sinon.spy(events, 'emit');
        bids = [mockBid(), mockBid({ bidderCode: BIDDER_CODE1 })];
        const spec1 = mockBidder(BIDDER_CODE, [bids[0]]);
        registerBidder(spec1);
        const spec2 = mockBidder(BIDDER_CODE1, [bids[1]]);
        registerBidder(spec2);
        bidsBackCallback = sinon.stub().callsFake(() => { auctionDone(); });
        auction = auctionModule.newAuction({ adUnits, adUnitCodes, callback: bidsBackCallback, cbTimeout: 20 });
        indexAuctions = [auction];
      });

      afterEach(function () {
        events.emit.restore();
      });

      it('resolves .end on timeout', () => {
        let endResolved = false;
        auction.end.then(() => {
          endResolved = true;
        });
        const pm = runAuction().then(() => {
          expect(endResolved).to.be.true;
        });
        respondToRequest(0);
        return pm;
      });

      describe('AUCTION_TIMEOUT event', () => {
        let handler;
        beforeEach(() => {
          handler = sinon.stub();
          events.on(EVENTS.AUCTION_TIMEOUT, handler);
        });
        afterEach(() => {
          events.off(EVENTS.AUCTION_TIMEOUT, handler);
        });

        Object.entries({
          'is fired on timeout': [true, [0]],
          'is NOT fired otherwise': [false, [0, 1]],
        }).forEach(([t, [shouldFire, respond]]) => {
          it(t, () => {
            const pm = runAuction().then(() => {
              if (shouldFire) {
                sinon.assert.calledWith(handler, sinon.match({ auctionId: auction.getAuctionId() }));
              } else {
                sinon.assert.notCalled(handler);
              }
            });
            respond.forEach(respondToRequest);
            return pm;
          });
        });

        [
          { desc: 'all unresponsive requests', respond: [], missing: [0, 1] },
          { desc: 'only unresponsive requests', respond: [0], missing: [1] }
        ].forEach(({ desc, respond, missing }) => {
          it(`includes ${desc} when the timeout event is dispatched`, () => {
            let timedOutAtDispatch;
            handler.callsFake(({ timedOutRequests }) => {
              timedOutAtDispatch = timedOutRequests.map(request => request.bidId);
            });
            const completed = runAuction().then(() => {
              sinon.assert.calledOnce(handler);
              const expected = missing.map(index => bids[index].requestId);
              expect(timedOutAtDispatch).to.eql(expected);
              const bidTimeout = eventsEmitSpy.withArgs(EVENTS.BID_TIMEOUT).firstCall.args[1];
              expect(bidTimeout.map(request => request.bidId)).to.eql(expected);
              expect(auction.getProperties().timedOutRequests.map(request => request.bidId)).to.eql(expected);
            });
            respond.forEach(respondToRequest);
            return completed;
          });
        });
      });

      it('should emit BID_TIMEOUT and AUCTION_END for timed out bids', function () {
        const pm = runAuction().then(() => {
          const bidTimeoutCall = eventsEmitSpy.withArgs(EVENTS.BID_TIMEOUT).getCalls()[0];
          const timedOutBids = bidTimeoutCall.args[1];
          assert.equal(timedOutBids.length, 1);
          assert.equal(timedOutBids[0].bidder, BIDDER_CODE1);
          // Check that additional properties are available
          assert.equal(timedOutBids[0].params[0].placementId, 'id');

          const auctionEndCall = eventsEmitSpy.withArgs(EVENTS.AUCTION_END).getCalls()[0];
          const auctionProps = auctionEndCall.args[1];
          assert.equal(auctionProps.adUnits, adUnits);
          assert.equal(auctionProps.timeout, 20);
          assert.equal(auctionProps.auctionStatus, AUCTION_COMPLETED);
          assert.equal(auctionProps.timedOutRequests.length, 1);
          assert.equal(auctionProps.timedOutRequests[0].bidder, BIDDER_CODE1);
          assert.equal(auctionProps.timedOutRequests[0].bidId, timedOutBids[0].bidId);
        });
        respondToRequest(0);
        return pm;
      });

      it('should NOT emit BID_TIMEOUT when all bidders responded in time', function () {
        const pm = runAuction().then(() => {
          assert.ok(eventsEmitSpy.withArgs(EVENTS.BID_TIMEOUT).notCalled, 'did not emit event BID_TIMEOUT');
          expect(auction.getProperties().timedOutRequests).to.eql([]);
        });
        respondToRequest(0);
        respondToRequest(1);
        return pm;
      });

      it('should NOT emit BID_TIMEOUT for bidders which responded in time but with an empty bid', function () {
        const pm = runAuction().then(() => {
          const bidTimeoutCall = eventsEmitSpy.withArgs(EVENTS.BID_TIMEOUT).getCalls()[0];
          const timedOutBids = bidTimeoutCall.args[1];
          assert.equal(timedOutBids.length, 1);
          assert.equal(timedOutBids[0].bidder, BIDDER_CODE1);
        });
        respondToRequest(0);
        return pm;
      });

      it('should NOT emit BID_TIMEOUT for bidders that replied through S2S', () => {
        adapterManager.registerBidAdapter(new PrebidServer(), 'pbs');
        config.setConfig({
          s2sConfig: [{
            accountId: '1',
            enabled: true,
            defaultVendor: 'appnexuspsp',
            bidders: ['mock-s2s-1'],
            adapter: 'pbs',
            endpoint: {
              p1Consent: 'https://ib.adnxs.com/openrtb2/prebid',
              noP1Consent: 'https://ib.adnxs-simple.com/openrtb2/prebid'
            },
            maxTimeout: 1000,
            syncEndpoint: {
              p1Consent: "https://prebid.adnxs.com/pbs/v1/cookie_sync",
              noP1Consent: "https://prebid.adnxs-simple.com/pbs/v1/cookie_sync"
            },
          }, {
            accountId: '1',
            enabled: true,
            defaultVendor: 'rubicon',
            bidders: ['mock-s2s-2'],
            adapter: 'pbs',
            endpoint: {
              p1Consent: 'https://prebid-server.rubiconproject.com/openrtb2/auction',
              noP1Consent: 'https://prebid-server.rubiconproject.com/openrtb2/auction',
            },
            maxTimeout: 500,
            syncEndpoint: {
              p1Consent: 'https://prebid-server.rubiconproject.com/cookie_sync',
              noP1Consent: 'https://prebid-server.rubiconproject.com/cookie_sync',
            },
          }]
        });
        adUnits[0].mediaTypes = { banner: { sizes: [[300, 250], [300, 600]] } };
        adUnits[0].bids.push({ bidder: 'mock-s2s-1' }, { bidder: 'mock-s2s-2' });
        makeRequestsStub.callThrough();

        const pm = new Promise((resolve) => {
          auctionDone = resolve;
          auction.callBids();
        }).then(() => {
          const toBids = eventsEmitSpy.withArgs(EVENTS.BID_TIMEOUT).getCalls()[0].args[1];
          expect(toBids.map(bid => bid.bidder)).to.have.members([
            'mock-s2s-2',
            BIDDER_CODE,
            BIDDER_CODE1,
          ]);
        });
        respondToRequest(request => request.url.includes('ib.adnxs.com/openrtb2/prebid'));
        return pm;
      });

      it('should invoke callback with bids as quasi-normal arrays', () => {
        const pm = runAuction();
        respondToRequest(0);
        respondToRequest(1);

        function expectBidsArray(arr) {
          sinon.assert.match(arr[0], { requestId: bids[0].requestId });
          sinon.assert.match(arr[1], { requestId: bids[1].requestId });
        }
        return pm.then(() => {
          const cbArg0 = bidsBackCallback.args[0][0];
          expectBidsArray(cbArg0[ADUNIT_CODE]);
          expectBidsArray(cbArg0[ADUNIT_CODE].bids);
        });
      });
    });
  });

  describe('addBidResponse #2', function () {
    let createAuctionStub;
    let adUnits;
    let adUnitCodes;
    let spec;
    let spec1;
    let auction;
    let ajaxStub;

    let bids, bids1;

    beforeEach(function () {
      bids = [mockBid()];
      bids1 = [mockBid({ bidderCode: BIDDER_CODE1 })];
      adUnits = [{
        code: ADUNIT_CODE,
        transactionId: ADUNIT_CODE,
        adUnitId: ADUNIT_CODE,
        bids: [
          { bidder: BIDDER_CODE, params: { placementId: 'id' } },
        ]
      }, {
        code: ADUNIT_CODE1,
        transactionId: ADUNIT_CODE1,
        adUnitId: ADUNIT_CODE1,
        bids: [
          { bidder: BIDDER_CODE1, params: { placementId: 'id' } },
        ]
      }];
      adUnitCodes = adUnits.map(({ code }) => code);
      auction = auctionModule.newAuction({ adUnits, adUnitCodes, callback: function() {}, cbTimeout: 3000 });
      const bidRequests = [
        mockBidRequest(bids[0], { auctionId: auction.getAuctionId() }),
        mockBidRequest(bids1[0], { auctionId: auction.getAuctionId(), adUnitCode: ADUNIT_CODE1 })
      ];
      const makeRequestsStub = sinon.stub(adapterManager, 'makeBidRequests');
      makeRequestsStub.returns(bidRequests);
      ajaxStub = sinon.stub(ajaxLib, 'qualifiedAjaxBuilder').callsFake(mockAjaxBuilder);
      createAuctionStub = sinon.stub(auctionModule, 'newAuction');
      createAuctionStub.returns(auction);
      indexAuctions = [auction];

      spec = mockBidder(BIDDER_CODE, bids);
      spec1 = mockBidder(BIDDER_CODE1, bids1);

      registerBidder(spec);
      registerBidder(spec1);
    });

    afterEach(function () {
      auctionModule.newAuction.restore();
      ajaxStub.restore();
      adapterManager.makeBidRequests.restore();
    });

    it('should not alter bid requestID', function () {
      auction.callBids();
      const bidsReceived = auction.getBidsReceived();
      const addedBid2 = bidsReceived.pop();
      assert.equal(addedBid2.requestId, bids1[0].requestId);
      const addedBid1 = bidsReceived.pop();
      assert.equal(addedBid1.requestId, bids[0].requestId);
    });

    it('should not add banner bids that have no width or height', function () {
      bids1[0].width = undefined;
      bids1[0].height = undefined;

      auction.callBids();

      const length = auction.getBidsReceived().length;
      const addedBid2 = auction.getBidsReceived().pop();
      assert.notEqual(addedBid2.adId, bids1[0].requestId);
      assert.equal(length, 1);
    });

    it('should run auction after video bids have been cached', async function () {
      sinon.stub(store, 'store').callsArgWith(1, null, [{ uuid: 123 }]);
      sinon.stub(config, 'getConfig').withArgs('cache.url').returns('cache-url');

      const bidsCopy = [Object.assign({}, bids[0], { mediaType: 'video' })];
      const bids1Copy = [Object.assign({}, bids1[0], { mediaType: 'video' })];

      spec.interpretResponse.returns(bidsCopy);
      spec1.interpretResponse.returns(bids1Copy);

      auction.callBids();
      await auction.end;

      assert.equal(auction.getBidsReceived().length, 2);
      assert.equal(auction.getAuctionStatus(), 'completed');

      config.getConfig.restore();
      store.store.restore();
    });

    it('runs auction after video responses with multiple bid objects have been cached', async function () {
      sinon.stub(store, 'store').callsArgWith(1, null, [{ uuid: 123 }]);
      sinon.stub(config, 'getConfig').withArgs('cache.url').returns('cache-url');

      const bidsCopy = [
        Object.assign({}, bids[0], { mediaType: 'video' }),
        Object.assign({}, bids[0], { mediaType: 'banner' }),
      ];
      const bids1Copy = [
        Object.assign({}, bids1[0], { mediaType: 'video' }),
        Object.assign({}, bids1[0], { mediaType: 'video' }),
      ];

      spec.interpretResponse.returns(bidsCopy);
      spec1.interpretResponse.returns(bids1Copy);

      auction.callBids();
      await auction.end;

      assert.equal(auction.getBidsReceived().length, 4);
      assert.equal(auction.getAuctionStatus(), 'completed');

      config.getConfig.restore();
      store.store.restore();
    });

    it('should reject bid for price higher than limit for the same currency', () => {
      sinon.stub(auction, 'addBidRejected');
      config.setConfig({
        maxBid: 1
      });

      auction.callBids();
      sinon.assert.calledWith(auction.addBidRejected, sinon.match({ rejectionReason: REJECTION_REASON.PRICE_TOO_HIGH }));
    });
  });

  describe('addBidRequests', function () {
    let createAuctionStub;
    let adUnits;
    let adUnitCodes;
    let spec;
    let spec1;
    let auction;
    let ajaxStub;
    let logMessageStub;
    let logInfoStub;
    let logWarnStub;
    let logErrorStub;

    let bids, bids1;

    before(function () {
      logMessageStub = sinon.stub(utils, 'logMessage');
      logInfoStub = sinon.stub(utils, 'logInfo');
      logWarnStub = sinon.stub(utils, 'logWarn');
      logErrorStub = sinon.stub(utils, 'logError');
    });

    after(function () {
      logMessageStub.restore();
      logInfoStub.restore();
      logWarnStub.restore();
      logErrorStub.restore();
    });

    beforeEach(function () {
      bids = [mockBid()];
      bids1 = [mockBid({ bidderCode: BIDDER_CODE1 })];
      config.setConfig({
        debugging: {
          enabled: true,
          bidRequests: [{
            bidderCode: BIDDER_CODE,
            adUnitCode: ADUNIT_CODE
          }]
        }
      });

      adUnits = [{
        code: ADUNIT_CODE,
        transactionId: ADUNIT_CODE,
        bids: [
          { bidder: BIDDER_CODE, params: { placementId: 'id' } },
        ]
      }, {
        code: ADUNIT_CODE1,
        transactionId: ADUNIT_CODE1,
        bids: [
          { bidder: BIDDER_CODE1, params: { placementId: 'id' } },
        ]
      }];
      adUnitCodes = adUnits.map(({ code }) => code);
      auction = auctionModule.newAuction({ adUnits, adUnitCodes, callback: function() {}, cbTimeout: 3000 });
      createAuctionStub = sinon.stub(auctionModule, 'newAuction');
      createAuctionStub.returns(auction);
      indexAuctions = [auction];
      const bidRequests = [
        mockBidRequest(bids[0], { auctionId: auction.getAuctionId() }),
        mockBidRequest(bids1[0], { auctionId: auction.getAuctionId(), adUnitCode: ADUNIT_CODE1 })
      ];
      const makeRequestsStub = sinon.stub(adapterManager, 'makeBidRequests');
      makeRequestsStub.returns(bidRequests);

      ajaxStub = sinon.stub(ajaxLib, 'qualifiedAjaxBuilder').callsFake(mockAjaxBuilder);

      spec = mockBidder(BIDDER_CODE, bids);
      spec1 = mockBidder(BIDDER_CODE1, bids1);

      registerBidder(spec);
      registerBidder(spec1);
    });

    afterEach(function () {
      logMessageStub.resetHistory();
      logInfoStub.resetHistory();
      logWarnStub.resetHistory();
      logErrorStub.resetHistory();
      auctionModule.newAuction.restore();
      ajaxStub.restore();
      adapterManager.makeBidRequests.restore();
      config.resetConfig();
    });

    it('should override bidRequest properties when config debugging has a matching bidRequest defined', function () {
      auction.callBids();
      const auctionBidRequests = auction.getBidRequests();
      assert.equal(auctionBidRequests.length > 0, true);
      assert.equal(Array.isArray(auctionBidRequests[0].bids), true);

      const bid = auctionBidRequests[0].bids.find(bid => bid.adUnitCode === ADUNIT_CODE);
      assert.equal(typeof bid !== 'undefined', true);
    });
  });

  if (FEATURES.NATIVE) {
    describe('addBidResponse native', function () {
      let makeRequestsStub;
      let ajaxStub;
      let spec;
      let auction;

      beforeEach(function () {
        makeRequestsStub = sinon.stub(adapterManager, 'makeBidRequests');
        ajaxStub = sinon.stub(ajaxLib, 'qualifiedAjaxBuilder').callsFake(mockAjaxBuilder);

        const adUnits = [{
          code: ADUNIT_CODE,
          transactionId: ADUNIT_CODE,
          adUnitId: ADUNIT_CODE,
          bids: [
            { bidder: BIDDER_CODE, params: { placementId: 'id' } },
          ],
          nativeOrtbRequest: ortbNativeRequest.ortb,
          mediaTypes: { native: { type: 'image' } }
        }];
        auction = auctionModule.newAuction({ adUnits, adUnitCodes: [ADUNIT_CODE], callback: function() {}, cbTimeout: 3000 });
        indexAuctions = [auction];
        const createAuctionStub = sinon.stub(auctionModule, 'newAuction');
        createAuctionStub.returns(auction);

        spec = mockBidder(BIDDER_CODE);
        registerBidder(spec);
      });

      afterEach(function () {
        ajaxStub.restore();
        auctionModule.newAuction.restore();
        adapterManager.makeBidRequests.restore();
      });

      it('should add legacy fields to native response', function () {
        const nativeBid = mockBid();
        nativeBid.mediaType = 'native';
        nativeBid.native = {
          ortb: {
            ver: '1.2',
            assets: [
              { id: 2, title: { text: 'Sample title' } },
              { id: 4, data: { value: 'Sample body' } },
              { id: 3, data: { value: 'Sample sponsoredBy' } },
              { id: 1, img: { url: 'https://www.example.com/image.png', w: 200, h: 200 } },
              { id: 5, img: { url: 'https://www.example.com/icon.png', w: 32, h: 32 } }
            ],
            link: { url: 'http://www.click.com' },
            eventtrackers: [
              { event: 1, method: 1, url: 'http://www.imptracker.com' },
              { event: 1, method: 2, url: 'http://www.jstracker.com/file.js' }
            ]
          }
        };

        const bidRequest = mockBidRequest(nativeBid, { mediaType: { native: ortbNativeRequest } });
        makeRequestsStub.returns([bidRequest]);

        spec.interpretResponse.returns(nativeBid);
        auction.callBids();

        const addedBid = auction.getBidsReceived().pop();
        assert.equal(addedBid.native.body, 'Sample body');
        assert.equal(addedBid.native.title, 'Sample title');
        assert.equal(addedBid.native.sponsoredBy, 'Sample sponsoredBy');
        assert.equal(addedBid.native.clickUrl, 'http://www.click.com');
        assert.equal(addedBid.native.image.url, 'https://www.example.com/image.png');
        assert.equal(addedBid.native.icon.url, 'https://www.example.com/icon.png');
        assert.equal(addedBid.native.impressionTrackers[0], 'http://www.imptracker.com');
        assert.equal(addedBid.native.javascriptTrackers, '<script async src="http://www.jstracker.com/file.js"></script>');
      });
    });
  }

  describe('getMediaTypeGranularity', function () {
    if (FEATURES.VIDEO) {
      it('video', function () {
        let mediaTypes = { video: { id: '1' } };

        // mediaType is video and video.context is undefined
        expect(getMediaTypeGranularity('video', mediaTypes, {
          banner: 'low',
          video: 'medium'
        })).to.equal('medium');

        expect(getMediaTypeGranularity('video', {}, {
          banner: 'low',
          video: 'medium'
        })).to.equal('medium');
        expect(getMediaTypeGranularity('video', undefined, {
          banner: 'low',
          video: 'medium'
        })).to.equal('medium');

        // also when mediaTypes.video is undefined
        mediaTypes = { banner: {} };
        expect(getMediaTypeGranularity('video', mediaTypes, {
          banner: 'low',
          video: 'medium'
        })).to.equal('medium');

        // also when mediaTypes is undefined
        expect(getMediaTypeGranularity('video', {}, {
          banner: 'low',
          video: 'medium'
        })).to.equal('medium');
      });

      it('video-outstream', function () {
        const mediaTypes = { video: { context: 'outstream' } };

        expect(getMediaTypeGranularity('video', mediaTypes, {
          'banner': 'low', 'video': 'medium', 'video-outstream': 'high'
        })).to.equal('high');
      });

      it('video-instream', function () {
        const mediaTypes = { video: { context: 'instream' } };

        expect(getMediaTypeGranularity('video', mediaTypes, {
          banner: 'low', video: 'medium', 'video-instream': 'high'
        })).to.equal('high');

        // fall back to video if video-instream not found
        expect(getMediaTypeGranularity('video', mediaTypes, {
          banner: 'low', video: 'medium'
        })).to.equal('medium');

        expect(getMediaTypeGranularity('video', { mediaTypes: { banner: {} } }, {
          banner: 'low', video: 'medium'
        })).to.equal('medium');
      });
    }

    it('native', function () {
      expect(getMediaTypeGranularity('native', { native: {} }, {
        banner: 'low', video: 'medium', native: 'high'
      })).to.equal('high');
    });
  });

  describe('addWinningBid', () => {
    let auction, bid, adUnits, sandbox;
    beforeEach(() => {
      sandbox = sinon.createSandbox();
      sandbox.stub(adapterManager, 'callBidWonBidder');
      sandbox.stub(adapterManager, 'triggerBilling');
      adUnits = [{ code: 'au1' }, { code: 'au2' }];
      auction = newAuction({ adUnits });
      bid = {
        bidder: 'mock-bidder'
      };
    });
    afterEach(() => {
      sandbox.restore();
    });

    it('should call bidWon', () => {
      auction.addWinningBid(bid);
      sinon.assert.calledWith(adapterManager.callBidWonBidder, bid.bidder, bid, adUnits);
    });

    [undefined, false].forEach(deferBilling => {
      it(`should call onBidBillable if deferBilling = ${deferBilling}`, () => {
        bid.deferBilling = deferBilling;
        auction.addWinningBid(bid);
        sinon.assert.calledWith(adapterManager.triggerBilling, bid);
      });
    });

    it('should NOT call onBidBillable if deferBilling  = true', () => {
      bid.deferBilling = true;
      auction.addWinningBid(bid);
      sinon.assert.notCalled(adapterManager.triggerBilling);
    });
  });

  function mockAuction(getBidRequests, start = 1) {
    return {
      getBidRequests: getBidRequests,
      getAdUnits: () => getBidRequests().flatMap(br => br.bids).map(br => ({ code: br.adUnitCode, transactionId: br.transactionId, adUnitId: br.adUnitId, mediaTypes: br.mediaTypes })),
      getAuctionId: () => '1',
      addBidReceived: () => true,
      addBidRejected: () => true,
      getTimeout: () => 1000,
      getAuctionStart: () => start,
    };
  }

  describe('getPriceByGranularity', () => {
    beforeEach(() => {
      config.setConfig({
        mediaTypePriceGranularity: {
          video: 'medium',
          banner: 'low'
        }
      });
    });

    afterEach(() => {
      config.resetConfig();
    });

    it('evaluates undef granularity on each call', () => {
      const gpbg = getPriceByGranularity();
      expect(gpbg({
        mediaType: 'video', pbMg: 'medium'
      }, {
        'mediaTypes': { video: { id: '1' } }
      })).to.equal('medium');
      expect(gpbg({
        mediaType: 'banner',
        pbLg: 'low'
      }, {
        'mediaTypes': { banner: {} }
      })).to.equal('low');
    });
  });

  describe('auction options / callbacks', () => {
    let ready;
    function responsesReadyHook(next) {
      next(ready);
    }

    before(() => {
      responsesReady.before(responsesReadyHook, 100);
    });
    after(() => {
      responsesReady.getHooks({ hook: responsesReadyHook }).remove();
    });

    beforeEach(() => {
      ready = Promise.resolve();
      return ready;
    });

    describe('auctionCallbacks', function() {
      let bids;
      let bidRequests;
      let doneSpy;
      let auction;

      beforeEach(() => {
        bids = [mockBid()];
        const start = Date.now();
        auction = mockAuction(() => bidRequests, start);
        indexAuctions = [auction];
        doneSpy = sinon.spy();
        config.setConfig({
          cache: {
            url: 'https://test.cache.url/endpoint'
          }
        });
      });

      afterEach(() => {
        doneSpy.resetHistory();
        config.resetConfig();
        bidRequests = null;
      });

      Object.entries({
        'added to': (cbs) => cbs.addBidResponse,
        'rejected from': (cbs) => cbs.addBidResponse.reject,
      }).forEach(([t, getMethod]) => {
        it(`should call auction done after bid is ${t} auction for mediaType banner`, async function () {
          const ADUNIT_CODE2 = 'adUnitCode2';
          const BIDDER_CODE2 = 'sampleBidder2';

          const bids1 = [mockBid({ bidderCode: BIDDER_CODE1, adUnitId: ADUNIT_CODE1 })];
          const bids2 = [mockBid({ bidderCode: BIDDER_CODE2, adUnitId: ADUNIT_CODE2 })];
          bidRequests = [
            mockBidRequest(bids[0]),
            mockBidRequest(bids1[0], { adUnitCode: ADUNIT_CODE1 }),
            mockBidRequest(bids2[0], { adUnitCode: ADUNIT_CODE2 })
          ];
          const cbs = auctionCallbacks(doneSpy, auction);
          const method = getMethod(cbs);
          method(ADUNIT_CODE, bids[0]);
          cbs.adapterDone.call(bidRequests[0]);
          method(ADUNIT_CODE1, bids1[0]);
          cbs.adapterDone.call(bidRequests[1]);
          method(ADUNIT_CODE2, bids2[0]);
          cbs.adapterDone.call(bidRequests[2]);
          await ready;
          assert.equal(doneSpy.callCount, 1);
        });
      });

      if (FEATURES.VIDEO) {
        it('should call auction done after prebid cache is complete for mediaType video', async function () {
          bids[0].mediaType = 'video';
          const bids1 = [mockBid({ bidderCode: BIDDER_CODE1 })];

          const opts = {
            mediaType: {
              video: {
                context: 'instream',
                playerSize: [640, 480],
              },
            }
          };
          bidRequests = [
            mockBidRequest(bids[0], opts),
            mockBidRequest(bids1[0], { adUnitCode: ADUNIT_CODE1 }),
          ];

          const cbs = auctionCallbacks(doneSpy, auction);
          cbs.addBidResponse.call(bidRequests[0], ADUNIT_CODE, bids[0]);
          cbs.adapterDone.call(bidRequests[0]);
          cbs.addBidResponse.call(bidRequests[1], ADUNIT_CODE1, bids1[0]);
          cbs.adapterDone.call(bidRequests[1]);
          await ready;
          assert.equal(doneSpy.callCount, 0);
          const uuid = 'c488b101-af3e-4a99-b538-00423e5a3371';
          const responseBody = `{"responses":[{"uuid":"${uuid}"}]}`;
          server.requests[0].respond(200, { 'Content-Type': 'application/json' }, responseBody);
          assert.equal(doneSpy.callCount, 1);
        });

        it('preserves a supplied video cache URL and key when opting out despite ignoreBidderCacheKey', async () => {
          config.setConfig({ cache: { url: 'https://test.cache.url/endpoint', ignoreBidderCacheKey: true } });
          const vastUrl = 'https://bidder.example/cache?uuid=supplied-key';
          const videoCacheKey = 'supplied-key';
          const bid = { ...mockBid(), mediaType: 'video', vastUrl, videoCacheKey };
          bidRequests = [mockBidRequest(bid, {
            mediaType: { video: { context: 'instream', cache: false } }
          })];
          auction.addBidReceived = sinon.spy();
          const cbs = auctionCallbacks(doneSpy, auction);

          cbs.addBidResponse(ADUNIT_CODE, bid);
          cbs.adapterDone.call(bidRequests[0]);
          await ready;

          expect(server.requests).to.have.lengthOf(0);
          sinon.assert.calledOnce(auction.addBidReceived);
          sinon.assert.calledOnce(doneSpy);
          const accepted = auction.addBidReceived.firstCall.args[0];
          expect(accepted.vastUrl).to.equal(vastUrl);
          expect(accepted.videoCacheKey).to.equal(videoCacheKey);
        });
      }

      Object.entries({ audio: FEATURES.AUDIO, video: FEATURES.VIDEO }).forEach(([mediaType, enabled]) => {
        if (!enabled) return;
        [false, true].forEach(useLocal => {
          it(`keeps ${mediaType} caching independent of the video opt-out with ${useLocal ? 'local' : 'remote'} cache`, async () => {
            config.setConfig({ cache: useLocal ? { useLocal: true } : { url: 'https://test.cache.url/endpoint' } });
            const bid = {
              ...mockBid(),
              mediaType,
              vastXml: '<VAST version="3.0"></VAST>'
            };
            bidRequests = [mockBidRequest(bid, {
              mediaType: {
                audio: {},
                video: { context: 'instream', cache: false }
              }
            })];
            auction.addBidReceived = sinon.spy();
            const cbs = auctionCallbacks(doneSpy, auction);
            try {
              cbs.addBidResponse(ADUNIT_CODE, bid);
              cbs.adapterDone.call(bidRequests[0]);
              await ready;

              if (mediaType === 'audio' && !useLocal) {
                expect(server.requests).to.have.lengthOf(1);
                sinon.assert.notCalled(auction.addBidReceived);
                sinon.assert.notCalled(doneSpy);
                server.requests[0].respond(200, { 'Content-Type': 'application/json' },
                  JSON.stringify({ responses: [{ uuid: 'audio-cache-key' }] }));
              } else {
                expect(server.requests).to.have.lengthOf(0);
              }
              sinon.assert.calledOnce(auction.addBidReceived);
              sinon.assert.calledOnce(doneSpy);
              const accepted = auction.addBidReceived.firstCall.args[0];
              if (mediaType === 'audio') {
                expect(accepted.videoCacheKey).to.be.a('string').and.not.be.empty;
                expect(accepted.vastUrl).to.include(useLocal ? 'blob:' : 'https://test.cache.url/endpoint');
              } else {
                expect(accepted.videoCacheKey).to.not.exist;
                expect(accepted.vastUrl).to.not.exist;
              }
            } finally {
              const accepted = auction.addBidReceived.firstCall?.args[0];
              const localUrl = vastLocalCache.get(accepted?.videoCacheKey);
              if (localUrl) {
                URL.revokeObjectURL(localUrl);
                vastLocalCache.delete(accepted.videoCacheKey);
              }
            }
          });
        });
      });

      it('should convert cpm to number', () => {
        auction.addBidReceived = sinon.spy();
        const cbs = auctionCallbacks(doneSpy, auction);
        const bid = { ...bids[0], cpm: '1.23' };
        bidRequests = [mockBidRequest(bid)];
        cbs.addBidResponse.call(bidRequests[0], ADUNIT_CODE, bid);
        sinon.assert.calledWith(auction.addBidReceived, sinon.match({ cpm: 1.23 }));
      });

      describe('with an index passed in', () => {
        function indexWith(adUnitProps) {
          return new AuctionIndex(() => [{
            ...auction,
            getAdUnits: () => auction.getAdUnits().map(au => ({ ...au, ...adUnitProps }))
          }]);
        }

        beforeEach(() => {
          // the global index finds nothing, so only the index passed in can supply the ad unit
          indexAuctions = [];
          auction.addBidReceived = sinon.spy();
        });

        it('uses it to prepare the bid', () => {
          const bid = mockBid();
          bidRequests = [mockBidRequest(bid)];
          const cbs = auctionCallbacks(doneSpy, auction, { index: indexWith({ ttlBuffer: 7, ortb2Imp: { instl: 1 } }) });
          cbs.addBidResponse.call(bidRequests[0], ADUNIT_CODE, bid);
          sinon.assert.calledWith(auction.addBidReceived, sinon.match({ ttlBuffer: 7, instl: true }));
        });

        if (FEATURES.VIDEO) {
          it('uses it to look up the video media type', async () => {
            config.setConfig({ cache: { url: 'https://test.cache.url/endpoint', ignoreBidderCacheKey: true } });
            const vastUrl = 'https://bidder.example/cache?uuid=supplied-key';
            const bid = { ...mockBid(), mediaType: 'video', vastUrl, videoCacheKey: 'supplied-key' };
            bidRequests = [mockBidRequest(bid, {
              mediaType: { video: { context: 'instream', cache: false } }
            })];
            const cbs = auctionCallbacks(doneSpy, auction, { index: indexWith({}) });
            cbs.addBidResponse(ADUNIT_CODE, bid);
            cbs.adapterDone.call(bidRequests[0]);
            await ready;
            // video.cache: false comes from the index passed in; without it, ignoreBidderCacheKey would send the bid to the cache
            expect(server.requests).to.have.lengthOf(0);
            sinon.assert.calledWith(auction.addBidReceived, sinon.match({ vastUrl }));
          });
        }
      });

      describe('when responsesReady defers', () => {
        let promiseResolve, promiseReject, promise, callbacks, bids;

        function hook(next, ready) {
          next(ready.then(() => promise));
        }

        before(() => {
          responsesReady.before(hook, 0); // higher priority than wrapping setup
        });

        after(() => {
          responsesReady.getHooks({ hook }).remove();
        });

        beforeEach(() => {
          promise = new Promise((resolve, reject) => {
            promiseResolve = resolve;
            promiseReject = reject;
          });
          bids = [
            mockBid({ bidderCode: BIDDER_CODE1 }),
            mockBid({ bidderCode: BIDDER_CODE })
          ];
          bidRequests = bids.map((b) => mockBidRequest(b));
          callbacks = auctionCallbacks(doneSpy, auction);
          Object.assign(auction, {
            addNoBid: sinon.spy()
          });
        });

        Object.entries({
          'resolve': () => promiseResolve(),
          'reject': () => promiseReject(),
        }).forEach(([t, resolver]) => {
          it(`should wait for responsesReady to ${t} before calling auctionDone`, (done) => {
            bidRequests.forEach(bidRequest => callbacks.adapterDone.call(bidRequest));
            setTimeout(() => {
              sinon.assert.notCalled(doneSpy);
              resolver();
              setTimeout(() => {
                sinon.assert.called(doneSpy);
                done();
              });
            });
          });
        });
      });

      describe('when bids are rejected', () => {
        let cbs, bid, expectedRejection;
        const onBidRejected = sinon.stub();
        const REJECTION_REASON = 'Bid rejected';
        const AU_CODE = 'au';

        function rejectHook(fn, adUnitCode, bid, reject) {
          reject(REJECTION_REASON);
          reject(REJECTION_REASON); // second call should do nothing
        }

        before(() => {
          addBidResponse.before(rejectHook, 999);
          events.on(EVENTS.BID_REJECTED, onBidRejected);
        });

        after(() => {
          addBidResponse.getHooks({ hook: rejectHook }).remove();
          events.off(EVENTS.BID_REJECTED, onBidRejected);
        });

        beforeEach(() => {
          onBidRejected.resetHistory();
          bid = mockBid({ bidderCode: BIDDER_CODE });
          bidRequests = [
            mockBidRequest(bid),
          ];
          cbs = auctionCallbacks(doneSpy, auction);
          expectedRejection = sinon.match(Object.assign({}, bid, {
            cpm: parseFloat(bid.cpm),
            rejectionReason: REJECTION_REASON,
            adUnitCode: AU_CODE
          }));
          auction.addBidRejected = sinon.stub();
        });

        Object.entries({
          'with addBidResponse.reject': () => cbs.addBidResponse.reject(AU_CODE, deepClone(bid), REJECTION_REASON),
          'from addBidResponse hooks': () => cbs.addBidResponse(AU_CODE, deepClone(bid))
        }).forEach(([t, rejectBid]) => {
          describe(t, () => {
            it('should emit a BID_REJECTED event', () => {
              rejectBid();
              sinon.assert.calledWith(onBidRejected, expectedRejection);
            });

            it('should pass bid to auction.addBidRejected', () => {
              rejectBid();
              sinon.assert.calledWith(auction.addBidRejected, expectedRejection);
            });
          });
        });

        it('addBidResponse hooks should not be able to reject the same bid twice', () => {
          cbs.addBidResponse(AU_CODE, bid);
          expect(auction.addBidRejected.calledOnce).to.be.true;
        });
      });
    });
    describe('auctionOptions', function() {
      let bidRequests;
      let doneSpy;
      let clock;
      const requiredBidder = BIDDER_CODE;
      const requiredBidder1 = BIDDER_CODE1;
      const secondaryBidder = 'doNotWaitForMe';
      let auction;

      beforeEach(() => {
        clock = sinon.useFakeTimers();
        doneSpy = sinon.spy();
        config.setConfig({
          'auctionOptions': {
            secondaryBidders: [secondaryBidder]
          }
        });

        auction = mockAuction(() => bidRequests);
        indexAuctions = [auction];
      });

      afterEach(() => {
        doneSpy.resetHistory();
        config.resetConfig();
        clock.restore();
      });

      it('should not wait to call auction done for secondary bidders', async function () {
        const bids1 = [mockBid({ bidderCode: requiredBidder, transactionId: ADUNIT_CODE1 })];
        const bids2 = [mockBid({ bidderCode: requiredBidder1, transactionId: ADUNIT_CODE1 })];
        const bids3 = [mockBid({ bidderCode: secondaryBidder, transactionId: ADUNIT_CODE1 })];
        bidRequests = [
          mockBidRequest(bids1[0], { adUnitCode: ADUNIT_CODE1 }),
          mockBidRequest(bids2[0], { adUnitCode: ADUNIT_CODE1 }),
          mockBidRequest(bids3[0], { adUnitCode: ADUNIT_CODE1 }),
        ];
        const cbs = auctionCallbacks(doneSpy, auction);
        // required bidder responds immeaditely to auction
        cbs.addBidResponse.call(bidRequests[0], ADUNIT_CODE1, bids1[0]);
        cbs.adapterDone.call(bidRequests[0]);
        await ready;
        assert.equal(doneSpy.callCount, 0);

        // auction waits for second required bidder to respond
        clock.tick(100);
        cbs.addBidResponse.call(bidRequests[1], ADUNIT_CODE1, bids2[0]);
        cbs.adapterDone.call(bidRequests[1]);
        // auction done is reported and does not wait for secondaryBidder request
        await ready;
        assert.equal(doneSpy.callCount, 1);

        cbs.addBidResponse.call(bidRequests[2], ADUNIT_CODE1, bids3[0]);
        cbs.adapterDone.call(bidRequests[2]);
      });

      it('should wait for all bidders if they are all secondary', async function () {
        config.setConfig({
          'auctionOptions': {
            secondaryBidders: [requiredBidder, requiredBidder1, secondaryBidder]
          }
        });
        const bids1 = [mockBid({ bidderCode: requiredBidder })];
        const bids2 = [mockBid({ bidderCode: requiredBidder1 })];
        const bids3 = [mockBid({ bidderCode: secondaryBidder })];
        bidRequests = [
          mockBidRequest(bids1[0], { adUnitCode: ADUNIT_CODE1 }),
          mockBidRequest(bids2[0], { adUnitCode: ADUNIT_CODE1 }),
          mockBidRequest(bids3[0], { adUnitCode: ADUNIT_CODE1 }),
        ];
        const cbs = auctionCallbacks(doneSpy, auction);
        cbs.addBidResponse.call(bidRequests[0], ADUNIT_CODE1, bids1[0]);
        cbs.adapterDone.call(bidRequests[0]);
        clock.tick(100);
        await ready;
        assert.equal(doneSpy.callCount, 0);

        cbs.addBidResponse.call(bidRequests[1], ADUNIT_CODE1, bids2[0]);
        cbs.adapterDone.call(bidRequests[1]);
        clock.tick(100);
        await ready;
        assert.equal(doneSpy.callCount, 0);

        cbs.addBidResponse.call(bidRequests[2], ADUNIT_CODE1, bids3[0]);
        cbs.adapterDone.call(bidRequests[2]);
        await ready;
        assert.equal(doneSpy.callCount, 1);
      });

      it('should allow secondaryBidders to respond in auction before is is done', async function () {
        const bids1 = [mockBid({ bidderCode: requiredBidder })];
        const bids2 = [mockBid({ bidderCode: requiredBidder1 })];
        const bids3 = [mockBid({ bidderCode: secondaryBidder })];
        bidRequests = [
          mockBidRequest(bids1[0], { adUnitCode: ADUNIT_CODE1 }),
          mockBidRequest(bids2[0], { adUnitCode: ADUNIT_CODE1 }),
          mockBidRequest(bids3[0], { adUnitCode: ADUNIT_CODE1 }),
        ];
        const cbs = auctionCallbacks(doneSpy, auction);
        // secondaryBidder is first to respond
        cbs.addBidResponse.call(bidRequests[2], ADUNIT_CODE1, bids3[0]);
        cbs.adapterDone.call(bidRequests[2]);
        clock.tick(100);
        await ready;
        assert.equal(doneSpy.callCount, 0);

        cbs.addBidResponse.call(bidRequests[1], ADUNIT_CODE1, bids2[0]);
        cbs.adapterDone.call(bidRequests[1]);
        clock.tick(100);
        await ready;
        assert.equal(doneSpy.callCount, 0);

        // first required bidder takes longest to respond, auction isn't marked as done until this occurs
        cbs.addBidResponse.call(bidRequests[0], ADUNIT_CODE1, bids1[0]);
        cbs.adapterDone.call(bidRequests[0]);
        await ready;
        assert.equal(doneSpy.callCount, 1);
      });
    });
  });
  describe('maxRequestsPerOrigin', () => {
    const ORIGIN_BIDDER = 'originBidder';
    const ENDPOINT = 'https://origin.example/bid';
    const OTHER_ORIGIN_BIDDER = 'otherOriginBidder';
    const OTHER_ENDPOINT = 'https://other-origin.example/bid';
    const EXEMPT_BIDDER = 'exemptBidder';
    let windowScheduler, makeBidRequestsStub;

    function flush() {
      return new Promise(resolve => setTimeout(resolve));
    }

    function startAuction(label, send = true, cbTimeout = 3000, bidder = ORIGIN_BIDDER) {
      const adUnits = [{
        code: ADUNIT_CODE,
        adUnitId: ADUNIT_CODE,
        bids: [{ bidder, params: { label, send } }]
      }];
      const auction = auctionManager.createAuction({ adUnits, adUnitCodes: [ADUNIT_CODE], cbTimeout });
      auction.callBids();
      return auction;
    }

    function sentLabels() {
      return server.requests.map(req => new URL(req.url).searchParams.get('label'));
    }

    function respond(label) {
      server.requests.find(req => req.readyState !== XMLHttpRequest.DONE && new URL(req.url).searchParams.get('label') === label)
        .respond(200, {}, '{}');
    }

    async function warmUp(bidder = ORIGIN_BIDDER, label = 'warmup') {
      // the auction module learns the bidder's origin from its first request
      startAuction(label, true, 3000, bidder);
      await flush();
      respond(label);
      await flush();
    }

    function bidderSending(endpoint) {
      return {
        callBids(bidderRequest, addBidResponse, done, ajax) {
          const { label, send } = bidderRequest.bids[0].params;
          if (send) {
            ajax(`${endpoint}?label=${label}`, { success: () => done(), error: () => done() }, '{}', { method: 'POST' });
          } else {
            done();
          }
        }
      };
    }

    beforeEach(() => {
      windowScheduler = window.scheduler;
      window.scheduler = { yield: () => Promise.resolve() };
      adapterManager.bidderRegistry[ORIGIN_BIDDER] = bidderSending(ENDPOINT);
      adapterManager.bidderRegistry[OTHER_ORIGIN_BIDDER] = bidderSending(OTHER_ENDPOINT);
      adapterManager.bidderRegistry[EXEMPT_BIDDER] = bidderSending(ENDPOINT);
      makeBidRequestsStub = sinon.stub(adapterManager, 'makeBidRequests').callsFake((adUnits, auctionStart, auctionId) => adUnits[0].bids.map(bid => ({
        bidderCode: bid.bidder,
        auctionId,
        bidderRequestId: utils.getUniqueIdentifierStr(),
        alwaysHasCapacity: bid.bidder === EXEMPT_BIDDER,
        bids: [{
          bidder: bid.bidder,
          adUnitCode: ADUNIT_CODE,
          auctionId,
          bidId: utils.getUniqueIdentifierStr(),
          params: bid.params
        }]
      })));
    });

    afterEach(async () => {
      server.requests.filter(req => req.readyState !== XMLHttpRequest.DONE).forEach(req => req.respond(200, {}, '{}'));
      await flush();
      makeBidRequestsStub.restore();
      delete adapterManager.bidderRegistry[ORIGIN_BIDDER];
      delete adapterManager.bidderRegistry[OTHER_ORIGIN_BIDDER];
      delete adapterManager.bidderRegistry[EXEMPT_BIDDER];
      if (windowScheduler == null) {
        delete window.scheduler;
      } else {
        window.scheduler = windowScheduler;
      }
      config.resetConfig();
      auctionManager.clearAllAuctions();
    });

    Object.entries({
      'with auctionOptions.yield': true,
      'without auctionOptions.yield': false
    }).forEach(([t, yieldEnabled]) => {
      describe(t, () => {
        beforeEach(() => {
          config.setConfig({ maxRequestsPerOrigin: 1, auctionOptions: { yield: yieldEnabled } });
        });

        it('queues an auction started right after another until the first request completes', async () => {
          await warmUp();
          startAuction('a');
          startAuction('b');
          await flush();
          expect(sentLabels()).to.eql(['warmup', 'a']);
          respond('a');
          await flush();
          expect(sentLabels()).to.eql(['warmup', 'a', 'b']);
        });

        it('does not hold an auction for another origin behind one waiting for capacity', async () => {
          await warmUp();
          await warmUp(OTHER_ORIGIN_BIDDER, 'other-warmup');
          startAuction('a');
          startAuction('b');
          startAuction('c', true, 3000, OTHER_ORIGIN_BIDDER);
          await flush();
          expect(sentLabels()).to.eql(['warmup', 'other-warmup', 'a', 'c']);
          respond('a');
          await flush();
          expect(sentLabels()).to.eql(['warmup', 'other-warmup', 'a', 'c', 'b']);
        });

        it('does not hold capacity for an adapter that makes no request', async () => {
          await warmUp();
          startAuction('none', false);
          startAuction('a');
          startAuction('b');
          await flush();
          expect(sentLabels()).to.eql(['warmup', 'a']);
          respond('a');
          await flush();
          expect(sentLabels()).to.eql(['warmup', 'a', 'b']);
        });
      });
    });

    describe('with auctionOptions.yield', () => {
      beforeEach(() => {
        config.setConfig({ maxRequestsPerOrigin: 2, auctionOptions: { yield: true } });
      });

      it('admits every queued auction that fits once dispatch completes', async () => {
        await warmUp();
        startAuction('a');
        startAuction('b');
        startAuction('c');
        await flush();
        expect(sentLabels()).to.eql(['warmup', 'a', 'b']);
        respond('a');
        await flush();
        expect(sentLabels()).to.eql(['warmup', 'a', 'b', 'c']);
      });

      it('runs queued auctions one after another when they send nothing', async () => {
        await warmUp();
        const auctions = ['x', 'y', 'z'].map(label => startAuction(label, false));
        await flush();
        expect(auctions.map(auction => auction.getAuctionStatus())).to.eql(Array(3).fill(AUCTION_COMPLETED));
      });

      describe('when dispatch never completes', () => {
        const DISPATCH_TIMEOUT = 20;
        let clock;

        beforeEach(async () => {
          await warmUp();
          clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
          const yieldNow = window.scheduler.yield;
          window.scheduler.yield = () => new Promise(() => {});
          startAuction('stuck', true, DISPATCH_TIMEOUT);
          window.scheduler.yield = yieldNow;
        });

        afterEach(() => {
          clock.restore();
        });

        it('admits queued auctions when dispatch times out', async () => {
          startAuction('a');
          await clock.tickAsync(DISPATCH_TIMEOUT - 1);
          expect(sentLabels()).to.eql(['warmup']);
          await clock.tickAsync(1);
          expect(sentLabels()).to.eql(['warmup', 'a']);
        });

        it('starts an auction immediately when every bidder has alwaysHasCapacity', async () => {
          const auction = startAuction('exempt', true, 3000, EXEMPT_BIDDER);
          expect(auction.getAuctionStatus()).to.equal(AUCTION_IN_PROGRESS);
          await clock.tickAsync(0);
          expect(sentLabels()).to.eql(['warmup', 'exempt']);
        });

        it('waits for dispatch when forceMaxRequestsPerOrigin is set', async () => {
          config.setConfig({ forceMaxRequestsPerOrigin: true });
          const auction = startAuction('exempt', true, 3000, EXEMPT_BIDDER);
          expect(auction.getAuctionStatus()).to.equal(AUCTION_STARTED);
          await clock.tickAsync(DISPATCH_TIMEOUT - 1);
          expect(sentLabels()).to.eql(['warmup']);
          await clock.tickAsync(1);
          expect(sentLabels()).to.eql(['warmup', 'exempt']);
        });
      });
    });
  });
  describe('maxRequestsPerOrigin with several Prebid Server instances', () => {
    const SERVERS = {
      a: { name: 'pbsA', bidder: 'bidderA', endpoint: 'https://pbs-a.example/auction' },
      b: { name: 'pbsB', bidder: 'bidderB', endpoint: 'https://pbs-b.example/auction' },
    };
    let windowScheduler;

    function s2sConfig(id) {
      const { name, bidder, endpoint } = SERVERS[id];
      return { name, accountId: name, enabled: true, adapter: 'fakePbs', bidders: [bidder], endpoint, timeout: 1000 };
    }

    function flush() {
      return new Promise(resolve => setTimeout(resolve));
    }

    function startAuction(serverIds, adUnitCount = 1) {
      const adUnits = Array.from({ length: adUnitCount }, (_, i) => ({
        code: `${ADUNIT_CODE}-${i}`,
        adUnitId: `${ADUNIT_CODE}-${i}`,
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bids: serverIds.map(id => ({ bidder: SERVERS[id].bidder }))
      }));
      const auction = auctionManager.createAuction({ adUnits, adUnitCodes: adUnits.map(au => au.code), cbTimeout: 3000 });
      auction.callBids();
      return auction;
    }

    function pending() {
      return server.requests
        .filter(req => req.readyState !== XMLHttpRequest.DONE)
        .map(req => new URL(req.url).hostname.split('.')[0]);
    }

    function respond(id) {
      server.requests
        .filter(req => req.readyState !== XMLHttpRequest.DONE && new URL(req.url).hostname === `pbs-${id}.example`)
        .forEach(req => req.respond(200, {}, '{}'));
    }

    async function warmUp(serverIds, adUnitCount) {
      // the first auction teaches the auction module which origin each server uses
      startAuction(serverIds, adUnitCount);
      await flush();
      serverIds.forEach(respond);
      await flush();
    }

    beforeEach(() => {
      windowScheduler = window.scheduler;
      window.scheduler = { yield: () => Promise.resolve() };
      adapterManager.bidderRegistry.fakePbs = {
        callBids(s2sBidRequest, bidRequests, addBidResponse, done, ajax) {
          ajax(s2sBidRequest.s2sConfig.endpoint.p1Consent, { success: () => done(), error: () => done() }, '{}', { method: 'POST' });
        }
      };
    });

    afterEach(async () => {
      server.requests.filter(req => req.readyState !== XMLHttpRequest.DONE).forEach(req => req.respond(200, {}, '{}'));
      await flush();
      delete adapterManager.bidderRegistry.fakePbs;
      if (windowScheduler == null) {
        delete window.scheduler;
      } else {
        window.scheduler = windowScheduler;
      }
      config.resetConfig();
      auctionManager.clearAllAuctions();
    });

    Object.entries({
      'with auctionOptions.yield': true,
      'without auctionOptions.yield': false
    }).forEach(([t, yieldEnabled]) => {
      describe(t, () => {
        function setConfig(maxRequestsPerOrigin, serverIds) {
          config.setConfig({
            maxRequestsPerOrigin,
            auctionOptions: { yield: yieldEnabled },
            s2sConfig: serverIds.map(s2sConfig)
          });
        }

        it('checks each server against its own origin', async () => {
          setConfig(1, ['a', 'b']);
          await warmUp(['a', 'b']);
          // server A at capacity does not hold back server B
          startAuction(['a']);
          startAuction(['b']);
          await flush();
          expect(pending()).to.eql(['pbs-a', 'pbs-b']);
        });

        it('admits each queued auction when its own server has capacity', async () => {
          setConfig(1, ['a', 'b']);
          await warmUp(['a', 'b']);
          startAuction(['a', 'b']);
          startAuction(['b']);
          startAuction(['a']);
          await flush();
          expect(pending()).to.eql(['pbs-a', 'pbs-b']);
          respond('b');
          await flush();
          expect(pending()).to.eql(['pbs-a', 'pbs-b']);
          respond('a');
          await flush();
          expect(pending()).to.eql(['pbs-b', 'pbs-a']);
        });

        it('tracks single-request auctions for each server', async () => {
          setConfig(2, ['a', 'b']);
          // one auction calling both servers sends each of them one request
          await warmUp(['a', 'b'], 2);
          startAuction(['a'], 2);
          startAuction(['a'], 2);
          await flush();
          expect(pending()).to.eql(['pbs-a', 'pbs-a']);
        });

        it('queues auctions for a single server at capacity', async () => {
          setConfig(1, ['a']);
          await warmUp(['a']);
          const sent = server.requests.length;
          startAuction(['a']);
          startAuction(['a']);
          await flush();
          expect(pending()).to.eql(['pbs-a']);
          respond('a');
          await flush();
          expect(pending()).to.eql(['pbs-a']);
          expect(server.requests.length - sent).to.equal(2);
        });
      });
    });
  });
});
