import { expect } from 'chai';
import adapterManager, {
  _partitionBidders,
  coppaDataHandler,
  dep,
  filterBidsForAdUnit,
  gdprDataHandler,
  getS2SBidderOwners,
  getS2SBidderSet,
  partitionBidders,
  PARTITIONS
} from 'src/adapterManager.js';
import {
  getAdUnits,
  getBidRequests,
  getServerTestingConfig,
  getServerTestingsAds,
  getTwinAdUnits
} from 'test/fixtures/fixtures.js';
import { EVENTS, S2S } from 'src/constants.js';
import * as utils from 'src/utils.js';
import { config } from 'src/config.js';
import { registerBidder } from 'src/adapters/bidderFactory.js';
import { setSizeConfig } from 'modules/sizeMapping.js';
import s2sTestingMod from 'modules/s2sTesting.js';
import { hook } from '../../../../src/hook.js';
import { auctionManager } from '../../../../src/auctionManager.js';
import { getGlobal } from '../../../../src/prebidGlobal.js';
import { GDPR_ACPIDS, GDPR_GVLIDS } from '../../../../src/consentHandler.js';
import { MODULE_TYPE_ANALYTICS, MODULE_TYPE_BIDDER } from '../../../../src/activities/modules.js';
import { server } from '../../../mocks/xhr.js';

import {
  ACTIVITY_ACCESS_REQUEST_CREDENTIALS,
  ACTIVITY_FETCH_BIDS,
  ACTIVITY_REPORT_ANALYTICS,
  ACTIVITY_TRANSMIT_PAGE_DETAIL
} from '../../../../src/activities/activities.js';
import { reset as resetAdUnitCounters } from '../../../../src/adUnits.js';
import {
  EVENT_TYPE_IMPRESSION,
  EVENT_TYPE_WIN,
  TRACKER_METHOD_IMG,
  TRACKER_METHOD_JS
} from '../../../../src/eventTrackers.js';
import 'src/prebid.js';
import { registerActivityControl } from '../../../../src/activities/rules.js';
import { getUnredactedRefererInfo } from '../../../../src/refererDetection.js';
import { getHomePage } from '../../../../src/activities/redactor.js';
import 'modules/allowActivities.js';

var events = require('../../../../src/events.js');

const CONFIG = {
  enabled: true,
  endpoint: S2S.DEFAULT_ENDPOINT,
  timeout: 1000,
  maxBids: 1,
  adapter: 'prebidServer',
  bidders: ['appnexus'],
  accountId: 'abc'
};

const CONFIG2 = {
  enabled: true,
  endpoint: 'https://prebid-server.rubiconproject.com/openrtb2/auction',
  timeout: 1000,
  maxBids: 1,
  adapter: 'prebidServer',
  bidders: ['pubmatic'],
  accountId: 'def'
};

var prebidServerAdapterMock = {
  bidder: 'prebidServer',
  callBids: sinon.stub()
};
var adequantAdapterMock = {
  bidder: 'adequant',
  callBids: sinon.stub()
};
var appnexusAdapterMock = {
  bidder: 'appnexus',
  callBids: sinon.stub()
};

var rubiconAdapterMock = {
  bidder: 'rubicon',
  callBids: sinon.stub()
};

var pubmaticAdapterMock = {
  bidder: 'pubmatic',
  callBids: sinon.stub()
};

var badAdapterMock = {
  bidder: 'badBidder',
  callBids: sinon.stub().throws(Error('some fake error'))
};

