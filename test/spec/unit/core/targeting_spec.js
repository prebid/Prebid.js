import { expect } from 'chai';
import {
  getAdUnitBidLimitMap,
  getGPTSlotsForAdUnits,
  getHighestCpmBidsFromBidPool,
  newTargeting,
  sortByDealAndPriceBucketOrDesirability,
  targeting as targetingInstance
} from 'src/targeting.js';
import { bidFilters } from 'src/targeting/filters.js';
import { config } from 'src/config.js';
import pbjs from 'src/prebid.js';
import { createBidReceived } from 'test/fixtures/fixtures.js';
import { DEFAULT_TARGETING_KEYS, EVENTS, JSON_MAPPING, NATIVE_KEYS, TARGETING_KEYS } from 'src/constants.js';
import { auctionManager } from 'src/auctionManager.js';
import * as events from 'src/events.js';
import * as utils from 'src/utils.js';
import { deepClone } from 'src/utils.js';
import { createBid } from '../../../../src/bidfactory.js';
import { hook, setupBeforeHookFnOnce } from '../../../../src/hook.js';
import { getHighestCpm, getHighestDesirability, highestDesirabilityFirst } from '../../../../src/utils/reducers.js';
import { getGlobal } from '../../../../src/prebidGlobal.js';
import { findSlotElementIdByAdId, recordSlotTargeting, slotHasTargetedAdId } from 'src/utils/gptTargeting.js';
import { lock } from '../../../../src/targeting/lock.js';
import { DEFAULT_PRIORITY, PRIORITY_INCREMENT } from '../../../../src/utils/desirability.js';

function mkBid(bid) {
  return Object.assign(createBid(), bid);
}

const sampleBid = {
  'bidderCode': 'rubicon',
  'width': '300',
  'height': '250',
  'adId': '148018fe5e',
  'cpm': 0.537234,
  'ad': 'markup',
  'ad_id': '3163950',
  'sizeId': '15',
  'requestTimestamp': 1454535718610,
  'responseTimestamp': 1454535724863,
  'timeToRespond': 123,
  'pbLg': '0.50',
  'pbMg': '0.50',
  'pbHg': '0.53',
  'adUnitCode': '/123456/header-bid-tag-0',
  'bidder': 'rubicon',
  'size': '300x250',
  'adserverTargeting': {
    'foobar': '300x250',
    [TARGETING_KEYS.BIDDER]: 'rubicon',
    [TARGETING_KEYS.AD_ID]: '148018fe5e',
    [TARGETING_KEYS.PRICE_BUCKET]: '0.53',
    [TARGETING_KEYS.DEAL]: '1234'
  },
  'dealId': '1234',
  'netRevenue': true,
  'currency': 'USD',
  'ttl': 300
};

const bid1 = mkBid(sampleBid);

const bid2 = mkBid({
  'bidderCode': 'rubicon',
  'width': '300',
  'height': '250',
  'adId': '5454545',
  'cpm': 0.25,
  'ad': 'markup',
  'ad_id': '3163950',
  'sizeId': '15',
  'requestTimestamp': 1454535718610,
  'responseTimestamp': 1454535724863,
  'timeToRespond': 123,
  'pbLg': '0.25',
  'pbMg': '0.25',
  'pbHg': '0.25',
  'adUnitCode': '/123456/header-bid-tag-0',
  'bidder': 'rubicon',
  'size': '300x250',
  'adserverTargeting': {
    'foobar': '300x250',
    [TARGETING_KEYS.BIDDER]: 'rubicon',
    [TARGETING_KEYS.AD_ID]: '5454545',
    [TARGETING_KEYS.PRICE_BUCKET]: '0.25'
  },
  'netRevenue': true,
  'currency': 'USD',
  'ttl': 300
});

const bid3 = mkBid({
  'bidderCode': 'rubicon',
  'width': '300',
  'height': '600',
  'adId': '48747745',
  'cpm': 0.75,
  'ad': 'markup',
  'ad_id': '3163950',
  'sizeId': '15',
  'requestTimestamp': 1454535718610,
  'responseTimestamp': 1454535724863,
  'timeToRespond': 123,
  'pbLg': '0.75',
  'pbMg': '0.75',
  'pbHg': '0.75',
  'adUnitCode': '/123456/header-bid-tag-1',
  'bidder': 'rubicon',
  'size': '300x600',
  'adserverTargeting': {
    'foobar': '300x600',
    [TARGETING_KEYS.BIDDER]: 'rubicon',
    [TARGETING_KEYS.AD_ID]: '48747745',
    [TARGETING_KEYS.PRICE_BUCKET]: '0.75'
  },
  'netRevenue': true,
  'currency': 'USD',
  'ttl': 300
});

const nativeBid1 = mkBid({
  'bidderCode': 'appnexus',
  'width': 0,
  'height': 0,
  'adId': '591e7c9354b633',
  'requestId': '24aae81e32d6f6',
  'mediaType': 'native',
  'source': 'client',
  'cpm': 10,
  'creativeId': 97494403,
  'currency': 'USD',
  'netRevenue': true,
  'ttl': 300,
  'adUnitCode': '/19968336/prebid_native_example_1',
  'appnexus': {
    'buyerMemberId': 9325
  },
  'meta': {
    'advertiserId': 2529885
  },
  'native': {
    'title': 'This is a Prebid Native Creative',
    'body': 'This is a Prebid Native Creative. There are many like it, but this one is mine.',
    'sponsoredBy': 'Prebid.org',
    'clickUrl': 'http://prebid.org/dev-docs/show-native-ads.html',
    'clickTrackers': ['http://www.clickUrl.com/404'],
    'impressionTrackers': ['http://imp.trackerUrl.com/it1'],
    'javascriptTrackers': '<script>//js script here</script>',
    'image': {
      'url': 'http://vcdn.adnxs.com/p/creative-image/94/22/cd/0f/9422cd0f-f400-45d3-80f5-2b92629d9257.jpg',
      'height': 2250,
      'width': 3000
    },
    'icon': {
      'url': 'http://vcdn.adnxs.com/p/creative-image/bd/59/a6/c6/bd59a6c6-0851-411d-a16d-031475a51312.png',
      'height': 83,
      'width': 127
    }
  },
  'auctionId': '72138a4a-b747-4192-9192-dcc41d675de8',
  'responseTimestamp': 1565785219461,
  'requestTimestamp': 1565785219405,
  'bidder': 'appnexus',
  'timeToRespond': 56,
  'pbLg': '5.00',
  'pbMg': '10.00',
  'pbHg': '10.00',
  'pbAg': '10.00',
  'pbDg': '10.00',
  'pbCg': '',
  'size': '0x0',
  'adserverTargeting': {
    [TARGETING_KEYS.BIDDER]: 'appnexus',
    [TARGETING_KEYS.AD_ID]: '591e7c9354b633',
    [TARGETING_KEYS.PRICE_BUCKET]: '10.00',
    [TARGETING_KEYS.SIZE]: '0x0',
    [TARGETING_KEYS.SOURCE]: 'client',
    [TARGETING_KEYS.FORMAT]: 'native',
    [NATIVE_KEYS.title]: 'This is a Prebid Native Creative',
    [NATIVE_KEYS.body]: 'This is a Prebid Native Creative. There are many like it, but this one is mine.',
    [NATIVE_KEYS.sponsoredBy]: 'Prebid.org',
    [NATIVE_KEYS.clickUrl]: 'http://prebid.org/dev-docs/show-native-ads.html',
    [NATIVE_KEYS.image]: 'http://vcdn.adnxs.com/p/creative-image/94/22/cd/0f/9422cd0f-f400-45d3-80f5-2b92629d9257.jpg',
    [NATIVE_KEYS.icon]: 'http://vcdn.adnxs.com/p/creative-image/bd/59/a6/c6/bd59a6c6-0851-411d-a16d-031475a51312.png'
  }
});

const nativeBid2 = mkBid({
  'bidderCode': 'dgads',
  'width': 0,
  'height': 0,
  'adId': '6e0aba55ed54e5',
  'requestId': '4de26ec83d9661',
  'mediaType': 'native',
  'source': 'client',
  'cpm': 1.90909091,
  'creativeId': 'xuidx6c901261b0x2b2',
  'currency': 'JPY',
  'netRevenue': true,
  'ttl': 60,
  'referrer': 'http://test.localhost:9999/integrationExamples/gpt/demo_native.html?pbjs_debug=true',
  'native': {
    'image': {
      'url': 'https://ads-tr.bigmining.com/img/300x250.png',
      'width': 300,
      'height': 250
    },
    'title': 'Test Title',
    'body': 'Test Description',
    'sponsoredBy': 'test.com',
    'clickUrl': 'http://prebid.org/',
    'clickTrackers': ['https://www.clickUrl.com/404'],
    'impressionTrackers': [
      'http://imp.trackerUrl.com/it2'
    ]
  },
  'auctionId': '72138a4a-b747-4192-9192-dcc41d675de8',
  'responseTimestamp': 1565785219607,
  'requestTimestamp': 1565785219409,
  'bidder': 'dgads',
  'adUnitCode': '/19968336/prebid_native_example_1',
  'timeToRespond': 198,
  'pbLg': '1.50',
  'pbMg': '1.90',
  'pbHg': '1.90',
  'pbAg': '1.90',
  'pbDg': '1.90',
  'pbCg': '',
  'size': '0x0',
  'adserverTargeting': {
    [TARGETING_KEYS.BIDDER]: 'dgads',
    [TARGETING_KEYS.AD_ID]: '6e0aba55ed54e5',
    [TARGETING_KEYS.PRICE_BUCKET]: '1.90',
    [TARGETING_KEYS.SIZE]: '0x0',
    [TARGETING_KEYS.SOURCE]: 'client',
    [TARGETING_KEYS.FORMAT]: 'native',
    [NATIVE_KEYS.image]: 'https://ads-tr.bigmining.com/img/300x250.png',
    [NATIVE_KEYS.title]: 'Test Title',
    [NATIVE_KEYS.body]: 'Test Description',
    [NATIVE_KEYS.sponsoredBy]: 'test.com',
    [NATIVE_KEYS.clickUrl]: 'http://prebid.org/'
  }
});

describe('targeting tests', function () {
  let sandbox;
  let enableSendAllBids = false;
  let useBidCache;
  let bidCacheFilterFunction;
  let undef;

  before(() => {
    hook.ready();
  });

  beforeEach(function() {
    sandbox = sinon.createSandbox();

    useBidCache = true;

    const origGetConfig = config.getConfig;
    sandbox.stub(config, 'getConfig').callsFake(function (key) {
      if (key === 'enableSendAllBids') {
        return enableSendAllBids;
      }
      if (key === 'useBidCache') {
        return useBidCache;
      }
      if (key === 'bidCacheFilterFunction') {
        return bidCacheFilterFunction;
      }
      return origGetConfig.apply(config, arguments);
    });
  });

  afterEach(function () {
    sandbox.restore();
    bidCacheFilterFunction = undef;
  });

  describe('isBidNotExpired', () => {
    let clock;
    beforeEach(() => {
      clock = sandbox.useFakeTimers(0);
    });

    Object.entries({
      'bid.ttlBuffer': (bid, ttlBuffer) => {
        bid.ttlBuffer = ttlBuffer;
      },
      'setConfig({ttlBuffer})': (_, ttlBuffer) => {
        config.setConfig({ ttlBuffer });
      },
    }).forEach(([t, setup]) => {
      describe(`respects ${t}`, () => {
        [0, 2].forEach(ttlBuffer => {
          it(`when ttlBuffer is ${ttlBuffer}`, () => {
            const bid = {
              responseTimestamp: 0,
              ttl: 10,
            };
            setup(bid, ttlBuffer);

            expect(bidFilters.isBidNotExpired(bid)).to.be.true;
            clock.tick((bid.ttl - ttlBuffer) * 1000 - 100);
            expect(bidFilters.isBidNotExpired(bid)).to.be.true;
            clock.tick(101);
            expect(bidFilters.isBidNotExpired(bid)).to.be.false;
          });
        });
      });
    });
  });

  describe('getAllTargeting', function () {
    let amBidsReceivedStub;
    let amGetAdUnitsStub;
    let bidExpiryStub;
    let logWarnStub;
    let logErrorStub;
    let bidsReceived;

    beforeEach(function () {
      bidsReceived = [bid1, bid2, bid3].map(deepClone);

      amBidsReceivedStub = sandbox.stub(auctionManager, 'getBidsReceived').callsFake(function() {
        return bidsReceived;
      });
      amGetAdUnitsStub = sandbox.stub(auctionManager, 'getAdUnitCodes').callsFake(function() {
        return ['/123456/header-bid-tag-0'];
      });
      bidExpiryStub = sandbox.stub(bidFilters, 'isBidNotExpired').returns(true);
      logWarnStub = sinon.stub(utils, 'logWarn');
      logErrorStub = sinon.stub(utils, 'logError');
    });

    afterEach(function() {
      config.resetConfig();
      logWarnStub.restore();
      logErrorStub.restore();
      amBidsReceivedStub.restore();
      amGetAdUnitsStub.restore();
      bidExpiryStub.restore();
    });

    describe('when the ad unit has adserverTargeting', function () {
      const adUnitCode = '/123456/header-bid-tag-0';
      let adServerTargeting;

      let getAdUnitsStub;

      before(function() {
        adServerTargeting = {};
        getAdUnitsStub = sandbox.stub(auctionManager, 'getAdUnits').callsFake(function() {
          return [
            {
              'code': adUnitCode,
              [JSON_MAPPING.ADSERVER_TARGETING]: adServerTargeting
            }
          ];
        });
      });

      after(function() {
        getAdUnitsStub.restore();
      });

      afterEach(function() {
        delete adServerTargeting.test_type;
      });
      describe('when handling different adunit targeting value types', () => {
        const pairs = [
          ['string', '2.3', '2.3'],
          ['number', 2.3, '2.3'],
          ['boolean', true, 'true'],
          ['string-separated', '2.3, 4.5', '2.3,4.5'],
          ['array-of-string', ['2.3', '4.5'], '2.3,4.5'],
          ['array-of-number', [2.3, 4.5], '2.3,4.5'],
          ['array-of-boolean', [true, false], 'true,false']
        ];
        pairs.forEach(([type, value, result]) => {
          it(`accepts ${type}`, function() {
            adServerTargeting.test_type = value;

            const targeting = targetingInstance.getAllTargeting([adUnitCode]);

            expect(targeting[adUnitCode].test_type).is.equal(result);
          });
        });
      });
      describe('when bidsReceived is empty', () => {
        it('includes ad unit targeting', () => {
          adServerTargeting.test = 'value';
          const targeting = targetingInstance.getAllTargeting([adUnitCode], 0, []);
          sinon.assert.match(targeting[adUnitCode], {
            test: 'value'
          });
        });

        it('does not look up bids received', () => {
          targetingInstance.getAllTargeting([adUnitCode], 0, []);
          sinon.assert.notCalled(auctionManager.getBidsReceived);
        });
      });
    });
    describe('when an ad unit code ran in more than one auction', function () {
      const adUnitCode = '/123456/header-bid-tag-0';
      const otherAdUnitCode = '/123456/header-bid-tag-1';
      let instance;
      let auctions;
      let retainedAdUnits;

      function fakeAuction(auctionId, adUnits) {
        // like a real auction, this keeps the ad unit code array of the request that started it
        const adUnitCodes = adUnits.map(adUnit => adUnit.code);
        return {
          getAuctionId: () => auctionId,
          getAdUnits: () => adUnits,
          getAdUnitCodes: () => adUnitCodes
        };
      }

      function retain(...auctionList) {
        auctions = auctionList;
        retainedAdUnits = auctionList.flatMap(auction => auction.getAdUnits());
      }

      beforeEach(function () {
        instance = newTargeting(auctionManager);
        auctions = [];
        retainedAdUnits = [];
        sandbox.stub(auctionManager, 'getAuctions').callsFake(() => auctions);
        sandbox.stub(auctionManager, 'getAdUnits').callsFake(() => retainedAdUnits);
      });

      it('drops ad server targeting from an auction that is no longer the latest for its code', function () {
        const first = fakeAuction('auction-1', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { encypher_verified: '1' } }
        ]);
        const second = fakeAuction('auction-2', [{ code: adUnitCode }]);
        retain(first, second);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'auction-2', second.getAdUnitCodes());

        const targeting = instance.getAllTargeting([adUnitCode], 0, []);

        expect(targeting[adUnitCode]).to.not.have.property('encypher_verified');
      });

      it('does not resurrect stale targeting when a same-id latest auction misses and expires', function () {
        const first = fakeAuction('shared-publisher-id', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { encypher_verified: '1' } }
        ]);
        const second = fakeAuction('shared-publisher-id', [{ code: adUnitCode }]);
        retain(first);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'shared-publisher-id', first.getAdUnitCodes());
        retain(first, second);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'shared-publisher-id', second.getAdUnitCodes());

        expect(instance.getAllTargeting([adUnitCode], 0, [])[adUnitCode])
          .to.not.have.property('encypher_verified');

        retain(first);
        expect(instance.getAllTargeting([adUnitCode], 0, [])[adUnitCode])
          .to.not.have.property('encypher_verified');
      });

      it('keeps ad server targeting set by the latest auction', function () {
        const first = fakeAuction('auction-1', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { encypher_verified: '1' } }
        ]);
        const second = fakeAuction('auction-2', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { encypher_verified: '1', encypher_att: 'epa_two' } }
        ]);
        retain(first, second);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'auction-2', second.getAdUnitCodes());

        const targeting = instance.getAllTargeting([adUnitCode], 0, []);

        expect(targeting[adUnitCode].encypher_verified).to.equal('1');
        expect(targeting[adUnitCode].encypher_att).to.equal('epa_two');
      });

      it('keeps every twin ad unit of the latest auction', function () {
        const first = fakeAuction('auction-1', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { stale: 'yes' } }
        ]);
        const second = fakeAuction('auction-2', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { twin_banner: 'a' } },
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { twin_video: 'b' } }
        ]);
        retain(first, second);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'auction-2', second.getAdUnitCodes());

        const targeting = instance.getAllTargeting([adUnitCode], 0, []);

        expect(targeting[adUnitCode].twin_banner).to.equal('a');
        expect(targeting[adUnitCode].twin_video).to.equal('b');
        expect(targeting[adUnitCode]).to.not.have.property('stale');
      });

      it('keeps an ad unit object that the latest auction reused from an earlier one', function () {
        const shared = { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { reused: 'kept' } };
        const first = fakeAuction('auction-1', [shared]);
        const second = fakeAuction('auction-2', [shared]);
        retain(first, second);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'auction-2', second.getAdUnitCodes());

        const targeting = instance.getAllTargeting([adUnitCode], 0, []);

        expect(targeting[adUnitCode].reused).to.equal('kept');
      });

      it('leaves a code the latest auction did not include alone', function () {
        const first = fakeAuction('auction-1', [
          { code: otherAdUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { overlapping: 'kept' } }
        ]);
        const second = fakeAuction('auction-2', [{ code: adUnitCode }]);
        retain(first, second);
        instance.setLatestAuctionForAdUnit(otherAdUnitCode, 'auction-1', first.getAdUnitCodes());
        instance.setLatestAuctionForAdUnit(adUnitCode, 'auction-2', second.getAdUnitCodes());

        const targeting = instance.getAllTargeting([adUnitCode, otherAdUnitCode], 0, []);

        expect(targeting[otherAdUnitCode].overlapping).to.equal('kept');
      });

      it('merges retained auctions for a code with no recorded latest auction', function () {
        const first = fakeAuction('auction-1', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { from_first: '1' } }
        ]);
        const second = fakeAuction('auction-2', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { from_second: '2' } }
        ]);
        retain(first, second);

        const targeting = instance.getAllTargeting([adUnitCode], 0, []);

        expect(targeting[adUnitCode].from_first).to.equal('1');
        expect(targeting[adUnitCode].from_second).to.equal('2');
      });

      it('does not treat an inherited property name as a recorded latest auction', function () {
        const code = 'constructor';
        retain(
          fakeAuction('auction-1', [
            { code, [JSON_MAPPING.ADSERVER_TARGETING]: { from_first: '1' } }
          ]),
          fakeAuction('auction-2', [
            { code, [JSON_MAPPING.ADSERVER_TARGETING]: { from_second: '2' } }
          ])
        );

        const targeting = instance.getAllTargeting([code], 0, [])[code];

        expect(targeting.from_first).to.equal('1');
        expect(targeting.from_second).to.equal('2');
      });

      it('records the latest request for an ad unit named __proto__', function () {
        const code = '__proto__';
        const first = fakeAuction('auction-1', [
          { code, [JSON_MAPPING.ADSERVER_TARGETING]: { stale: '1' } }
        ]);
        const second = fakeAuction('auction-2', [
          { code, [JSON_MAPPING.ADSERVER_TARGETING]: { current: '2' } }
        ]);
        retain(first, second);
        instance.setLatestAuctionForAdUnit(code, 'auction-2', second.getAdUnitCodes());

        const targeting = instance.getAllTargeting([code], 0, [])[code];

        expect(targeting.current).to.equal('2');
        expect(targeting).to.not.have.property('stale');
      });

      it('supersedes a same-id auction that the cache returns after the latest one', function () {
        const stale = fakeAuction('shared-publisher-id', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { encypher_verified: '1' } }
        ]);
        const current = fakeAuction('shared-publisher-id', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { encypher_att: 'epa_two' } }
        ]);
        retain(current, stale);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'shared-publisher-id', current.getAdUnitCodes());

        const targeting = instance.getAllTargeting([adUnitCode], 0, []);

        expect(targeting[adUnitCode].encypher_att).to.equal('epa_two');
        expect(targeting[adUnitCode]).to.not.have.property('encypher_verified');
      });

      it('supersedes each code on its own when two auctions share an id', function () {
        const first = fakeAuction('shared-publisher-id', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { from_first: '1' } },
          { code: otherAdUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { other_first: '1' } }
        ]);
        const second = fakeAuction('shared-publisher-id', [
          { code: adUnitCode, [JSON_MAPPING.ADSERVER_TARGETING]: { from_second: '2' } }
        ]);
        retain(first, second);
        instance.setLatestAuctionForAdUnit(adUnitCode, 'shared-publisher-id', second.getAdUnitCodes());
        instance.setLatestAuctionForAdUnit(otherAdUnitCode, 'shared-publisher-id', first.getAdUnitCodes());

        const targeting = instance.getAllTargeting([adUnitCode, otherAdUnitCode], 0, []);

        expect(targeting[adUnitCode].from_second).to.equal('2');
        expect(targeting[adUnitCode]).to.not.have.property('from_first');
        expect(targeting[otherAdUnitCode].other_first).to.equal('1');
      });
    });

    describe('when hb_deal is present in bid.adserverTargeting', function () {
      let bid4;

      beforeEach(function() {
        bid4 = utils.deepClone(bid1);
        bid4.adserverTargeting['hb_bidder'] = bid4.bidder = bid4.bidderCode = 'appnexus';
        bid4.cpm = 0;
        enableSendAllBids = true;

        bidsReceived.push(bid4);
      });

      after(function() {
        config.setConfig({
          targetingControls: {
            alwaysIncludeDeals: false
          }
        });
        enableSendAllBids = false;
      });

      it('returns targeting with both hb_deal and hb_deal_{bidder_code}', function () {
        config.setConfig({
          targetingControls: {
            alwaysIncludeDeals: true
          }
        });

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // We should add both keys rather than one or the other
        expect(targeting['/123456/header-bid-tag-0']).to.contain.keys('hb_deal', `hb_deal_${bid1.bidderCode}`, `hb_deal_${bid4.bidderCode}`);

        // We should assign both keys the same value
        expect(targeting['/123456/header-bid-tag-0']['hb_deal']).to.deep.equal(targeting['/123456/header-bid-tag-0'][`hb_deal_${bid1.bidderCode}`]);
      });
    });

    function expectHbVersion(expectation) {
      const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0', '/123456/header-bid-tag-1']);
      Object.values(targeting).forEach(tgMap => expectation(tgMap['hb_ver']));
    }

    it('will include hb_ver by default', () => {
      expectHbVersion(version => {
        expect(version).to.exist;
      });
    });

    it('will include hb_ver based on puc.version config', () => {
      config.setConfig({
        targetingControls: {
          version: 'custom-version'
        }
      });
      expectHbVersion(version => {
        expect(version).to.eql('custom-version');
      });
    });

    it('will enforce a limit on the number of auction keys when auctionKeyMaxChars setting is active', function () {
      config.setConfig({
        targetingControls: {
          auctionKeyMaxChars: 150
        }
      });

      const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0', '/123456/header-bid-tag-1']);
      expect(targeting['/123456/header-bid-tag-1']).to.deep.equal({});
      expect(targeting['/123456/header-bid-tag-0']).to.contain.keys('hb_pb', 'hb_adid', 'hb_bidder', 'hb_deal');
      expect(targeting['/123456/header-bid-tag-0']['hb_adid']).to.equal(bid1.adId);
      expect(logWarnStub.calledOnce).to.be.true;
    });

    it('will return an error when auctionKeyMaxChars setting is set too low for any auction keys to be allowed', function () {
      config.setConfig({
        targetingControls: {
          auctionKeyMaxChars: 50
        }
      });

      const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0', '/123456/header-bid-tag-1']);
      expect(targeting['/123456/header-bid-tag-1']).to.deep.equal({});
      expect(targeting['/123456/header-bid-tag-0']).to.deep.equal({});
      expect(logWarnStub.calledTwice).to.be.true;
      expect(logErrorStub.calledOnce).to.be.true;
    });

    it('will not filter hb_ver if any other targeting is set', () => {
      config.setConfig({
        targetingControls: {
          auctionKeyMaxChars: 150
        }
      });
      const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0', '/123456/header-bid-tag-1']);
      expect(targeting['/123456/header-bid-tag-1']).to.deep.equal({});
      expect(targeting['/123456/header-bid-tag-0']).to.contain.keys('hb_ver');
    });

    it('does not include adunit targeting for ad units that are not requested', () => {
      sandbox.stub(auctionManager, 'getAdUnits').callsFake(() => ([
        {
          code: 'au1',
          [JSON_MAPPING.ADSERVER_TARGETING]: { 'aut': 'v1' }
        },
        {
          code: 'au2',
          [JSON_MAPPING.ADSERVER_TARGETING]: { 'aut': 'v2' }
        }
      ]));
      expect(targetingInstance.getAllTargeting('au1').au2).to.not.exist;
    });

    describe('when bidLimit is present in setConfig', function () {
      let bid4;

      beforeEach(function() {
        bid4 = utils.deepClone(bid1);
        bid4.adserverTargeting['hb_bidder'] = bid4.bidder = bid4.bidderCode = 'appnexus';
        bid4.cpm = 2.25;
        bid4.adId = '8383838';
        enableSendAllBids = true;

        bidsReceived.push(bid4);
      });

      it('when sendBidsControl.bidLimit is set greater than 0 in getHighestCpmBidsFromBidPool', function () {
        config.setConfig({
          sendBidsControl: {
            bidLimit: 2,
            dealPrioritization: true
          }
        });

        const bids = getHighestCpmBidsFromBidPool(bidsReceived, getHighestCpm, 2);

        expect(bids.length).to.equal(3);
        expect(bids[0].adId).to.equal('8383838');
        expect(bids[1].adId).to.equal('148018fe5e');
        expect(bids[2].adId).to.equal('48747745');
      });

      it('when sendBidsControl.bidLimit is set greater than 0 and deal priortization is false in getHighestCpmBidsFromBidPool', function () {
        config.setConfig({
          sendBidsControl: {
            bidLimit: 2,
            dealPrioritization: false
          }
        });

        const bids = getHighestCpmBidsFromBidPool(bidsReceived, getHighestCpm, 2);

        expect(bids.length).to.equal(3);
        expect(bids[0].adId).to.equal('8383838');
        expect(bids[1].adId).to.equal('148018fe5e');
        expect(bids[2].adId).to.equal('48747745');
      });

      it('selects the top n number of bids when enableSendAllBids is true and and bitLimit is set', function () {
        let getAdUnitsStub = sandbox.stub(auctionManager, 'getAdUnits').callsFake(() => ([
          {
            code: '/123456/header-bid-tag-0',
          },
        ]));

        config.setConfig({
          sendBidsControl: {
            bidLimit: 1
          }
        });

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        const limitedBids = Object.keys(targeting['/123456/header-bid-tag-0']).filter(key => key.indexOf(TARGETING_KEYS.PRICE_BUCKET + '_') !== -1);

        getAdUnitsStub.restore();
        expect(limitedBids.length).to.equal(1);
      });

      it('sends all bids when enableSendAllBids is true and and bitLimit is above total number of bids received', function () {
        config.setConfig({
          sendBidsControl: {
            bidLimit: 50
          }
        });

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        const limitedBids = Object.keys(targeting['/123456/header-bid-tag-0']).filter(key => key.indexOf(TARGETING_KEYS.PRICE_BUCKET + '_') !== -1);

        expect(limitedBids.length).to.equal(2);
      });

      it('Sends all bids when enableSendAllBids is true and and bidLimit is set to 0', function () {
        config.setConfig({
          sendBidsControl: {
            bidLimit: 0
          }
        });

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        const limitedBids = Object.keys(targeting['/123456/header-bid-tag-0']).filter(key => key.indexOf(TARGETING_KEYS.PRICE_BUCKET + '_') !== -1);

        expect(limitedBids.length).to.equal(2);
      });

      describe('getHighestCpmBidsFromBidPool with getHighestDesirability', () => {
        const HIGH = DEFAULT_PRIORITY + PRIORITY_INCREMENT;
        const LOW = DEFAULT_PRIORITY;
        let pool;

        beforeEach(() => {
          pool = [
            mkBid({ adUnitCode: 'au', bidderCode: 'a', adId: 'a-hi', cpm: 1, desirability: 1, priority: HIGH }),
            mkBid({ adUnitCode: 'au', bidderCode: 'a', adId: 'a-lo', cpm: 100, desirability: 100, priority: LOW }),
            mkBid({ adUnitCode: 'au', bidderCode: 'b', adId: 'b-lo', cpm: 50, desirability: 50, priority: LOW }),
            mkBid({ adUnitCode: 'au', bidderCode: 'c', adId: 'c-hi', cpm: 2, desirability: 2, priority: HIGH }),
          ];
        });

        it('picks the higher priority bid from each bidder, and sorts higher priority first, regardless of cpm', () => {
          const bids = getHighestCpmBidsFromBidPool(pool, getHighestDesirability);
          expect(bids.map(b => b.adId)).to.eql(['c-hi', 'a-hi', 'b-lo']);
        });

        it('keeps the higher priority bids when a bid limit applies', () => {
          config.setConfig({ sendBidsControl: { dealPrioritization: false } });
          const bids = getHighestCpmBidsFromBidPool(pool, getHighestDesirability, 2);
          expect(bids.map(b => b.adId)).to.eql(['c-hi', 'a-hi']);
        });

        it('keeps the higher priority bids over deal bids when a bid limit applies and dealPrioritization is on', () => {
          config.setConfig({ sendBidsControl: { dealPrioritization: true } });
          pool.forEach(bid => { bid.adserverTargeting = { hb_pb: bid.cpm.toFixed(2) }; });
          pool.filter(bid => bid.priority === LOW).forEach(bid => { bid.adserverTargeting.hb_deal = `deal-${bid.adId}`; });
          const bids = getHighestCpmBidsFromBidPool(pool, getHighestDesirability, 2);
          expect(bids.map(b => b.adId)).to.eql(['c-hi', 'a-hi']);
        });
      });

      it('getHighestCpmBidsFromBidPool calculates bids limit properly when bidLimit is a map', function () {
        const bidLimit = {
          'adunit1': 2
        };
        const bids = [
          { ...bid1, bidderCode: 'rubicon', adUnitCode: 'adunit1' },
          { ...bid2, bidderCode: 'appnexus', adUnitCode: 'adunit1' },
          { ...bid3, bidderCode: 'dgads', adUnitCode: 'adunit1' },
        ];

        const limitedBids = getHighestCpmBidsFromBidPool(bids, getHighestCpm, bidLimit);

        expect(limitedBids.length).to.equal(2);
      });
    });

    it('getAdUnitBidLimitMap returns correct map of adUnitCode to bidLimit', function() {
      enableSendAllBids = true;
      let getAdUnitsStub = sandbox.stub(auctionManager, 'getAdUnits').callsFake(() => ([
        {
          code: 'adunit1',
          bidLimit: 2
        },
        {
          code: 'adunit2',
          bidLimit: 5
        },
        {
          code: 'adunit3'
        }
      ]));

      const adUnitBidLimitMap = getAdUnitBidLimitMap(['adunit1', 'adunit2', 'adunit3'], 0);

      expect(adUnitBidLimitMap).to.deep.equal({
        'adunit1': 2,
        'adunit2': 5,
        'adunit3': undefined
      });
      getAdUnitsStub.restore();
    });

    describe('targetingControls.allowZeroCpmBids', function () {
      let bid4;
      let bidderSettingsStorage;

      before(function() {
        bidderSettingsStorage = getGlobal().bidderSettings;
      });

      beforeEach(function () {
        bid4 = utils.deepClone(bid1);
        bid4.adserverTargeting = {
          hb_pb: '0.0',
          hb_adid: '567891011',
          hb_bidder: 'appnexus',
        };
        bid4.bidder = bid4.bidderCode = 'appnexus';
        bid4.cpm = 0;
        bidsReceived = [bid4];
      });

      after(function() {
        getGlobal().bidderSettings = bidderSettingsStorage;
        enableSendAllBids = false;
      });

      it('targeting should not include a 0 cpm by default', function() {
        bid4.adserverTargeting = {};
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.deep.equal({});
      });

      it('targeting should allow a 0 cpm with targetingControls.allowZeroCpmBids set to true', function () {
        getGlobal().bidderSettings = {
          standard: {
            allowZeroCpmBids: true
          }
        };

        enableSendAllBids = true;

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('hb_pb', 'hb_bidder', 'hb_adid', 'hb_bidder_appnexus', 'hb_adid_appnexus', 'hb_pb_appnexus');
        expect(targeting['/123456/header-bid-tag-0']['hb_pb']).to.equal('0.0');
      });

      it('targeting should allow a 0 cpm house bid without allowZeroCpmBids', function () {
        bid4.houseBid = true;
        bid4.priority = DEFAULT_PRIORITY;
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']['hb_bidder']).to.equal('appnexus');
        expect(targeting['/123456/header-bid-tag-0']['hb_pb']).to.equal('0.0');
      });

      it('a 0 cpm house bid should not win over ordinary demand', function () {
        bid4.houseBid = true;
        bid4.priority = DEFAULT_PRIORITY;
        const other = utils.deepClone(bid1);
        other.bidder = other.bidderCode = 'rubicon';
        other.adId = 'other';
        other.cpm = 0.01;
        other.priority = DEFAULT_PRIORITY;
        other.adserverTargeting = { hb_pb: '0.01', hb_adid: 'other', hb_bidder: 'rubicon' };
        bidsReceived = [bid4, other];
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']['hb_bidder']).to.equal('rubicon');
      });
    });

    describe('targetingControls.allowTargetingKeys', function () {
      let bid4;

      beforeEach(function() {
        bid4 = utils.deepClone(bid1);
        bid4.adserverTargeting = {
          hb_deal: '4321',
          hb_pb: '0.1',
          hb_adid: '567891011',
          hb_bidder: 'appnexus',
        };
        bid4.bidder = bid4.bidderCode = 'appnexus';
        bid4.cpm = 0.1; // losing bid so not included if enableSendAllBids === false
        bid4.dealId = '4321';
        enableSendAllBids = true;
        config.setConfig({
          targetingControls: {
            allowTargetingKeys: ['BIDDER', 'AD_ID', 'PRICE_BUCKET']
          }
        });
        bidsReceived.push(bid4);
      });

      it('targeting should include custom keys', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('foobar');
      });

      it('targeting should include keys prefixed by allowed default targeting keys', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('hb_bidder_rubicon', 'hb_adid_rubicon', 'hb_pb_rubicon');
        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('hb_bidder_appnexus', 'hb_adid_appnexus', 'hb_pb_appnexus');
      });

      it('targeting should not include keys prefixed by disallowed default targeting keys', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.not.have.all.keys(['hb_deal_appnexus', 'hb_deal_rubicon']);
      });
    });

    describe('hb_seat', function () {
      beforeEach(function () {
        const bid = utils.deepClone(bid1);
        bid.adserverTargeting[TARGETING_KEYS.SEAT] = 'buyerSeat';
        bidsReceived = [bid];
      });

      it('is not included by default', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.not.have.property(TARGETING_KEYS.SEAT);
      });

      it('is included when allowed by allowTargetingKeys', function () {
        config.setConfig({
          targetingControls: {
            allowTargetingKeys: ['BIDDER', 'AD_ID', 'PRICE_BUCKET', 'SEAT']
          }
        });
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0'][TARGETING_KEYS.SEAT]).to.equal('buyerSeat');
      });
    });

    describe('targetingControls.addTargetingKeys', function () {
      let winningBid = null;

      beforeEach(function () {
        bidsReceived = [bid1, bid2, nativeBid1, nativeBid2].map(deepClone);
        bidsReceived.forEach((bid) => {
          bid.adserverTargeting[TARGETING_KEYS.SOURCE] = 'test-source';
          bid.adUnitCode = 'adunit';
          if (winningBid == null || bid.cpm > winningBid.cpm) {
            winningBid = bid;
          }
        });
        enableSendAllBids = true;
      });

      const expandKey = function (key) {
        const keys = new Set();
        if (winningBid.adserverTargeting[key] != null) {
          keys.add(key);
        }
        bidsReceived
          .filter((bid) => bid.adserverTargeting[key] != null)
          .map((bid) => bid.bidderCode)
          .forEach((code) => keys.add(`${key}_${code}`.substr(0, 20)));
        return [...keys];
      };

      const targetingResult = function () {
        return targetingInstance.getAllTargeting(['adunit'])['adunit'];
      };

      it('should include added keys', function () {
        config.setConfig({
          targetingControls: {
            addTargetingKeys: ['SOURCE']
          }
        });
        expect(targetingResult()).to.include.all.keys(...expandKey(TARGETING_KEYS.SOURCE));
      });

      it('should keep default and native keys', function() {
        config.setConfig({
          targetingControls: {
            addTargetingKeys: ['SOURCE']
          }
        });
        const defaultKeys = new Set(Object.values(DEFAULT_TARGETING_KEYS));

        const expectedKeys = new Set();
        bidsReceived
          .map((bid) => Object.keys(bid.adserverTargeting))
          .reduce((left, right) => left.concat(right), [])
          .filter((key) => defaultKeys.has(key))
          .map(expandKey)
          .reduce((left, right) => left.concat(right), [])
          .forEach((k) => expectedKeys.add(k));
        expect(targetingResult()).to.include.all.keys(...expectedKeys);
      });

      it('should not be allowed together with allowTargetingKeys', function () {
        config.setConfig({
          targetingControls: {
            allowTargetingKeys: [TARGETING_KEYS.BIDDER],
            addTargetingKeys: [TARGETING_KEYS.SOURCE]
          }
        });
        expect(targetingResult).to.throw();
      });
    });

    describe('targetingControls.allowSendAllBidsTargetingKeys', function () {
      let bid4;

      beforeEach(function() {
        bid4 = utils.deepClone(bid1);
        bid4.adserverTargeting = {
          hb_deal: '4321',
          hb_pb: '0.1',
          hb_adid: '567891011',
          hb_bidder: 'appnexus',
        };
        bid4.bidder = bid4.bidderCode = 'appnexus';
        bid4.cpm = 0.1; // losing bid so not included if enableSendAllBids === false
        bid4.dealId = '4321';
        enableSendAllBids = true;
        config.setConfig({
          targetingControls: {
            allowTargetingKeys: ['BIDDER', 'AD_ID', 'PRICE_BUCKET'],
            allowSendAllBidsTargetingKeys: ['PRICE_BUCKET', 'AD_ID']
          }
        });
        bidsReceived.push(bid4);
      });

      it('targeting should include custom keys', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('foobar');
      });

      it('targeting should only include keys prefixed by allowed default send all bids targeting keys and standard keys', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('hb_bidder', 'hb_adid', 'hb_pb');
        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('hb_adid_rubicon', 'hb_pb_rubicon');
        expect(targeting['/123456/header-bid-tag-0']).to.include.all.keys('hb_bidder', 'hb_adid', 'hb_pb', 'hb_adid_appnexus', 'hb_pb_appnexus');
      });

      it('targeting should not include keys prefixed by disallowed default targeting keys and disallowed send all bid targeting keys', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']).to.not.have.all.keys(['hb_deal', 'hb_bidder_rubicon', 'hb_bidder_appnexus', 'hb_deal_appnexus', 'hb_deal_rubicon']);
      });
    });

    describe('targetingControls.alwaysIncludeDeals', function () {
      let bid4;

      beforeEach(function() {
        bid4 = utils.deepClone(bid1);
        bid4.adserverTargeting = {
          hb_deal: '4321',
          hb_pb: '0.1',
          hb_adid: '567891011',
          hb_bidder: 'appnexus',
        };
        bid4.bidder = bid4.bidderCode = 'appnexus';
        bid4.cpm = 0.1; // losing bid so not included if enableSendAllBids === false
        bid4.dealId = '4321';
        enableSendAllBids = false;

        bidsReceived.push(bid4);
      });

      it('does not include losing deals when alwaysIncludeDeals not set', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Rubicon wins bid and has deal, but alwaysIncludeDeals is false, so only top bid plus deal_id
        // appnexus does not get sent since alwaysIncludeDeals is not defined
        sinon.assert.match(targeting['/123456/header-bid-tag-0'], {
          'hb_deal_rubicon': '1234',
          'hb_deal': '1234',
          'hb_pb': '0.53',
          'hb_adid': '148018fe5e',
          'hb_bidder': 'rubicon',
          'foobar': '300x250',
          'hb_deal_appnexus': sinon.match(val => typeof val === 'undefined'),
        });
      });

      it('does not include losing deals when alwaysIncludeDeals set to false', function () {
        config.setConfig({
          targetingControls: {
            alwaysIncludeDeals: false
          }
        });

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Rubicon wins bid and has deal, but alwaysIncludeDeals is false, so only top bid plus deal_id
        // appnexus does not get sent since alwaysIncludeDeals is false
        sinon.assert.match(targeting['/123456/header-bid-tag-0'], {
          'hb_deal_rubicon': '1234', // This is just how it works before this PR, always added no matter what for winner if they have deal
          'hb_deal': '1234',
          'hb_pb': '0.53',
          'hb_adid': '148018fe5e',
          'hb_bidder': 'rubicon',
          'foobar': '300x250',
          'hb_deal_appnexus': sinon.match(val => typeof val === 'undefined')
        });
      });

      it('includes losing deals when alwaysIncludeDeals set to true and also winning deals bidder KVPs', function () {
        config.setConfig({
          targetingControls: {
            alwaysIncludeDeals: true
          }
        });
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Rubicon wins bid and has a deal, so all KVPs for them are passed (top plus bidder specific)
        // Appnexus had deal so passed through
        sinon.assert.match(targeting['/123456/header-bid-tag-0'], {
          'hb_deal_rubicon': '1234',
          'hb_deal': '1234',
          'hb_pb': '0.53',
          'hb_adid': '148018fe5e',
          'hb_bidder': 'rubicon',
          'foobar': '300x250',
          'hb_pb_rubicon': '0.53',
          'hb_adid_rubicon': '148018fe5e',
          'hb_bidder_rubicon': 'rubicon',
          'hb_deal_appnexus': '4321',
          'hb_pb_appnexus': '0.1',
          'hb_adid_appnexus': '567891011',
          'hb_bidder_appnexus': 'appnexus'
        });
      });

      it('includes winning bid even when it is not a deal, plus other deal KVPs', function () {
        config.setConfig({
          targetingControls: {
            alwaysIncludeDeals: true
          }
        });
        const bid5 = utils.deepClone(bid4);
        bid5.adserverTargeting = {
          hb_pb: '3.0',
          hb_adid: '111111',
          hb_bidder: 'pubmatic',
          foobar: '300x250'
        };
        bid5.bidder = bid5.bidderCode = 'pubmatic';
        bid5.cpm = 3.0; // winning bid!
        delete bid5.dealId; // no deal with winner
        bidsReceived.push(bid5);

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Pubmatic wins but no deal. So only top bid KVPs for them is sent
        // Rubicon has a dealId so passed through
        // Appnexus has a dealId so passed through
        sinon.assert.match(targeting['/123456/header-bid-tag-0'], {
          'hb_bidder': 'pubmatic',
          'hb_adid': '111111',
          'hb_pb': '3.0',
          'foobar': '300x250',
          'hb_deal_rubicon': '1234',
          'hb_pb_rubicon': '0.53',
          'hb_adid_rubicon': '148018fe5e',
          'hb_bidder_rubicon': 'rubicon',
          'hb_deal_appnexus': '4321',
          'hb_pb_appnexus': '0.1',
          'hb_adid_appnexus': '567891011',
          'hb_bidder_appnexus': 'appnexus'
        });
      });
    });

    describe('targetingControls.alwaysIncludeDeals with enableSendAllBids', function () {
      beforeEach(function() {
        enableSendAllBids = true;
      });

      it('includes bids w/o deal when enableSendAllBids and alwaysIncludeDeals set to true', function () {
        config.setConfig({
          enableSendAllBids: true,
          targetingControls: {
            alwaysIncludeDeals: true
          }
        });

        const bid5 = utils.deepClone(bid1);
        bid5.adserverTargeting = {
          hb_pb: '3.0',
          hb_adid: '111111',
          hb_bidder: 'pubmatic',
          foobar: '300x250'
        };
        bid5.bidder = bid5.bidderCode = 'pubmatic';
        bid5.cpm = 3.0; // winning bid!
        delete bid5.dealId; // no deal with winner
        bidsReceived.push(bid5);

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Pubmatic wins but no deal. But enableSendAllBids is true.
        // So Pubmatic is passed through
        sinon.assert.match(targeting['/123456/header-bid-tag-0'], {
          'hb_bidder': 'pubmatic',
          'hb_adid': '111111',
          'hb_pb': '3.0',
          'foobar': '300x250',
          'hb_pb_pubmatic': '3.0',
          'hb_adid_pubmatic': '111111',
          'hb_bidder_pubmatic': 'pubmatic',
          'hb_deal_rubicon': '1234',
          'hb_pb_rubicon': '0.53',
          'hb_adid_rubicon': '148018fe5e',
          'hb_bidder_rubicon': 'rubicon'
        });
      });
    });

    describe('targetingControls.allBidsCustomTargeting', function () {
      beforeEach(function () {
        const winningBid = deepClone(bid1);
        winningBid.adserverTargeting.foobar = 'winner';

        const losingBid = utils.deepClone(bid2);
        losingBid.adserverTargeting = {
          hb_deal: '4321',
          hb_pb: '0.1',
          hb_adid: '567891011',
          hb_bidder: 'appnexus',
          foobar: 'loser'
        };
        losingBid.bidder = losingBid.bidderCode = 'appnexus';
        losingBid.cpm = 0.1;

        bidsReceived = [winningBid, losingBid];
        enableSendAllBids = false;
      });

      afterEach(function () {
        config.resetConfig();
      });

      it('should merge custom targeting from all bids when allBidsCustomTargeting: true', function () {
        // Default behavior - no specific configuration
        config.setConfig({ targetingControls: { allBidsCustomTargeting: true } });
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Custom key values from both bids should be combined to maintain existing functionality
        expect(targeting['/123456/header-bid-tag-0']).to.have.property('foobar');
        expect(targeting['/123456/header-bid-tag-0']['foobar']).to.equal('winner,loser');
      });

      it('should use custom targeting from winning bid when allBidsCustomTargeting=false', function () {
        // Set allBidsCustomTargeting to false
        config.setConfig({
          targetingControls: {
            allBidsCustomTargeting: false
          }
        });

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Only the winning bid's custom key value should be used
        expect(targeting['/123456/header-bid-tag-0']).to.have.property('foobar');
        expect(targeting['/123456/header-bid-tag-0']['foobar']).to.equal('winner');
      });

      it('should use custom targeting from winning bid when allBidsCustomTargeting is not set', function () {
        // allBidsCustomTargeting defaults to false
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Only the winning bid's custom key value should be used
        expect(targeting['/123456/header-bid-tag-0']).to.have.property('foobar');
        expect(targeting['/123456/header-bid-tag-0']['foobar']).to.equal('winner');
      });

      it('should handle multiple custom keys correctly when allBidsCustomTargeting=false', function () {
        // Add another custom key to the bids
        bidsReceived[0].adserverTargeting.custom1 = 'value1';
        bidsReceived[1].adserverTargeting.custom2 = 'value2';

        config.setConfig({
          targetingControls: {
            allBidsCustomTargeting: false
          }
        });

        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

        // Only winning bid's custom values should be present
        expect(targeting['/123456/header-bid-tag-0']).to.have.property('foobar');
        expect(targeting['/123456/header-bid-tag-0'].foobar).to.equal('winner');
        expect(targeting['/123456/header-bid-tag-0']).to.have.property('custom1');
        expect(targeting['/123456/header-bid-tag-0']).to.not.have.property('custom2');
      });
    });

    it('selects the top bid when enableSendAllBids true', function () {
      enableSendAllBids = true;
      const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

      // we should only get the targeting data for the one requested adunit
      expect(Object.keys(targeting).length).to.equal(1);

      const sendAllBidCpm = Object.keys(targeting['/123456/header-bid-tag-0']).filter(key => key.indexOf(TARGETING_KEYS.PRICE_BUCKET + '_') !== -1);
      // we shouldn't get more than 1 key for hb_pb_${bidder}
      expect(sendAllBidCpm.length).to.equal(1);

      // expect the winning CPM to be equal to the sendAllBidCPM
      expect(targeting['/123456/header-bid-tag-0'][TARGETING_KEYS.PRICE_BUCKET + '_rubicon']).to.deep.equal(targeting['/123456/header-bid-tag-0'][TARGETING_KEYS.PRICE_BUCKET]);
    });

    if (FEATURES.NATIVE) {
      it('ensures keys are properly generated when enableSendAllBids is true and multiple bidders use native', function () {
        const nativeAdUnitCode = '/19968336/prebid_native_example_1';
        enableSendAllBids = true;

        // update mocks for this test to return native bids
        amBidsReceivedStub.callsFake(function () {
          return [nativeBid1, nativeBid2];
        });
        amGetAdUnitsStub.callsFake(function () {
          return [nativeAdUnitCode];
        });

        const targeting = targetingInstance.getAllTargeting([nativeAdUnitCode]);
        expect(targeting[nativeAdUnitCode].hb_pb_dgads).to.exist.and.to.equal(nativeBid2.pbMg);
      });
    }

    describe('bidTargetingExclusion', function () {
      it('includes all bids in targeting when bidTargetingExclusion is not set', function () {
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']['hb_adid']).to.equal(bid1.adId);
        expect(targeting['/123456/header-bid-tag-0']['hb_pb']).to.equal('0.53');
      });

      it('includes bid in targeting when bidTargetingExclusion returns true for that bid', function () {
        config.setConfig({
          bidTargetingExclusion: (bid) => bid.cpm >= 0.5
        });
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);
        expect(targeting['/123456/header-bid-tag-0']['hb_adid']).to.equal(bid1.adId);
        expect(targeting['/123456/header-bid-tag-0']['hb_pb']).to.equal('0.53');
        config.resetConfig();
      });

      it('excludes bid from targeting when bidTargetingExclusion returns false for that bid', function () {
        config.setConfig({
          bidTargetingExclusion: (bid) => bid.adId !== bid1.adId
        });
        // Pass bidsReceived so both bid1 and bid2 are in the pool (getBidsReceived() returns only one per bidder per ad unit)
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0'], undefined, bidsReceived);
        expect(targeting['/123456/header-bid-tag-0']['hb_adid']).to.equal(bid2.adId);
        expect(targeting['/123456/header-bid-tag-0']['hb_pb']).to.equal('0.25');
        config.resetConfig();
      });

      it('excludes all bids for ad unit when bidTargetingExclusion returns false for all', function () {
        config.setConfig({
          bidTargetingExclusion: () => false
        });
        // Pass bidsReceived so both ad units have bids; all excluded so no winner for either
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0', '/123456/header-bid-tag-1'], undefined, bidsReceived);
        expect(targeting).to.contain.key('/123456/header-bid-tag-0');
        expect(targeting).to.contain.key('/123456/header-bid-tag-1');
        expect(targeting['/123456/header-bid-tag-0']).to.not.contain.key('hb_adid');
        expect(targeting['/123456/header-bid-tag-1']).to.not.contain.key('hb_adid');
        config.resetConfig();
      });

      it('calls bidTargetingExclusion with (bid, initiallyFilteredBids) and uses second argument', function () {
        config.setConfig({
          bidTargetingExclusion: (bid, initiallyFilteredBids) => {
            const sameUnit = initiallyFilteredBids.filter(b => b.adUnitCode === bid.adUnitCode);
            return sameUnit.length > 1;
          }
        });
        // tag-0 has bid1 and bid2 (2 bids), tag-1 has bid3 only (1 bid) → only tag-0 bids included
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0', '/123456/header-bid-tag-1'], undefined, bidsReceived);
        expect(targeting['/123456/header-bid-tag-0']['hb_adid']).to.equal(bid1.adId);
        expect(targeting['/123456/header-bid-tag-1']).to.not.contain.key('hb_adid');
        config.resetConfig();
      });

      it('excludes bid from targeting when bidTargetingExclusion throws and logs warning', function () {
        logWarnStub.resetHistory();
        config.setConfig({
          bidTargetingExclusion: (bid) => {
            if (bid.adId === bid1.adId) {
              throw new Error('test error');
            }
            return true;
          }
        });
        const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0'], undefined, bidsReceived);
        expect(targeting['/123456/header-bid-tag-0']['hb_adid']).to.equal(bid2.adId);
        expect(targeting['/123456/header-bid-tag-0']['hb_pb']).to.equal('0.25');
        expect(logWarnStub.calledOnce).to.be.true;
        expect(logWarnStub.firstCall.args[0]).to.include('Error in bidTargetingExclusion function');
        expect(logWarnStub.firstCall.args[0]).to.include('rubicon');
        expect(logWarnStub.firstCall.args[0]).to.include('/123456/header-bid-tag-0');
        config.resetConfig();
      });
    });

    describe('with bidDesirabilityAdjustment', function () {
      const adUnitCode = '/123456/header-bid-tag-0';
      let lowCpmDesirable, highCpmUndesirable;

      function desirabilityBid(bidderCode, adId, cpm, desirability, pb) {
        const bid = deepClone(bid1);
        delete bid.dealId;
        return Object.assign(bid, {
          bidderCode,
          bidder: bidderCode,
          adId,
          cpm,
          desirability,
          adserverTargeting: {
            [TARGETING_KEYS.BIDDER]: bidderCode,
            [TARGETING_KEYS.AD_ID]: adId,
            [TARGETING_KEYS.PRICE_BUCKET]: pb
          }
        });
      }

      beforeEach(function () {
        lowCpmDesirable = desirabilityBid('bidderA', 'adid-a', 2, 5, '2.00');
        highCpmUndesirable = desirabilityBid('bidderB', 'adid-b', 3, 1, '3.00');
        bidsReceived = [lowCpmDesirable, highCpmUndesirable];
      });

      afterEach(function () {
        enableSendAllBids = false;
        config.resetConfig();
      });

      it('sets the winning keys to the most desirable bid rather than the highest CPM', function () {
        const targeting = targetingInstance.getAllTargeting(adUnitCode)[adUnitCode];
        expect(targeting[TARGETING_KEYS.AD_ID]).to.equal('adid-a');
        expect(targeting[TARGETING_KEYS.BIDDER]).to.equal('bidderA');
        expect(targeting[TARGETING_KEYS.PRICE_BUCKET]).to.equal('2.00');
      });

      it('sets the winning keys to the most desirable bid when sending all bids', function () {
        enableSendAllBids = true;
        const targeting = targetingInstance.getAllTargeting(adUnitCode)[adUnitCode];
        expect(targeting[TARGETING_KEYS.AD_ID]).to.equal('adid-a');
        expect(targeting[`${TARGETING_KEYS.AD_ID}_bidderA`]).to.equal('adid-a');
        expect(targeting[`${TARGETING_KEYS.AD_ID}_bidderB`]).to.equal('adid-b');
      });

      it('targets the same bid that getWinningBids selects by desirability', function () {
        const [best] = targetingInstance.getWinningBids(adUnitCode, undefined, getHighestDesirability);
        expect(best.adId, 'getWinningBids by desirability').to.equal('adid-a');
        expect(targetingInstance.getAllTargeting(adUnitCode)[adUnitCode][TARGETING_KEYS.AD_ID], 'hb_adid').to.equal(best.adId);
      });

      it('still targets the highest CPM bid when desirability mirrors CPM', function () {
        lowCpmDesirable.desirability = lowCpmDesirable.cpm;
        highCpmUndesirable.desirability = highCpmUndesirable.cpm;
        const targeting = targetingInstance.getAllTargeting(adUnitCode)[adUnitCode];
        expect(targeting[TARGETING_KEYS.AD_ID]).to.equal('adid-b');
      });

      it('does not let a zero desirability outrank a positive one under bidLimit and dealPrioritization', function () {
        enableSendAllBids = true;
        sandbox.stub(auctionManager, 'getAdUnits').returns([{ code: adUnitCode }]);
        config.setConfig({ sendBidsControl: { bidLimit: 1, dealPrioritization: true } });
        lowCpmDesirable.desirability = 2;
        highCpmUndesirable.desirability = 0;
        const targeting = targetingInstance.getAllTargeting(adUnitCode)[adUnitCode];
        expect(targeting[TARGETING_KEYS.AD_ID]).to.equal('adid-a');
        expect(targeting[`${TARGETING_KEYS.AD_ID}_bidderA`]).to.equal('adid-a');
        expect(targeting[`${TARGETING_KEYS.AD_ID}_bidderB`]).to.not.exist;
      });
    });
  }); // end getAllTargeting tests

  describe('getAllTargeting will work correctly when a hook raises has modified flag in getHighestCpmBidsFromBidPool', function () {
    let bidsReceived;

    beforeEach(function () {
      bidsReceived = [bid2, bid1].map(deepClone);

      sandbox.stub(auctionManager, 'getBidsReceived').callsFake(function() {
        return bidsReceived;
      });
      sandbox.stub(auctionManager, 'getAdUnitCodes').callsFake(function() {
        return ['/123456/header-bid-tag-0'];
      });
      sandbox.stub(bidFilters, 'isBidNotExpired').returns(true);

      setupBeforeHookFnOnce(getHighestCpmBidsFromBidPool, function (fn, bidsReceived, highestCpmCallback, adUnitBidLimit = 0, hasModified = false) {
        fn.call(this, bidsReceived, highestCpmCallback, adUnitBidLimit, true);
      });
    });

    afterEach(function () {
      getHighestCpmBidsFromBidPool.getHooks().remove();
    });

    it('will apply correct targeting', function () {
      const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

      expect(targeting['/123456/header-bid-tag-0']['hb_pb']).to.equal('0.53');
      expect(targeting['/123456/header-bid-tag-0']['hb_adid']).to.equal('148018fe5e');
    });
  });

  describe('getAllTargeting without bids return empty object', function () {
    beforeEach(function () {
      enableSendAllBids = false;
      sandbox.stub(auctionManager, 'getBidsReceived').callsFake(function() {
        return [];
      });
      sandbox.stub(auctionManager, 'getAdUnitCodes').callsFake(function() {
        return ['/123456/header-bid-tag-0'];
      });
      sandbox.stub(bidFilters, 'isBidNotExpired').returns(true);
    });

    it('returns targetingSet correctly', function () {
      const targeting = targetingInstance.getAllTargeting(['/123456/header-bid-tag-0']);

      // we should only get the targeting data for the one requested adunit to at least exist even though it has no keys to set
      expect(Object.keys(targeting).length).to.equal(1);
    });
  }); // end getAllTargeting without bids return empty object

  describe('Targeting in concurrent auctions', function () {
    describe('check getOldestBid', function () {
      let auctionManagerStub;
      beforeEach(function () {
        enableSendAllBids = false;
        sandbox.stub(bidFilters, 'isBidNotExpired').returns(true);
        auctionManagerStub = sandbox.stub(auctionManager, 'getBidsReceived');
      });

      it('should use bids from pool to get Winning Bid', function () {
        const bidsReceived = [
          createBidReceived({ bidder: 'appnexus', cpm: 7, auctionId: 1, responseTimestamp: 100, adUnitCode: 'code-0', adId: 'adid-1' }),
          createBidReceived({ bidder: 'rubicon', cpm: 6, auctionId: 1, responseTimestamp: 101, adUnitCode: 'code-1', adId: 'adid-2' }),
          createBidReceived({ bidder: 'appnexus', cpm: 6, auctionId: 2, responseTimestamp: 102, adUnitCode: 'code-0', adId: 'adid-3' }),
          createBidReceived({ bidder: 'rubicon', cpm: 6, auctionId: 2, responseTimestamp: 103, adUnitCode: 'code-1', adId: 'adid-4' }),
        ];
        const adUnitCodes = ['code-0', 'code-1'];

        const bids = targetingInstance.getWinningBids(adUnitCodes, bidsReceived);

        expect(bids.length).to.equal(2);
        expect(bids[0].adId).to.equal('adid-1');
        expect(bids[1].adId).to.equal('adid-2');
      });

      it('should honor useBidCache', function() {
        useBidCache = true;

        auctionManagerStub.returns([
          createBidReceived({ bidder: 'appnexus', cpm: 7, auctionId: 1, responseTimestamp: 100, adUnitCode: 'code-0', adId: 'adid-1' }),
          createBidReceived({ bidder: 'appnexus', cpm: 5, auctionId: 2, responseTimestamp: 102, adUnitCode: 'code-0', adId: 'adid-2' }),
        ]);

        const adUnitCodes = ['code-0'];
        targetingInstance.setLatestAuctionForAdUnit('code-0', 2, adUnitCodes);

        let bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(1);
        expect(bids[0].adId).to.equal('adid-1');
        expect(bids[0].latestTargetedAuctionId).to.equal(2);

        useBidCache = false;

        bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(1);
        expect(bids[0].adId).to.equal('adid-2');
        expect(bids[0].latestTargetedAuctionId).to.equal(2);
      });

      it('should use bidCacheFilterFunction', function() {
        auctionManagerStub.returns([
          createBidReceived({ bidder: 'appnexus', cpm: 7, auctionId: 1, responseTimestamp: 100, adUnitCode: 'code-0', adId: 'adid-1', mediaType: 'banner' }),
          createBidReceived({ bidder: 'appnexus', cpm: 5, auctionId: 2, responseTimestamp: 102, adUnitCode: 'code-0', adId: 'adid-2', mediaType: 'banner' }),
          createBidReceived({ bidder: 'appnexus', cpm: 6, auctionId: 1, responseTimestamp: 101, adUnitCode: 'code-1', adId: 'adid-3', mediaType: 'banner' }),
          createBidReceived({ bidder: 'appnexus', cpm: 8, auctionId: 2, responseTimestamp: 103, adUnitCode: 'code-1', adId: 'adid-4', mediaType: 'banner' }),
          createBidReceived({ bidder: 'appnexus', cpm: 27, auctionId: 1, responseTimestamp: 100, adUnitCode: 'code-2', adId: 'adid-5', mediaType: 'video' }),
          createBidReceived({ bidder: 'appnexus', cpm: 25, auctionId: 2, responseTimestamp: 102, adUnitCode: 'code-2', adId: 'adid-6', mediaType: 'video' }),
          createBidReceived({ bidder: 'appnexus', cpm: 26, auctionId: 1, responseTimestamp: 101, adUnitCode: 'code-3', adId: 'adid-7', mediaType: 'video' }),
          createBidReceived({ bidder: 'appnexus', cpm: 28, auctionId: 2, responseTimestamp: 103, adUnitCode: 'code-3', adId: 'adid-8', mediaType: 'video' }),
        ]);

        const adUnitCodes = ['code-0', 'code-1', 'code-2', 'code-3'];
        adUnitCodes.forEach(code => targetingInstance.setLatestAuctionForAdUnit(code, 2, adUnitCodes));

        // Bid Caching On, No Filter Function
        useBidCache = true;
        bidCacheFilterFunction = undef;
        let bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(4);
        expect(bids[0].adId).to.equal('adid-1');
        expect(bids[0].latestTargetedAuctionId).to.equal(2);
        expect(bids[1].adId).to.equal('adid-4');
        expect(bids[1].latestTargetedAuctionId).to.equal(2);
        expect(bids[2].adId).to.equal('adid-5');
        expect(bids[2].latestTargetedAuctionId).to.equal(2);
        expect(bids[3].adId).to.equal('adid-8');
        expect(bids[3].latestTargetedAuctionId).to.equal(2);

        // Bid Caching Off, No Filter Function
        useBidCache = false;
        bidCacheFilterFunction = undef;
        bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(4);
        expect(bids[0].adId).to.equal('adid-2');
        expect(bids[0].latestTargetedAuctionId).to.equal(2);
        expect(bids[1].adId).to.equal('adid-4');
        expect(bids[1].latestTargetedAuctionId).to.equal(2);
        expect(bids[2].adId).to.equal('adid-6');
        expect(bids[2].latestTargetedAuctionId).to.equal(2);
        expect(bids[3].adId).to.equal('adid-8');
        expect(bids[3].latestTargetedAuctionId).to.equal(2);

        // Bid Caching On AGAIN, No Filter Function (should be same as first time)
        useBidCache = true;
        bidCacheFilterFunction = undef;
        bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(4);
        expect(bids[0].adId).to.equal('adid-1');
        expect(bids[0].latestTargetedAuctionId).to.equal(2);
        expect(bids[1].adId).to.equal('adid-4');
        expect(bids[1].latestTargetedAuctionId).to.equal(2);
        expect(bids[2].adId).to.equal('adid-5');
        expect(bids[2].latestTargetedAuctionId).to.equal(2);
        expect(bids[3].adId).to.equal('adid-8');
        expect(bids[3].latestTargetedAuctionId).to.equal(2);

        // Bid Caching On, with Filter Function to Exclude video
        useBidCache = true;
        let bcffCalled = 0;
        bidCacheFilterFunction = bid => {
          bcffCalled++;
          return bid.mediaType !== 'video';
        };
        bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(4);
        expect(bids[0].adId).to.equal('adid-1');
        expect(bids[0].latestTargetedAuctionId).to.equal(2);
        expect(bids[1].adId).to.equal('adid-4');
        expect(bids[1].latestTargetedAuctionId).to.equal(2);
        expect(bids[2].adId).to.equal('adid-6');
        expect(bids[2].latestTargetedAuctionId).to.equal(2);
        expect(bids[3].adId).to.equal('adid-8');
        expect(bids[3].latestTargetedAuctionId).to.equal(2);
        // filter function should have been called for each cached bid (4 times)
        expect(bcffCalled).to.equal(4);

        // Bid Caching Off, with Filter Function to Exclude video
        // - should not use cached bids or call the filter function
        useBidCache = false;
        bcffCalled = 0;
        bidCacheFilterFunction = bid => {
          bcffCalled++;
          return bid.mediaType !== 'video';
        };
        bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(4);
        expect(bids[0].adId).to.equal('adid-2');
        expect(bids[0].latestTargetedAuctionId).to.equal(2);
        expect(bids[1].adId).to.equal('adid-4');
        expect(bids[1].latestTargetedAuctionId).to.equal(2);
        expect(bids[2].adId).to.equal('adid-6');
        expect(bids[2].latestTargetedAuctionId).to.equal(2);
        expect(bids[3].adId).to.equal('adid-8');
        expect(bids[3].latestTargetedAuctionId).to.equal(2);
        // filter function should not have been called
        expect(bcffCalled).to.equal(0);
      });

      it('should not use rendered bid to get winning bid', function () {
        const bidsReceived = [
          createBidReceived({ bidder: 'appnexus', cpm: 8, auctionId: 1, responseTimestamp: 100, adUnitCode: 'code-0', adId: 'adid-1', status: 'rendered' }),
          createBidReceived({ bidder: 'rubicon', cpm: 6, auctionId: 1, responseTimestamp: 101, adUnitCode: 'code-1', adId: 'adid-2' }),
          createBidReceived({ bidder: 'appnexus', cpm: 7, auctionId: 2, responseTimestamp: 102, adUnitCode: 'code-0', adId: 'adid-3' }),
          createBidReceived({ bidder: 'rubicon', cpm: 6, auctionId: 2, responseTimestamp: 103, adUnitCode: 'code-1', adId: 'adid-4' }),
        ];
        auctionManagerStub.returns(bidsReceived);

        const adUnitCodes = ['code-0', 'code-1'];
        const bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(2);
        expect(bids[0].adId).to.equal('adid-2');
        expect(bids[1].adId).to.equal('adid-3');
      });

      it('should use highest cpm bid from bid pool to get winning bid', function () {
        // Pool is having 4 bids from 2 auctions. There are 2 bids from rubicon, #2 which is highest cpm bid will be selected to take part in auction.
        const bidsReceived = [
          createBidReceived({ bidder: 'appnexus', cpm: 8, auctionId: 1, responseTimestamp: 100, adUnitCode: 'code-0', adId: 'adid-1' }),
          createBidReceived({ bidder: 'rubicon', cpm: 9, auctionId: 1, responseTimestamp: 101, adUnitCode: 'code-0', adId: 'adid-2' }),
          createBidReceived({ bidder: 'appnexus', cpm: 7, auctionId: 2, responseTimestamp: 102, adUnitCode: 'code-0', adId: 'adid-3' }),
          createBidReceived({ bidder: 'rubicon', cpm: 8, auctionId: 2, responseTimestamp: 103, adUnitCode: 'code-0', adId: 'adid-4' }),
        ];
        auctionManagerStub.returns(bidsReceived);

        const adUnitCodes = ['code-0'];
        const bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(1);
        expect(bids[0].adId).to.equal('adid-2');
      });
    });

    describe('check bidExpiry', function () {
      let auctionManagerStub;
      let timestampStub;
      beforeEach(function () {
        auctionManagerStub = sandbox.stub(auctionManager, 'getBidsReceived');
        timestampStub = sandbox.stub(utils, 'timestamp');
      });

      it('should not include expired bids in the auction', function () {
        timestampStub.returns(200000);
        // Pool is having 4 bids from 2 auctions. All the bids are expired and only bid #3 is passing the bidExpiry check.
        const bidsReceived = [
          createBidReceived({ bidder: 'appnexus', cpm: 18, auctionId: 1, responseTimestamp: 100, adUnitCode: 'code-0', adId: 'adid-1', ttl: 150 }),
          createBidReceived({ bidder: 'sampleBidder', cpm: 16, auctionId: 1, responseTimestamp: 101, adUnitCode: 'code-0', adId: 'adid-2', ttl: 100 }),
          createBidReceived({ bidder: 'appnexus', cpm: 7, auctionId: 2, responseTimestamp: 102, adUnitCode: 'code-0', adId: 'adid-3', ttl: 300 }),
          createBidReceived({ bidder: 'rubicon', cpm: 6, auctionId: 2, responseTimestamp: 103, adUnitCode: 'code-0', adId: 'adid-4', ttl: 50 }),
        ];
        auctionManagerStub.returns(bidsReceived);

        const adUnitCodes = ['code-0', 'code-1'];
        const bids = targetingInstance.getWinningBids(adUnitCodes);

        expect(bids.length).to.equal(1);
        expect(bids[0].adId).to.equal('adid-3');
      });
    });
  });

  describe('sortByDealAndPriceBucketOrDesirability', function() {
    describe('when using desirability', () => {
      const HIGH = DEFAULT_PRIORITY + PRIORITY_INCREMENT;
      const LOW = DEFAULT_PRIORITY;

      Object.entries({
        'both bids have a deal': ['1', '2'],
        'neither bid has a deal': [undefined, undefined],
        'only the higher priority bid has a deal': ['1', undefined],
        'only the lower priority bid has a deal': [undefined, '2'],
      }).forEach(([t, [hiDeal, loDeal]]) => {
        it(`sorts the higher priority bid first regardless of cpm when ${t}`, () => {
          const hi = { cpm: 1, desirability: 1, priority: HIGH, adserverTargeting: { hb_adid: 'hi', hb_pb: '1.00', hb_deal: hiDeal } };
          const lo = { cpm: 100, desirability: 100, priority: LOW, adserverTargeting: { hb_adid: 'lo', hb_pb: '100.00', hb_deal: loDeal } };
          expect([lo, hi].sort(sortByDealAndPriceBucketOrDesirability(highestDesirabilityFirst))).to.eql([hi, lo]);
          expect([hi, lo].sort(sortByDealAndPriceBucketOrDesirability(highestDesirabilityFirst))).to.eql([hi, lo]);
        });
      });

      [HIGH, LOW].forEach(priority => {
        it(`sorts the deal bid first regardless of cpm when both bids have priority ${priority}`, () => {
          const deal = { cpm: 1, desirability: 1, priority, adserverTargeting: { hb_adid: 'deal', hb_pb: '1.00', hb_deal: '1' } };
          const noDeal = { cpm: 100, desirability: 100, priority, adserverTargeting: { hb_adid: 'noDeal', hb_pb: '100.00' } };
          expect([noDeal, deal].sort(sortByDealAndPriceBucketOrDesirability(highestDesirabilityFirst))).to.eql([deal, noDeal]);
          expect([deal, noDeal].sort(sortByDealAndPriceBucketOrDesirability(highestDesirabilityFirst))).to.eql([deal, noDeal]);
        });
      });
    });

    it('will properly sort bids when some bids have deals and some do not', function () {
      const bids = [{
        cpm: 1.00,
        adserverTargeting: {
          hb_adid: 'abc',
          hb_deal: '1234'
        }
      }, {
        cpm: 0.50,
        adserverTargeting: {
          hb_adid: 'def'
        }
      }, {
        cpm: 20.00,
        adserverTargeting: {
          hb_adid: 'ghi',
          hb_deal: '4532'
        }
      }, {
        cpm: 9.00,
        adserverTargeting: {
          hb_adid: 'jkl',
          hb_deal: '9864'
        }
      }, {
        cpm: 50.00,
        adserverTargeting: {
          hb_adid: 'mno'
        }
      }, {
        cpm: 100.00,
        adserverTargeting: {
          hb_adid: 'pqr'
        }
      }];
      bids.sort(sortByDealAndPriceBucketOrDesirability());
      expect(bids[0].adserverTargeting.hb_adid).to.equal('ghi');
      expect(bids[1].adserverTargeting.hb_adid).to.equal('jkl');
      expect(bids[2].adserverTargeting.hb_adid).to.equal('abc');
      expect(bids[3].adserverTargeting.hb_adid).to.equal('pqr');
      expect(bids[4].adserverTargeting.hb_adid).to.equal('mno');
      expect(bids[5].adserverTargeting.hb_adid).to.equal('def');
    });

    it('will properly sort bids when all bids have deals', function () {
      const bids = [{
        cpm: 1.00,
        adserverTargeting: {
          hb_adid: 'abc',
          hb_deal: '1234'
        }
      }, {
        cpm: 0.50,
        adserverTargeting: {
          hb_adid: 'def',
          hb_deal: '4321'
        }
      }, {
        cpm: 2.50,
        adserverTargeting: {
          hb_adid: 'ghi',
          hb_deal: '4532'
        }
      }, {
        cpm: 2.00,
        adserverTargeting: {
          hb_adid: 'jkl',
          hb_deal: '9864'
        }
      }];
      bids.sort(sortByDealAndPriceBucketOrDesirability());
      expect(bids[0].adserverTargeting.hb_adid).to.equal('ghi');
      expect(bids[1].adserverTargeting.hb_adid).to.equal('jkl');
      expect(bids[2].adserverTargeting.hb_adid).to.equal('abc');
      expect(bids[3].adserverTargeting.hb_adid).to.equal('def');
    });

    it('will properly sort bids when no bids have deals', function () {
      const bids = [{
        cpm: 1.00,
        adserverTargeting: {
          hb_adid: 'abc'
        }
      }, {
        cpm: 0.10,
        adserverTargeting: {
          hb_adid: 'def'
        }
      }, {
        cpm: 10.00,
        adserverTargeting: {
          hb_adid: 'ghi'
        }
      }, {
        cpm: 10.01,
        adserverTargeting: {
          hb_adid: 'jkl'
        }
      }, {
        cpm: 1.00,
        adserverTargeting: {
          hb_adid: 'mno'
        }
      }, {
        cpm: 100.00,
        adserverTargeting: {
          hb_adid: 'pqr'
        }
      }];
      bids.sort(sortByDealAndPriceBucketOrDesirability());
      expect(bids[0].adserverTargeting.hb_adid).to.equal('pqr');
      expect(bids[1].adserverTargeting.hb_adid).to.equal('jkl');
      expect(bids[2].adserverTargeting.hb_adid).to.equal('ghi');
      expect(bids[3].adserverTargeting.hb_adid).to.equal('abc');
      expect(bids[4].adserverTargeting.hb_adid).to.equal('mno');
      expect(bids[5].adserverTargeting.hb_adid).to.equal('def');
    });

    it('will properly sort bids when some bids have deals and some do not and by cpm when flag is set to true', function () {
      const bids = [{
        cpm: 1.04,
        adserverTargeting: {
          hb_adid: 'abc',
          hb_pb: '1.00',
          hb_deal: '1234'
        }
      }, {
        cpm: 0.50,
        adserverTargeting: {
          hb_adid: 'def',
          hb_pb: '0.50',
          hb_deal: '4532'
        }
      }, {
        cpm: 0.53,
        adserverTargeting: {
          hb_adid: 'ghi',
          hb_pb: '0.50',
          hb_deal: '4532'
        }
      }, {
        cpm: 9.04,
        adserverTargeting: {
          hb_adid: 'jkl',
          hb_pb: '9.00',
          hb_deal: '9864'
        }
      }, {
        cpm: 50.00,
        adserverTargeting: {
          hb_adid: 'mno',
          hb_pb: '50.00',
        }
      }, {
        cpm: 100.00,
        adserverTargeting: {
          hb_adid: 'pqr',
          hb_pb: '100.00',
        }
      }];
      bids.sort(sortByDealAndPriceBucketOrDesirability(highestDesirabilityFirst));
      expect(bids[0].adserverTargeting.hb_adid).to.equal('jkl');
      expect(bids[1].adserverTargeting.hb_adid).to.equal('abc');
      expect(bids[2].adserverTargeting.hb_adid).to.equal('ghi');
      expect(bids[3].adserverTargeting.hb_adid).to.equal('def');
      expect(bids[4].adserverTargeting.hb_adid).to.equal('pqr');
      expect(bids[5].adserverTargeting.hb_adid).to.equal('mno');
    });

    it('compares desirability when set to 0', function () {
      const bids = [{
        cpm: 3,
        desirability: 0,
        adserverTargeting: { hb_adid: 'zero' }
      }, {
        cpm: 2,
        desirability: 2,
        adserverTargeting: { hb_adid: 'positive' }
      }];
      bids.sort(sortByDealAndPriceBucketOrDesirability(highestDesirabilityFirst));
      expect(bids.map(bid => bid.adserverTargeting.hb_adid)).to.eql(['positive', 'zero']);
    });
  });

  describe('GPT eager targeting', () => {
    let slots, prevGPT;
    before(() => {
      prevGPT = window.googletag;
    });
    after(() => {
      if (typeof prevGPT !== 'undefined') {
        window.googletag = prevGPT;
      }
    });
    beforeEach(() => {
      slots = [];
      window.googletag = {
        pubads: sandbox.stub().callsFake(() => ({
          getSlots: () => slots,
        }))
      };
    });
    describe('updateGPTTargeting', () => {
      it(' does not modify any slot when passed an empty targeting set', () => {
        slots = [{
          getAdUnitPath: sinon.stub(),
          getSlotElementId: sinon.stub()
        }];
        targetingInstance.updateGPTTargeting({});
        sinon.assert.notCalled(slots[0].getAdUnitPath);
        sinon.assert.notCalled(slots[0].getSlotElementId);
      });
    });

    describe('presetGPTTargeting', () => {
      it('does not choke when GPT is not available', () => {
        delete window.googletag;
        targetingInstance.presetGPTTargeting();
      });
      it('has no effect when targetingControls.presetGPTTargeting = false', () => {
        config.setConfig({
          targetingControls: {
            presetGPTTargeting: false
          }
        });
        targetingInstance.presetGPTTargeting();
        sinon.assert.notCalled(window.googletag.pubads);
      });
    });
    describe('event hooks', () => {
      let presetGPTTargetingStub;
      let slot;
      const adUnitCode = 'div-1';
      const targetedAdId = 'ad-b';

      beforeEach(() => {
        slot = {
          getAdUnitPath: sinon.stub().returns('/slot/path'),
          getSlotElementId: sinon.stub().returns(adUnitCode),
          setConfig: sinon.stub()
        };
        slots = [slot];
        presetGPTTargetingStub = sandbox.stub(targetingInstance, 'presetGPTTargeting');
      });

      function installGptTargeting(adId) {
        recordSlotTargeting(slot, [adId]);
      }

      it('calls presetGPTTargeting with adUnitCodes on AUCTION_INIT', () => {
        const adUnitCodes = ['div-1', 'div-2'];
        events.emit(EVENTS.AUCTION_INIT, { adUnitCodes });
        sinon.assert.calledWithExactly(presetGPTTargetingStub, adUnitCodes);
      });

      it('releases targeting lock on BID_WON', () => {
        sandbox.stub(lock, 'unlock');
        installGptTargeting(targetedAdId);
        events.emit(EVENTS.BID_WON, { adUnitCode, adId: targetedAdId, auctionId: 'auction-b' });
        sinon.assert.calledWith(lock.unlock, slot);
      });
    });

    describe('reset after BID_WON and slotRenderEnded', () => {
      // A separate instance per test, so that its slotRenderEnded listener is
      // registered on this test's pubads mock rather than on whichever GPT mock
      // first received targeting in the run.
      let instance, presetStub, listeners, clock, slot;
      const adUnitCode = 'div-1';
      const targetedAdId = 'ad-b';
      const olderAdId = 'ad-a';

      beforeEach(() => {
        clock = sandbox.useFakeTimers();
        slot = {
          getAdUnitPath: sinon.stub().returns('/slot/path'),
          getSlotElementId: sinon.stub().returns(adUnitCode),
          setConfig: sinon.stub()
        };
        slots = [slot];
        listeners = {};
        const pubads = {
          getSlots: () => slots,
          addEventListener: (event, fn) => { listeners[event] = fn; },
          removeEventListener: sinon.stub()
        };
        window.googletag = { pubads: () => pubads };
        instance = newTargeting(auctionManager);
        // not a sandbox stub: the instance's event listeners outlive the test and must stay inert
        presetStub = instance.presetGPTTargeting = sinon.stub();
      });

      function setTargeting(...adIds) {
        instance.updateGPTTargeting(
          { [adUnitCode]: { hb_adid: adIds[0] } },
          'set',
          null,
          { [adUnitCode]: new Set(adIds) }
        );
      }

      function renderEnded() {
        listeners.slotRenderEnded({ slot });
      }

      function bidWon(adId) {
        events.emit(EVENTS.BID_WON, { adUnitCode, adId });
      }

      it('listens for slotRenderEnded once GPT targeting is set', () => {
        expect(listeners.slotRenderEnded).to.not.exist;
        setTargeting(targetedAdId);
        expect(listeners.slotRenderEnded).to.be.a('function');
      });

      it('resets when slotRenderEnded fires within 100ms before BID_WON', () => {
        setTargeting(targetedAdId);
        renderEnded();
        clock.tick(99);
        sinon.assert.notCalled(presetStub);
        bidWon(targetedAdId);
        clock.tick(0);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('falls back to the timeout when slotRenderEnded fired more than 100ms before BID_WON', () => {
        setTargeting(targetedAdId);
        renderEnded();
        clock.tick(100);
        bidWon(targetedAdId);
        clock.tick(99);
        sinon.assert.notCalled(presetStub);
        clock.tick(2);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('resets when BID_WON fires before slotRenderEnded', () => {
        setTargeting(targetedAdId);
        bidWon(targetedAdId);
        clock.tick(50);
        sinon.assert.notCalled(presetStub);
        renderEnded();
        clock.tick(0);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
        clock.tick(1000);
        sinon.assert.calledOnce(presetStub);
      });

      it('does not reset synchronously from inside the event handler', () => {
        setTargeting(targetedAdId);
        renderEnded();
        bidWon(targetedAdId);
        sinon.assert.notCalled(presetStub);
        clock.tick(0);
        sinon.assert.calledOnce(presetStub);
      });

      it('resets on BID_WON alone after 100ms if slotRenderEnded does not follow', () => {
        setTargeting(targetedAdId);
        bidWon(targetedAdId);
        clock.tick(99);
        sinon.assert.notCalled(presetStub);
        // the deferred reset is scheduled from inside a timer, which fake timers run 1ms later
        clock.tick(2);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('does not reset again when slotRenderEnded arrives after the timeout', () => {
        setTargeting(targetedAdId);
        bidWon(targetedAdId);
        clock.tick(102);
        sinon.assert.calledOnce(presetStub);
        renderEnded();
        clock.tick(1000);
        sinon.assert.calledOnce(presetStub);
      });

      it('does not reset on slotRenderEnded alone', () => {
        setTargeting(targetedAdId);
        renderEnded();
        clock.tick(10000);
        sinon.assert.notCalled(presetStub);
      });

      it('resets when the winning bid is any of the ad ids targeted on the slot', () => {
        setTargeting(targetedAdId, olderAdId);
        renderEnded();
        bidWon(olderAdId);
        clock.tick(0);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('does not count a render of a slot that was not targeted with the winning bid', () => {
        setTargeting(targetedAdId);
        const otherSlot = {
          getAdUnitPath: sinon.stub().returns('/slot/path2'),
          getSlotElementId: sinon.stub().returns('div-2'),
          setConfig: sinon.stub()
        };
        slots.push(otherSlot);
        instance.updateGPTTargeting({ 'div-2': { hb_adid: 'other-ad' } }, 'set', null, { 'div-2': new Set(['other-ad']) });
        listeners.slotRenderEnded({ slot: otherSlot });
        bidWon(targetedAdId);
        clock.tick(50);
        sinon.assert.notCalled(presetStub);
        clock.tick(52);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('does not reset for BID_WON from an older bid after newer targeting is installed', () => {
        setTargeting(olderAdId);
        setTargeting(targetedAdId);
        bidWon(olderAdId);
        clock.tick(1000);
        sinon.assert.notCalled(presetStub);
      });

      it('does not reset for BID_WON from a bid that was never targeted on a GPT slot', () => {
        setTargeting(targetedAdId);
        bidWon('non-gpt-ad');
        clock.tick(1000);
        sinon.assert.notCalled(presetStub);
      });

      it('does not let a render that completed an earlier reset complete a win more than 100ms later', () => {
        setTargeting(targetedAdId, olderAdId);
        renderEnded();
        bidWon(targetedAdId);
        clock.tick(0);
        presetStub.resetHistory();
        clock.tick(100);
        setTargeting(olderAdId);
        bidWon(olderAdId);
        clock.tick(50);
        sinon.assert.notCalled(presetStub);
      });

      it('does not reset for a pending BID_WON once the ad unit is targeted again', () => {
        setTargeting(targetedAdId);
        bidWon(targetedAdId);
        clock.tick(50);
        setTargeting(olderAdId);
        clock.tick(1000);
        sinon.assert.notCalled(presetStub);
      });

      it('keeps waiting on a pending BID_WON when a different ad unit is targeted', () => {
        setTargeting(targetedAdId);
        bidWon(targetedAdId);
        slots.push({
          getAdUnitPath: sinon.stub().returns('/slot/path2'),
          getSlotElementId: sinon.stub().returns('div-2'),
          setConfig: sinon.stub()
        });
        instance.updateGPTTargeting({ 'div-2': { hb_adid: 'other-ad' } }, 'set', null, { 'div-2': new Set(['other-ad']) });
        clock.tick(102);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('does not reset targeting installed in the same tick as the join completing', () => {
        setTargeting(targetedAdId);
        renderEnded();
        bidWon(targetedAdId);
        setTargeting(olderAdId);
        clock.tick(1000);
        sinon.assert.notCalled(presetStub);
      });

      it('does not reset targeting installed in the same tick as BID_WON', () => {
        setTargeting(targetedAdId);
        bidWon(targetedAdId);
        setTargeting(olderAdId);
        clock.tick(1000);
        sinon.assert.notCalled(presetStub);
      });

      it('does not let a render from before a retarget complete a win more than 100ms later', () => {
        setTargeting(targetedAdId);
        renderEnded();
        clock.tick(100);
        setTargeting(olderAdId);
        bidWon(olderAdId);
        clock.tick(50);
        sinon.assert.notCalled(presetStub);
      });

      it('counts any render of the slot within 100ms of BID_WON, including one from before a retarget', () => {
        // renders are not matched to the targeting they were requested with
        setTargeting(olderAdId);
        renderEnded();
        setTargeting(targetedAdId);
        clock.tick(1);
        bidWon(targetedAdId);
        clock.tick(0);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('does not reset synchronously for a win after a retarget', () => {
        setTargeting(olderAdId);
        renderEnded();
        bidWon(olderAdId);
        setTargeting(targetedAdId);
        clock.tick(1);
        bidWon(targetedAdId);
        renderEnded();
        sinon.assert.notCalled(presetStub);
      });

      it('does not let a render without a win complete the next win', () => {
        // e.g. a non-Prebid line item served on the first refresh
        setTargeting(olderAdId);
        renderEnded();
        clock.tick(1000);
        setTargeting(targetedAdId);
        bidWon(targetedAdId);
        clock.tick(50);
        sinon.assert.notCalled(presetStub);
        renderEnded();
        clock.tick(0);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });
    });

    describe('records slot ad ids from bids, not targeting keys', () => {
      const adUnitCode = 'div-1';
      let slot;

      beforeEach(() => {
        slot = {
          getAdUnitPath: sinon.stub().returns(adUnitCode),
          getSlotElementId: sinon.stub().returns(adUnitCode),
          setConfig: sinon.stub()
        };
        slots = [slot];
        sandbox.stub(bidFilters, 'isBidNotExpired').returns(true);
        sandbox.stub(auctionManager, 'getAdUnitCodes').returns([adUnitCode]);
        sandbox.stub(auctionManager, 'getAdUnits').returns([]);
      });

      afterEach(() => {
        enableSendAllBids = false;
        config.resetConfig();
      });

      function winningBid(overrides = {}) {
        return mkBid({
          ...sampleBid,
          adUnitCode,
          adId: 'win-ad',
          cpm: 2,
          bidderCode: 'rubicon',
          bidder: 'rubicon',
          adserverTargeting: {
            hb_pb: '2.00',
            hb_bidder: 'rubicon',
            hb_adid_custom: 'not-an-ad-id',
            foobar: 'winner'
          },
          ...overrides
        });
      }

      it('records bid.adId and ignores custom targeting values under hb_adid-prefixed keys', () => {
        sandbox.stub(auctionManager, 'getBidsReceived').returns([winningBid()]);
        targetingInstance.setTargetingForGPT(adUnitCode);
        expect(slotHasTargetedAdId(slot, 'win-ad')).to.equal(true);
        expect(slotHasTargetedAdId(slot, 'not-an-ad-id')).to.equal(false);
      });

      it('assigns each GPT slot the winning bid.adId even when custom targeting values look like other ad ids', () => {
        const adUnitA = 'div-a';
        const adUnitB = 'div-b';
        const slotA = {
          getAdUnitPath: sinon.stub().returns(adUnitA),
          getSlotElementId: sinon.stub().returns(adUnitA),
          setConfig: sinon.stub()
        };
        const slotB = {
          getAdUnitPath: sinon.stub().returns(adUnitB),
          getSlotElementId: sinon.stub().returns(adUnitB),
          setConfig: sinon.stub()
        };
        slots = [slotA, slotB];

        sandbox.stub(auctionManager, 'getBidsReceived').returns([
          winningBid({
            adUnitCode: adUnitA,
            adId: 'ad-a',
            adserverTargeting: {
              foobar: 'custom-a',
              hb_adid_custom: 'ad-b'
            }
          }),
          winningBid({
            adUnitCode: adUnitB,
            adId: 'ad-b',
            bidderCode: 'appnexus',
            bidder: 'appnexus',
            cpm: 1.5,
            adserverTargeting: {
              foobar: 'custom-b',
              hb_adid_custom: 'ad-a',
              hb_bidder: 'appnexus',
              hb_pb: '1.50'
            }
          })
        ]);

        targetingInstance.setTargetingForGPT([adUnitA, adUnitB]);

        expect(slotHasTargetedAdId(slotA, 'ad-a')).to.equal(true);
        expect(slotHasTargetedAdId(slotA, 'ad-b')).to.equal(false);
        expect(slotHasTargetedAdId(slotB, 'ad-b')).to.equal(true);
        expect(slotHasTargetedAdId(slotB, 'ad-a')).to.equal(false);
        expect(findSlotElementIdByAdId('ad-a', () => slots)).to.equal(adUnitA);
        expect(findSlotElementIdByAdId('ad-b', () => slots)).to.equal(adUnitB);
      });

      it('does not record losing bid ad ids from custom targeting when sendAllBids is off', () => {
        config.setConfig({ targetingControls: { allBidsCustomTargeting: true } });
        sandbox.stub(auctionManager, 'getBidsReceived').returns([
          winningBid(),
          mkBid({
            ...sampleBid,
            adUnitCode,
            adId: 'lose-ad',
            cpm: 0.1,
            bidderCode: 'appnexus',
            bidder: 'appnexus',
            adserverTargeting: {
              hb_pb: '0.10',
              hb_bidder: 'appnexus',
              hb_adid: 'lose-ad',
              foobar: 'loser'
            }
          })
        ]);
        targetingInstance.setTargetingForGPT(adUnitCode);
        expect(slotHasTargetedAdId(slot, 'win-ad')).to.equal(true);
        expect(slotHasTargetedAdId(slot, 'lose-ad')).to.equal(false);
      });

      it('records sendAllBids ad ids from the bid objects', () => {
        enableSendAllBids = true;
        sandbox.stub(auctionManager, 'getBidsReceived').returns([
          winningBid(),
          mkBid({
            ...sampleBid,
            adUnitCode,
            adId: 'lose-ad',
            cpm: 0.1,
            bidderCode: 'appnexus',
            bidder: 'appnexus',
            adserverTargeting: {
              hb_pb: '0.10',
              hb_bidder: 'appnexus',
              hb_adid: 'lose-ad'
            }
          })
        ]);
        targetingInstance.setTargetingForGPT(adUnitCode);
        expect(slotHasTargetedAdId(slot, 'win-ad')).to.equal(true);
        expect(slotHasTargetedAdId(slot, 'lose-ad')).to.equal(true);
      });

      it('resets GPT targeting after render and BID_WON using bid.adId even when hb_adid was not in targeting', () => {
        const clock = sandbox.useFakeTimers();
        const listeners = {};
        const pubads = {
          getSlots: () => slots,
          addEventListener: (event, fn) => { listeners[event] = fn; },
        };
        window.googletag = { pubads: () => pubads };
        const bid = winningBid();
        const instance = newTargeting(auctionManager);
        sandbox.stub(auctionManager, 'getBidsReceived').returns([bid]);
        instance.setTargetingForGPT(adUnitCode);
        // not a sandbox stub: the instance's event listeners outlive the test and must stay inert
        const presetStub = instance.presetGPTTargeting = sinon.stub();
        listeners.slotRenderEnded({ slot });
        events.emit(EVENTS.BID_WON, { adUnitCode, adId: 'not-an-ad-id' });
        clock.tick(0);
        sinon.assert.notCalled(presetStub);
        events.emit(EVENTS.BID_WON, { adUnitCode, adId: 'win-ad' });
        clock.tick(0);
        sinon.assert.calledOnceWithExactly(presetStub, [adUnitCode]);
      });

      it('excludes bids with a missing or empty adId from the recorded ad ids', () => {
        enableSendAllBids = true;
        sandbox.stub(auctionManager, 'getBidsReceived').returns([
          winningBid(),
          mkBid({
            ...sampleBid,
            adUnitCode,
            adId: '',
            cpm: 0.5,
            bidderCode: 'appnexus',
            bidder: 'appnexus',
            adserverTargeting: {
              hb_pb: '0.50',
              hb_bidder: 'appnexus',
              hb_adid: ''
            }
          }),
          mkBid({
            ...sampleBid,
            adUnitCode,
            adId: null,
            cpm: 0.1,
            bidderCode: 'openx',
            bidder: 'openx',
            adserverTargeting: {
              hb_pb: '0.10',
              hb_bidder: 'openx'
            }
          })
        ]);
        targetingInstance.setTargetingForGPT(adUnitCode);
        expect(slotHasTargetedAdId(slot, 'win-ad')).to.equal(true);
        expect(slotHasTargetedAdId(slot, '')).to.equal(false);
        expect(slotHasTargetedAdId(slot, null)).to.equal(false);
      });

      it('records a winning bid.adId even when sendStandardTargeting is false and hb_adid is excluded from GPT targeting', () => {
        sandbox.stub(auctionManager, 'getBidsReceived').returns([
          winningBid({ sendStandardTargeting: false })
        ]);
        targetingInstance.setTargetingForGPT(adUnitCode);
        expect(slotHasTargetedAdId(slot, 'win-ad')).to.equal(true);
      });
    });
  });

  describe('setTargetingForAst', function () {
    let sandbox,
      apnTagStub;

    let restoreApntag;
    before(() => {
      if (window.apntag?.setKeywords == null) {
        const orig = window.apntag;
        window.apntag = { setKeywords: () => {} };
        restoreApntag = () => { window.apntag = orig; };
      }
    });
    after(() => {
      restoreApntag?.();
    });

    beforeEach(function() {
      sandbox = sinon.createSandbox();
      sandbox.stub(targetingInstance, 'resetPresetTargetingAST');
      apnTagStub = sandbox.stub(window.apntag, 'setKeywords');
    });
    afterEach(function () {
      sandbox.restore();
    });

    it('should set single addUnit code', function() {
      const adUnitCode = 'testdiv-abc-ad-123456-0';
      sandbox.stub(targetingInstance, 'getAllTargeting').returns({
        'testdiv1-abc-ad-123456-0': { hb_bidder: 'appnexus' }
      });
      targetingInstance.setTargetingForAst(adUnitCode);
      expect(targetingInstance.getAllTargeting.called).to.equal(true);
      expect(targetingInstance.resetPresetTargetingAST.called).to.equal(true);
      expect(apnTagStub.callCount).to.equal(1);
      expect(apnTagStub.getCall(0).args[0]).to.deep.equal('testdiv1-abc-ad-123456-0');
      expect(apnTagStub.getCall(0).args[1]).to.deep.equal({ HB_BIDDER: 'appnexus' });
    });

    it('should set array of addUnit codes', function() {
      const adUnitCodes = ['testdiv1-abc-ad-123456-0', 'testdiv2-abc-ad-123456-0'];
      sandbox.stub(targetingInstance, 'getAllTargeting').returns({
        'testdiv1-abc-ad-123456-0': { hb_bidder: 'appnexus' },
        'testdiv2-abc-ad-123456-0': { hb_bidder: 'appnexus' }
      });
      targetingInstance.setTargetingForAst(adUnitCodes);
      expect(targetingInstance.getAllTargeting.called).to.equal(true);
      expect(targetingInstance.resetPresetTargetingAST.called).to.equal(true);
      expect(apnTagStub.callCount).to.equal(2);
      expect(apnTagStub.getCall(1).args[0]).to.deep.equal('testdiv2-abc-ad-123456-0');
      expect(apnTagStub.getCall(1).args[1]).to.deep.equal({ HB_BIDDER: 'appnexus' });
    });
  });

  describe('getGPTSlotsForAdUnits', () => {
    function mockSlot(path, elId) {
      return {
        getAdUnitPath() {
          return path;
        },
        getSlotElementId() {
          return elId;
        }
      };
    }

    let slots;

    beforeEach(() => {
      slots = [
        mockSlot('slot/1', 'div-1'),
        mockSlot('slot/2', 'div-2'),
        mockSlot('slot/1', 'div-3'),
      ];
    });

    it('can find slots by ad unit path', () => {
      const paths = ['slot/1', 'slot/2'];
      expect(getGPTSlotsForAdUnits(paths, () => slots)).to.eql({ [paths[0]]: [slots[0], slots[2]], [paths[1]]: [slots[1]] });
    });

    it('can find slots by ad element ID', () => {
      const elementIds = ['div-1', 'div-2'];
      expect(getGPTSlotsForAdUnits(elementIds, () => slots)).to.eql({ [elementIds[0]]: [slots[0]], [elementIds[1]]: [slots[1]] });
    });

    it('returns empty list on no match', () => {
      expect(getGPTSlotsForAdUnits(['missing', 'slot/2'], () => slots)).to.eql({
        missing: [],
        'slot/2': [slots[1]]
      });
    });

    it('can use customGptSlotMatching resolving to ad unit codes', () => {
      const csm = (slot) => {
        if (slot.getAdUnitPath() === 'slot/1') {
          return (au) => {
            return au === 'custom';
          };
        }
      };
      config.setConfig({
        customGptSlotMatching: csm
      });
      expect(getGPTSlotsForAdUnits(['div-2', 'custom'], () => slots)).to.eql({
        'custom': [slots[0], slots[2]],
        'div-2': [slots[1]]
      });
      config.resetConfig();
    });

    it('can use customGptSlotMatching resolving to elementIds', () => {
      const csm = (slot) => {
        if (slot.getSlotElementId() === 'div-1') {
          return (au) => {
            return au === 'custom';
          };
        }
      };
      config.setConfig({
        customGptSlotMatching: csm
      });
      expect(getGPTSlotsForAdUnits(['div-2', 'custom'], () => slots)).to.eql({
        'custom': [slots[0]],
        'div-2': [slots[1]]
      });
      config.resetConfig();
    });

    it('can handle repeated adUnitCodes', () => {
      expect(getGPTSlotsForAdUnits(['div-1', 'div-1'], () => slots)).to.eql({
        'div-1': [slots[0]]
      });
    });
  });
});

describe('native current-auction ad unit targeting', () => {
  let previousGPT;
  beforeEach(() => {
    previousGPT = window.googletag;
    hook.ready();
    config.resetConfig();
    auctionManager.clearAllAuctions();
  });

  afterEach(() => {
    window.googletag = previousGPT;
    auctionManager.clearAllAuctions();
    config.resetConfig();
  });

  it('clears the GPT slot key through real requests that reuse publisher codes and auction IDs', async () => {
    const code = 'native-current-auction-slot';
    const slotTargeting = {};
    const slot = {
      getAdUnitPath: () => code,
      getSlotElementId: () => code,
      getConfig: () => ({ targeting: { ...slotTargeting } }),
      setConfig: ({ targeting }) => {
        Object.entries(targeting).forEach(([key, value]) => {
          if (value === null) {
            delete slotTargeting[key];
          } else {
            slotTargeting[key] = Array.isArray(value) ? value : [value];
          }
        });
      }
    };
    window.googletag = { pubads: () => ({ getSlots: () => [slot] }) };
    const publisherCodes = [code];
    const options = {
      auctionId: 'same-publisher-auction',
      adUnitCodes: publisherCodes,
      timeout: 100,
    };
    await pbjs.requestBids({
      ...options,
      adUnits: [{
        code,
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bids: [],
        adserverTargeting: { encypher_verified: '1' },
      }],
    });
    pbjs.setTargetingForGPTAsync([code]);
    expect(slot.getConfig().targeting).to.have.property('encypher_verified')
      .that.deep.equals(['1']);

    await pbjs.requestBids({
      ...options,
      adUnits: [{ code, mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [] }],
    });
    pbjs.setTargetingForGPTAsync([code]);
    expect(slot.getConfig().targeting).to.not.have.property('encypher_verified');
  });
});