describe('adapterManager tests', function () {
  let orgAppnexusAdapter;
  let orgAdequantAdapter;
  let orgPrebidServerAdapter;
  let orgRubiconAdapter;
  let orgBadBidderAdapter;
  let sandbox;
  before(function () {
    orgAppnexusAdapter = adapterManager.bidderRegistry['appnexus'];
    orgAdequantAdapter = adapterManager.bidderRegistry['adequant'];
    orgPrebidServerAdapter = adapterManager.bidderRegistry['prebidServer'];
    orgRubiconAdapter = adapterManager.bidderRegistry['rubicon'];
    orgBadBidderAdapter = adapterManager.bidderRegistry['badBidder'];
  });

  after(function () {
    adapterManager.bidderRegistry['appnexus'] = orgAppnexusAdapter;
    adapterManager.bidderRegistry['adequant'] = orgAdequantAdapter;
    adapterManager.bidderRegistry['prebidServer'] = orgPrebidServerAdapter;
    adapterManager.bidderRegistry['rubicon'] = orgRubiconAdapter;
    adapterManager.bidderRegistry['badBidder'] = orgBadBidderAdapter;
    config.setConfig({ s2sConfig: { enabled: false } });
  });

  beforeEach(() => {
    sandbox = sinon.createSandbox();
  });
  afterEach(() => {
    s2sTestingMod.clientTestBidders.clear();
    sandbox.restore();
  });

  describe('callBids', function () {
    before(function () {
      config.setConfig({ s2sConfig: { enabled: false } });
      hook.ready();
    });

    beforeEach(function () {
      sinon.stub(utils, 'logError');
      appnexusAdapterMock.callBids.resetHistory();
      appnexusAdapterMock.callBids.resetBehavior();
      adapterManager.bidderRegistry['appnexus'] = appnexusAdapterMock;
      adapterManager.bidderRegistry['rubicon'] = rubiconAdapterMock;
      adapterManager.bidderRegistry['badBidder'] = badAdapterMock;
    });

    afterEach(function () {
      utils.logError.restore();
      delete adapterManager.bidderRegistry['appnexus'];
      delete adapterManager.bidderRegistry['rubicon'];
      delete adapterManager.bidderRegistry['badBidder'];
      config.resetConfig();
    });

    describe('withCredentials', () => {
      let unregRule;
      beforeEach(() => {
        unregRule = registerActivityControl(ACTIVITY_ACCESS_REQUEST_CREDENTIALS, 'test',
          ({ componentName, componentType }) => {
            if (componentType === 'bidder' && componentName === 'appnexus') {
              return { allow: false };
            }
          });
      });
      afterEach(() => {
        unregRule();
      });
      it('should pass through accessRequestCredentials', () => {
        const adUnits = [{
          code: 'test',
          bids: [
            { bidder: 'appnexus' }
          ]
        }];
        const bidRequests = adapterManager.makeBidRequests(adUnits);
        adapterManager.bidderRegistry['appnexus'].callBids.callsFake((_1, _2, _3, ajax) => {
          ajax('https://example.com', null, null, { withCredentials: true });
        });
        adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
        expect(server.requests[0].fetch.request.credentials).to.eql('same-origin');
      });
    });

    it('should log an error if a bidder is used that does not exist', function () {
      const adUnits = [{
        code: 'adUnit-code',
        sizes: [[728, 90]],
        bids: [
          { bidder: 'appnexus', params: { placementId: 'id' } },
          { bidder: 'fakeBidder', params: { placementId: 'id' } }
        ]
      }];

      const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
      expect(bidRequests.length).to.equal(1);
      expect(bidRequests[0].bidderCode).to.equal('appnexus');
      sinon.assert.called(utils.logError);
    });

    it('should catch a bidder adapter thrown error and continue with other bidders', function () {
      const adUnits = [{
        code: 'adUnit-code',
        sizes: [[728, 90]],
        bids: [
          { bidder: 'appnexus', params: { placementId: 'id' } },
          { bidder: 'badBidder', params: { placementId: 'id' } },
          { bidder: 'rubicon', params: { account: 1111, site: 2222, zone: 3333 } }
        ]
      }];
      const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);

      const doneBidders = [];
      function mockDoneCB() {
        doneBidders.push(this.bidderCode);
      }
      const onTimelyResponse = sinon.stub();
      adapterManager.callBids(adUnits, bidRequests, () => {}, mockDoneCB, undefined, 1000, onTimelyResponse);
      sinon.assert.calledOnce(appnexusAdapterMock.callBids);
      sinon.assert.calledOnce(badAdapterMock.callBids);
      sinon.assert.calledOnce(rubiconAdapterMock.callBids);

      expect(utils.logError.calledOnce).to.be.true;
      expect(utils.logError.calledWith(
        'badBidder Bid Adapter emitted an uncaught error when parsing their bidRequest'
      )).to.be.true;
      // done should be called for our bidder!
      expect(doneBidders.indexOf('badBidder') === -1).to.be.false;
      sinon.assert.calledOnceWithExactly(onTimelyResponse, bidRequests.find(br => br.bidderCode === 'badBidder').bidderRequestId);
    });
    it('should emit BID_REQUESTED event', function () {
      // function to count BID_REQUESTED events
      let cnt = 0;
      const count = () => cnt++;
      events.on(EVENTS.BID_REQUESTED, count);
      const bidRequests = [{
        'bidderCode': 'appnexus',
        'auctionId': '1863e370099523',
        'bidderRequestId': '2946b569352ef2',
        'uniquePbsTid': '34566b569352ef2',
        'bids': [
          {
            'bidder': 'appnexus',
            'params': {
              'placementId': '4799418',
              'test': 'me'
            },
            'adUnitCode': '/19968336/header-bid-tag1',
            'sizes': [[728, 90], [970, 70]],
            'bidId': '392b5a6b05d648',
            'bidderRequestId': '2946b569352ef2',
            'auctionId': '1863e370099523',
            'startTime': 1462918897462,
            'status': 1,
            'transactionId': 'fsafsa'
          },
        ],
        'start': 1462918897460
      }];

      const adUnits = [{
        code: 'adUnit-code',
        bids: [
          { bidder: 'appnexus', params: { placementId: 'id' } },
        ]
      }];
      adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
      expect(cnt).to.equal(1);
      sinon.assert.calledOnce(appnexusAdapterMock.callBids);
      events.off(EVENTS.BID_REQUESTED, count);
    });

    it('should give bidders access to bidder-specific config', function(done) {
      const mockBidders = ['rubicon', 'appnexus', 'pubmatic'];
      const bidderRequest = getBidRequests().filter(bidRequest => mockBidders.includes(bidRequest.bidderCode));
      const adUnits = getAdUnits();

      const bidders = {};
      const results = {};
      let cbCount = 0;

      function mock(bidder) {
        bidders[bidder] = adapterManager.bidderRegistry[bidder];
        adapterManager.bidderRegistry[bidder] = {
          callBids: function(bidRequest, addBidResponse, done, ajax, timeout, configCallback) {
            const myResults = results[bidRequest.bidderCode] = [];
            myResults.push(config.getConfig('buildRequests'));
            myResults.push(config.getConfig('test1'));
            myResults.push(config.getConfig('test2'));
            // emulate ajax callback that would register bids
            setTimeout(configCallback(() => {
              myResults.push(config.getConfig('interpretResponse'));
              myResults.push(config.getConfig('afterInterpretResponse'));
              if (++cbCount === Object.keys(bidders).length) {
                assertions();
              }
            }), 1);
            done();
          }
        };
      }

      mockBidders.forEach(bidder => {
        mock(bidder);
      });

      config.setConfig({
        buildRequests: {
          data: 1
        },
        test1: { speedy: true, fun: { test: true } },
        interpretResponse: 'baseInterpret',
        afterInterpretResponse: 'anotherBaseInterpret'
      });
      config.setBidderConfig({
        bidders: ['appnexus'],
        config: {
          buildRequests: {
            test: 2
          },
          test1: { fun: { safe: true, cheap: false } },
          interpretResponse: 'appnexusInterpret'
        }
      });
      config.setBidderConfig({
        bidders: ['rubicon'],
        config: {
          buildRequests: 'rubiconBuild',
          interpretResponse: null
        }
      });
      config.setBidderConfig({
        bidders: ['appnexus', 'rubicon'],
        config: {
          test2: { amazing: true }
        }
      });

      adapterManager.callBids(adUnits, bidderRequest, () => {}, () => {});

      function assertions() {
        expect(results).to.deep.equal({
          'appnexus': [
            {
              data: 1,
              test: 2
            },
            { fun: { safe: true, cheap: false, test: true }, speedy: true },
            { amazing: true },
            'appnexusInterpret',
            'anotherBaseInterpret'
          ],
          'pubmatic': [
            {
              data: 1
            },
            { fun: { test: true }, speedy: true },
            undefined,
            'baseInterpret',
            'anotherBaseInterpret'
          ],
          'rubicon': [
            'rubiconBuild',
            { fun: { test: true }, speedy: true },
            { amazing: true },
            null,
            'anotherBaseInterpret'
          ]
        });

        // restore bid adapters
        Object.keys(bidders).forEach(bidder => {
          adapterManager.bidderRegistry[bidder] = bidders[bidder];
        });
        done();
      }
    });
  });

  describe('callTimedOutBidders', function () {
    var criteoSpec = { onTimeout: sinon.stub() };
    var criteoAdapter = {
      bidder: 'criteo',
      getSpec: function() { return criteoSpec; }
    };
    before(function () {
      config.setConfig({ s2sConfig: { enabled: false } });
    });

    beforeEach(function () {
      adapterManager.bidderRegistry['criteo'] = criteoAdapter;
    });

    afterEach(function () {
      delete adapterManager.bidderRegistry['criteo'];
    });

    it('should call spec\'s onTimeout callback when callTimedOutBidders is called', function () {
      const adUnits = [{
        code: 'adUnit-code',
        sizes: [[728, 90]],
        bids: [
          { bidder: 'criteo', params: { placementId: 'id' } },
        ]
      }];
      const timedOutBidders = [{
        bidId: 'bidId',
        bidder: 'criteo',
        adUnitCode: adUnits[0].code,
        auctionId: 'auctionId',
      }];
      adapterManager.callTimedOutBidders(adUnits, timedOutBidders, CONFIG.timeout);
      sinon.assert.called(criteoSpec.onTimeout);
    });
  }); // end callTimedOutBidders

  describe('bidder spec methods', () => {
    let adUnits, bids, criteoSpec;
    before(function () {
      config.setConfig({ s2sConfig: { enabled: false } });
    });

    beforeEach(() => {
      criteoSpec = {};
      adapterManager.bidderRegistry['criteo'] = {
        bidder: 'criteo',
        getSpec: function() { return criteoSpec; },
      };
      bids = [
        { bidder: 'criteo', params: { placementId: 'id' } },
      ];
      adUnits = [{
        code: 'adUnit-code',
        sizes: [[728, 90]],
        bids
      }];
    });

    afterEach(function () {
      delete adapterManager.bidderRegistry['criteo'];
    });

    describe('onBidWon', function () {
      beforeEach(() => {
        criteoSpec.onBidWon = sinon.stub();
      });
      it('should call spec\'s onBidWon callback when a bid is won', function () {
        adapterManager.callBidWonBidder(bids[0].bidder, bids[0], adUnits);
        sinon.assert.called(criteoSpec.onBidWon);
      });

      it('should NOT call onBidWon when the bid is S2S', () => {
        bids[0].source = S2S.SRC;
        adapterManager.callBidWonBidder(bids[0].bidder, bids[0], adUnits);
        sinon.assert.notCalled(criteoSpec.onBidWon);
      });
    });

    describe('triggerBilling', () => {
      beforeEach(() => {
        criteoSpec.onBidBillable = sinon.spy();
        sandbox.stub(utils, 'politeTriggerPixel');
      });
      it('should fire impression pixels from eventtrackers', () => {
        bids[0].eventtrackers = [
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'tracker' },
        ];
        adapterManager.triggerBilling(bids[0]);
        sinon.assert.calledWith(utils.politeTriggerPixel, 'tracker');
      });

      it('should NOT fire non-impression or non-pixel trackers', () => {
        bids[0].eventtrackers = [
          { event: EVENT_TYPE_WIN, method: TRACKER_METHOD_IMG, url: 'ignored' },
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_JS, url: 'ignored' },
        ];
        adapterManager.triggerBilling(bids[0]);
        sinon.assert.notCalled(utils.politeTriggerPixel);
      });
      describe('on client bids', () => {
        it('should call bidder\'s onBidBillable', () => {
          adapterManager.triggerBilling(bids[0]);
          sinon.assert.called(criteoSpec.onBidBillable);
        });
        it('should not call again on second trigger', () => {
          adapterManager.triggerBilling(bids[0]);
          adapterManager.triggerBilling(bids[0]);
          sinon.assert.calledOnce(criteoSpec.onBidBillable);
        });
      });
      describe('on s2s bids', () => {
        beforeEach(() => {
          bids[0].source = S2S.SRC;
        });
        it('should not call onBidBillable', () => {
          bids[0].burl = 'burl';
          adapterManager.triggerBilling(bids[0]);
          sinon.assert.notCalled(criteoSpec.onBidBillable);
        });
      });
    });

    describe('onSetTargeting', function () {
      beforeEach(() => {
        criteoSpec.onSetTargeting = sinon.stub();
      });

      it('should call spec\'s onSetTargeting callback when setTargeting is called', function () {
        adapterManager.callSetTargetingBidder(bids[0].bidder, bids[0], adUnits);
        sinon.assert.called(criteoSpec.onSetTargeting);
      });

      it('should NOT call onSetTargeting when bid is S2S', () => {
        bids[0].source = S2S.SRC;
        adapterManager.callSetTargetingBidder(bids[0].bidder, bids[0], adUnits);
        sinon.assert.notCalled(criteoSpec.onSetTargeting);
      });
    }); // end onSetTargeting
    describe('onBidViewable', function () {
      beforeEach(() => {
        criteoSpec.onBidViewable = sinon.stub();
      });
      it('should call spec\'s onBidViewable callback when callBidViewableBidder is called', function () {
        adapterManager.callBidViewableBidder(bids[0].bidder, bids[0]);
        sinon.assert.called(criteoSpec.onBidViewable);
      });
      it('should NOT call onBidViewable when bid is S2S', () => {
        bids[0].source = S2S.SRC;
        adapterManager.callBidViewableBidder(bids[0].bidder, bids[0]);
        sinon.assert.notCalled(criteoSpec.onBidViewable);
      });
    });

    describe('onAdRenderSucceeded', function () {
      beforeEach(() => {
        criteoSpec.onAdRenderSucceeded = sinon.stub();
      });
      it('should call spec\'s onAdRenderSucceeded callback', function () {
        adapterManager.callAdRenderSucceededBidder(bids[0].bidder, bids[0]);
        sinon.assert.called(criteoSpec.onAdRenderSucceeded);
      });
    });
  });
  describe('onBidderError', function () {
    const bidder = 'appnexus';
    const appnexusSpec = { onBidderError: sinon.stub() };
    const appnexusAdapter = {
      bidder,
      getSpec: function() { return appnexusSpec; },
    };
    before(function () {
      config.setConfig({ s2sConfig: { enabled: false } });
    });

    beforeEach(function () {
      adapterManager.bidderRegistry[bidder] = appnexusAdapter;
    });

    afterEach(function () {
      delete adapterManager.bidderRegistry[bidder];
    });

    it('should call spec\'s onBidderError callback when callBidderError is called', function () {
      const bidRequests = getBidRequests();
      const bidderRequest = bidRequests.find(bidRequest => bidRequest.bidderCode === bidder);
      const xhrErrorMock = {
        status: 500,
        statusText: 'Internal Server Error'
      };
      adapterManager.callBidderError(bidder, xhrErrorMock, bidderRequest);
      sinon.assert.calledOnce(appnexusSpec.onBidderError);
      sinon.assert.calledWithExactly(appnexusSpec.onBidderError, { error: xhrErrorMock, bidderRequest });
    });
  }); // end onBidderError

  describe('S2S tests', function () {
    beforeEach(function () {
      config.setConfig({ s2sConfig: CONFIG });
      adapterManager.bidderRegistry['prebidServer'] = prebidServerAdapterMock;
      prebidServerAdapterMock.callBids.resetHistory();
      prebidServerAdapterMock.callBids.resetBehavior();
    });

    const bidRequests = [{
      'bidderCode': 'appnexus',
      'auctionId': '1863e370099523',
      'bidderRequestId': '2946b569352ef2',
      'uniquePbsTid': '34566b569352ef2',
      'timeout': 1000,
      'src': 's2s',
      'adUnitsS2SCopy': [
        {
          'code': '/19968336/header-bid-tag1',
          'sizes': [
            {
              'w': 728,
              'h': 90
            },
            {
              'w': 970,
              'h': 90
            }
          ],
          'bids': [
            {
              'bidder': 'appnexus',
              'params': {
                'placementId': '543221',
                'test': 'me'
              },
              'adUnitCode': '/19968336/header-bid-tag1',
              'sizes': [
                [
                  728,
                  90
                ],
                [
                  970,
                  90
                ]
              ],
              'bidId': '68136e1c47023d',
              'bidderRequestId': '55e24a66bed717',
              'auctionId': '1ff753bd4ae5cb',
              'startTime': 1463510220995,
              'status': 1,
              'bid_id': '68136e1c47023d'
            }
          ]
        },
        {
          'code': '/19968336/header-bid-tag-0',
          'sizes': [
            {
              'w': 300,
              'h': 250
            },
            {
              'w': 300,
              'h': 600
            }
          ],
          'bids': [
            {
              'bidder': 'appnexus',
              'params': {
                'placementId': '5324321'
              },
              'adUnitCode': '/19968336/header-bid-tag-0',
              'sizes': [
                [
                  300,
                  250
                ],
                [
                  300,
                  600
                ]
              ],
              'bidId': '7e5d6af25ed188',
              'bidderRequestId': '55e24a66bed717',
              'auctionId': '1ff753bd4ae5cb',
              'startTime': 1463510220996,
              'bid_id': '7e5d6af25ed188'
            }
          ]
        }
      ],
      'bids': [
        {
          'bidder': 'appnexus',
          'params': {
            'placementId': '4799418',
            'test': 'me'
          },
          'adUnitCode': '/19968336/header-bid-tag1',
          'sizes': [
            [
              728,
              90
            ],
            [
              970,
              90
            ]
          ],
          'bidId': '392b5a6b05d648',
          'bidderRequestId': '2946b569352ef2',
          'auctionId': '1863e370099523',
          'startTime': 1462918897462,
          'status': 1,
          'transactionId': 'fsafsa'
        },
        {
          'bidder': 'appnexus',
          'params': {
            'placementId': '4799418'
          },
          'adUnitCode': '/19968336/header-bid-tag-0',
          'sizes': [
            [
              300,
              250
            ],
            [
              300,
              600
            ]
          ],
          'bidId': '4dccdc37746135',
          'bidderRequestId': '2946b569352ef2',
          'auctionId': '1863e370099523',
          'startTime': 1462918897463,
          'status': 1,
          'transactionId': 'fsafsa'
        }
      ],
      'start': 1462918897460
    }];

    it('invokes callBids on the S2S adapter', function () {
      adapterManager.callBids(
        getAdUnits(),
        bidRequests,
        () => {},
        () => () => {}
      );
      sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
    });

    // Enable this test when prebidServer adapter is made 1.0 compliant
    it('invokes callBids with only s2s bids', function () {
      const adUnits = getAdUnits();
      // adUnit without appnexus bidder
      adUnits.push({
        'code': '123',
        'sizes': [300, 250],
        'bids': [
          {
            'bidder': 'adequant',
            'params': {
              'publisher_id': '1234567',
              'bidfloor': 0.01
            }
          }
        ]
      });

      adapterManager.callBids(
        adUnits,
        bidRequests,
        () => {},
        () => () => {}
      );
      const requestObj = prebidServerAdapterMock.callBids.firstCall.args[0];
      expect(requestObj.ad_units.length).to.equal(2);
      sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
    });

    describe('BID_REQUESTED event', function () {
      // function to count BID_REQUESTED events
      let cnt; let count = () => cnt++;

      beforeEach(function () {
        prebidServerAdapterMock.callBids.resetHistory();
        prebidServerAdapterMock.callBids.resetBehavior();
        cnt = 0;
        events.on(EVENTS.BID_REQUESTED, count);
      });

      afterEach(function () {
        events.off(EVENTS.BID_REQUESTED, count);
      });

      it('should fire for s2s requests', function () {
        const adUnits = utils.deepClone(getAdUnits()).map(adUnit => {
          adUnit.bids = adUnit.bids.filter(bid => ['appnexus'].includes(bid.bidder));
          return adUnit;
        });
        const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
        adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
        expect(cnt).to.equal(1);
        sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
      });

      it('should fire for simultaneous s2s and client requests', function () {
        adapterManager.bidderRegistry['adequant'] = adequantAdapterMock;
        const adUnits = utils.deepClone(getAdUnits()).map(adUnit => {
          adUnit.bids = adUnit.bids.filter(bid => ['adequant', 'appnexus'].includes(bid.bidder));
          return adUnit;
        });
        const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
        adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
        expect(cnt).to.equal(2);
        sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
        sinon.assert.calledOnce(adequantAdapterMock.callBids);
        adequantAdapterMock.callBids.resetHistory();
        delete adapterManager.bidderRegistry['adequant'];
      });
    });

    it('should catch an s2s adapter error and still call client bidders', function () {
      prebidServerAdapterMock.callBids.throws(new Error('bad s2s config'));
      adapterManager.bidderRegistry['rubicon'] = rubiconAdapterMock;
      rubiconAdapterMock.callBids.resetHistory();
      rubiconAdapterMock.callBids.resetBehavior();
      sandbox.stub(utils, 'logError');

      const adUnits = [{
        code: 'adUnit-code',
        sizes: [[300, 250]],
        bids: [
          { bidder: 'appnexus', params: { placementId: 'id' } },
          { bidder: 'rubicon', params: { accountId: 1111, siteId: 2222, zoneId: 3333 } }
        ]
      }];
      const bidRequests = adapterManager.makeBidRequests(adUnits, Date.now(), 's2s-throw', 1000);
      const doneBidders = [];
      function mockDoneCB() {
        doneBidders.push(this.bidderCode);
      }

      const onTimelyResponse = sinon.stub();

      expect(() => adapterManager.callBids(adUnits, bidRequests, () => {}, mockDoneCB, undefined, 1000, onTimelyResponse)).to.not.throw();
      sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
      sinon.assert.calledOnce(rubiconAdapterMock.callBids);
      expect(doneBidders).to.include('appnexus');
      const s2sRequestIds = bidRequests.filter(br => br.src === 's2s').map(br => br.bidderRequestId);
      expect(s2sRequestIds).to.not.be.empty;
      expect(onTimelyResponse.args.map(([id]) => id)).to.have.members(s2sRequestIds);
      sinon.assert.calledWithMatch(utils.logError, 'prebidServer Bid Adapter emitted an uncaught error when parsing their bidRequest');

      delete adapterManager.bidderRegistry['rubicon'];
    });

    it('should call done for s2s requests whose adapter is missing', function () {
      const adUnits = [{
        code: 'adUnit-code',
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bids: [{ bidder: 'appnexus', params: { placementId: 'id' } }]
      }];
      const bidRequests = adapterManager.makeBidRequests(adUnits, Date.now(), 's2s-missing', 1000);
      delete adapterManager.bidderRegistry['prebidServer'];
      sandbox.stub(utils, 'logError');
      const sequence = [];
      const onRequested = (bidderRequest) => sequence.push(`requested ${bidderRequest.bidderCode}`);
      events.on(EVENTS.BID_REQUESTED, onRequested);
      try {
        adapterManager.callBids(adUnits, bidRequests, () => {}, function () { sequence.push(`done ${this.bidderCode}`); }, undefined, 1000, () => {});
      } finally {
        events.off(EVENTS.BID_REQUESTED, onRequested);
      }
      expect(sequence).to.eql(['requested appnexus', 'done appnexus']);
      sinon.assert.calledWith(utils.logError, 'missing prebidServer');
    });

    it('should emit BID_REQUESTED before calling done for s2s requests without ad units', function () {
      const adUnits = [{
        code: 'adUnit-code',
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bids: [{ bidder: 'appnexus', params: { placementId: 'id' } }]
      }];
      const bidRequests = adapterManager.makeBidRequests(adUnits, Date.now(), 's2s-no-ad-units', 1000);
      bidRequests.forEach(bidRequest => { bidRequest.adUnitsS2SCopy = []; });
      const sequence = [];
      const onRequested = (bidderRequest) => sequence.push(`requested ${bidderRequest.bidderCode}`);
      events.on(EVENTS.BID_REQUESTED, onRequested);
      try {
        adapterManager.callBids(adUnits, bidRequests, () => {}, function () { sequence.push(`done ${this.bidderCode}`); }, undefined, 1000, () => {});
      } finally {
        events.off(EVENTS.BID_REQUESTED, onRequested);
      }
      expect(sequence).to.eql(['requested appnexus', 'done appnexus']);
      sinon.assert.notCalled(prebidServerAdapterMock.callBids);
    });
  }); // end s2s tests

  describe('Multiple S2S tests', function () {
    beforeEach(function () {
      config.setConfig({ s2sConfig: [CONFIG, CONFIG2] });
      adapterManager.bidderRegistry['prebidServer'] = prebidServerAdapterMock;
      prebidServerAdapterMock.callBids.resetHistory();
      prebidServerAdapterMock.callBids.resetBehavior();
    });

    const bidRequests = [{
      'bidderCode': 'appnexus',
      'auctionId': '1863e370099523',
      'bidderRequestId': '2946b569352ef2',
      'uniquePbsTid': '34566b569352ef2',
      'timeout': 1000,
      'src': 's2s',
      'adUnitsS2SCopy': [
        {
          'code': '/19968336/header-bid-tag1',
          'sizes': [
            {
              'w': 728,
              'h': 90
            },
            {
              'w': 970,
              'h': 90
            }
          ],
          'bids': [
            {
              'bidder': 'appnexus',
              'params': {
                'placementId': '543221',
                'test': 'me'
              },
              'adUnitCode': '/19968336/header-bid-tag1',
              'sizes': [
                [
                  728,
                  90
                ],
                [
                  970,
                  90
                ]
              ],
              'bidId': '68136e1c47023d',
              'bidderRequestId': '55e24a66bed717',
              'auctionId': '1ff753bd4ae5cb',
              'startTime': 1463510220995,
              'status': 1,
              'bid_id': '68136e1c47023d'
            }
          ]
        },
        {
          'code': '/19968336/header-bid-tag-0',
          'sizes': [
            {
              'w': 300,
              'h': 250
            },
            {
              'w': 300,
              'h': 600
            }
          ],
          'bids': [
            {
              'bidder': 'appnexus',
              'params': {
                'placementId': '5324321'
              },
              'adUnitCode': '/19968336/header-bid-tag-0',
              'sizes': [
                [
                  300,
                  250
                ],
                [
                  300,
                  600
                ]
              ],
              'bidId': '7e5d6af25ed188',
              'bidderRequestId': '55e24a66bed717',
              'auctionId': '1ff753bd4ae5cb',
              'startTime': 1463510220996,
              'bid_id': '7e5d6af25ed188'
            }
          ]
        }
      ],
      'bids': [
        {
          'bidder': 'appnexus',
          'params': {
            'placementId': '4799418',
            'test': 'me'
          },
          'adUnitCode': '/19968336/header-bid-tag1',
          'sizes': [
            [
              728,
              90
            ],
            [
              970,
              90
            ]
          ],
          'bidId': '392b5a6b05d648',
          'bidderRequestId': '2946b569352ef2',
          'auctionId': '1863e370099523',
          'startTime': 1462918897462,
          'status': 1,
          'transactionId': 'fsafsa'
        },
        {
          'bidder': 'appnexus',
          'params': {
            'placementId': '4799418'
          },
          'adUnitCode': '/19968336/header-bid-tag-0',
          'sizes': [
            [
              300,
              250
            ],
            [
              300,
              600
            ]
          ],
          'bidId': '4dccdc37746135',
          'bidderRequestId': '2946b569352ef2',
          'auctionId': '1863e370099523',
          'startTime': 1462918897463,
          'status': 1,
          'transactionId': 'fsafsa'
        }
      ],
      'start': 1462918897460
    },
    {
      'bidderCode': 'pubmatic',
      'auctionId': '1863e370099523',
      'bidderRequestId': '2946b569352ef2',
      'uniquePbsTid': '2342342342lfi23',
      'timeout': 1000,
      'src': 's2s',
      'adUnitsS2SCopy': [
        {
          'code': '/19968336/header-bid-tag1',
          'sizes': [
            {
              'w': 728,
              'h': 90
            },
            {
              'w': 970,
              'h': 90
            }
          ],
          'bids': [
            {
              'bidder': 'pubmatic',
              'params': {
                'placementId': '543221',
                'test': 'me'
              },
              'adUnitCode': '/19968336/header-bid-tag1',
              'sizes': [
                [
                  728,
                  90
                ],
                [
                  970,
                  90
                ]
              ],
              'bidId': '68136e1c47023d',
              'bidderRequestId': '55e24a66bed717',
              'auctionId': '1ff753bd4ae5cb',
              'startTime': 1463510220995,
              'status': 1,
              'bid_id': '68136e1c47023d'
            }
          ]
        },
        {
          'code': '/19968336/header-bid-tag-0',
          'sizes': [
            {
              'w': 300,
              'h': 250
            },
            {
              'w': 300,
              'h': 600
            }
          ],
          'bids': [
            {
              'bidder': 'pubmatic',
              'params': {
                'placementId': '5324321'
              },
              'adUnitCode': '/19968336/header-bid-tag-0',
              'sizes': [
                [
                  300,
                  250
                ],
                [
                  300,
                  600
                ]
              ],
              'bidId': '7e5d6af25ed188',
              'bidderRequestId': '55e24a66bed717',
              'auctionId': '1ff753bd4ae5cb',
              'startTime': 1463510220996,
              'bid_id': '7e5d6af25ed188'
            }
          ]
        }
      ],
      'bids': [
        {
          'bidder': 'pubmatic',
          'params': {
            'placementId': '4799418',
            'test': 'me'
          },
          'adUnitCode': '/19968336/header-bid-tag1',
          'sizes': [
            [
              728,
              90
            ],
            [
              970,
              90
            ]
          ],
          'bidId': '392b5a6b05d648',
          'bidderRequestId': '2946b569352ef2',
          'auctionId': '1863e370099523',
          'startTime': 1462918897462,
          'status': 1,
          'transactionId': '4r42r23r23'
        },
        {
          'bidder': 'pubmatic',
          'params': {
            'placementId': '4799418'
          },
          'adUnitCode': '/19968336/header-bid-tag-0',
          'sizes': [
            [
              300,
              250
            ],
            [
              300,
              600
            ]
          ],
          'bidId': '4dccdc37746135',
          'bidderRequestId': '2946b569352ef2',
          'auctionId': '1863e370099523',
          'startTime': 1462918897463,
          'status': 1,
          'transactionId': '4r42r23r23'
        }
      ],
      'start': 1462918897460
    }];

    it('does not send one Prebid Server the bidder requests (and bidder data) meant for another', () => {
      const requests = utils.deepClone(bidRequests);
      const [appnexusRequest, pubmaticRequest] = requests;
      appnexusRequest.ortb2 = { site: { keywords: 'appnexus-only' } };
      pubmaticRequest.ortb2 = { site: { keywords: 'pubmatic-only' } };

      adapterManager.callBids(getAdUnits(), requests, () => {}, () => {});
      sinon.assert.calledTwice(prebidServerAdapterMock.callBids);

      const sentToServer = {};
      prebidServerAdapterMock.callBids.getCalls().forEach(call => {
        const [{ s2sConfig }, bidderRequests] = call.args;
        const server = s2sConfig.accountId;
        sentToServer[server] = bidderRequests.map(request => request.bidderCode);
        bidderRequests.forEach(request => {
          expect(s2sConfig.bidders, `server '${server}' received the '${request.bidderCode}' bidder request`).to.include(request.bidderCode);
        });
        expect(
          bidderRequests[0].ortb2.site.keywords,
          `server '${server}' would build its request from another server's bidder data`
        ).to.equal(`${s2sConfig.bidders[0]}-only`);
      });
      expect(sentToServer).to.eql({ abc: ['appnexus'], def: ['pubmatic'] });
    });

    describe('invokes callBids on the S2S adapter', () => {
      let onTimelyResponse, timedOut, done;
      beforeEach(() => {
        done = sinon.stub();
        onTimelyResponse = sinon.stub();
        prebidServerAdapterMock.callBids.callsFake((_1, _2, _3, done) => {
          done(timedOut);
        });
      });

      function runTest() {
        adapterManager.callBids(
          getAdUnits(),
          bidRequests,
          () => {},
          done,
          undefined,
          undefined,
          onTimelyResponse
        );
        sinon.assert.calledTwice(prebidServerAdapterMock.callBids);
        sinon.assert.calledTwice(done);
      }

      it('and marks requests as timely if the adapter says timedOut = false', function () {
        timedOut = false;
        runTest();
        bidRequests.forEach(br => sinon.assert.calledWith(onTimelyResponse, br.bidderRequestId));
      });

      it('and does NOT mark them as timely if it says timedOut = true', () => {
        timedOut = true;
        runTest();
        sinon.assert.notCalled(onTimelyResponse);
      });
    });

    // Enable this test when prebidServer adapter is made 1.0 compliant
    it('invokes callBids with only s2s bids', function () {
      const adUnits = getAdUnits();
      // adUnit without appnexus bidder
      adUnits.push({
        'code': '123',
        'sizes': [300, 250],
        'bids': [
          {
            'bidder': 'adequant',
            'params': {
              'publisher_id': '1234567',
              'bidfloor': 0.01
            }
          }
        ]
      });

      adapterManager.callBids(
        adUnits,
        bidRequests,
        () => {},
        () => () => {}
      );
      const requestObj = prebidServerAdapterMock.callBids.firstCall.args[0];
      expect(requestObj.ad_units.length).to.equal(2);
      sinon.assert.calledTwice(prebidServerAdapterMock.callBids);
    });

    describe('BID_REQUESTED event', function () {
      // function to count BID_REQUESTED events
      let cnt; let count = () => cnt++;

      beforeEach(function () {
        prebidServerAdapterMock.callBids.resetHistory();
        prebidServerAdapterMock.callBids.resetBehavior();
        cnt = 0;
        events.on(EVENTS.BID_REQUESTED, count);
      });

      afterEach(function () {
        events.off(EVENTS.BID_REQUESTED, count);
      });

      it('should fire for s2s requests', function () {
        const adUnits = utils.deepClone(getAdUnits()).map(adUnit => {
          adUnit.bids = adUnit.bids.filter(bid => ['appnexus', 'pubmatic'].includes(bid.bidder));
          return adUnit;
        });
        const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
        adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
        expect(cnt).to.equal(2);
        sinon.assert.calledTwice(prebidServerAdapterMock.callBids);
      });

      it('should have one tid for ALL s2s bidRequests', function () {
        const adUnits = utils.deepClone(getAdUnits()).map(adUnit => {
          adUnit.bids = adUnit.bids.filter(bid => ['appnexus', 'pubmatic'].includes(bid.bidder));
          return adUnit;
        });
        const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
        adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
        sinon.assert.calledTwice(prebidServerAdapterMock.callBids);
        const firstBid = prebidServerAdapterMock.callBids.firstCall.args[0];
        const secondBid = prebidServerAdapterMock.callBids.secondCall.args[0];

        // TIDS should be the same
        expect(firstBid.tid).to.equal(secondBid.tid);
      });

      it('should fire for simultaneous s2s and client requests', function () {
        adapterManager.bidderRegistry['adequant'] = adequantAdapterMock;
        const adUnits = utils.deepClone(getAdUnits()).map(adUnit => {
          adUnit.bids = adUnit.bids.filter(bid => ['adequant', 'appnexus', 'pubmatic'].includes(bid.bidder));
          return adUnit;
        });
        const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
        adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
        expect(cnt).to.equal(3);
        sinon.assert.calledTwice(prebidServerAdapterMock.callBids);
        sinon.assert.calledOnce(adequantAdapterMock.callBids);
        adequantAdapterMock.callBids.resetHistory();
        delete adapterManager.bidderRegistry['adequant'];
      });
    });

    it('calls a later s2sConfig when no bidder from an earlier one is in the auction', () => {
      const adUnits = utils.deepClone(getAdUnits()).map(adUnit => {
        adUnit.bids = adUnit.bids.filter(bid => bid.bidder === 'pubmatic');
        return adUnit;
      }).filter(adUnit => adUnit.bids.length > 0);
      const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
      adapterManager.callBids(adUnits, bidRequests, () => {}, () => {});
      sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
      expect(prebidServerAdapterMock.callBids.firstCall.args[0].s2sConfig.accountId).to.equal(CONFIG2.accountId);
    });
  }); // end multiple s2s tests

  describe('s2sTesting', function () {
    const doneStub = sinon.stub();
    const ajaxStub = sinon.stub();

    function getTestAdUnits() {
      // copy adUnits
      // return JSON.parse(JSON.stringify(getAdUnits()));
      return utils.deepClone(getAdUnits()).map(adUnit => {
        adUnit.bids = adUnit.bids.filter(bid => ['adequant', 'appnexus', 'rubicon'].includes(bid.bidder));
        return adUnit;
      });
    }

    function callBids(adUnits = getTestAdUnits()) {
      const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
      adapterManager.callBids(adUnits, bidRequests, doneStub, ajaxStub);
    }

    function checkServerCalled(numAdUnits, numBids) {
      sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
      const requestObj = prebidServerAdapterMock.callBids.firstCall.args[0];
      expect(requestObj.ad_units.length).to.equal(numAdUnits);
      for (let i = 0; i < numAdUnits; i++) {
        expect(requestObj.ad_units[i].bids.filter((bid) => {
          return bid.bidder === 'appnexus' || bid.bidder === 'adequant';
        }).length).to.equal(numBids);
      }
    }

    function checkClientCalled(adapter, numBids) {
      sinon.assert.calledOnce(adapter.callBids);
      expect(adapter.callBids.firstCall.args[0].bids.length).to.equal(numBids);
    }

    const TESTING_CONFIG = utils.deepClone(CONFIG);
    Object.assign(TESTING_CONFIG, {
      bidders: ['appnexus', 'adequant'],
      testing: true
    });
    let stubGetSourceBidderMap;

    beforeEach(function () {
      config.setConfig({ s2sConfig: TESTING_CONFIG });
      adapterManager.bidderRegistry['prebidServer'] = prebidServerAdapterMock;
      adapterManager.bidderRegistry['adequant'] = adequantAdapterMock;
      adapterManager.bidderRegistry['appnexus'] = appnexusAdapterMock;
      adapterManager.bidderRegistry['rubicon'] = rubiconAdapterMock;

      stubGetSourceBidderMap = sinon.stub(s2sTestingMod, 'getSourceBidderMap');

      prebidServerAdapterMock.callBids.resetHistory();
      prebidServerAdapterMock.callBids.resetBehavior();
      adequantAdapterMock.callBids.resetHistory();
      adequantAdapterMock.callBids.resetBehavior();
      appnexusAdapterMock.callBids.resetHistory();
      appnexusAdapterMock.callBids.resetBehavior();
      rubiconAdapterMock.callBids.resetHistory();
      rubiconAdapterMock.callBids.resetBehavior();
    });

    afterEach(function () {
      s2sTestingMod.getSourceBidderMap.restore();
    });

    it('calls server adapter if no sources defined', function () {
      stubGetSourceBidderMap.returns({ [s2sTestingMod.CLIENT]: [], [s2sTestingMod.SERVER]: [] });
      callBids();

      // server adapter
      checkServerCalled(2, 2);

      // appnexus
      sinon.assert.notCalled(appnexusAdapterMock.callBids);

      // adequant
      sinon.assert.notCalled(adequantAdapterMock.callBids);
    });

    it('calls client adapter if one client source defined', function () {
      stubGetSourceBidderMap.returns({ [s2sTestingMod.CLIENT]: ['appnexus'], [s2sTestingMod.SERVER]: [] });
      callBids();

      // server adapter
      checkServerCalled(2, 2);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 2);

      // adequant
      sinon.assert.notCalled(adequantAdapterMock.callBids);
    });

    it('calls client adapters if client sources defined', function () {
      stubGetSourceBidderMap.returns({ [s2sTestingMod.CLIENT]: ['appnexus', 'adequant'], [s2sTestingMod.SERVER]: [] });
      callBids();

      // server adapter
      checkServerCalled(2, 2);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 2);

      // adequant
      checkClientCalled(adequantAdapterMock, 2);
    });

    it('does not call server adapter for bidders that go to client', function () {
      stubGetSourceBidderMap.returns({ [s2sTestingMod.CLIENT]: ['appnexus', 'adequant'], [s2sTestingMod.SERVER]: [] });
      var adUnits = getTestAdUnits();
      adUnits[0].bids[0].finalSource = s2sTestingMod.CLIENT;
      adUnits[0].bids[1].finalSource = s2sTestingMod.CLIENT;
      adUnits[1].bids[0].finalSource = s2sTestingMod.CLIENT;
      adUnits[1].bids[1].finalSource = s2sTestingMod.CLIENT;
      callBids(adUnits);

      // server adapter
      sinon.assert.notCalled(prebidServerAdapterMock.callBids);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 2);

      // adequant
      checkClientCalled(adequantAdapterMock, 2);
    });

    it('does not call client adapters for bidders that go to server', function () {
      stubGetSourceBidderMap.returns({ [s2sTestingMod.CLIENT]: ['appnexus', 'adequant'], [s2sTestingMod.SERVER]: [] });
      var adUnits = getTestAdUnits();
      adUnits[0].bids[0].finalSource = s2sTestingMod.SERVER;
      adUnits[0].bids[1].finalSource = s2sTestingMod.SERVER;
      adUnits[1].bids[0].finalSource = s2sTestingMod.SERVER;
      adUnits[1].bids[1].finalSource = s2sTestingMod.SERVER;
      callBids(adUnits);

      // server adapter
      checkServerCalled(2, 2);

      // appnexus
      sinon.assert.notCalled(appnexusAdapterMock.callBids);

      // adequant
      sinon.assert.notCalled(adequantAdapterMock.callBids);
    });

    it('calls client and server adapters for bidders that go to both', function () {
      stubGetSourceBidderMap.returns({ [s2sTestingMod.CLIENT]: ['appnexus', 'adequant'], [s2sTestingMod.SERVER]: [] });
      var adUnits = getTestAdUnits();
      // adUnits[0].bids[0].finalSource = s2sTesting.BOTH;
      // adUnits[0].bids[1].finalSource = s2sTesting.BOTH;
      // adUnits[1].bids[0].finalSource = s2sTesting.BOTH;
      // adUnits[1].bids[1].finalSource = s2sTesting.BOTH;
      callBids(adUnits);

      // server adapter
      checkServerCalled(2, 2);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 2);

      // adequant
      checkClientCalled(adequantAdapterMock, 2);
    });

    it('makes mixed client/server adapter calls for mixed bidder sources', function () {
      stubGetSourceBidderMap.returns({ [s2sTestingMod.CLIENT]: ['appnexus', 'adequant'], [s2sTestingMod.SERVER]: [] });
      var adUnits = getTestAdUnits();
      adUnits[0].bids[0].finalSource = s2sTestingMod.CLIENT;
      adUnits[0].bids[1].finalSource = s2sTestingMod.CLIENT;
      adUnits[1].bids[0].finalSource = s2sTestingMod.SERVER;
      adUnits[1].bids[1].finalSource = s2sTestingMod.SERVER;
      callBids(adUnits);

      // server adapter
      checkServerCalled(1, 2);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 1);

      // adequant
      checkClientCalled(adequantAdapterMock, 1);
    });
  });

  describe('Multiple Server s2sTesting', function () {
    const doneStub = sinon.stub();
    const ajaxStub = sinon.stub();

    function getTestAdUnits() {
      // copy adUnits
      return utils.deepClone(getAdUnits()).map(adUnit => {
        adUnit.bids = adUnit.bids.filter(bid => {
          return ['adequant', 'appnexus', 'pubmatic', 'rubicon'].includes(bid.bidder);
        });
        return adUnit;
      });
    }

    function callBids(adUnits = getTestAdUnits()) {
      const bidRequests = adapterManager.makeBidRequests(adUnits, 1111, 2222, 1000);
      adapterManager.callBids(adUnits, bidRequests, doneStub, ajaxStub);
    }

    function checkServerCalled(numAdUnits, firstConfigNumBids, secondConfigNumBids) {
      const requestObjects = [];
      let configBids;
      if (firstConfigNumBids === 0 || secondConfigNumBids === 0) {
        configBids = Math.max(firstConfigNumBids, secondConfigNumBids);
        sinon.assert.calledOnce(prebidServerAdapterMock.callBids);
        const requestObj1 = prebidServerAdapterMock.callBids.firstCall.args[0];
        requestObjects.push(requestObj1);
      } else {
        sinon.assert.calledTwice(prebidServerAdapterMock.callBids);
        const requestObj1 = prebidServerAdapterMock.callBids.firstCall.args[0];
        const requestObj2 = prebidServerAdapterMock.callBids.secondCall.args[0];
        requestObjects.push(requestObj1, requestObj2);
      }

      requestObjects.forEach((requestObj, index) => {
        const numBids = configBids !== undefined ? configBids : index === 0 ? firstConfigNumBids : secondConfigNumBids;
        expect(requestObj.ad_units.length).to.equal(numAdUnits);
        for (let i = 0; i < numAdUnits; i++) {
          expect(requestObj.ad_units[i].bids.filter((bid) => {
            return bid.bidder === 'appnexus' || bid.bidder === 'adequant' || bid.bidder === 'pubmatic';
          }).length).to.equal(numBids);
        }
      });
    }

    function checkClientCalled(adapter, numBids) {
      sinon.assert.calledOnce(adapter.callBids);
      expect(adapter.callBids.firstCall.args[0].bids.length).to.equal(numBids);
    }

    beforeEach(function () {
      adapterManager.bidderRegistry['prebidServer'] = prebidServerAdapterMock;
      adapterManager.bidderRegistry['adequant'] = adequantAdapterMock;
      adapterManager.bidderRegistry['appnexus'] = appnexusAdapterMock;
      adapterManager.bidderRegistry['rubicon'] = rubiconAdapterMock;
      adapterManager.bidderRegistry['pubmatic'] = pubmaticAdapterMock;

      prebidServerAdapterMock.callBids.resetHistory();
      adequantAdapterMock.callBids.resetHistory();
      appnexusAdapterMock.callBids.resetHistory();
      rubiconAdapterMock.callBids.resetHistory();
      pubmaticAdapterMock.callBids.resetHistory();
      prebidServerAdapterMock.callBids.resetBehavior();
      adequantAdapterMock.callBids.resetBehavior();
      appnexusAdapterMock.callBids.resetBehavior();
      rubiconAdapterMock.callBids.resetBehavior();
      pubmaticAdapterMock.callBids.resetBehavior();
    });

    it('calls server adapter if no sources defined for config where testing is true, ' +
    'calls client adapter for second config where testing is false', function () {
      const TEST_CONFIG = utils.deepClone(CONFIG);
      Object.assign(TEST_CONFIG, {
        bidders: ['appnexus', 'adequant'],
        testing: true,
      });
      const TEST_CONFIG2 = utils.deepClone(CONFIG2);
      Object.assign(TEST_CONFIG2, {
        bidders: ['pubmatic'],
        testing: true
      });

      config.setConfig({ s2sConfig: [TEST_CONFIG, TEST_CONFIG2] });

      callBids();

      // server adapter
      checkServerCalled(2, 2, 1);

      // appnexus
      sinon.assert.notCalled(appnexusAdapterMock.callBids);

      // adequant
      sinon.assert.notCalled(adequantAdapterMock.callBids);

      // pubmatic
      sinon.assert.notCalled(pubmaticAdapterMock.callBids);

      // rubicon
      sinon.assert.called(rubiconAdapterMock.callBids);
    });

    it('calls client adapter if one client source defined for config where testing is true, ' +
    'calls client adapter for second config where testing is false', function () {
      const TEST_CONFIG = utils.deepClone(CONFIG);
      Object.assign(TEST_CONFIG, {
        bidders: ['appnexus', 'adequant'],
        bidderControl: {
          appnexus: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
        },
        testing: true,
      });
      const TEST_CONFIG2 = utils.deepClone(CONFIG2);
      Object.assign(TEST_CONFIG2, {
        bidders: ['pubmatic'],
        testing: true
      });

      config.setConfig({ s2sConfig: [TEST_CONFIG, TEST_CONFIG2] });
      callBids();

      // server adapter
      checkServerCalled(2, 1, 1);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 2);

      // adequant
      sinon.assert.notCalled(adequantAdapterMock.callBids);

      // pubmatic
      sinon.assert.notCalled(pubmaticAdapterMock.callBids);

      // rubicon
      checkClientCalled(rubiconAdapterMock, 1);
    });

    it('calls client adapters if client sources defined in first config and server in second config', function () {
      const TEST_CONFIG = utils.deepClone(CONFIG);
      Object.assign(TEST_CONFIG, {
        bidders: ['appnexus', 'adequant'],
        bidderControl: {
          appnexus: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
          adequant: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
        },
        testing: true,
      });

      const TEST_CONFIG2 = utils.deepClone(CONFIG2);
      Object.assign(TEST_CONFIG2, {
        bidders: ['pubmatic'],
        testing: true
      });

      config.setConfig({ s2sConfig: [TEST_CONFIG, TEST_CONFIG2] });

      callBids();

      // server adapter
      checkServerCalled(2, 0, 1);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 2);

      // adequant
      checkClientCalled(adequantAdapterMock, 2);

      // pubmatic
      sinon.assert.notCalled(pubmaticAdapterMock.callBids);

      // rubicon
      checkClientCalled(rubiconAdapterMock, 1);
    });

    it('does not call server adapter for bidders that go to client when both configs are set to client', function () {
      const TEST_CONFIG = utils.deepClone(CONFIG);
      Object.assign(TEST_CONFIG, {
        bidders: ['appnexus', 'adequant'],
        bidderControl: {
          appnexus: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
          adequant: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
        },
        testing: true,
      });

      const TEST_CONFIG2 = utils.deepClone(CONFIG2);
      Object.assign(TEST_CONFIG2, {
        bidders: ['pubmatic'],
        bidderControl: {
          pubmatic: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
        },
        testing: true
      });

      config.setConfig({ s2sConfig: [TEST_CONFIG, TEST_CONFIG2] });
      callBids();

      sinon.assert.notCalled(prebidServerAdapterMock.callBids);

      // appnexus
      checkClientCalled(appnexusAdapterMock, 2);

      // adequant
      checkClientCalled(adequantAdapterMock, 2);

      // pubmatic
      checkClientCalled(pubmaticAdapterMock, 2);

      // rubicon
      checkClientCalled(rubiconAdapterMock, 1);
    });

    it('does not call client adapters for bidders in either config when testServerOnly if true in first config', function () {
      const TEST_CONFIG = utils.deepClone(CONFIG);
      Object.assign(TEST_CONFIG, {
        bidders: ['appnexus', 'adequant'],
        testServerOnly: true,
        bidderControl: {
          appnexus: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
          adequant: {
            bidSource: { server: 100, client: 0 },
            includeSourceKvp: true,
          },
        },
        testing: true,
      });

      const TEST_CONFIG2 = utils.deepClone(CONFIG2);
      Object.assign(TEST_CONFIG2, {
        bidders: ['pubmatic'],
        bidderControl: {
          pubmatic: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          }
        },
        testing: true
      });

      config.setConfig({ s2sConfig: [TEST_CONFIG, TEST_CONFIG2] });
      callBids();

      // server adapter
      checkServerCalled(2, 1, 0);

      // appnexus
      sinon.assert.notCalled(appnexusAdapterMock.callBids);

      // adequant
      sinon.assert.notCalled(adequantAdapterMock.callBids);

      // pubmatic
      sinon.assert.notCalled(pubmaticAdapterMock.callBids);

      // rubicon
      sinon.assert.notCalled(rubiconAdapterMock.callBids);
    });

    it('does not call client adapters for bidders in either config when testServerOnly if true in second config', function () {
      const TEST_CONFIG = utils.deepClone(CONFIG);
      Object.assign(TEST_CONFIG, {
        bidders: ['appnexus', 'adequant'],
        bidderControl: {
          appnexus: {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
          adequant: {
            bidSource: { server: 100, client: 0 },
            includeSourceKvp: true,
          },
        },
        testing: true,
      });

      const TEST_CONFIG2 = utils.deepClone(CONFIG2);
      Object.assign(TEST_CONFIG2, {
        bidders: ['pubmatic'],
        testServerOnly: true,
        bidderControl: {
          pubmatic: {
            bidSource: { server: 100, client: 0 },
            includeSourceKvp: true,
          }
        },
        testing: true
      });

      config.setConfig({ s2sConfig: [TEST_CONFIG, TEST_CONFIG2] });
      callBids();

      // server adapter
      checkServerCalled(2, 1, 1);

      // appnexus
      sinon.assert.notCalled(appnexusAdapterMock.callBids);

      // adequant
      sinon.assert.notCalled(adequantAdapterMock.callBids);

      // pubmatic
      sinon.assert.notCalled(pubmaticAdapterMock.callBids);

      // rubicon
      sinon.assert.notCalled(rubiconAdapterMock.callBids);
    });
  });

  describe('aliasBidderAdaptor', function() {
    const CODE = 'sampleBidder';

    describe('using bidderFactory', function() {
      let spec;

      beforeEach(function () {
        spec = {
          code: CODE,
          isBidRequestValid: () => {},
          buildRequests: () => {},
          interpretResponse: () => {},
          getUserSyncs: () => {}
        };
      });

      it('should add alias to registry when original adapter is using bidderFactory', function() {
        const mediaType = FEATURES.VIDEO ? 'video' : 'banner';
        const thisSpec = Object.assign(spec, { supportedMediaTypes: [mediaType] });
        registerBidder(thisSpec);
        const alias = 'aliasBidder';
        adapterManager.aliasBidAdapter(CODE, alias);
        expect(adapterManager.bidderRegistry).to.have.property(alias);
        if (FEATURES.VIDEO) {
          expect(adapterManager.videoAdapters).to.include(alias);
        }
      });

      it('should use gvlid of original adapter when option set', () => {
        const gvlid = 'origvlid';
        const thisSpec = Object.assign(spec, { gvlid });
        registerBidder(thisSpec);
        const alias = 'bidderWithGvlid';
        adapterManager.aliasBidAdapter(CODE, alias, { useBaseGvlid: true });
        expect(adapterManager.bidderRegistry[alias].getSpec()?.gvlid).to.deep.eql(gvlid);
      });

      it('should use acpId of original adapter when useBaseGvlid is set', () => {
        const thisSpec = Object.assign(spec, { acpId: 123 });
        registerBidder(thisSpec);
        const alias = 'bidderWithAcpId';
        adapterManager.aliasBidAdapter(CODE, alias, { useBaseGvlid: true });
        expect(adapterManager.bidderRegistry[alias].getSpec()?.acpId).to.eql(123);
      });

      it('should use acpId from alias options', () => {
        const thisSpec = Object.assign(spec, { acpId: 123 });
        registerBidder(thisSpec);
        const alias = 'bidderWithAliasAcpId';
        adapterManager.aliasBidAdapter(CODE, alias, { acpId: 321 });
        expect(adapterManager.bidderRegistry[alias].getSpec()?.acpId).to.eql(321);
      });
    });

    describe('special case for s2s-only bidders', function () {
      beforeEach(function () {
        sinon.stub(utils, 'logError');
      });

      afterEach(function () {
        config.resetConfig();
        utils.logError.restore();
      });

      it('should allow an alias if alias is part of s2sConfig.bidders', function () {
        const testS2sConfig = utils.deepClone(CONFIG);
        testS2sConfig.bidders = ['s2sAlias'];
        config.setConfig({ s2sConfig: testS2sConfig });

        adapterManager.aliasBidAdapter('s2sBidder', 's2sAlias');
        expect(adapterManager.aliasRegistry).to.have.property('s2sAlias');
      });

      it('should allow an alias if alias is part of s2sConfig.bidders for multiple s2sConfigs', function () {
        const testS2sConfig = utils.deepClone(CONFIG);
        testS2sConfig.bidders = ['s2sAlias'];
        config.setConfig({
          s2sConfig: [
            testS2sConfig, {
              enabled: true,
              endpoint: 'rp-pbs-endpoint-test.com',
              timeout: 500,
              maxBids: 1,
              adapter: 'prebidServer',
              bidders: ['s2sRpAlias'],
              accountId: 'def'
            }
          ]
        });

        adapterManager.aliasBidAdapter('s2sBidder', 's2sAlias');
        expect(adapterManager.aliasRegistry).to.have.property('s2sAlias');
        adapterManager.aliasBidAdapter('s2sBidder', 's2sRpAlias');
        expect(adapterManager.aliasRegistry).to.have.property('s2sRpAlias');
      });

      it('should throw an error if alias + bidder are unknown and not part of s2sConfig.bidders', function () {
        const testS2sConfig = utils.deepClone(CONFIG);
        testS2sConfig.bidders = ['s2sAlias'];
        config.setConfig({ s2sConfig: testS2sConfig });

        adapterManager.aliasBidAdapter('s2sBidder1', 's2sAlias1');
        sinon.assert.calledOnce(utils.logError);
        expect(adapterManager.aliasRegistry).to.not.have.property('s2sAlias1');
      });
    });
  });

  describe('makeBidRequests', function () {
    let adUnits, twinAdUnits;
    beforeEach(function () {
      resetAdUnitCounters();
      adUnits = utils.deepClone(getAdUnits()).map(adUnit => {
        adUnit.bids = adUnit.bids.filter(bid => ['appnexus', 'rubicon'].includes(bid.bidder));
        return adUnit;
      });
      twinAdUnits = getTwinAdUnits();
    });

    function makeBidRequests(au = adUnits) {
      return adapterManager.makeBidRequests(
        au,
        Date.now(),
        utils.getUniqueIdentifierStr(),
        function callback() {
        },
        []
      );
    }

    if (FEATURES.NATIVE) {
      it('should add nativeParams to adUnits after BEFORE_REQUEST_BIDS', () => {
        function beforeReqBids(adUnits) {
          adUnits.forEach(adUnit => {
            adUnit.mediaTypes.native = {
              type: 'image',
            };
          });
        }

        events.on(EVENTS.BEFORE_REQUEST_BIDS, beforeReqBids);
        makeBidRequests();
        events.off(EVENTS.BEFORE_REQUEST_BIDS, beforeReqBids);
        expect(adUnits.map((u) => u.nativeParams).some(i => i == null)).to.be.false;
      });
    }

    it('should make separate bidder request objects for each bidder', () => {
      adUnits = [utils.deepClone(getAdUnits()[0])];

      const bidRequests = makeBidRequests();

      const sizes1 = bidRequests[1].bids[0].sizes;
      const sizes2 = bidRequests[0].bids[0].sizes;

      // mutate array
      sizes1.splice(0, 1);

      expect(sizes1).not.to.deep.equal(sizes2);
    });

    it('should transfer element from ad unit', () => {
      adUnits[0].element = 'test';
      const requests = makeBidRequests();
      requests.flatMap(req => req.bids).forEach(bidRequest => {
        if (bidRequest.adUnitCode === adUnits[0].code) {
          expect(bidRequest.element).to.equal('test');
        } else {
          expect(bidRequest.element).to.not.exist;
        }
      });
    });

    describe('allowPriorityBids on client requests', () => {
      let origBidderSettings;
      beforeEach(() => {
        origBidderSettings = getGlobal().bidderSettings;
      });
      afterEach(() => {
        getGlobal().bidderSettings = origBidderSettings;
      });

      function allowedByBidder() {
        return Object.fromEntries(makeBidRequests().map(req => [req.bidderCode, req.allowPriorityBids]));
      }

      it('is set from the adapter\'s own bidderSettings', () => {
        getGlobal().bidderSettings = { appnexus: { allowPriorityBids: true } };
        expect(allowedByBidder()).to.eql({ appnexus: true, rubicon: false });
      });

      it('is not taken from the standard settings', () => {
        getGlobal().bidderSettings = { standard: { allowPriorityBids: true } };
        expect(allowedByBidder()).to.eql({ appnexus: false, rubicon: false });
      });
    });

    it('should transfer deferBilling from ad unit', () => {
      adUnits[0].deferBilling = true;
      const requests = makeBidRequests();
      requests.flatMap(req => req.bids).forEach(bidRequest => {
        expect(bidRequest.deferBilling).to.equal(bidRequest.adUnitCode === adUnits[0].code);
      });
    });

    it('should set and increment bidRequestsCounter', () => {
      const [au1, au2] = adUnits;
      makeBidRequests([au1, au2]).flatMap(br => br.bids).forEach(bid => {
        expect(bid.bidRequestsCount).to.eql(1);
      });
      makeBidRequests([au1]);
      makeBidRequests([au1, au2]).flatMap(br => br.bids).forEach(bid => {
        expect(bid.bidRequestsCount).to.eql(bid.adUnitCode === au1.code ? 3 : 2);
      });
    });

    describe('bidderRequestsCounter', () => {
      it('should be set and incremented', () => {
        const [au1, au2] = adUnits;
        makeBidRequests([au1, au2]).flatMap(br => br.bids).forEach(bid => {
          expect(bid.bidderRequestsCount).to.eql(1);
        });
        const au3 = {
          ...au2,
          bids: [
            au2.bids[0]
          ]
        };
        makeBidRequests([au3]);
        const counts = Object.fromEntries(
          makeBidRequests([au1, au2])
            .map(br => [br.bidderCode, Object.fromEntries(br.bids.map(bid => [bid.adUnitCode, bid.bidderRequestsCount]))])
        );
        expect(counts).to.eql({
          rubicon: {
            [au2.code]: 2
          },
          appnexus: {
            [au1.code]: 2,
            [au2.code]: 3
          },
        });
      });

      it('should NOT be incremented for s2s bids', () => {
        config.setConfig({
          s2sConfig: {
            enabled: true,
            adapter: 'rubicon',
            bidders: ['appnexus']
          }
        });
        function expectBidderCounts(bidders) {
          makeBidRequests().forEach(br => {
            br.bids.forEach(bid => expect(bid.bidderRequestsCount).to.exist.and.eql(bidders[br.bidderCode]));
          });
        }
        expectBidderCounts({
          appnexus: 0,
          rubicon: 1
        });
        config.resetConfig();
        expectBidderCounts({
          appnexus: 1,
          rubicon: 2
        });
      });
    });

    describe('adUnitAuctionsCounter', () => {
      it('should set and increment auctionsCount at adUnitCode level', () => {
        const [au1, au2] = adUnits;
        makeBidRequests([au1]).flatMap(br => br.bids).forEach(bid => {
          expect(bid.auctionsCount).to.eql(1);
        });
        makeBidRequests([au1]).flatMap(br => br.bids).forEach(bid => {
          expect(bid.auctionsCount).to.eql(2);
        });
        makeBidRequests([au1, au2]).flatMap(br => br.bids).forEach(bid => {
          expect(bid.auctionsCount).to.eql(bid.adUnitCode === au1.code ? 3 : 1);
        });
      });

      it('should increment the auctionsCount of each adUnitCode exactly once per auction for twin ad units', () => {
        const [au1, au2] = twinAdUnits;
        makeBidRequests([au1, au2]).flatMap(br => br.bids).forEach(bid => {
          expect(bid.auctionsCount).to.eql(1);
        });
        makeBidRequests([au1, au2]).flatMap(br => br.bids).forEach(bid => {
          expect(bid.auctionsCount).to.eql(2);
        });
      });
    });

    describe('and activity controls', () => {
      let redactOrtb2;
      let redactBidRequest;
      let redactRefererInfo;
      const MOCK_BIDDERS = ['1', '2', '3', '4', '5'].map((n) => `mockBidder${n}`);

      beforeEach(() => {
        sinon.stub(dep, 'isAllowed');
        redactOrtb2 = sinon.stub().callsFake(ob => ob);
        redactBidRequest = sinon.stub().callsFake(ob => ob);
        redactRefererInfo = sinon.stub().callsFake(ob => ob);
        sinon.stub(dep, 'redact').callsFake(() => ({
          ortb2: redactOrtb2,
          bidRequest: redactBidRequest,
          refererInfo: redactRefererInfo
        }));
        MOCK_BIDDERS.forEach((bidder) => adapterManager.bidderRegistry[bidder] = {});
      });
      afterEach(() => {
        dep.isAllowed.restore();
        dep.redact.restore();
        MOCK_BIDDERS.forEach(bidder => { delete adapterManager.bidderRegistry[bidder]; });
        config.resetConfig();
      });
      it('should not generate requests for bidders that cannot fetchBids', () => {
        adUnits = [
          { code: 'one', bids: ['mockBidder1', 'mockBidder2', 'mockBidder3'].map((bidder) => ({ bidder })) },
          { code: 'two', bids: ['mockBidder4', 'mockBidder5', 'mockBidder4'].map((bidder) => ({ bidder })) }
        ];
        const allowed = ['mockBidder2', 'mockBidder5'];
        dep.isAllowed.callsFake((activity, { componentType, componentName }) => {
          return activity === ACTIVITY_FETCH_BIDS &&
            componentType === MODULE_TYPE_BIDDER &&
            allowed.includes(componentName);
        });
        const reqs = makeBidRequests();
        const bidders = Array.from(new Set(reqs.flatMap(br => br.bids).map(bid => bid.bidder)).keys());
        expect(bidders).to.have.members(allowed);
      });

      it('should redact ortb2 and bid request objects', () => {
        dep.isAllowed.callsFake(() => true);
        adUnits = [
          { code: 'one', bids: [{ bidder: 'mockBidder1' }] }
        ];
        const reqs = makeBidRequests();
        sinon.assert.calledWith(redactBidRequest, reqs[0].bids[0]);
        sinon.assert.calledWith(redactOrtb2, reqs[0].ortb2);
        sinon.assert.calledWith(redactRefererInfo, reqs[0].refererInfo);
      });

      it('should redact a copy of refererInfo', () => {
        dep.isAllowed.callsFake(() => true);
        adUnits = [
          { code: 'one', bids: [{ bidder: 'mockBidder1' }] }
        ];
        const reqs = makeBidRequests();
        expect(reqs[0].refererInfo).to.not.equal(getUnredactedRefererInfo());
        expect(reqs[0].refererInfo).to.eql(getUnredactedRefererInfo());
      });

      describe('with multiple s2s configs', () => {
        beforeEach(() => {
          config.setConfig({
            s2sConfig: [
              {
                enabled: true,
                adapter: 'mockS2SDefault',
                bidders: ['mockBidder1', 'mockBidder2', 'mockBidder3']
              },
              {
                enabled: true,
                adapter: 'mockS2S1',
                name: 'mock1',
                bidders: ['mockBidder1', 'mockBidder2']
              },
              {
                enabled: true,
                adapter: 'mockS2S2',
                // for backwards compatibility, allow "configName" instead of the more sensible "name"
                configName: 'mock2',
                bidders: ['mockBidder1']
              }
            ]
          });
        });

        it('should allow routing to specific s2s instances using s2sConfigName', () => {
          adUnits = [
            {
              code: 'one',
              bids: [
                { bidder: 'mockBidder1', s2sConfigName: ['mock1', 'mock2'] },
                { bidder: 'mockBidder2', s2sConfigName: 'mock1' },
                { bidder: 'mockBidder3' }
              ]
            },
          ];
          dep.isAllowed.returns(true);
          const requests = makeBidRequests();
          const pbsAdUnits = requests.reduce((acc, request) => {
            if (acc[request.uniquePbsTid] == null) {
              acc[request.uniquePbsTid] = request.adUnitsS2SCopy;
            } else {
              expect(acc[request.uniquePbsTid]).to.eql(request.adUnitsS2SCopy);
            }
            return acc;
          }, {});
          expect(
            Object.values(pbsAdUnits)
              .map(adUnits => adUnits.flatMap(au => au.bids).map(bid => bid.bidder))
          ).to.deep.include.members([
            ['mockBidder3'], // default (unnamed) config - picks up only bidder3 as the rest routes differently
            ['mockBidder1', 'mockBidder2'], // mock1 config
            ['mockBidder1'], // mock2 config
          ]);
        });

        it('should set allowPriorityBids on requests for bidders listed in the s2s config they were routed through', () => {
          config.setConfig({
            s2sConfig: config.getConfig('s2sConfig').map(cfg => cfg.name === 'mock1' ? { ...cfg, allowPriorityBids: ['mockBidder2'] } : cfg)
          });
          adUnits = [
            {
              code: 'one',
              bids: [
                { bidder: 'mockBidder1', s2sConfigName: ['mock1', 'mock2'] },
                { bidder: 'mockBidder2', s2sConfigName: 'mock1' },
                { bidder: 'mockBidder3' }
              ]
            },
          ];
          dep.isAllowed.returns(true);
          const allowed = makeBidRequests().map(request => [
            request.adUnitsS2SCopy.flatMap(au => au.bids).map(bid => bid.bidder).join(','),
            request.bidderCode,
            request.allowPriorityBids
          ]);
          expect(allowed).to.have.deep.members([
            ['mockBidder3', 'mockBidder3', false],
            ['mockBidder1,mockBidder2', 'mockBidder1', false],
            ['mockBidder1,mockBidder2', 'mockBidder2', true],
            ['mockBidder1', 'mockBidder1', false],
          ]);
        });

        it('should keep stored impressions, even if everything else is denied', () => {
          adUnits = [
            { code: 'one', bids: [{ bidder: null }, { bidder: 'mockBidder1' }] },
            { code: 'two', bids: [{ module: 'pbsBidAdapter', params: { configName: 'mock1' } }, { module: 'pbsBidAdapter', params: { configName: 'mock2' } }] }
          ];
          dep.isAllowed.callsFake((activity, { componentType } = {}) => componentType !== 'bidder');
          const bidRequests = makeBidRequests();
          expect(new Set(bidRequests.map(br => br.uniquePbsTid)).size).to.equal(3);
          expect(bidRequests.flatMap(br => br.bids).map(bid => bid.bidder)).to.not.include('mockBidder1');
          expect(bidRequests.flatMap(br => br.adUnitsS2SCopy).flatMap(au => au.bids).map(bid => bid.bidder)).to.not.include('mockBidder1');
        });

        it('should check if the s2s adapter itself is allowed to fetch bids', () => {
          adUnits = [
            {
              code: 'au',
              bids: [
                { bidder: null },
                { module: 'pbsBidAdapter', params: { configName: 'mock1' } },
                { module: 'pbsBidAdapter', params: { configName: 'mock2' } },
                { bidder: 'mockBidder1' }
              ]
            }
          ];
          dep.isAllowed.callsFake((_, { configName, componentName }) => !(componentName === 'pbsBidAdapter' && configName === 'mock1'));
          const bidRequests = makeBidRequests();
          expect(new Set(bidRequests.map(br => br.uniquePbsTid)).size).to.eql(2);
        });
      });
    });

    it('should make FPD available under `ortb2`', () => {
      const global = {
        k1: 'v1',
        k2: {
          k3: 'v3',
          k4: 'v4'
        }
      };
      const bidder = {
        'appnexus': {
          ka: 'va',
          k2: {
            k3: 'override',
            k5: 'v5'
          }
        }
      };
      const requests = Object.fromEntries(
        adapterManager.makeBidRequests(adUnits, 123, 'auction-id', 123, [], { global, bidder })
          .map((r) => [r.bidderCode, r])
      );
      sinon.assert.match(requests, {
        rubicon: {
          ortb2: global
        },
        appnexus: {
          ortb2: {
            k1: 'v1',
            ka: 'va',
            k2: {
              k3: 'override',
              k4: 'v4',
              k5: 'v5',
            }
          }
        }
      });
      requests.rubicon.bids.forEach((bid) => expect(bid.ortb2).to.eql(requests.rubicon.ortb2));
      requests.appnexus.bids.forEach((bid) => expect(bid.ortb2).to.eql(requests.appnexus.ortb2));
    });

    describe('bidder-specific schain', () => {
      const schain = (asi) => ({ ver: '1.0', complete: 1, nodes: [{ asi, sid: '1', hp: 1 }] });
      function requestsWithSchains() {
        return Object.fromEntries(
          adapterManager.makeBidRequests(adUnits, 123, 'auction-id', 123, [], {
            global: { source: { ext: { schain: schain('global') } } },
            bidder: { appnexus: { source: { ext: { schain: schain('appnexus') } } } }
          }).map((r) => [r.bidderCode, r])
        );
      }

      afterEach(() => {
        config.resetConfig();
      });

      it('should append the bidder schain nodes to the global ones by default', () => {
        const requests = requestsWithSchains();
        expect(requests.appnexus.ortb2.source.ext.schain.nodes.map(n => n.asi)).to.eql(['global', 'appnexus']);
        expect(requests.rubicon.ortb2.source.ext.schain).to.eql(schain('global'));
      });

      it('should give bidders their own schain with firstPartyData.replaceGlobalSchain', () => {
        config.setConfig({ firstPartyData: { replaceGlobalSchain: true } });
        const requests = requestsWithSchains();
        expect(requests.appnexus.ortb2.source.ext.schain).to.eql(schain('appnexus'));
        expect(requests.rubicon.ortb2.source.ext.schain).to.eql(schain('global'));
        requests.appnexus.bids.forEach((bid) => expect(bid.ortb2.source.ext.schain).to.eql(schain('appnexus')));
      });
    });

    describe('transaction IDs', () => {
      beforeEach(() => {
        sinon.stub(dep, 'redact').returns({
          ortb2: (o) => o,
          bidRequest: (b) => b,
          refererInfo: (r) => r,
        });
      });
      afterEach(() => {
        dep.redact.restore();
      });

      function makeRequests(ortb2Fragments = {}) {
        return adapterManager.makeBidRequests(adUnits, 0, 'mockAuctionId', 1000, [], ortb2Fragments);
      }

      Object.entries({
        disabled() {},
        consistent() {
          config.setConfig({
            enableTIDs: true,
            consistentTIDs: true,
          });
        },
        inconsistent() {
          config.setConfig({
            enableTIDs: true
          });
        }
      }).forEach(([t, setup]) => {
        describe(`when TIDs are ${t}`, () => {
          beforeEach(setup);
          afterEach(() => {
            config.resetConfig();
          });
          it('should respect source.tid from FPD', () => {
            const reqs = makeRequests({
              global: {
                source: {
                  tid: 'tid'
                }
              },
              bidder: {
                rubicon: {
                  source: {
                    tid: 'tid2'
                  }
                }
              }
            });
            reqs.forEach(req => {
              expect(req.ortb2.source.tid).to.eql(req.bidderCode === 'rubicon' ? 'tid2' : 'tid');
              expect(req.ortb2.source.ext.tidSource).to.eql('pub');
            });
          });
          it('should respect publisher-provided ortb2Imp.ext.tid values', () => {
            adUnits[1].ortb2Imp = { ext: { tid: 'pub-tid' } };
            const tidRequests = makeRequests().flatMap(br => br.bids).filter(req => req.adUnitCode === adUnits[1].code);
            expect(tidRequests.length).to.eql(2);
            tidRequests.forEach(req => {
              expect(req.ortb2Imp.ext.tid).to.eql('pub-tid');
              expect(req.ortb2Imp.ext.tidSource).to.eql('pub');
            });
          });
        });
      });
      describe('when tids are enabled', () => {
        beforeEach(() => {
          config.setConfig({ enableTIDs: true });
        });
        afterEach(() => {
          config.resetConfig();
        });

        it('should populate source.tid', () => {
          makeRequests().forEach(req => {
            expect(req.ortb2.source.tid).to.exist;
          });
        });

        it('should generate ortb2Imp.ext.tid', () => {
          makeRequests().flatMap(br => br.bids).forEach(req => {
            expect(req.ortb2Imp.ext.tid).to.exist;
          });
        });

        describe('and inconsistent', () => {
          it('should NOT populate source.tid with auctionId', () => {
            const reqs = makeRequests();
            expect(reqs[0].ortb2.source.tid).to.not.equal('mockAuctionId');
            expect(reqs[0].ortb2.source.ext.tidSource).to.eql('pbjs');
          });
          it('should provide different source.tid to different bidders', () => {
            const reqs = makeRequests();
            expect(reqs[0].ortb2.source.tid).to.not.equal(reqs[1].ortb2.source.tid);
          });
          it('should provide different ortb2Imp.ext.tid to different bidders', () => {
            const reqs = makeRequests().flatMap(br => br.bids).filter(br => br.adUnitCode === adUnits[1].code);
            expect(reqs[0].ortb2Imp.ext.tid).to.not.eql(reqs[1].ortb2Imp.ext.tid);
            reqs.forEach(req => {
              expect(req.ortb2Imp.ext.tidSource).to.eql('pbjs');
            });
          });
        });
        describe('and consistent', () => {
          beforeEach(() => {
            config.setConfig({ consistentTIDs: true });
          });
          it('should populate source.tid with auctionId', () => {
            const reqs = makeRequests();
            expect(reqs[0].ortb2.source.tid).to.eql('mockAuctionId');
            expect(reqs[0].ortb2.source.ext.tidSource).to.eql('pbjsStable');
          });
          it('should provide the same ext.tid to all bidders', () => {
            const reqs = makeRequests().flatMap(br => br.bids).filter(req => req.adUnitCode === adUnits[1].code);
            expect(reqs[0].ortb2Imp.ext.tid).to.eql(reqs[1].ortb2Imp.ext.tid);
            reqs.forEach(req => {
              expect(req.ortb2Imp.ext.tid).to.exist;
              expect(req.ortb2Imp.ext.tidSource).to.eql('pbjsStable');
            });
          });
        });
      });
      describe('when the same bidder is routed to both client and server', () => {
        function route(next) {
          next.bail({
            [PARTITIONS.CLIENT]: ['rubicon'],
            [PARTITIONS.SERVER]: ['rubicon']
          });
        }
        before(() => {
          partitionBidders.before(route, 99);
        });
        after(() => {
          partitionBidders.getHooks({ hook: route }).remove();
        });
        beforeEach(() => {
          config.setConfig({
            s2sConfig: {
              enabled: true,
              bidders: ['rubicon']
            }
          });
        });
        it('should use the same source.tid', () => {
          const reqs = makeRequests();
          expect(reqs[0].ortb2.source.tid).to.eql(reqs[1].ortb2.source.tid);
        });
      });
    });

    it('should merge in bid-level ortb2Imp with adUnit-level ortb2Imp', () => {
      const adUnit = {
        ...adUnits[1],
        ortb2Imp: { oneone: { twoone: 'val' }, onetwo: 'val' }
      };
      adUnit.bids[0].ortb2Imp = { oneone: { twotwo: 'val' }, onethree: 'val', onetwo: 'val2' };
      const reqs = Object.fromEntries(
        adapterManager.makeBidRequests([adUnit], 123, 'auction-id', 123, [], {})
          .map((req) => [req.bidderCode, req])
      );
      sinon.assert.match(reqs[adUnit.bids[0].bidder].bids[0].ortb2Imp, {
        oneone: {
          twoone: 'val',
          twotwo: 'val',
        },
        onetwo: 'val2',
        onethree: 'val'
      });
      sinon.assert.match(reqs[adUnit.bids[1].bidder].bids[0].ortb2Imp, adUnit.ortb2Imp);
    });

    it('picks ortb2Imp from "module" when only one s2sConfig is set', () => {
      config.setConfig({
        s2sConfig: [
          {
            enabled: true,
            adapter: 'mockS2S1',
          }
        ]
      });
      const adUnit = {
        code: 'mockau',
        ortb2Imp: {
          p1: 'adUnit'
        },
        bids: [
          {
            module: 'pbsBidAdapter',
            ortb2Imp: {
              p2: 'module'
            }
          }
        ]
      };
      const req = adapterManager.makeBidRequests([adUnit], 123, 'auction-id', 123, [], {})[0];
      [req.adUnitsS2SCopy[0].ortb2Imp, req.bids[0].ortb2Imp].forEach(imp => {
        sinon.assert.match(imp, {
          p1: 'adUnit',
          p2: 'module'
        });
      });
    });

    describe('with named s2s configs', () => {
      beforeEach(() => {
        config.setConfig({
          s2sConfig: [
            {
              enabled: true,
              adapter: 'mockS2S1',
              configName: 'one',
              bidders: ['A']
            },
            {
              enabled: true,
              adapter: 'mockS2S2',
              configName: 'two',
              bidders: ['B']
            }
          ]
        });
      });

      it('generates requests for "module" bids', () => {
        const adUnit = {
          code: 'mockau',
          ortb2Imp: {
            p1: 'adUnit'
          },
          bids: [
            {
              module: 'pbsBidAdapter',
              params: { configName: 'one' },
              ortb2Imp: {
                p2: 'one'
              }
            },
            {
              module: 'pbsBidAdapter',
              params: { configName: 'two' },
              ortb2Imp: {
                p2: 'two'
              }
            }
          ]
        };
        const reqs = adapterManager.makeBidRequests([adUnit], 123, 'auction-id', 123, [], {});
        [reqs[0].adUnitsS2SCopy[0].ortb2Imp, reqs[0].bids[0].ortb2Imp].forEach(imp => {
          sinon.assert.match(imp, {
            p1: 'adUnit',
            p2: 'one'
          });
        });
        [reqs[1].adUnitsS2SCopy[0].ortb2Imp, reqs[1].bids[0].ortb2Imp].forEach(imp => {
          sinon.assert.match(imp, {
            p1: 'adUnit',
            p2: 'two'
          });
        });
      });

      it('applies module-level ortb2Imp to "normal" s2s requests', () => {
        const adUnit = {
          code: 'mockau',
          ortb2Imp: {
            p1: 'adUnit'
          },
          bids: [
            {
              module: 'pbsBidAdapter',
              params: { configName: 'one' },
              ortb2Imp: {
                p2: 'one'
              }
            },
            {
              bidder: 'A',
              ortb2Imp: {
                p3: 'bidderA'
              }
            }
          ]
        };
        const reqs = adapterManager.makeBidRequests([adUnit], 123, 'auction-id', 123, [], {});
        expect(reqs.length).to.equal(1);
        sinon.assert.match(reqs[0].adUnitsS2SCopy[0].ortb2Imp, {
          p1: 'adUnit',
          p2: 'one'
        });
        sinon.assert.match(reqs[0].bids[0].ortb2Imp, {
          p1: 'adUnit',
          p2: 'one',
          p3: 'bidderA'
        });
      });
    });

    describe('transmitPageDetail / pageDetail', () => {
      const VIDEO = { video: { context: 'instream', playerSize: [640, 480] } };
      const BANNER = { banner: { sizes: [[300, 250]] } };
      const PAGE = 'https://example.com/news/story?id=1';
      const FULL_SITE = {
        page: PAGE,
        ref: 'https://referrer.example/search?q=story',
        search: 'video=global',
        domain: 'example.com',
        publisher: { id: 'pub' },
        keywords: 'news,story',
        kwarray: ['news', 'story'],
        content: {
          url: 'https://example.com/videos/1',
          title: 'Story title',
          keywords: 'story',
          id: 'video-1',
          description: 'Story video',
          data: [{ name: 'player.example', cids: ['video-1'] }],
          kwarray: ['story'],
          language: 'en'
        }
      };
      const REDUCED_SITE = {
        page: 'https://example.com/',
        domain: 'example.com',
        publisher: { id: 'pub' },
        content: { language: 'en' }
      };

      function adUnit(code, mediaTypes, bidders) {
        return { code, transactionId: code, mediaTypes, bids: bidders.map(bidder => ({ bidder, params: {} })) };
      }

      function fragments() {
        return {
          global: { site: utils.deepClone(FULL_SITE) },
          bidder: { rubicon: { site: { search: 'video=bidder', content: { title: 'Bidder title' } } } }
        };
      }

      function requests(adUnits, ortb2Fragments = fragments()) {
        return Object.fromEntries(
          adapterManager.makeBidRequests(adUnits, 123, 'auction-id', 123, [], ortb2Fragments)
            .map(req => [`${req.bidderCode}:${req.src}`, req])
        );
      }

      function expectReduced(req) {
        expect(req.ortb2.site).to.eql(REDUCED_SITE);
        expect(Object.isFrozen(req.ortb2)).to.be.true;
        req.bids.forEach(bid => expect(bid.ortb2).to.equal(req.ortb2));
        const home = getHomePage(getUnredactedRefererInfo().page);
        expect(req.refererInfo).to.include({ page: home, ref: null });
        ['topmostLocation', 'location', 'canonicalUrl', 'frameLocation'].forEach(field => {
          expect([null, home]).to.include(req.refererInfo[field]);
        });
        expect(req.refererInfo.frameLocation).to.equal(getHomePage(getUnredactedRefererInfo().frameLocation));
        req.refererInfo.stack.concat(req.refererInfo.legacy.stack).forEach(url => {
          expect([null, home]).to.include(url);
        });
        expect([null, home]).to.include(req.refererInfo.legacy.referer);
      }

      function expectFull(req) {
        expect(req.ortb2.site.page).to.equal(PAGE);
        expect(req.ortb2.site.ref).to.equal(FULL_SITE.ref);
        expect(req.ortb2.site.search).to.equal(req.bidderCode === 'rubicon' ? 'video=bidder' : FULL_SITE.search);
        expect(req.ortb2.site.content.url).to.equal(FULL_SITE.content.url);
        expect(req.refererInfo).to.eql(getUnredactedRefererInfo());
      }

      let refererInfo;
      beforeEach(() => {
        refererInfo = utils.deepClone(getUnredactedRefererInfo());
      });

      afterEach(() => {
        expect(getUnredactedRefererInfo()).to.eql(refererInfo);
        config.setConfig({ s2sConfig: { enabled: false } });
        config.resetConfig();
      });

      it('leaves requests untouched when not configured', () => {
        const reqs = requests([adUnit('video', VIDEO, ['appnexus', 'rubicon'])]);
        expectFull(reqs['appnexus:client']);
        expectFull(reqs['rubicon:client']);
        expect(reqs['rubicon:client'].ortb2.site.content.title).to.equal('Bidder title');
      });

      it('leaves requests untouched when pageDetail.reduce is not true', () => {
        config.setConfig({ pageDetail: { reduce: false } });
        expectFull(requests([adUnit('video', VIDEO, ['appnexus'])])['appnexus:client']);
      });

      describe('with pageDetail.reduce', () => {
        beforeEach(() => {
          config.setConfig({ pageDetail: { reduce: true } });
        });

        it('reduces every request, whatever the media types of its ad units', () => {
          const reqs = requests([
            adUnit('video', VIDEO, ['appnexus']),
            adUnit('banner', BANNER, ['appnexus', 'rubicon']),
            adUnit('multi', { ...VIDEO, ...BANNER }, ['rubicon'])
          ]);
          expectReduced(reqs['appnexus:client']);
          expectReduced(reqs['rubicon:client']);
        });

        it('removes content fields from bidder-specific FPD', () => {
          expectReduced(requests([adUnit('banner', BANNER, ['rubicon'])])['rubicon:client']);
        });

        it('does not modify the auction FPD', () => {
          const ortb2Fragments = fragments();
          requests([adUnit('banner', BANNER, ['appnexus', 'rubicon'])], ortb2Fragments);
          expect(ortb2Fragments).to.eql(fragments());
        });

        it('reduces Prebid Server requests', () => {
          config.setConfig({
            s2sConfig: {
              enabled: true,
              adapter: 'mockS2S',
              bidders: ['appnexus', 'rubicon']
            }
          });
          const reqs = requests([adUnit('banner', BANNER, ['appnexus', 'rubicon'])]);
          expectReduced(reqs['appnexus:s2s']);
          expectReduced(reqs['rubicon:s2s']);
        });

        it('can be overridden for a bidder by a higher-priority activity rule', () => {
          const unreg = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ componentName }) => {
            if (componentName === 'rubicon') return { allow: true };
          }, 1);
          try {
            const reqs = requests([adUnit('banner', BANNER, ['appnexus', 'rubicon'])]);
            expectReduced(reqs['appnexus:client']);
            expectFull(reqs['rubicon:client']);
          } finally {
            unreg();
          }
        });
      });

      describe('with allowActivities', () => {
        afterEach(() => {
          config.setConfig({ allowActivities: {} });
        });

        it('denies transmitPageDetail to the bidders it lists', () => {
          config.setConfig({
            allowActivities: {
              transmitPageDetail: { rules: [{ condition: ({ componentName }) => componentName === 'appnexus', allow: false }] }
            }
          });
          const reqs = requests([adUnit('banner', BANNER, ['appnexus', 'rubicon'])]);
          expectReduced(reqs['appnexus:client']);
          expectFull(reqs['rubicon:client']);
        });

        it('can allow it for a bidder when pageDetail.reduce is set', () => {
          config.setConfig({
            pageDetail: { reduce: true },
            allowActivities: {
              transmitPageDetail: { rules: [{ condition: ({ componentName }) => componentName === 'rubicon', allow: true }] }
            }
          });
          const reqs = requests([adUnit('banner', BANNER, ['appnexus', 'rubicon'])]);
          expectReduced(reqs['appnexus:client']);
          expectFull(reqs['rubicon:client']);
        });
      });

      it('reduces requests for the bidders an activity rule denies transmitPageDetail to', () => {
        const unreg = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ componentName }) => {
          if (componentName === 'appnexus') return { allow: false };
        });
        try {
          const reqs = requests([adUnit('video', VIDEO, ['appnexus', 'rubicon'])]);
          expectReduced(reqs['appnexus:client']);
          expectFull(reqs['rubicon:client']);
        } finally {
          unreg();
        }
      });
    });

    describe('when calling the s2s adapter', () => {
      beforeEach(() => {
        config.setConfig({
          s2sConfig: {
            enabled: true,
            adapter: 'mockS2S',
            bidders: ['appnexus']
          }
        });
        adapterManager.bidderRegistry.mockS2S = {
          callBids: sinon.stub()
        };
      });
      afterEach(() => {
        config.resetConfig();
        delete adapterManager.bidderRegistry.mockS2S;
      });

      it('should pass FPD', () => {
        const ortb2Fragments = {};
        const req = {
          bidderCode: 'appnexus',
          src: S2S.SRC,
          adUnitsS2SCopy: adUnits,
          bids: [{
            bidder: 'appnexus',
            src: S2S.SRC
          }]
        };
        adapterManager.callBids(adUnits, [req], sinon.stub(), sinon.stub(), { request: sinon.stub(), done: sinon.stub() }, 1000, sinon.stub(), ortb2Fragments);
        sinon.assert.calledWith(adapterManager.bidderRegistry.mockS2S.callBids, sinon.match({
          ortb2Fragments: sinon.match.same(ortb2Fragments)
        }));
      });
    });

    describe('setBidderSequence', function () {
      beforeEach(function () {
        sinon.spy(utils, 'shuffle');
      });

      afterEach(function () {
        config.resetConfig();
        utils.shuffle.restore();
      });

      it('setting to `random` uses shuffled order of adUnits', function () {
        config.setConfig({ bidderSequence: 'random' });

        makeBidRequests();

        sinon.assert.calledOnce(utils.shuffle);
      });
    });

    describe('sizeMapping', function () {
      let sandbox;
      beforeEach(function () {
        sandbox = sinon.createSandbox();
        // always have matchMedia return true for us
        sandbox.stub(utils.getWindowTop(), 'matchMedia').callsFake(() => ({ matches: true }));
      });

      afterEach(function () {
        sandbox.restore();
        config.resetConfig();
        setSizeConfig([]);
      });

      it('should not filter banner bids w/ no labels', function () {
        const bidRequests = adapterManager.makeBidRequests(
          adUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          []
        );

        expect(bidRequests.length).to.equal(2);
        const rubiconBidRequests = bidRequests.find(bidRequest => bidRequest.bidderCode === 'rubicon');
        expect(rubiconBidRequests.bids.length).to.equal(1);
        expect(rubiconBidRequests.bids[0].mediaTypes).to.deep.equal(adUnits.find(adUnit => adUnit.code === rubiconBidRequests.bids[0].adUnitCode).mediaTypes);

        const appnexusBidRequests = bidRequests.find(bidRequest => bidRequest.bidderCode === 'appnexus');
        expect(appnexusBidRequests.bids.length).to.equal(2);
        expect(appnexusBidRequests.bids[0].mediaTypes).to.deep.equal(adUnits.find(adUnit => adUnit.code === appnexusBidRequests.bids[0].adUnitCode).mediaTypes);
        expect(appnexusBidRequests.bids[1].mediaTypes).to.deep.equal(adUnits.find(adUnit => adUnit.code === appnexusBidRequests.bids[1].adUnitCode).mediaTypes);
      });

      it('should not filter native bids', function () {
        setSizeConfig([{
          'mediaQuery': '(min-width: 768px) and (max-width: 1199px)',
          'sizesSupported': [
            [728, 90],
            [300, 250]
          ],
          'labels': ['tablet', 'phone']
        }]);

        const nativeAdUnits = [{
          code: 'test_native',
          sizes: [[1, 1]],
          mediaTypes: {
            native: {
              title: { required: true },
              body: { required: false },
              image: { required: true },
              icon: { required: false },
              sponsoredBy: { required: true },
              clickUrl: { required: true },
            },
          },
          bids: [
            {
              bidder: 'appnexus',
              params: { placementId: 13232354 }
            },
          ]
        }];
        const bidRequests = adapterManager.makeBidRequests(
          nativeAdUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          []
        );
        expect(bidRequests[0].bids[0].sizes).to.deep.equal([]);
      });

      it('should filter sizes using size config', function () {
        const validSizes = [
          [728, 90],
          [300, 250]
        ];

        const validSizeMap = validSizes.map(size => size.toString()).reduce((map, size) => {
          map[size] = true;
          return map;
        }, {});

        setSizeConfig([{
          'mediaQuery': '(min-width: 768px) and (max-width: 1199px)',
          'sizesSupported': validSizes,
          'labels': ['tablet', 'phone']
        }]);

        let bidRequests = adapterManager.makeBidRequests(
          adUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          []
        );

        // only valid sizes as specified in size config should show up in bidRequests
        bidRequests.forEach(bidRequest => {
          bidRequest.bids.forEach(bid => {
            bid.sizes.forEach(size => {
              expect(validSizeMap[size]).to.equal(true);
            });
          });
        });

        setSizeConfig([{
          'mediaQuery': '(min-width: 768px) and (max-width: 1199px)',
          'sizesSupported': [],
          'labels': ['tablet', 'phone']
        }]);

        bidRequests = adapterManager.makeBidRequests(
          adUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          []
        );

        // if no valid sizes, all bidders should be filtered out
        expect(bidRequests.length).to.equal(0);
      });

      it('should filter adUnits/bidders based on applied labels', function () {
        adUnits[0].labelAll = ['visitor-uk', 'mobile'];
        adUnits[1].labelAny = ['visitor-uk', 'desktop'];
        adUnits[1].bids[0].labelAny = ['mobile'];
        adUnits[1].bids[1].labelAll = ['desktop'];

        const bidRequests = adapterManager.makeBidRequests(
          adUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          ['visitor-uk', 'desktop']
        );

        // only one adUnit and one bid from that adUnit should make it through the applied labels above
        expect(bidRequests.length).to.equal(1);
        expect(bidRequests[0].bidderCode).to.equal('rubicon');
        expect(bidRequests[0].bids.length).to.equal(1);
        expect(bidRequests[0].bids[0].adUnitCode).to.equal(adUnits[1].code);
      });

      it('should filter adUnits/bidders based on applied labels for s2s requests', function () {
        adUnits[0].labelAll = ['visitor-uk', 'mobile'];
        adUnits[1].labelAny = ['visitor-uk', 'desktop'];
        adUnits[1].bids[0].labelAny = ['mobile'];
        adUnits[1].bids[1].labelAll = ['desktop'];

        const TESTING_CONFIG = utils.deepClone(CONFIG);
        TESTING_CONFIG.bidders = ['appnexus', 'rubicon'];
        config.setConfig({ s2sConfig: TESTING_CONFIG });

        const bidRequests = adapterManager.makeBidRequests(
          adUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          ['visitor-uk', 'desktop']
        );

        expect(bidRequests.length).to.equal(1);
        expect(bidRequests[0].adUnitsS2SCopy.length).to.equal(1);
        expect(bidRequests[0].adUnitsS2SCopy[0].bids.length).to.equal(1);
        expect(bidRequests[0].adUnitsS2SCopy[0].bids[0].bidder).to.equal('rubicon');
        expect(bidRequests[0].adUnitsS2SCopy[0].labelAny).to.deep.equal(['visitor-uk', 'desktop']);
      });
    });

    describe('gdpr consent module', function () {
      it('inserts gdprConsent object to bidRequest only when module was enabled', function () {
        gdprDataHandler.enable();
        gdprDataHandler.setConsentData({
          consentString: 'abc123def456',
          consentRequired: true
        });

        let bidRequests = adapterManager.makeBidRequests(
          adUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          []
        );
        expect(bidRequests[0].gdprConsent.consentString).to.equal('abc123def456');
        expect(bidRequests[0].gdprConsent.consentRequired).to.be.true;

        gdprDataHandler.setConsentData(null);

        bidRequests = adapterManager.makeBidRequests(
          adUnits,
          Date.now(),
          utils.getUniqueIdentifierStr(),
          function callback() {},
          []
        );
        expect(bidRequests[0].gdprConsent).to.be.undefined;
      });
    });
    describe('coppa consent module', function () {
      afterEach(() => {
        config.resetConfig();
      });
      it('test coppa configuration with value false', function () {
        config.setConfig({ coppa: 0 });
        const coppa = coppaDataHandler.getCoppa();
        expect(coppa).to.be.false;
      });
      it('test coppa configuration with value true', function () {
        config.setConfig({ coppa: 1 });
        const coppa = coppaDataHandler.getCoppa();
        expect(coppa).to.be.true;
      });
      it('test coppa configuration', function () {
        const coppa = coppaDataHandler.getCoppa();
        expect(coppa).to.be.false;
      });
    });
    describe('s2sTesting - testServerOnly', () => {
      beforeEach(() => {
        config.setConfig({ s2sConfig: getServerTestingConfig(CONFIG) });
        s2sTestingMod.bidSource = {};
      });

      afterEach(() => {
        config.resetConfig();
      });

      const makeBidRequests = ads => {
        const bidRequests = adapterManager.makeBidRequests(
          ads, 1111, 2222, 1000
        );

        bidRequests.sort((a, b) => {
          if (a.bidderCode < b.bidderCode) return -1;
          if (a.bidderCode > b.bidderCode) return 1;
          return 0;
        });

        return bidRequests;
      };

      const removeAdUnitsBidSource = adUnits => adUnits.map(adUnit => {
        const newAdUnit = { ...adUnit };
        newAdUnit.bids = newAdUnit.bids.map(bid => {
          if (bid.bidSource) delete bid.bidSource;
          return bid;
        });
        return newAdUnit;
      });

      it('suppresses all client bids if there are server bids resulting from bidSource at the adUnit Level', () => {
        const bidRequests = makeBidRequests(getServerTestingsAds());

        expect(bidRequests).lengthOf(2);

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[0].bids[0].bidder).equals('openx');
        expect(bidRequests[0].bids[0].finalSource).equals('server');

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[1].bids[0].bidder).equals('rubicon');
        expect(bidRequests[1].bids[0].finalSource).equals('server');
      });

      // todo: update description
      it('suppresses all, and only, client bids if there are bids resulting from bidSource at the adUnit Level', () => {
        const ads = getServerTestingsAds();

        // change this adUnit to be server based
        ads[1].bids[1].bidSource.client = 0;
        ads[1].bids[1].bidSource.server = 100;

        const bidRequests = makeBidRequests(ads);

        expect(bidRequests).lengthOf(3);

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[0].bids[0].bidder).equals('appnexus');
        expect(bidRequests[0].bids[0].finalSource).equals('server');

        expect(bidRequests[1].bids).lengthOf(1);
        expect(bidRequests[1].bids[0].bidder).equals('openx');
        expect(bidRequests[1].bids[0].finalSource).equals('server');

        expect(bidRequests[2].bids).lengthOf(1);
        expect(bidRequests[2].bids[0].bidder).equals('rubicon');
        expect(bidRequests[2].bids[0].finalSource).equals('server');
      });

      // we have a server call now
      it('does not suppress client bids if no "test case" bids result in a server bid', () => {
        const ads = getServerTestingsAds();

        // change this adUnit to be client based
        ads[0].bids[0].bidSource.client = 100;
        ads[0].bids[0].bidSource.server = 0;

        const bidRequests = makeBidRequests(ads);

        expect(bidRequests).lengthOf(4);

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[0].bids[0].bidder).equals('adequant');
        expect(bidRequests[0].bids[0].finalSource).equals('client');

        expect(bidRequests[1].bids).lengthOf(2);
        expect(bidRequests[1].bids[0].bidder).equals('appnexus');
        expect(bidRequests[1].bids[0].finalSource).equals('client');
        expect(bidRequests[1].bids[1].bidder).equals('appnexus');
        expect(bidRequests[1].bids[1].finalSource).equals('client');

        expect(bidRequests[2].bids).lengthOf(1);
        expect(bidRequests[2].bids[0].bidder).equals('openx');
        expect(bidRequests[2].bids[0].finalSource).equals('server');

        expect(bidRequests[3].bids).lengthOf(2);
        expect(bidRequests[3].bids[0].bidder).equals('rubicon');
        expect(bidRequests[3].bids[0].finalSource).equals('client');
        expect(bidRequests[3].bids[1].bidder).equals('rubicon');
        expect(bidRequests[3].bids[1].finalSource).equals('client');
      });

      it(
        'should suppress client side bids if no ad unit bidSources are set, ' +
        'but bidderControl resolves to server',
        () => {
          const ads = removeAdUnitsBidSource(getServerTestingsAds());

          const bidRequests = makeBidRequests(ads);

          expect(bidRequests).lengthOf(2);

          expect(bidRequests[0].bids).lengthOf(1);
          expect(bidRequests[0].bids[0].bidder).equals('openx');
          expect(bidRequests[0].bids[0].finalSource).equals('server');

          expect(bidRequests[1].bids).lengthOf(2);
          expect(bidRequests[1].bids[0].bidder).equals('rubicon');
          expect(bidRequests[1].bids[0].finalSource).equals('server');
        }
      );
    });

    describe('Multiple s2sTesting - testServerOnly', () => {
      beforeEach(() => {
        config.setConfig({ s2sConfig: [getServerTestingConfig(CONFIG), CONFIG2] });
      });

      afterEach(() => {
        config.resetConfig();
        s2sTestingMod.bidSource = {};
      });

      const makeBidRequests = ads => {
        const bidRequests = adapterManager.makeBidRequests(
          ads, 1111, 2222, 1000
        );

        bidRequests.sort((a, b) => {
          if (a.bidderCode < b.bidderCode) return -1;
          if (a.bidderCode > b.bidderCode) return 1;
          return 0;
        });

        return bidRequests;
      };

      const removeAdUnitsBidSource = adUnits => adUnits.map(adUnit => {
        const newAdUnit = { ...adUnit };
        newAdUnit.bids = newAdUnit.bids.map(bid => {
          if (bid.bidSource) delete bid.bidSource;
          return bid;
        });
        return newAdUnit;
      });

      it('suppresses all client bids if there are server bids resulting from bidSource at the adUnit Level', () => {
        const ads = getServerTestingsAds();
        ads.push({
          code: 'test_div_5',
          sizes: [[300, 250]],
          bids: [{ bidder: 'pubmatic' }]
        });
        const bidRequests = makeBidRequests(ads);

        expect(bidRequests).lengthOf(3);

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[0].bids[0].bidder).equals('openx');
        expect(bidRequests[0].bids[0].finalSource).equals('server');

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[1].bids[0].bidder).equals('pubmatic');
        expect(bidRequests[1].bids[0].finalSource).equals('server');

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[2].bids[0].bidder).equals('rubicon');
        expect(bidRequests[2].bids[0].finalSource).equals('server');
      });

      it('should not surpress client side bids if testServerOnly is true in one config, ' +
      'bidderControl resolves to server in another config ' +
      'and there are no bid with bidSource at the adUnit Level', () => {
        const testConfig1 = utils.deepClone(getServerTestingConfig(CONFIG));
        const testConfig2 = utils.deepClone(CONFIG2);
        testConfig1.testServerOnly = false;
        testConfig2.testServerOnly = true;
        testConfig2.testing = true;
        testConfig2.bidderControl = {
          'pubmatic': {
            bidSource: { server: 0, client: 100 },
            includeSourceKvp: true,
          },
        };
        config.setConfig({ s2sConfig: [testConfig1, testConfig2] });

        const ads = [
          {
            code: 'test_div_1',
            sizes: [[300, 250]],
            bids: [{ bidder: 'adequant' }]
          },
          {
            code: 'test_div_2',
            sizes: [[300, 250]],
            bids: [{ bidder: 'openx' }]
          },
          {
            code: 'test_div_3',
            sizes: [[300, 250]],
            bids: [{ bidder: 'pubmatic' }]
          },
        ];
        const bidRequests = makeBidRequests(ads);

        expect(bidRequests).lengthOf(3);

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[0].bids[0].bidder).equals('adequant');
        expect(bidRequests[0].bids[0].finalSource).equals('client');

        expect(bidRequests[1].bids).lengthOf(1);
        expect(bidRequests[1].bids[0].bidder).equals('openx');
        expect(bidRequests[1].bids[0].finalSource).equals('server');

        expect(bidRequests[2].bids).lengthOf(1);
        expect(bidRequests[2].bids[0].bidder).equals('pubmatic');
        expect(bidRequests[2].bids[0].finalSource).equals('client');
      });

      // todo: update description
      it('suppresses all, and only, client bids if there are bids resulting from bidSource at the adUnit Level', () => {
        const ads = getServerTestingsAds();

        // change this adUnit to be server based
        ads[1].bids[1].bidSource.client = 0;
        ads[1].bids[1].bidSource.server = 100;

        const bidRequests = makeBidRequests(ads);

        expect(bidRequests).lengthOf(3);

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[0].bids[0].bidder).equals('appnexus');
        expect(bidRequests[0].bids[0].finalSource).equals('server');

        expect(bidRequests[1].bids).lengthOf(1);
        expect(bidRequests[1].bids[0].bidder).equals('openx');
        expect(bidRequests[1].bids[0].finalSource).equals('server');

        expect(bidRequests[2].bids).lengthOf(1);
        expect(bidRequests[2].bids[0].bidder).equals('rubicon');
        expect(bidRequests[2].bids[0].finalSource).equals('server');
      });

      // we have a server call now
      it('does not suppress client bids if no "test case" bids result in a server bid', () => {
        const ads = getServerTestingsAds();

        // change this adUnit to be client based
        ads[0].bids[0].bidSource.client = 100;
        ads[0].bids[0].bidSource.server = 0;

        const bidRequests = makeBidRequests(ads);

        expect(bidRequests).lengthOf(4);

        expect(bidRequests[0].bids).lengthOf(1);
        expect(bidRequests[0].bids[0].bidder).equals('adequant');
        expect(bidRequests[0].bids[0].finalSource).equals('client');

        expect(bidRequests[1].bids).lengthOf(2);
        expect(bidRequests[1].bids[0].bidder).equals('appnexus');
        expect(bidRequests[1].bids[0].finalSource).equals('client');
        expect(bidRequests[1].bids[1].bidder).equals('appnexus');
        expect(bidRequests[1].bids[1].finalSource).equals('client');

        expect(bidRequests[2].bids).lengthOf(1);
        expect(bidRequests[2].bids[0].bidder).equals('openx');
        expect(bidRequests[2].bids[0].finalSource).equals('server');

        expect(bidRequests[3].bids).lengthOf(2);
        expect(bidRequests[3].bids[0].bidder).equals('rubicon');
        expect(bidRequests[3].bids[0].finalSource).equals('client');
        expect(bidRequests[3].bids[1].bidder).equals('rubicon');
        expect(bidRequests[3].bids[1].finalSource).equals('client');
      });

      it(
        'should surpress client side bids if no ad unit bidSources are set, ' +
        'but bidderControl resolves to server',
        () => {
          const ads = removeAdUnitsBidSource(getServerTestingsAds());

          const bidRequests = makeBidRequests(ads);

          expect(bidRequests).lengthOf(2);

          expect(bidRequests[0].bids).lengthOf(1);
          expect(bidRequests[0].bids[0].bidder).equals('openx');
          expect(bidRequests[0].bids[0].finalSource).equals('server');

          expect(bidRequests[1].bids).lengthOf(2);
          expect(bidRequests[1].bids[0].bidder).equals('rubicon');
          expect(bidRequests[1].bids[0].finalSource).equals('server');
        }
      );
    });
  });

  describe('getS2SBidderSet', () => {
    it('should always return the "null" bidder', () => {
      expect([...getS2SBidderSet({ bidders: [] })]).to.eql([null]);
    });

    it('should not consider disabled s2s adapters', () => {
      const actual = getS2SBidderSet([{ enabled: false, bidders: ['A', 'B'] }, { enabled: true, bidders: ['C'] }]);
      expect([...actual]).to.include.members(['C']);
      expect([...actual]).not.to.include.members(['A', 'B']);
    });

    it('should accept both single config objects and an array of them', () => {
      const conf = { enabled: true, bidders: ['A', 'B'] };
      expect(getS2SBidderSet(conf)).to.eql(getS2SBidderSet([conf]));
    });
  });

  describe('getS2SBidderOwners', () => {
    beforeEach(() => {
      adapterManager.bidderRegistry.ownerTestAdapter = { isConfigValid: (s2sConfig) => s2sConfig.valid !== false };
      adapterManager.bidderRegistry.ownerTestAdapterNoCheck = {};
    });
    afterEach(() => {
      delete adapterManager.bidderRegistry.ownerTestAdapter;
      delete adapterManager.bidderRegistry.ownerTestAdapterNoCheck;
    });

    function cfg(name, bidders, props = {}) {
      return { name, enabled: true, adapter: 'ownerTestAdapter', bidders, ...props };
    }

    it('gives each bidder to the first enabled config that lists it', () => {
      const configs = [cfg('one', ['A']), cfg('two', ['A', 'B']), cfg('three', ['B', 'C'])];
      const owners = getS2SBidderOwners(configs);
      expect(owners.get('A')).to.equal(configs[0]);
      expect(owners.get('B')).to.equal(configs[1]);
      expect(owners.get('C')).to.equal(configs[2]);
      expect(owners.has(null)).to.be.false;
    });

    it('skips disabled configs', () => {
      const configs = [cfg('one', ['A'], { enabled: false }), cfg('two', ['A'])];
      expect(getS2SBidderOwners(configs).get('A')).to.equal(configs[1]);
    });

    it('skips configs whose adapter is missing or rejects them', () => {
      const configs = [cfg('one', ['A'], { adapter: 'notRegistered' }), cfg('two', ['A'], { valid: false }), cfg('three', ['A'])];
      expect(getS2SBidderOwners(configs).get('A')).to.equal(configs[2]);
    });

    it('treats adapters without isConfigValid as accepting every config', () => {
      const configs = [cfg('one', ['A'], { adapter: 'ownerTestAdapterNoCheck' }), cfg('two', ['A'])];
      expect(getS2SBidderOwners(configs).get('A')).to.equal(configs[0]);
    });

    it('falls back to the first enabled config when none is usable', () => {
      const configs = [cfg('one', ['A'], { valid: false }), cfg('two', ['A'], { adapter: 'notRegistered' })];
      expect(getS2SBidderOwners(configs).get('A')).to.equal(configs[0]);
    });

    it('accepts a single config', () => {
      const conf = cfg('one', ['A']);
      expect(getS2SBidderOwners(conf).get('A')).to.equal(conf);
    });
  });

  describe('separation of client and server bidders', () => {
    let s2sBidders, getS2SBidders;
    beforeEach(() => {
      s2sBidders = null;
      getS2SBidders = sinon.stub();
      getS2SBidders.callsFake(() => s2sBidders);
    });

    describe('partitionBidders', () => {
      let adUnits;

      beforeEach(() => {
        adUnits = [{
          bids: [{
            bidder: 'A'
          }, {
            bidder: 'B'
          }]
        }, {
          bids: [{
            bidder: 'A',
          }, {
            bidder: 'C'
          }]
        }];
      });

      function partition(adUnits, s2sConfigs) {
        return _partitionBidders(adUnits, s2sConfigs, { getS2SBidders });
      }

      Object.entries({
        'all client': {
          s2s: [],
          expected: {
            [PARTITIONS.CLIENT]: ['A', 'B', 'C'],
            [PARTITIONS.SERVER]: []
          }
        },
        'all server': {
          s2s: ['A', 'B', 'C'],
          expected: {
            [PARTITIONS.CLIENT]: [],
            [PARTITIONS.SERVER]: ['A', 'B', 'C']
          }
        },
        'mixed': {
          s2s: ['B', 'C'],
          expected: {
            [PARTITIONS.CLIENT]: ['A'],
            [PARTITIONS.SERVER]: ['B', 'C']
          }
        }
      }).forEach(([test, { s2s, expected }]) => {
        it(`should partition ${test} requests`, () => {
          s2sBidders = new Set(s2s);
          const s2sConfig = {};
          expect(partition(adUnits, s2sConfig)).to.eql(expected);
          sinon.assert.calledWith(getS2SBidders, sinon.match.same(s2sConfig));
        });
      });
    });

    describe('filterBidsForAdUnit', () => {
      before(() => {
        filterBidsForAdUnit.removeAll();
      });
      function filterBids(bids, s2sConfig) {
        return filterBidsForAdUnit(bids, s2sConfig, { getS2SBidders });
      }
      it('should not filter any bids when s2sConfig == null', () => {
        const bids = ['untouched', 'data'];
        expect(filterBids(bids)).to.eql(bids);
      });

      it('should remove bids that have bidder not present in s2sConfig', () => {
        s2sBidders = new Set(['A', 'B']);
        const s2sConfig = {};
        expect(filterBids(['A', 'C', 'D'].map((code) => ({ bidder: code })), s2sConfig)).to.eql([{ bidder: 'A' }]);
        sinon.assert.calledWith(getS2SBidders, sinon.match.same(s2sConfig));
      });

      describe('when bids specify s2sConfigName', () => {
        let bids;
        beforeEach(() => {
          getS2SBidders.returns(new Set(['A', 'B', 'C']));
          bids = [
            {
              bidder: 'A',
              s2sConfigName: 'server1'
            },
            {
              bidder: 'B',
              s2sConfigName: ['server1', 'server2']
            },
            {
              bidder: 'C'
            }
          ];
        });
        Object.entries({
          server1: ['A', 'B', 'C'],
          server2: ['B', 'C'],
          server3: ['C']
        }).forEach(([configName, expectedBidders]) => {
          it(`should remove bidders that specify a different s2sConfig name (${configName} => ${expectedBidders.join(',')})`, () => {
            expect(filterBids(bids, { name: configName }).map(bid => bid.bidder)).to.eql(expectedBidders);
          });
        });
      });

      describe('when several configs list the same bidder', () => {
        let configs;
        beforeEach(() => {
          s2sBidders = new Set(['A', 'B']);
          configs = [{ name: 'one', enabled: true, adapter: 'notRegistered' }, { name: 'two', enabled: true, adapter: 'notRegistered' }];
          config.setConfig({ s2sConfig: configs });
        });

        it('sends a bid without s2sConfigName only to the owning config', () => {
          const bids = [{ bidder: 'A' }, { bidder: 'B' }, { bidder: 'A', s2sConfigName: 'two' }];
          expect(filterBids(bids, configs[0]).map(bid => bid.bidder)).to.eql(['A', 'B']);
          expect(filterBids(bids, configs[1]).map(bid => bid.bidder)).to.eql(['A']);
        });

        it('computes the owners once rather than for every ad unit and bid', () => {
          const bids = [{ bidder: 'A' }, { bidder: 'B' }];
          for (let i = 0; i < 5; i++) {
            configs.forEach(s2sConfig => filterBids(bids, s2sConfig));
          }
          // one call per filterBids for its own config, plus one per config to compute the owners
          expect(getS2SBidders.callCount).to.equal(10 + configs.length);
        });

        it('recomputes the owners when s2sConfig changes', () => {
          filterBids([{ bidder: 'A' }], configs[0]);
          const reordered = [configs[1], configs[0]];
          config.setConfig({ s2sConfig: reordered });
          expect(filterBids([{ bidder: 'A' }], configs[0])).to.eql([]);
          expect(filterBids([{ bidder: 'A' }], configs[1])).to.eql([{ bidder: 'A' }]);
        });
      });
    });
  });

  describe('callDataDeletionRequest', () => {
    function delMethodForBidder(bidderCode) {
      const del = sinon.stub();
      adapterManager.registerBidAdapter({
        callBids: sinon.stub(),
        getSpec() {
          return {
            onDataDeletionRequest: del
          };
        }
      }, bidderCode);
      return del;
    }

    function delMethodForAnalytics(provider) {
      const del = sinon.stub();
      adapterManager.registerAnalyticsAdapter({
        code: provider,
        adapter: {
          enableAnalytics: sinon.stub(),
          onDataDeletionRequest: del,
        },
      });
      return del;
    }

    Object.entries({
      'bid adapters': delMethodForBidder,
      'analytics adapters': delMethodForAnalytics
    }).forEach(([t, getDelMethod]) => {
      describe(t, () => {
        it('invokes onDataDeletionRequest', () => {
          const del = getDelMethod('mockAdapter');
          adapterManager.callDataDeletionRequest();
          sinon.assert.calledOnce(del);
        });

        it('does not choke if onDeletionRequest throws', () => {
          const del1 = getDelMethod('mockAdapter1');
          const del2 = getDelMethod('mockAdapter2');
          del1.throws(new Error());
          adapterManager.callDataDeletionRequest();
          sinon.assert.calledOnce(del1);
          sinon.assert.calledOnce(del2);
        });
      });
    });

    describe('for bid adapters', () => {
      let bidderRequests;

      beforeEach(() => {
        bidderRequests = [];
        ['mockBidder', 'mockBidder1', 'mockBidder2'].forEach(bidder => {
          adapterManager.registerBidAdapter({ callBids: sinon.stub(), getSpec: () => ({ code: bidder }) }, bidder);
        });
        sinon.stub(auctionManager, 'getBidsRequested').callsFake(() => bidderRequests);
      });
      afterEach(() => {
        auctionManager.getBidsRequested.restore();
      });

      it('can resolve aliases', () => {
        adapterManager.aliasBidAdapter('mockBidder', 'mockBidderAlias');
        expect(adapterManager.resolveAlias('mockBidderAlias')).to.eql('mockBidder');
      });
      it('does not stuck in alias cycles', () => {
        adapterManager.aliasRegistry['alias1'] = 'alias2';
        adapterManager.aliasRegistry['alias2'] = 'alias2';
        expect(adapterManager.resolveAlias('alias2')).to.eql('alias2');
      });
      it('resolves alias chains to the underlying bidder', () => {
        adapterManager.aliasRegistry['chainAlias1'] = 'chainAlias2';
        adapterManager.aliasRegistry['chainAlias2'] = 'chainAlias3';
        adapterManager.aliasRegistry['chainAlias3'] = 'mockBidder';
        try {
          expect(adapterManager.resolveAlias('chainAlias1')).to.eql('mockBidder');
          expect(adapterManager.resolveAlias('chainAlias2')).to.eql('mockBidder');
        } finally {
          ['chainAlias1', 'chainAlias2', 'chainAlias3'].forEach(alias => delete adapterManager.aliasRegistry[alias]);
        }
      });
      it('terminates on multi-alias cycles', () => {
        adapterManager.aliasRegistry['cycleAlias1'] = 'cycleAlias2';
        adapterManager.aliasRegistry['cycleAlias2'] = 'cycleAlias3';
        adapterManager.aliasRegistry['cycleAlias3'] = 'cycleAlias1';
        try {
          expect(adapterManager.resolveAlias('cycleAlias1')).to.be.oneOf(['cycleAlias1', 'cycleAlias2', 'cycleAlias3']);
        } finally {
          ['cycleAlias1', 'cycleAlias2', 'cycleAlias3'].forEach(alias => delete adapterManager.aliasRegistry[alias]);
        }
      });
      it('returns self when not an alias', () => {
        delete adapterManager.aliasRegistry['missing'];
        expect(adapterManager.resolveAlias('missing')).to.eql('missing');
      });

      it('does not invoke onDataDeletionRequest on aliases', () => {
        const del = delMethodForBidder('mockBidder');
        adapterManager.aliasBidAdapter('mockBidder', 'mockBidderAlias');
        adapterManager.aliasBidAdapter('mockBidderAlias2', 'mockBidderAlias');
        adapterManager.callDataDeletionRequest();
        sinon.assert.calledOnce(del);
      });

      it('passes known bidder requests', () => {
        const del1 = delMethodForBidder('mockBidder1');
        const del2 = delMethodForBidder('mockBidder2');
        adapterManager.aliasBidAdapter('mockBidder1', 'mockBidder1Alias');
        adapterManager.aliasBidAdapter('mockBidder1Alias', 'mockBidder1Alias2');
        bidderRequests = [
          {
            bidderCode: 'mockBidder1',
            id: 0
          },
          {
            bidderCode: 'mockBidder2',
            id: 1,
          },
          {
            bidderCode: 'mockBidder1Alias',
            id: 2,
          },
          {
            bidderCode: 'someOtherBidder',
            id: 3
          },
          {
            bidderCode: 'mockBidder1Alias2',
            id: 4
          }
        ];
        adapterManager.callDataDeletionRequest();
        sinon.assert.calledWith(del1, [bidderRequests[0], bidderRequests[2], bidderRequests[4]]);
        sinon.assert.calledWith(del2, [bidderRequests[1]]);
      });
    });
  });

  describe('reportAnalytics check', () => {
    let adapters;
    let allowed;
    function mockAnalyticsAdapter(code) {
      let enabled = false;
      return {
        get enabled() {
          return enabled;
        },
        code,
        enableAnalytics: sinon.stub().callsFake(() => { enabled = true; }),
        disableAnalytics: sinon.stub().callsFake(() => { enabled = false; })
      };
    }

    beforeEach(() => {
      adapters = {
        an1: mockAnalyticsAdapter('an1'),
        an2: mockAnalyticsAdapter('an2')
      };
      Object.values(adapters).forEach(adapter => adapterManager.registerAnalyticsAdapter({ code: adapter.code, adapter }));
      allowed = {};
      sinon.stub(dep, 'isAllowed').callsFake((activity, { componentName, _config }) => {
        return allowed[componentName] && _config.provider === componentName && activity === ACTIVITY_REPORT_ANALYTICS;
      });
    });
    afterEach(() => {
      dep.isAllowed.restore();
      Object.values(adapters).forEach(({ code }) => delete adapterManager.analyticsRegistry[code]);
    });

    it('should check for reportAnalytics before enabling analytics adapter', () => {
      const anlCfg = [
        {
          provider: 'an1',
          random: 'values'
        },
        {
          provider: 'an2'
        }
      ];
      allowed.an1 = true;
      adapterManager.enableAnalytics(anlCfg);
      expect(adapters.an1.enabled).to.be.true;
      expect(adapters.an2.enabled).to.be.false;
    });

    it('should enable / disable again when consent changes', () => {
      allowed.an2 = true;
      adapterManager.enableAnalytics({ provider: 'an1' });
      adapterManager.enableAnalytics({ provider: 'an2' });
      expect(adapters.an1.enabled).to.be.false;
      expect(adapters.an2.enabled).to.be.true;
      allowed.an1 = true;
      allowed.an2 = false;
      adapterManager.refreshAnalytics();
      expect(adapters.an1.enabled).to.be.true;
      expect(adapters.an2.enabled).to.be.false;
    });

    it('should not choke if the adapter does not provide disableAnalytics', () => {
      allowed.an1 = true;
      delete adapters.an1.disableAnalytics;
      adapterManager.enableAnalytics({ provider: 'an1' });
      allowed.an1 = false;
      adapterManager.refreshAnalytics();
      expect(adapters.an1.enabled).to.be.true;
    });
  });

  describe('registers GVL IDs', () => {
    beforeEach(() => {
      sinon.stub(GDPR_GVLIDS, 'register');
    });
    afterEach(() => {
      GDPR_GVLIDS.register.restore();
    });

    it('for bid adapters', () => {
      adapterManager.registerBidAdapter({ getSpec: () => ({ gvlid: 123 }), callBids: sinon.stub() }, 'mock');
      sinon.assert.calledWith(GDPR_GVLIDS.register, MODULE_TYPE_BIDDER, 'mock', 123);
    });

    it('for analytics adapters', () => {
      adapterManager.registerAnalyticsAdapter({ adapter: { enableAnalytics: sinon.stub() }, code: 'mock', gvlid: 123 });
      sinon.assert.calledWith(GDPR_GVLIDS.register, MODULE_TYPE_ANALYTICS, 'mock', 123);
    });
  });

  describe('registers Additional Consent provider IDs', () => {
    beforeEach(() => {
      sinon.stub(GDPR_ACPIDS, 'register');
    });
    afterEach(() => {
      GDPR_ACPIDS.register.restore();
    });

    it('for bid adapters', () => {
      adapterManager.registerBidAdapter({ getSpec: () => ({ acpId: 123 }), callBids: sinon.stub() }, 'mock');
      sinon.assert.calledWith(GDPR_ACPIDS.register, MODULE_TYPE_BIDDER, 'mock', 123);
    });

    it('for analytics adapters', () => {
      adapterManager.registerAnalyticsAdapter({ adapter: { enableAnalytics: sinon.stub() }, code: 'mock', acpId: 123 });
      sinon.assert.calledWith(GDPR_ACPIDS.register, MODULE_TYPE_ANALYTICS, 'mock', 123);
    });
  });
});
