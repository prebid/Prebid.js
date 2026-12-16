import {
  wurflSubmodule,
  storage,
  __testing__,
  dep
} from 'modules/wurflRtdProvider';
import { fetchExternalScriptStub } from 'test/mocks/adloaderStub.js';
import * as prebidGlobalModule from 'src/prebidGlobal.js';
import { guardOrtb2Fragments } from 'libraries/objectGuard/ortbGuard.js';
import { config } from 'src/config.js';
import * as debug from 'src/utils/debug.js';
import * as refererDetection from 'src/refererDetection.js';

describe('wurflRtdProvider', function () {
  describe('wurflSubmodule', function () {
    const altHost = 'http://example.local/wurfl.js';

    // Global cleanup to ensure debug config doesn't leak between tests
    afterEach(function () {
      config.resetConfig();
    });

    const wurfl_pbjs = {
      caps: ['wurfl_id', 'advertised_browser', 'advertised_browser_version', 'advertised_device_os', 'advertised_device_os_version', 'ajax_support_javascript', 'brand_name', 'complete_device_name', 'density_class', 'form_factor', 'is_android', 'is_app_webview', 'is_connected_tv', 'is_full_desktop', 'is_ios', 'is_mobile', 'is_ott', 'is_phone', 'is_robot', 'is_smartphone', 'is_smarttv', 'is_tablet', 'manufacturer_name', 'marketing_name', 'max_image_height', 'max_image_width', 'model_name', 'physical_screen_height', 'physical_screen_width', 'pixel_density', 'pointing_method', 'resolution_height', 'resolution_width'],
      over_quota: 0,
      sampling_rate: 100,
      global: {
        basic_set: {
          cap_indices: [0, 9, 15, 16, 17, 18, 32]
        },
        publisher: {
          cap_indices: [1, 2, 3, 4, 5]
        }
      },
      bidders: {
        bidder1: {
          cap_indices: [6, 7, 8, 10, 11, 26, 27]
        },
        bidder2: {
          cap_indices: [12, 13, 14, 19, 20, 21, 22]
        }
      },
      beacon: {
        // wurfl_id (0), complete_device_name (7), form_factor (9)
        cap_indices: [0, 7, 9]
      }
    };
    const WURFL = {
      advertised_browser: 'Chrome Mobile',
      advertised_browser_version: '130.0.0.0',
      advertised_device_os: 'Android',
      advertised_device_os_version: '6.0',
      ajax_support_javascript: !0,
      brand_name: 'Google',
      complete_device_name: 'Google Nexus 5',
      density_class: '3.0',
      form_factor: 'Feature Phone',
      is_android: !0,
      is_app_webview: !1,
      is_connected_tv: !1,
      is_full_desktop: !1,
      is_ios: !1,
      is_mobile: !0,
      is_ott: !1,
      is_phone: !0,
      is_robot: !1,
      is_smartphone: !1,
      is_smarttv: !1,
      is_tablet: !1,
      manufacturer_name: 'LG',
      marketing_name: '',
      max_image_height: 640,
      max_image_width: 360,
      model_name: 'Nexus 5',
      physical_screen_height: 110,
      physical_screen_width: 62,
      pixel_density: 443,
      pointing_method: 'touchscreen',
      resolution_height: 1920,
      resolution_width: 1080,
      wurfl_id: 'lg_nexus5_ver1',
    };

    // expected analytics values
    const expectedStatsURL = 'https://stats.prebid.wurflcloud.com/v2/prebid/stats';

    let sandbox;
    // The logger reads debug.js directly; the provider uses the utils.js alias.
    const silenceDebugLogging = () => sandbox.stub(debug, 'debugTurnedOn').returns(false);

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      window.WURFLPromises = {
        init: new Promise(function (resolve, reject) { resolve({ WURFL, wurfl_pbjs }); }),
        complete: new Promise(function (resolve, reject) { resolve({ WURFL, wurfl_pbjs }); }),
      };
      // Initialize module with clean state for each test
      wurflSubmodule.init({ params: {} });
      // getBidRequestData assigns an auctionId to the shared request; start each test without one
      delete reqBidsConfigObj.auctionId;
    });

    afterEach(() => {
      // Restore the original functions
      sandbox.restore();
      window.WURFLPromises = undefined;
    });

    // Bid request config
    const reqBidsConfigObj = {
      adUnits: [{
        bids: [
          { bidder: 'bidder1' },
          { bidder: 'bidder2' },
          { bidder: 'bidder3' },
        ]
      }],
      ortb2Fragments: {
        global: {
          device: {},
        },
        bidder: {},
      }
    };

    // endAuction fires onAuctionEndEvent for the auction started with reqBidsConfigObj, the way
    // Prebid does: the auction reuses the auctionId assigned in getBidRequestData.
    const endAuction = (auctionDetails, ...args) => wurflSubmodule.onAuctionEndEvent(
      { auctionId: reqBidsConfigObj.auctionId, ...auctionDetails },
      ...args
    );

    describe('stats beacon page location', () => {
      afterEach(() => {
        config.resetConfig();
      });

      function sendStats(done, check) {
        const cachedData = { WURFL, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });
        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, null);
          expect(sendBeaconStub.calledOnce).to.be.true;
          check(JSON.parse(sendBeaconStub.getCall(0).args[1]));
          done();
        }, { params: {} }, {});
      }

      it('sends domain and path from refererInfo.frameLocation', (done) => {
        sandbox.stub(refererDetection, 'getRefererInfo').returns({ frameLocation: 'https://example.com/some/page?x=1' });
        sendStats(done, (payload) => {
          expect(payload.domain).to.equal('example.com');
          expect(payload.path).to.equal('/some/page');
        });
      });

      it('sends only the root path when transmitPageDetail is denied', (done) => {
        config.setConfig({ pageDetail: { reduce: true } });
        sendStats(done, (payload) => {
          expect(payload.domain).to.equal(window.location.hostname);
          expect(payload.path).to.equal('/');
        });
      });
    });

    // SUA (Structured User Agent) tests
    describe('SUA support', () => {
      const mockSUA = {
        source: 2,
        platform: { brand: 'Android', version: ['13', '0', '0'] },
        browsers: [{ brand: 'Chromium', version: ['130', '0', '6723', '58'] }],
        mobile: 1,
        model: 'Pixel 5',
        architecture: 'arm',
        bitness: '64'
      };

      afterEach(() => {
        __testing__.setSuaPromise(null);
        __testing__.setResolvedSUA(null);
      });

      it('should collect SUA via sua.js and send it in WURFL.js URL', (done) => {
        // Pre-seed suaPromise to simulate getHighEntropySUA() having resolved.
        // This bypasses the real navigator.userAgentData call path.
        __testing__.setSuaPromise(Promise.resolve(mockSUA));

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        // Empty cache to trigger async load
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
          // loadWurflJsAsync chains on suaPromise, so fire assertions after microtasks flush.
          setTimeout(() => {
            expect(fetchExternalScriptStub.called).to.be.true;
            const scriptUrl = fetchExternalScriptStub.getCall(0).args[0];
            const url = new URL(scriptUrl);
            const suaParam = url.searchParams.get('sua');
            expect(suaParam).to.not.be.null;
            expect(JSON.parse(suaParam)).to.deep.equal(mockSUA);
            done();
          }, 0);
        }, { params: {} }, {});
      });

      it('should load WURFL.js without SUA when sua.js resolves null', (done) => {
        __testing__.setSuaPromise(Promise.resolve(null));

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
          setTimeout(() => {
            expect(fetchExternalScriptStub.calledOnce).to.be.true;
            const scriptUrl = fetchExternalScriptStub.getCall(0).args[0];
            const url = new URL(scriptUrl);
            expect(url.searchParams.get('sua')).to.be.null;
            done();
          }, 0);
        }, { params: {} }, {});
      });

      it('should NOT modify ortb2Fragments.global.device.sua (tier-2 guard)', (done) => {
        // Whatever the publisher / Prebid enrichment put in the bid request
        // must remain untouched: the bid-request SUA is gated by firstPartyData.uaHints
        // and we don't override publisher policy for bidder-facing data.
        const publisherSUA = { source: 1, platform: { brand: 'Windows' } };
        reqBidsConfigObj.ortb2Fragments.global.device = { sua: publisherSUA };
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        __testing__.setSuaPromise(Promise.resolve(mockSUA));
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
          setTimeout(() => {
            // Tier 2: bid-request SUA unchanged
            expect(reqBidsConfigObj.ortb2Fragments.global.device.sua).to.deep.equal(publisherSUA);
            // Tier 1: wurfl.js URL carries our own high-entropy SUA
            const scriptUrl = fetchExternalScriptStub.getCall(0).args[0];
            const url = new URL(scriptUrl);
            expect(JSON.parse(url.searchParams.get('sua'))).to.deep.equal(mockSUA);
            done();
          }, 0);
        }, { params: {} }, {});
      });
    });

    // TTL handling tests
    describe('TTL handling', () => {
      it('should use valid (not expired) cached data without triggering async load', (done) => {
        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        // Setup cache with valid TTL (expires in future)
        const futureExpiry = Date.now() + 1000000; // expires in future
        const cachedData = {
          WURFL,
          wurfl_pbjs: { ...wurfl_pbjs, ttl: 2592000 },
          expire_at: futureExpiry
        };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const callback = () => {
          // Verify global FPD enrichment happened (not over quota)
          expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.include({
            make: 'Google',
            model: 'Nexus 5',
            devicetype: 4
          });

          // Verify no async load was triggered (cache is valid)
          expect(fetchExternalScriptStub.called).to.be.false;

          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should use expired cached data and trigger async refresh (without SUA)', (done) => {
        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};
        // Setup cache with expired TTL
        const pastExpiry = Date.now() - 1000; // expired 1 second ago
        const cachedData = {
          WURFL,
          wurfl_pbjs: { ...wurfl_pbjs, ttl: 2592000 },
          expire_at: pastExpiry
        };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const callback = () => {
          // Verify expired cache data is still used for enrichment
          expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.include({
            make: 'Google',
            model: 'Nexus 5',
            devicetype: 4
          });

          // Verify bidders were enriched
          expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1).to.exist;
          expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2).to.exist;

          // loadWurflJsAsync chains on suaPromise; wait for microtasks to flush.
          setTimeout(() => {
            // Verify async load WAS triggered for refresh (cache expired)
            expect(fetchExternalScriptStub.calledOnce).to.be.true;
            done();
          }, 0);
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });
    });

    // Debug mode initialization tests
    describe('Debug mode', () => {
      afterEach(() => {
        // Clean up window object after each test
        delete window.WurflRtdDebug;
        // Reset global config
        config.resetConfig();
      });

      it('should not create window.WurflRtdDebug when global debug=false', () => {
        config.setConfig({ debug: false });
        const moduleConfig = { params: {} };
        wurflSubmodule.init(moduleConfig);
        expect(window.WurflRtdDebug).to.be.undefined;
      });

      it('should not create window.WurflRtdDebug when global debug is not configured', () => {
        config.resetConfig();
        const moduleConfig = { params: {} };
        wurflSubmodule.init(moduleConfig);
        expect(window.WurflRtdDebug).to.be.undefined;
      });

      it('should create window.WurflRtdDebug when global debug=true', () => {
        config.setConfig({ debug: true });
        silenceDebugLogging();
        const moduleConfig = { params: {} };
        wurflSubmodule.init(moduleConfig);
        expect(window.WurflRtdDebug).to.exist;
        expect(window.WurflRtdDebug.dataSource).to.equal('unknown');
        expect(window.WurflRtdDebug.cacheExpired).to.be.false;
      });
    });

    it('declares its GVL ID', function () {
      expect(wurflSubmodule.gvlid).to.equal(1655);
    });

    it('initialises the WURFL RTD provider', function () {
      expect(wurflSubmodule.init()).to.be.true;
    });

    describe('A/B testing', () => {
      it('should return true when A/B testing is disabled', () => {
        const config = { params: { abTest: false } };
        expect(wurflSubmodule.init(config)).to.be.true;
      });

      it('should return true when A/B testing is not configured', () => {
        const config = { params: {} };
        expect(wurflSubmodule.init(config)).to.be.true;
      });

      it('should return true for users in treatment group (random < abSplit)', () => {
        sandbox.stub(Math, 'random').returns(0.25); // 0.25 < 0.5 = treatment
        const config = { params: { abTest: true, abName: 'test_sept', abSplit: 0.5 } };
        expect(wurflSubmodule.init(config)).to.be.true;
      });

      it('should return true for users in control group (random >= abSplit)', () => {
        sandbox.stub(Math, 'random').returns(0.75); // 0.75 >= 0.5 = control
        const config = { params: { abTest: true, abName: 'test_sept', abSplit: 0.5 } };
        expect(wurflSubmodule.init(config)).to.be.true;
      });

      it('should use default abSplit of 0.5 when not specified', () => {
        sandbox.stub(Math, 'random').returns(0.40); // 0.40 < 0.5 = treatment
        const config = { params: { abTest: true, abName: 'test_sept' } };
        expect(wurflSubmodule.init(config)).to.be.true;
      });

      it('should handle abSplit of 0 (all control)', () => {
        sandbox.stub(Math, 'random').returns(0.01); // split <= 0 = control
        const config = { params: { abTest: true, abName: 'test_sept', abSplit: 0 } };
        expect(wurflSubmodule.init(config)).to.be.true;
      });

      it('should handle abSplit of 1 (all treatment)', () => {
        sandbox.stub(Math, 'random').returns(0.99); // split >= 1 = treatment
        const config = { params: { abTest: true, abName: 'test_sept', abSplit: 1 } };
        expect(wurflSubmodule.init(config)).to.be.true;
      });

      it('should skip enrichment for control group in getBidRequestData', (done) => {
        sandbox.stub(Math, 'random').returns(0.75); // Control group
        const config = { params: { abTest: true, abName: 'test_sept', abSplit: 0.5 } };

        // Initialize with A/B test config
        wurflSubmodule.init(config);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          // Control group should not enrich
          expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.equal({});
          expect(reqBidsConfigObj.ortb2Fragments.bidder).to.deep.equal({});
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
      });

      it('should send beacon with ab_name and ab_variant for treatment group', (done) => {
        sandbox.stub(Math, 'random').returns(0.25); // Treatment group
        const config = { params: { abTest: true, abName: 'test_sept', abSplit: 0.5 } };

        // Initialize with A/B test config
        wurflSubmodule.init(config);

        const cachedData = { WURFL, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [{ bidder: 'bidder1' }]
              }
            ]
          };

          endAuction(auctionDetails, config, null);

          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);
          expect(payload).to.have.property('ab_name', 'test_sept');
          expect(payload).to.have.property('ab_variant', 'treatment');
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
      });

      it('should send beacon with ab_name and ab_variant for control group (no cache)', (done) => {
        sandbox.stub(Math, 'random').returns(0.75); // Control group
        const config = { params: { abTest: true, abName: 'test_sept', abSplit: 0.5 } };

        // Initialize with A/B test config
        wurflSubmodule.init(config);

        // No cache
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [{ bidder: 'bidder1' }]
              }
            ]
          };

          endAuction(auctionDetails, config, null);

          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);
          expect(payload).to.have.property('ab_name', 'test_sept');
          expect(payload).to.have.property('ab_variant', 'control');
          expect(payload).to.have.property('enrichment', 'none_lce');
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
      });

      describe('ABTestManager behavior', () => {
        it('should disable A/B test when abTest is false', () => {
          const config = { params: { abTest: false } };
          wurflSubmodule.init(config);
          // A/B test disabled, so enrichment should proceed normally
          expect(wurflSubmodule.init(config)).to.be.true;
        });

        it('should assign control group when split is 0', (done) => {
          sandbox.stub(Math, 'random').returns(0.01);
          const config = { params: { abTest: true, abName: 'test_split', abSplit: 0 } };
          wurflSubmodule.init(config);

          const cachedData = { WURFL, wurfl_pbjs };
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);

          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};

          const callback = () => {
            // Control group should skip enrichment
            expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.equal({});
            done();
          };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
        });

        it('should assign treatment group when split is 1', (done) => {
          sandbox.stub(Math, 'random').returns(0.99);
          const config = { params: { abTest: true, abName: 'test_split', abSplit: 1 } };
          wurflSubmodule.init(config);

          const cachedData = { WURFL, wurfl_pbjs };
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);

          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};

          const callback = () => {
            // Treatment group should enrich
            expect(reqBidsConfigObj.ortb2Fragments.global.device).to.not.deep.equal({});
            done();
          };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
        });

        it('should use default abName when not provided', (done) => {
          sandbox.stub(Math, 'random').returns(0.25);
          const config = { params: { abTest: true, abSplit: 0.5 } };
          wurflSubmodule.init(config);

          const cachedData = { WURFL, wurfl_pbjs };
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);

          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
            getHighestCpmBids: () => []
          });

          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};

          const callback = () => {
            const auctionDetails = {
              bidsReceived: [
                { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
              ],
              adUnits: [
                {
                  code: 'ad1',
                  bids: [{ bidder: 'bidder1' }]
                }
              ]
            };

            endAuction(auctionDetails, config, null);

            const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
            expect(payload).to.have.property('ab_name', 'unknown');
            done();
          };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
        });

        it('should skip enrichment for control group with cache and set enrichment to none', (done) => {
          sandbox.stub(Math, 'random').returns(0.75); // Control group
          const config = { params: { abTest: true, abName: 'test_wurfl', abSplit: 0.5 } };
          wurflSubmodule.init(config);

          // Provide WURFL cache
          const cachedData = { WURFL, wurfl_pbjs };
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);

          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
            getHighestCpmBids: () => []
          });

          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};

          const callback = () => {
            // Control group should skip enrichment
            expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.equal({});

            const auctionDetails = {
              bidsReceived: [
                { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
              ],
              adUnits: [
                {
                  code: 'ad1',
                  bids: [{ bidder: 'bidder1' }]
                }
              ]
            };

            endAuction(auctionDetails, config, null);

            const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
            expect(payload).to.have.property('ab_name', 'test_wurfl');
            expect(payload).to.have.property('ab_variant', 'control');
            expect(payload).to.have.property('enrichment', 'none');
            // Beacon metadata should be read from cache even in control group.
            // New format active → wurfl_id lives inside wurfl_caps, not at top-level.
            expect(payload).to.not.have.property('wurfl_id');
            expect(payload.wurfl_caps).to.have.property('wurfl_id', 'lg_nexus5_ver1');
            expect(payload).to.have.property('sampling_rate', 100);
            done();
          };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
        });

        it('should skip enrichment for control group without cache and set enrichment to none_lce', (done) => {
          sandbox.stub(Math, 'random').returns(0.75); // Control group
          const config = { params: { abTest: true, abName: 'test_none_lce', abSplit: 0.5 } };
          wurflSubmodule.init(config);

          // Trigger LCE (no cache)
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);

          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
            getHighestCpmBids: () => []
          });

          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};

          const callback = () => {
            // Control group should skip enrichment
            expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.equal({});

            const auctionDetails = {
              bidsReceived: [
                { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
              ],
              adUnits: [
                {
                  code: 'ad1',
                  bids: [{ bidder: 'bidder1' }]
                }
              ]
            };

            endAuction(auctionDetails, config, null);

            const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
            expect(payload).to.have.property('ab_name', 'test_none_lce');
            expect(payload).to.have.property('ab_variant', 'control');
            expect(payload).to.have.property('enrichment', 'none_lce');
            // No cache → no wurfl_caps; legacy top-level wurfl_id stays at its default
            expect(payload).to.not.have.property('wurfl_caps');
            expect(payload).to.have.property('wurfl_id', '');
            expect(payload).to.have.property('sampling_rate', 100);

            // Verify per-bidder enrichment also gets none_lce
            const bidderEntry = payload.ad_units[0].bidders.find(b => b.bidder === 'bidder1');
            expect(bidderEntry.bdr_enrich).to.equal('none_lce');
            done();
          };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
        });

        describe('control group WURFL.js cache lifecycle', () => {
          // A dedicated host isolates this auction's WURFL.js loads from async loads still
          // pending from earlier tests, which also land on the shared fetchExternalScriptStub.
          const controlHost = 'https://control.wurfl.test';
          const controlConfig = { params: { abTest: true, abName: 'test_cache', abSplit: 0.5, altHost: controlHost } };
          const controlLoads = () => fetchExternalScriptStub.getCalls()
            .filter(call => new URL(call.args[0]).origin === controlHost);

          beforeEach(() => {
            sandbox.stub(Math, 'random').returns(0.75); // Control group
            wurflSubmodule.init(controlConfig);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            reqBidsConfigObj.ortb2Fragments.global.device = {};
            reqBidsConfigObj.ortb2Fragments.bidder = {};
          });

          afterEach(() => {
            __testing__.setSuaPromise(null);
          });

          const expectNotEnriched = () => {
            expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.equal({});
            expect(reqBidsConfigObj.ortb2Fragments.bidder).to.deep.equal({});
          };

          it('should load WURFL.js and write the cache when no cache is present', (done) => {
            __testing__.setSuaPromise(Promise.resolve(null));
            sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
            const setDataStub = sandbox.stub(storage, 'setDataInLocalStorage');

            wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
              expectNotEnriched();
              // loadWurflJsAsync chains on suaPromise and WURFLPromises; wait for them to flush.
              setTimeout(() => {
                expect(controlLoads()).to.have.lengthOf(1);
                expect(setDataStub.calledWith('wurflrtd')).to.be.true;
                // The control auction must stay unenriched even after the cache is written
                expectNotEnriched();
                done();
              }, 0);
            }, controlConfig, {});
          });

          it('should refresh WURFL.js when the cache is expired', (done) => {
            __testing__.setSuaPromise(Promise.resolve(null));
            const cachedData = {
              WURFL,
              wurfl_pbjs: { ...wurfl_pbjs, ttl: 2592000 },
              expire_at: Date.now() - 1000,
            };
            sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));

            wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
              expectNotEnriched();
              setTimeout(() => {
                expect(controlLoads()).to.have.lengthOf(1);
                done();
              }, 0);
            }, controlConfig, {});
          });

          it('should not load WURFL.js when the cache is valid', (done) => {
            const cachedData = {
              WURFL,
              wurfl_pbjs: { ...wurfl_pbjs, ttl: 2592000 },
              expire_at: Date.now() + 1000000,
            };
            sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));

            wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
              expectNotEnriched();
              setTimeout(() => {
                expect(controlLoads()).to.be.empty;
                done();
              }, 0);
            }, controlConfig, {});
          });
        });

        describe('per-auction variant and state', () => {
          const abConfig = { params: { abTest: true, abName: 'test_auction', abSplit: 0.5 } };
          const auctionDetails = {
            bidsReceived: [],
            adUnits: [{ code: 'ad1', bids: [{ bidder: 'bidder1' }] }],
          };

          let sendBeaconStub;

          // newRequest builds an independent request object, as Prebid does for each requestBids call
          const newRequest = (auctionId) => ({
            ...(auctionId ? { auctionId } : {}),
            adUnits: [{ bids: [{ bidder: 'bidder1' }] }],
            ortb2Fragments: { global: { device: {} }, bidder: {} },
          });

          const startAuction = (req, cfg = abConfig) => new Promise((resolve) => {
            wurflSubmodule.getBidRequestData(req, resolve, cfg, {});
          });

          const beaconFor = (auctionId) => {
            sendBeaconStub.resetHistory();
            wurflSubmodule.onAuctionEndEvent({ auctionId, ...auctionDetails }, abConfig, null);
            return JSON.parse(sendBeaconStub.getCall(0).args[1]);
          };

          beforeEach(() => {
            const cachedData = {
              WURFL,
              wurfl_pbjs: { ...wurfl_pbjs, ttl: 2592000 },
              expire_at: Date.now() + 1000000,
            };
            sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
            sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
              getHighestCpmBids: () => []
            });
          });

          it('should draw the variant for each auction and report it in that auction beacon', async () => {
            sandbox.stub(Math, 'random')
              .onCall(0).returns(0.25) // first auction: treatment
              .onCall(1).returns(0.75); // second auction: control
            wurflSubmodule.init(abConfig);

            const first = newRequest();
            const second = newRequest();
            // Both auctions start before either ends, as with lazy-load or refresh
            await startAuction(first);
            await startAuction(second);

            expect(first.auctionId).to.be.a('string').and.not.equal(second.auctionId);
            expect(first.ortb2Fragments.global.device).to.not.deep.equal({});
            expect(second.ortb2Fragments.global.device).to.deep.equal({});

            // End them in reverse order: each beacon must report its own auction
            const secondPayload = beaconFor(second.auctionId);
            expect(secondPayload).to.have.property('ab_variant', 'control');
            expect(secondPayload).to.have.property('enrichment', 'none');
            expect(secondPayload.ad_units[0].bidders[0].bdr_enrich).to.equal('none');

            const firstPayload = beaconFor(first.auctionId);
            expect(firstPayload).to.have.property('ab_variant', 'treatment');
            expect(firstPayload).to.have.property('enrichment', 'wurfl_pub');
            expect(firstPayload.ad_units[0].bidders[0].bdr_enrich).to.equal('wurfl_ssp');
          });

          it('should keep an auctionId provided by the publisher', async () => {
            sandbox.stub(Math, 'random').returns(0.25); // treatment
            wurflSubmodule.init(abConfig);

            const req = newRequest('publisher-auction');
            await startAuction(req);

            expect(req.auctionId).to.equal('publisher-auction');
            expect(beaconFor('publisher-auction')).to.have.property('ab_variant', 'treatment');
          });

          it('should release the auction state after the beacon', async () => {
            sandbox.stub(Math, 'random').returns(0.25); // treatment
            wurflSubmodule.init(abConfig);

            const req = newRequest();
            await startAuction(req);

            expect(beaconFor(req.auctionId)).to.have.property('ab_variant', 'treatment');

            // A second AUCTION_END for the same auction finds no state and reports defaults
            const payload = beaconFor(req.auctionId);
            expect(payload).to.not.have.property('ab_variant');
            expect(payload).to.have.property('enrichment', 'unknown');
          });

          it('should release the auction state even when the beacon is sampled out', async () => {
            const cachedData = {
              WURFL,
              wurfl_pbjs: { ...wurfl_pbjs, ttl: 2592000, sampling_rate: 0 },
              expire_at: Date.now() + 1000000,
            };
            storage.getDataFromLocalStorage.returns(JSON.stringify(cachedData));
            sandbox.stub(Math, 'random').returns(0.25); // treatment
            wurflSubmodule.init(abConfig);

            const req = newRequest();
            await startAuction(req);

            wurflSubmodule.onAuctionEndEvent({ auctionId: req.auctionId, ...auctionDetails }, abConfig, null);
            expect(sendBeaconStub.called).to.be.false;

            // The state is gone: a later AUCTION_END falls back to the default (100%) sampling rate
            const payload = beaconFor(req.auctionId);
            expect(payload).to.not.have.property('ab_variant');
            expect(payload).to.have.property('sampling_rate', 100);
          });

          it('should evict the oldest auction state beyond the limit', async () => {
            const treatmentConfig = { params: { abTest: true, abName: 'test_auction', abSplit: 1 } };
            wurflSubmodule.init(treatmentConfig);

            const max = __testing__.MAX_PENDING_AUCTIONS;
            for (let i = 0; i <= max; i++) {
              await startAuction(newRequest(`auction-${i}`), treatmentConfig);
            }

            expect(beaconFor('auction-0')).to.not.have.property('ab_variant');
            expect(beaconFor('auction-1')).to.have.property('ab_variant', 'treatment');
            expect(beaconFor(`auction-${max}`)).to.have.property('ab_variant', 'treatment');
          });
        });

        it('should enrich with LCE for treatment group without cache', (done) => {
          sandbox.stub(Math, 'random').returns(0.25); // Treatment group
          const config = { params: { abTest: true, abName: 'test_lce_treatment', abSplit: 0.5 } };
          wurflSubmodule.init(config);

          // Trigger LCE (no cache)
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);

          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
            getHighestCpmBids: () => []
          });

          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};

          const callback = () => {
            // Treatment group should enrich with LCE
            expect(reqBidsConfigObj.ortb2Fragments.global.device).to.have.property('js', 1);

            const auctionDetails = {
              bidsReceived: [
                { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
              ],
              adUnits: [
                {
                  code: 'ad1',
                  bids: [{ bidder: 'bidder1' }]
                }
              ]
            };

            endAuction(auctionDetails, config, null);

            const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
            expect(payload).to.have.property('ab_name', 'test_lce_treatment');
            expect(payload).to.have.property('ab_variant', 'treatment');
            expect(payload).to.have.property('enrichment', 'lce');
            done();
          };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
        });
      });
    });

    it('should enrich multiple bidders with cached WURFL data (not over quota)', (done) => {
      // Reset reqBidsConfigObj to clean state
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      // Setup localStorage with cached WURFL data
      const cachedData = { WURFL, wurfl_pbjs };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      const callback = () => {
        // Verify global FPD has device data (not over quota)
        expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.include({
          make: 'Google',
          model: 'Nexus 5',
          devicetype: 4,
          os: 'Android',
          osv: '6.0',
          hwv: 'Nexus 5',
          h: 1920,
          w: 1080,
          ppi: 443,
          pxratio: 3.0,
          js: 1
        });

        // Verify global has ext.wurfl with basic+pub capabilities (new behavior)
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl).to.exist;

        // Calculate expected basic+pub caps
        const basicIndices = wurfl_pbjs.global.basic_set.cap_indices;
        const pubIndices = wurfl_pbjs.global.publisher.cap_indices;
        const allBasicPubIndices = [...new Set([...basicIndices, ...pubIndices])];
        const expectedBasicPubCaps = {};
        allBasicPubIndices.forEach(index => {
          const capName = wurfl_pbjs.caps[index];
          if (capName && capName in WURFL) {
            expectedBasicPubCaps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl).to.deep.equal(expectedBasicPubCaps);

        // Under quota, authorized bidders: should get only bidder-specific caps (delta)
        const bidder1Indices = wurfl_pbjs.bidders.bidder1.cap_indices;
        const expectedBidder1Caps = {};
        bidder1Indices.forEach(index => {
          const capName = wurfl_pbjs.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder1Caps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1.device.ext.wurfl).to.deep.equal(expectedBidder1Caps);

        const bidder2Indices = wurfl_pbjs.bidders.bidder2.cap_indices;
        const expectedBidder2Caps = {};
        bidder2Indices.forEach(index => {
          const capName = wurfl_pbjs.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder2Caps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2.device.ext.wurfl).to.deep.equal(expectedBidder2Caps);

        // bidder3 is NOT authorized, should get empty object (inherits from global)
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder3).to.not.exist;

        done();
      };

      const config = { params: {} };
      const userConsent = {};

      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
    });

    it('should use LCE data when cache is empty and load WURFL.js async', (done) => {
      // Reset reqBidsConfigObj to clean state
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      // Setup empty cache
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      // Force SUA to null for this test so the URL assertion stays deterministic.
      // (Chrome Headless exposes navigator.userAgentData, which would otherwise append
      // a ?sua= param to the expected URL.)
      __testing__.setSuaPromise(Promise.resolve(null));

      // Set global debug flag
      config.setConfig({ debug: true });
      silenceDebugLogging();

      const expectedURL = new URL(altHost);
      expectedURL.searchParams.set('debug', 'true');
      expectedURL.searchParams.set('mode', 'prebid2');
      expectedURL.searchParams.set('bidders', 'bidder1,bidder2,bidder3');

      const callback = () => {
        // Verify global FPD has LCE device data
        expect(reqBidsConfigObj.ortb2Fragments.global.device).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.global.device.js).to.equal(1);

        // Verify ext.wurfl.is_robot is set
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl.is_robot).to.be.false;

        // No bidder enrichment should occur without cached WURFL data
        expect(reqBidsConfigObj.ortb2Fragments.bidder).to.deep.equal({});

        // loadWurflJsAsync chains on suaPromise; wait for microtasks.
        setTimeout(() => {
          expect(fetchExternalScriptStub.calledOnce).to.be.true;
          const fetchCall = fetchExternalScriptStub.getCall(0);
          expect(fetchCall.args[0]).to.equal(expectedURL.toString());
          expect(fetchCall.args[2]).to.equal('wurfl');
          done();
        }, 0);
      };

      const moduleConfig = {
        params: {
          altHost: altHost,
        }
      };
      const userConsent = {};

      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, moduleConfig, userConsent);
    });

    it('should not include device.w and device.h in LCE enrichment (removed in v2.3.0 - fingerprinting APIs)', (done) => {
      // Reset reqBidsConfigObj to clean state
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      // Setup empty cache to trigger LCE
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      // Mock a typical desktop Chrome user agent to get consistent device detection
      const originalUserAgent = navigator.userAgent;
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        configurable: true,
        writable: true
      });

      const callback = () => {
        const device = reqBidsConfigObj.ortb2Fragments.global.device;

        // Verify device object exists
        expect(device).to.exist;

        // CRITICAL: Verify device.w and device.h are NOT present
        // These were removed in v2.3.0 due to fingerprinting API concerns (screen.availWidth, screen.width/height)
        expect(device).to.not.have.property('w');
        expect(device).to.not.have.property('h');

        // Verify other ORTB2_DEVICE_FIELDS properties ARE populated when available
        // From ORTB2_DEVICE_FIELDS: ['make', 'model', 'devicetype', 'os', 'osv', 'hwv', 'h', 'w', 'ppi', 'pxratio', 'js']
        expect(device.js).to.equal(1); // Always present

        // These should be present based on UA detection
        expect(device.make).to.be.a('string').and.not.be.empty;
        expect(device.devicetype).to.be.a('number'); // ORTB2_DEVICE_TYPE.PERSONAL_COMPUTER (2)
        expect(device.os).to.be.a('string').and.not.be.empty;

        // osv, model, hwv may be present depending on UA
        if (device.osv !== undefined) {
          expect(device.osv).to.be.a('string');
        }
        if (device.model !== undefined) {
          expect(device.model).to.be.a('string');
        }
        if (device.hwv !== undefined) {
          expect(device.hwv).to.be.a('string');
        }

        // pxratio uses OS-based hardcoded values (v2.4.0+), not window.devicePixelRatio (fingerprinting API)
        if (device.pxratio !== undefined) {
          expect(device.pxratio).to.be.a('number');
        }

        // ppi is not typically populated by LCE (would come from WURFL server-side data)
        // Just verify it doesn't exist or is undefined in LCE mode
        expect(device.ppi).to.be.undefined;

        // Verify ext.wurfl.is_robot is set
        expect(device.ext).to.exist;
        expect(device.ext.wurfl).to.exist;
        expect(device.ext.wurfl.is_robot).to.be.a('boolean');

        // Restore original userAgent
        Object.defineProperty(navigator, 'userAgent', {
          value: originalUserAgent,
          configurable: true,
          writable: true
        });

        done();
      };

      const moduleConfig = { params: {} };
      const userConsent = {};

      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, moduleConfig, userConsent);
    });

    describe('LCE bot detection', () => {
      let originalUserAgent;

      beforeEach(() => {
        // Setup empty cache to trigger LCE
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        // Save original userAgent
        originalUserAgent = navigator.userAgent;
      });

      afterEach(() => {
        // Restore original userAgent
        Object.defineProperty(navigator, 'userAgent', {
          value: originalUserAgent,
          configurable: true,
          writable: true
        });
      });

      it('should detect Googlebot and set is_robot to true', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
          configurable: true,
          writable: true
        });

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext).to.exist;
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl).to.exist;
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl.is_robot).to.be.true;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should detect BingPreview and set is_robot to true', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/534+ (KHTML, like Gecko) BingPreview/1.0b',
          configurable: true,
          writable: true
        });

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl.is_robot).to.be.true;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should detect Yahoo! Slurp and set is_robot to true', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (compatible; Yahoo! Slurp; http://help.yahoo.com/help/us/ysearch/slurp)',
          configurable: true,
          writable: true
        });

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl.is_robot).to.be.true;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should detect +http bot token and set is_robot to true', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'SomeBot/1.0 (+http://example.com/bot)',
          configurable: true,
          writable: true
        });

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl.is_robot).to.be.true;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should set is_robot to false for regular Chrome user agent', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          configurable: true,
          writable: true
        });

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl.is_robot).to.be.false;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should set is_robot to false for regular mobile Safari user agent', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
          configurable: true,
          writable: true
        });

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl.is_robot).to.be.false;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });
    });

    describe('LCE pxratio (OS-based device pixel ratio)', () => {
      let originalUserAgent;

      beforeEach(() => {
        // Setup empty cache to trigger LCE
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        // Save original userAgent
        originalUserAgent = navigator.userAgent;
      });

      afterEach(() => {
        // Restore original userAgent
        Object.defineProperty(navigator, 'userAgent', {
          value: originalUserAgent,
          configurable: true,
          writable: true
        });
      });

      it('should set pxratio to 2.0 for Android devices', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (Linux; Android 10; SM-G973F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
          configurable: true,
          writable: true
        });

        const callback = () => {
          const device = reqBidsConfigObj.ortb2Fragments.global.device;
          expect(device.pxratio).to.equal(2.0);
          expect(device.os).to.equal('Android');
          expect(device.devicetype).to.equal(4); // PHONE
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should set pxratio to 3.0 for iOS (iPhone) devices', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
          configurable: true,
          writable: true
        });

        const callback = () => {
          const device = reqBidsConfigObj.ortb2Fragments.global.device;
          expect(device.pxratio).to.equal(3.0);
          expect(device.os).to.equal('iOS');
          expect(device.devicetype).to.equal(4); // PHONE
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should set pxratio to 2.0 for iPadOS (iPad) devices', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
          configurable: true,
          writable: true
        });

        const callback = () => {
          const device = reqBidsConfigObj.ortb2Fragments.global.device;
          expect(device.pxratio).to.equal(2.0);
          expect(device.os).to.equal('iPadOS');
          expect(device.devicetype).to.equal(5); // TABLET
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should set pxratio to 1.0 for desktop/other devices (default)', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          configurable: true,
          writable: true
        });

        const callback = () => {
          const device = reqBidsConfigObj.ortb2Fragments.global.device;
          expect(device.pxratio).to.equal(1.0);
          expect(device.os).to.equal('Windows');
          expect(device.devicetype).to.equal(2); // PERSONAL_COMPUTER
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should set pxratio to 1.0 for macOS devices (default)', (done) => {
        Object.defineProperty(navigator, 'userAgent', {
          value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          configurable: true,
          writable: true
        });

        const callback = () => {
          const device = reqBidsConfigObj.ortb2Fragments.global.device;
          expect(device.pxratio).to.equal(1.0);
          expect(device.os).to.equal('macOS');
          expect(device.devicetype).to.equal(2); // PERSONAL_COMPUTER
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });
    });

    it('should enrich only bidders when over quota', (done) => {
      // Reset reqBidsConfigObj to clean state
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      // Setup localStorage with cached WURFL data (over quota)
      const wurfl_pbjs_over_quota = {
        ...wurfl_pbjs,
        over_quota: 1
      };
      const cachedData = { WURFL, wurfl_pbjs: wurfl_pbjs_over_quota };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      const callback = () => {
        // Verify global FPD does NOT have device data (over quota)
        expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.equal({});

        // Over quota, authorized bidders: should get basic + bidder-specific (NO pub)
        // bidder1 should get device fields + ext.wurfl with basic + bidder1-specific
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1.device).to.deep.include({
          make: 'Google',
          model: 'Nexus 5',
          devicetype: 4,
          os: 'Android',
          osv: '6.0',
          hwv: 'Nexus 5',
          h: 1920,
          w: 1080,
          ppi: 443,
          pxratio: 3.0,
          js: 1
        });
        const basicIndices = wurfl_pbjs_over_quota.global.basic_set.cap_indices;
        const bidder1Indices = wurfl_pbjs_over_quota.bidders.bidder1.cap_indices;
        const allBidder1Indices = [...new Set([...basicIndices, ...bidder1Indices])];
        const expectedBidder1AllCaps = {};
        allBidder1Indices.forEach(index => {
          const capName = wurfl_pbjs_over_quota.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder1AllCaps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1.device.ext.wurfl).to.deep.equal(expectedBidder1AllCaps);

        // bidder2 should get device fields + ext.wurfl with basic + bidder2-specific
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2.device).to.deep.include({
          make: 'Google',
          model: 'Nexus 5',
          devicetype: 4,
          os: 'Android',
          osv: '6.0',
          hwv: 'Nexus 5',
          h: 1920,
          w: 1080,
          ppi: 443,
          pxratio: 3.0,
          js: 1
        });
        const bidder2Indices = wurfl_pbjs_over_quota.bidders.bidder2.cap_indices;
        const allBidder2Indices = [...new Set([...basicIndices, ...bidder2Indices])];
        const expectedBidder2AllCaps = {};
        allBidder2Indices.forEach(index => {
          const capName = wurfl_pbjs_over_quota.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder2AllCaps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2.device.ext.wurfl).to.deep.equal(expectedBidder2AllCaps);

        // bidder3 is NOT authorized, should get nothing
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder3).to.be.undefined;

        done();
      };

      const config = { params: {} };
      const userConsent = {};

      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
    });

    it('should initialize ortb2Fragments.bidder when undefined and enrich authorized bidders (over quota)', (done) => {
      // Test the fix for ortb2Fragments.bidder being undefined
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      // Explicitly set bidder to undefined to simulate the race condition
      reqBidsConfigObj.ortb2Fragments.bidder = undefined;

      // Setup localStorage with cached WURFL data (over quota)
      const wurfl_pbjs_over_quota = {
        ...wurfl_pbjs,
        over_quota: 1
      };
      const cachedData = { WURFL, wurfl_pbjs: wurfl_pbjs_over_quota };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      const callback = () => {
        // Verify ortb2Fragments.bidder was properly initialized
        expect(reqBidsConfigObj.ortb2Fragments.bidder).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.bidder).to.be.an('object');

        // Verify global FPD does NOT have device data (over quota)
        expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.equal({});

        // Over quota, authorized bidders: should get basic + pub + bidder-specific caps (ALL)
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1.device).to.deep.include({
          make: 'Google',
          model: 'Nexus 5',
          devicetype: 4,
          os: 'Android',
          osv: '6.0',
          hwv: 'Nexus 5',
          h: 1920,
          w: 1080,
          ppi: 443,
          pxratio: 3.0,
          js: 1
        });
        const basicIndices = wurfl_pbjs_over_quota.global.basic_set.cap_indices;
        const bidder1Indices = wurfl_pbjs_over_quota.bidders.bidder1.cap_indices;
        const allBidder1Indices = [...new Set([...basicIndices, ...bidder1Indices])];
        const expectedBidder1AllCaps = {};
        allBidder1Indices.forEach(index => {
          const capName = wurfl_pbjs_over_quota.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder1AllCaps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1.device.ext.wurfl).to.deep.equal(expectedBidder1AllCaps);

        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2.device).to.deep.include({
          make: 'Google',
          model: 'Nexus 5',
          devicetype: 4
        });
        const bidder2Indices = wurfl_pbjs_over_quota.bidders.bidder2.cap_indices;
        const allBidder2Indices = [...new Set([...basicIndices, ...bidder2Indices])];
        const expectedBidder2AllCaps = {};
        allBidder2Indices.forEach(index => {
          const capName = wurfl_pbjs_over_quota.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder2AllCaps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2.device.ext.wurfl).to.deep.equal(expectedBidder2AllCaps);

        // bidder3 is NOT authorized, should get nothing
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder3).to.be.undefined;

        done();
      };

      const config = { params: {} };
      const userConsent = {};

      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
    });

    it('should work with guardOrtb2Fragments Proxy (Prebid 10.x compatibility)', (done) => {
      // Simulate Prebid 10.x where rtdModule wraps ortb2Fragments with guardOrtb2Fragments
      const plainFragments = {
        global: { device: {} },
        bidder: {}
      };

      const plainReqBidsConfigObj = {
        adUnits: [{
          bids: [
            { bidder: 'bidder1' },
            { bidder: 'bidder2' }
          ]
        }],
        ortb2Fragments: plainFragments
      };

      // Setup localStorage with cached WURFL data (over quota)
      const wurfl_pbjs_over_quota = {
        ...wurfl_pbjs,
        over_quota: 1
      };
      const cachedData = { WURFL, wurfl_pbjs: wurfl_pbjs_over_quota };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      // Wrap with guard (like rtdModule does in production)
      const guardedFragments = guardOrtb2Fragments(plainFragments, {});
      const guardedReqBidsConfigObj = { ...plainReqBidsConfigObj, ortb2Fragments: guardedFragments };

      const callback = () => {
        // Over quota, authorized bidders: should get basic + pub + bidder-specific caps (ALL)
        expect(plainFragments.bidder.bidder1).to.exist;
        expect(plainFragments.bidder.bidder1.device).to.exist;
        expect(plainFragments.bidder.bidder1.device.ext).to.exist;

        const basicIndices = wurfl_pbjs_over_quota.global.basic_set.cap_indices;
        const bidder1Indices = wurfl_pbjs_over_quota.bidders.bidder1.cap_indices;
        const allBidder1Indices = [...new Set([...basicIndices, ...bidder1Indices])];
        const expectedBidder1AllCaps = {};
        allBidder1Indices.forEach(index => {
          const capName = wurfl_pbjs_over_quota.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder1AllCaps[capName] = WURFL[capName];
          }
        });
        expect(plainFragments.bidder.bidder1.device.ext.wurfl).to.deep.equal(expectedBidder1AllCaps);

        // Verify FPD is present
        expect(plainFragments.bidder.bidder1.device).to.deep.include({
          make: 'Google',
          model: 'Nexus 5',
          devicetype: 4,
          os: 'Android',
          osv: '6.0'
        });

        // Verify bidder2 (authorized) also got enriched
        expect(plainFragments.bidder.bidder2).to.exist;
        const bidder2Indices = wurfl_pbjs_over_quota.bidders.bidder2.cap_indices;
        const allBidder2Indices = [...new Set([...basicIndices, ...bidder2Indices])];
        const expectedBidder2AllCaps = {};
        allBidder2Indices.forEach(index => {
          const capName = wurfl_pbjs_over_quota.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder2AllCaps[capName] = WURFL[capName];
          }
        });
        expect(plainFragments.bidder.bidder2.device.ext.wurfl).to.deep.equal(expectedBidder2AllCaps);

        done();
      };

      const config = { params: {} };
      const userConsent = {};

      wurflSubmodule.getBidRequestData(guardedReqBidsConfigObj, callback, config, userConsent);
    });

    it('should pass basic+pub caps via global and authorized bidders get full caps when under quota', (done) => {
      // Reset reqBidsConfigObj to clean state
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      // Setup localStorage with cached WURFL data (NOT over quota)
      const cachedData = { WURFL, wurfl_pbjs };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      const callback = () => {
        // Verify global FPD has device data (not over quota)
        expect(reqBidsConfigObj.ortb2Fragments.global.device).to.deep.include({
          make: 'Google',
          model: 'Nexus 5',
          devicetype: 4
        });

        // Calculate expected caps for basic + pub (no bidder-specific)
        const basicIndices = wurfl_pbjs.global.basic_set.cap_indices;
        const pubIndices = wurfl_pbjs.global.publisher.cap_indices;
        const allBasicPubIndices = [...new Set([...basicIndices, ...pubIndices])];

        const expectedBasicPubCaps = {};
        allBasicPubIndices.forEach(index => {
          const capName = wurfl_pbjs.caps[index];
          if (capName && capName in WURFL) {
            expectedBasicPubCaps[capName] = WURFL[capName];
          }
        });

        // Verify global has ext.wurfl with basic+pub caps (new behavior)
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl).to.deep.equal(expectedBasicPubCaps);

        // Under quota, authorized bidders: should get only bidder-specific caps (delta)
        const bidder1Indices = wurfl_pbjs.bidders.bidder1.cap_indices;
        const expectedBidder1Caps = {};
        bidder1Indices.forEach(index => {
          const capName = wurfl_pbjs.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder1Caps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1.device.ext.wurfl).to.deep.equal(expectedBidder1Caps);

        const bidder2Indices = wurfl_pbjs.bidders.bidder2.cap_indices;
        const expectedBidder2Caps = {};
        bidder2Indices.forEach(index => {
          const capName = wurfl_pbjs.caps[index];
          if (capName && capName in WURFL) {
            expectedBidder2Caps[capName] = WURFL[capName];
          }
        });
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder2.device.ext.wurfl).to.deep.equal(expectedBidder2Caps);

        // bidder3 is NOT authorized, should get NOTHING (inherits from global.device.ext.wurfl)
        expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder3).to.not.exist;

        // Verify the caps calculation: basic+pub union in global
        const globalCapCount = Object.keys(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl).length;
        expect(globalCapCount).to.equal(allBasicPubIndices.length);

        done();
      };

      const config = { params: {} };
      const userConsent = {};

      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
    });

    it('should enrich global.device.ext.wurfl when under quota (verifies GlobalExt)', (done) => {
      // This test verifies that GlobalExt() is called and global enrichment works
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      const cachedData = { WURFL, wurfl_pbjs };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      const callback = () => {
        // Calculate expected basic+pub caps
        const basicIndices = wurfl_pbjs.global.basic_set.cap_indices;
        const pubIndices = wurfl_pbjs.global.publisher.cap_indices;
        const allBasicPubIndices = [...new Set([...basicIndices, ...pubIndices])];
        const expectedBasicPubCaps = {};
        allBasicPubIndices.forEach(index => {
          const capName = wurfl_pbjs.caps[index];
          if (capName && capName in WURFL) {
            expectedBasicPubCaps[capName] = WURFL[capName];
          }
        });

        // Verify GlobalExt() populated global.device.ext.wurfl with basic+pub
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext).to.exist;
        expect(reqBidsConfigObj.ortb2Fragments.global.device.ext.wurfl).to.deep.equal(expectedBasicPubCaps);

        done();
      };

      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
    });

    it('onAuctionEndEvent: should send analytics data using navigator.sendBeacon, if available', (done) => {
      // Reset reqBidsConfigObj to clean state
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      // Setup localStorage with cached WURFL data to populate enrichedBidders
      const cachedData = { WURFL, wurfl_pbjs };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      const sendBeaconStub = sandbox.stub(navigator, 'sendBeacon').returns(true);

      // Mock getGlobal().getHighestCpmBids()
      const mockHighestCpmBids = [
        { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1' }
      ];
      sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
        getHighestCpmBids: () => mockHighestCpmBids
      });

      const callback = () => {
        // Build auctionDetails with bidsReceived and adUnits
        const auctionDetails = {
          bidsReceived: [
            { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' },
            { requestId: 'req2', bidderCode: 'bidder2', adUnitCode: 'ad1', cpm: 1.2, currency: 'USD' }
          ],
          adUnits: [
            {
              code: 'ad1',
              bids: [
                { bidder: 'bidder1' },
                { bidder: 'bidder2' }
              ]
            }
          ]
        };
        const config = { params: {} };
        const userConsent = {};

        endAuction(auctionDetails, config, userConsent);

        // Assertions
        expect(sendBeaconStub.calledOnce).to.be.true;
        const beaconCall = sendBeaconStub.getCall(0);
        expect(beaconCall.args[0]).to.equal(expectedStatsURL);

        // Parse and verify payload structure
        const payload = JSON.parse(beaconCall.args[1]);
        expect(payload).to.have.property('version');
        expect(payload).to.have.property('domain');
        expect(payload).to.have.property('path');
        expect(payload).to.have.property('sampling_rate', 100);
        expect(payload).to.have.property('enrichment', 'wurfl_pub');
        expect(payload).to.not.have.property('wurfl_id');
        expect(payload.wurfl_caps).to.have.property('wurfl_id', 'lg_nexus5_ver1');
        expect(payload).to.have.property('over_quota', 0);
        expect(payload).to.have.property('consent_class', 0);
        expect(payload).to.have.property('ad_units');
        expect(payload.ad_units).to.be.an('array').with.lengthOf(1);
        expect(payload.ad_units[0].ad_unit_code).to.equal('ad1');
        expect(payload.ad_units[0].bidders).to.be.an('array').with.lengthOf(2);
        expect(payload.ad_units[0].bidders[0]).to.deep.include({
          bidder: 'bidder1',
          bdr_enrich: 'wurfl_ssp',
          cpm: 1.5,
          currency: 'USD',
          won: true
        });
        expect(payload.ad_units[0].bidders[1]).to.deep.include({
          bidder: 'bidder2',
          bdr_enrich: 'wurfl_ssp',
          cpm: 1.2,
          currency: 'USD',
          won: false
        });

        done();
      };

      const config = { params: {} };
      const userConsent = {};

      // First enrich bidders to populate enrichedBidders Set
      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
    });

    it('onAuctionEndEvent: should send analytics data using fetch as fallback, if navigator.sendBeacon is not available', (done) => {
      // Reset reqBidsConfigObj to clean state
      reqBidsConfigObj.ortb2Fragments.global.device = {};
      reqBidsConfigObj.ortb2Fragments.bidder = {};

      // Setup localStorage with cached WURFL data to populate enrichedBidders
      const cachedData = { WURFL, wurfl_pbjs };
      sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
      sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
      sandbox.stub(storage, 'hasLocalStorage').returns(true);

      const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(false);
      const fetchAjaxStub = sandbox.stub(dep, 'fetch').returns(Promise.resolve());

      // Mock getGlobal().getHighestCpmBids()
      const mockHighestCpmBids = [
        { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1' }
      ];
      sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
        getHighestCpmBids: () => mockHighestCpmBids
      });

      const callback = () => {
        // Build auctionDetails with bidsReceived and adUnits
        const auctionDetails = {
          bidsReceived: [
            { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' },
            { requestId: 'req2', bidderCode: 'bidder2', adUnitCode: 'ad1', cpm: 1.2, currency: 'USD' }
          ],
          adUnits: [
            {
              code: 'ad1',
              bids: [
                { bidder: 'bidder1' },
                { bidder: 'bidder2' }
              ]
            }
          ]
        };
        const config = { params: {} };
        const userConsent = {};

        endAuction(auctionDetails, config, userConsent);

        // Assertions
        expect(sendBeaconStub.calledOnce).to.be.true;

        expect(fetchAjaxStub.calledOnce).to.be.true;
        const fetchAjaxCall = fetchAjaxStub.getCall(0);
        expect(fetchAjaxCall.args[0]).to.equal(expectedStatsURL);
        expect(fetchAjaxCall.args[1].method).to.equal('POST');
        expect(fetchAjaxCall.args[1].mode).to.equal('no-cors');

        // Parse and verify payload structure
        const payload = JSON.parse(fetchAjaxCall.args[1].body);
        expect(payload).to.have.property('domain');
        expect(payload).to.have.property('path');
        expect(payload).to.have.property('sampling_rate', 100);
        expect(payload).to.have.property('enrichment', 'wurfl_pub');
        expect(payload).to.not.have.property('wurfl_id');
        expect(payload.wurfl_caps).to.have.property('wurfl_id', 'lg_nexus5_ver1');
        expect(payload).to.have.property('over_quota', 0);
        expect(payload).to.have.property('consent_class', 0);
        expect(payload).to.have.property('ad_units');
        expect(payload.ad_units).to.be.an('array').with.lengthOf(1);

        done();
      };

      const config = { params: {} };
      const userConsent = {};

      // First enrich bidders to populate enrichedBidders Set
      wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
    });

    describe('consent classification', () => {
      beforeEach(function () {
        // Setup localStorage with cached WURFL data
        const cachedData = { WURFL, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        // Mock getGlobal().getHighestCpmBids()
        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        // Reset reqBidsConfigObj
        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};
      });

      const testConsentClass = (description, userConsent, expectedClass, done) => {
        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [{ bidder: 'bidder1' }]
              }
            ]
          };
          const config = { params: {} };

          endAuction(auctionDetails, config, userConsent);

          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);
          expect(payload).to.have.property('consent_class', expectedClass);
          done();
        };

        const config = { params: {} };
        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
      };

      it('should return NO consent (0) when userConsent is null', (done) => {
        testConsentClass('null userConsent', null, 0, done);
      });

      it('should return NO consent (0) when userConsent is empty object', (done) => {
        testConsentClass('empty object', {}, 0, done);
      });

      it('should return NO consent (0) when COPPA is enabled', (done) => {
        testConsentClass('COPPA enabled', { coppa: true }, 0, done);
      });

      it('should return NO consent (0) when USP opt-out (1Y)', (done) => {
        testConsentClass('USP opt-out', { usp: '1YYN' }, 0, done);
      });

      it('should return NO consent (0) when GDPR applies but no purposes granted', (done) => {
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: {},
                legitimateInterests: {}
              }
            }
          }
        };
        testConsentClass('GDPR no purposes', userConsent, 0, done);
      });

      it('should return FULL consent (2) when no GDPR object (non-GDPR region)', (done) => {
        testConsentClass('no GDPR object', { usp: '1NNN' }, 2, done);
      });

      it('should return FULL consent (2) when GDPR does not apply', (done) => {
        const userConsent = {
          gdpr: {
            gdprApplies: false
          }
        };
        testConsentClass('GDPR not applicable', userConsent, 2, done);
      });

      it('should return FULL consent (2) when all 3 GDPR purposes granted via consents', (done) => {
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: { 7: true, 8: true, 10: true }
              }
            }
          }
        };
        testConsentClass('all purposes via consents', userConsent, 2, done);
      });

      it('should return FULL consent (2) when all 3 GDPR purposes granted via legitimateInterests', (done) => {
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                legitimateInterests: { 7: true, 8: true, 10: true }
              }
            }
          }
        };
        testConsentClass('all purposes via LI', userConsent, 2, done);
      });

      it('should return FULL consent (2) when all 3 GDPR purposes granted via mixed consents and LI', (done) => {
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: { 7: true, 10: true },
                legitimateInterests: { 8: true }
              }
            }
          }
        };
        testConsentClass('mixed consents and LI', userConsent, 2, done);
      });

      it('should return PARTIAL consent (1) when only 1 GDPR purpose granted', (done) => {
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: { 7: true }
              }
            }
          }
        };
        testConsentClass('1 purpose granted', userConsent, 1, done);
      });

      it('should return PARTIAL consent (1) when 2 GDPR purposes granted', (done) => {
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: { 7: true },
                legitimateInterests: { 8: true }
              }
            }
          }
        };
        testConsentClass('2 purposes granted', userConsent, 1, done);
      });
    });

    describe('sampling rate', () => {
      it('should not send beacon when sampling_rate is 0', (done) => {
        // Setup WURFL data with sampling_rate: 0
        const wurfl_pbjs_zero_sampling = { ...wurfl_pbjs, sampling_rate: 0 };
        const cachedData = { WURFL, wurfl_pbjs: wurfl_pbjs_zero_sampling };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon');
        const fetchStub = sandbox.stub(dep, 'fetch').returns(Promise.resolve());

        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [{ bidder: 'bidder1' }]
              }
            ]
          };
          const config = { params: {} };
          const userConsent = null;

          endAuction(auctionDetails, config, userConsent);

          // Beacon should NOT be sent due to sampling_rate: 0
          expect(sendBeaconStub.called).to.be.false;
          expect(fetchStub.called).to.be.false;
          done();
        };

        const config = { params: {} };
        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
      });

      it('should send beacon when sampling_rate is 100', (done) => {
        // Setup WURFL data with sampling_rate: 100
        const wurfl_pbjs_full_sampling = { ...wurfl_pbjs, sampling_rate: 100 };
        const cachedData = { WURFL, wurfl_pbjs: wurfl_pbjs_full_sampling };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [{ bidder: 'bidder1' }]
              }
            ]
          };
          const config = { params: {} };
          const userConsent = null;

          endAuction(auctionDetails, config, userConsent);

          // Beacon should be sent
          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);
          expect(payload).to.have.property('sampling_rate', 100);
          done();
        };

        const config = { params: {} };
        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
      });

      it('should use default sampling_rate (100) for LCE and send beacon', (done) => {
        // No cached data - will use LCE
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [{ bidder: 'bidder1' }]
              }
            ]
          };
          const config = { params: {} };
          const userConsent = null;

          endAuction(auctionDetails, config, userConsent);

          // Beacon should be sent with default sampling_rate
          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);
          expect(payload).to.have.property('sampling_rate', 100);
          // Enrichment type can be 'lce' or 'lcefailed' depending on what data is available
          expect(payload.enrichment).to.be.oneOf(['lce', 'lcefailed']);
          done();
        };

        const config = { params: {} };
        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, {});
      });
    });

    describe('onAuctionEndEvent: overquota beacon enrichment', () => {
      beforeEach(() => {
        // Mock getGlobal().getHighestCpmBids()
        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        // Reset reqBidsConfigObj
        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};
      });

      it('should report wurfl_ssp for authorized bidders and none for unauthorized when overquota', (done) => {
        // Setup overquota scenario
        const wurfl_pbjs_over_quota = {
          ...wurfl_pbjs,
          over_quota: 1
        };
        const cachedData = { WURFL, wurfl_pbjs: wurfl_pbjs_over_quota };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' },
              { requestId: 'req2', bidderCode: 'bidder2', adUnitCode: 'ad1', cpm: 1.2, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [
                  { bidder: 'bidder1' },  // authorized
                  { bidder: 'bidder2' },  // authorized
                  { bidder: 'bidder3' }   // NOT authorized
                ]
              }
            ]
          };
          const config = { params: {} };
          const userConsent = {};

          endAuction(auctionDetails, config, userConsent);

          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);

          // Verify overall enrichment is none when overquota (publisher not enriched)
          expect(payload).to.have.property('enrichment', 'none');
          expect(payload).to.have.property('over_quota', 1);

          // Verify per-bidder enrichment
          expect(payload.ad_units).to.be.an('array').with.lengthOf(1);
          expect(payload.ad_units[0].bidders).to.be.an('array').with.lengthOf(3);

          // bidder1 and bidder2 are authorized - should report wurfl_ssp
          expect(payload.ad_units[0].bidders[0]).to.deep.include({
            bidder: 'bidder1',
            bdr_enrich: 'wurfl_ssp',
            cpm: 1.5,
            currency: 'USD',
            won: false
          });
          expect(payload.ad_units[0].bidders[1]).to.deep.include({
            bidder: 'bidder2',
            bdr_enrich: 'wurfl_ssp',
            cpm: 1.2,
            currency: 'USD',
            won: false
          });

          // bidder3 is NOT authorized and overquota - should report none
          expect(payload.ad_units[0].bidders[2]).to.deep.include({
            bidder: 'bidder3',
            bdr_enrich: 'none',
            won: false
          });

          done();
        };

        const config = { params: {} };
        const userConsent = {};

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
      });

      it('should report wurfl_ssp for authorized and wurfl_pub for unauthorized when not overquota', (done) => {
        // Setup NOT overquota scenario
        const cachedData = { WURFL, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' },
              { requestId: 'req3', bidderCode: 'bidder3', adUnitCode: 'ad1', cpm: 1.0, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [
                  { bidder: 'bidder1' },  // authorized
                  { bidder: 'bidder3' }   // NOT authorized
                ]
              }
            ]
          };
          const config = { params: {} };
          const userConsent = {};

          endAuction(auctionDetails, config, userConsent);

          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);

          // Verify overall enrichment is wurfl_pub when not overquota
          expect(payload).to.have.property('enrichment', 'wurfl_pub');
          expect(payload).to.have.property('over_quota', 0);

          // Verify per-bidder enrichment
          expect(payload.ad_units).to.be.an('array').with.lengthOf(1);
          expect(payload.ad_units[0].bidders).to.be.an('array').with.lengthOf(2);

          // bidder1 is authorized - should always report wurfl_ssp
          expect(payload.ad_units[0].bidders[0]).to.deep.include({
            bidder: 'bidder1',
            bdr_enrich: 'wurfl_ssp',
            cpm: 1.5,
            currency: 'USD',
            won: false
          });

          // bidder3 is NOT authorized but not overquota - should report wurfl_pub
          expect(payload.ad_units[0].bidders[1]).to.deep.include({
            bidder: 'bidder3',
            bdr_enrich: 'wurfl_pub',
            cpm: 1.0,
            currency: 'USD',
            won: false
          });

          done();
        };

        const config = { params: {} };
        const userConsent = {};

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, config, userConsent);
      });
    });

    describe('beacon wurfl_caps', () => {
      // The set of caps reported in the beacon is declared in wurfl_pbjs.beacon.cap_indices.
      // Values are read from window.WURFL like any other cap; the plumbing is type-agnostic.
      const expectedBeaconCaps = {
        wurfl_id: 'lg_nexus5_ver1',
        complete_device_name: 'Google Nexus 5',
        form_factor: 'Feature Phone'
      };

      beforeEach(() => {
        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });
        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};
      });

      it('reports the configured beacon caps in wurfl_caps and drops the top-level wurfl_id', (done) => {
        const cachedData = { WURFL, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, {});
          const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
          expect(payload).to.not.have.property('wurfl_id');
          expect(payload.wurfl_caps).to.deep.equal(expectedBeaconCaps);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('still reports wurfl_caps when over quota', (done) => {
        const cachedData = { WURFL, wurfl_pbjs: { ...wurfl_pbjs, over_quota: 1 } };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, {});
          const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
          expect(payload).to.have.property('over_quota', 1);
          expect(payload.wurfl_caps).to.deep.equal(expectedBeaconCaps);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('does not emit wurfl_caps when there is no cached WURFL data (LCE)', (done) => {
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        __testing__.setSuaPromise(Promise.resolve(null));

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, {});
          const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
          expect(payload).to.not.have.property('wurfl_caps');
          expect(payload).to.have.property('wurfl_id', '');
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('does not leak wurfl_caps from a cached auction into a later cache-less (LCE) auction', (done) => {
        // Same page, two auctions: the first hits the cache and reports wurfl_caps; the second
        // finds the cache gone (e.g. cleared or corrupted -> getObjectFromStorage returns null)
        // and falls back to LCE. The LCE beacon must reflect that auction only: no stale caps,
        // no stale wurfl_id carried over from the earlier cached auction.
        const cachedData = { WURFL, wurfl_pbjs };
        const getDataStub = sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        getDataStub.onFirstCall().returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        __testing__.setSuaPromise(Promise.resolve(null));

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const secondAuctionCallback = () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, {});
          const payload = JSON.parse(sendBeaconStub.getCall(1).args[1]);
          expect(payload).to.have.property('enrichment', 'lce');
          expect(payload).to.not.have.property('wurfl_caps');
          expect(payload).to.have.property('wurfl_id', '');
          done();
        };

        const firstAuctionCallback = () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, {});
          const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
          expect(payload.wurfl_caps).to.deep.equal(expectedBeaconCaps);

          // Second auction on the same page, now without cache.
          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};
          wurflSubmodule.getBidRequestData(reqBidsConfigObj, secondAuctionCallback, { params: {} }, {});
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, firstAuctionCallback, { params: {} }, {});
      });

      it('preserves complex (array-valued) cap values intact', (done) => {
        // pointing_method (index 30) is reused here with an array value purely to exercise the
        // type-agnostic plumbing: a complex value must reach the beacon untouched.
        const complexValue = [
          { a: 1, b: 'x' },
          { a: -2, b: 'y' }
        ];
        const cachedData = {
          WURFL: { ...WURFL, pointing_method: complexValue },
          wurfl_pbjs: { ...wurfl_pbjs, beacon: { cap_indices: [0, 30] } }
        };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, {});
          const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
          expect(payload.wurfl_caps).to.deep.equal({
            wurfl_id: 'lg_nexus5_ver1',
            pointing_method: complexValue
          });
          expect(payload.wurfl_caps.pointing_method).to.be.an('array').with.lengthOf(2);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('injects wurfl_id into wurfl_caps when beacon.cap_indices omits it', (done) => {
        // beacon.cap_indices without index 0 (wurfl_id): the identifier must still reach the
        // beacon, carried inside wurfl_caps, so the payload is never left without a WURFL id.
        const cachedData = {
          WURFL,
          wurfl_pbjs: { ...wurfl_pbjs, beacon: { cap_indices: [7, 9] } }
        };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const callback = () => {
          endAuction({ bidsReceived: [], adUnits: [] }, { params: {} }, {});
          const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
          expect(payload).to.not.have.property('wurfl_id');
          expect(payload.wurfl_caps).to.deep.equal(expectedBeaconCaps);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });
    });

    describe('device type mapping', () => {
      it('should map is_ott priority over form_factor', (done) => {
        const wurflWithOtt = { ...WURFL, is_ott: true, form_factor: 'Desktop' };
        const cachedData = { WURFL: wurflWithOtt, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(7);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map is_console priority over form_factor', (done) => {
        const wurflWithConsole = { ...WURFL, is_console: true, form_factor: 'Desktop' };
        const cachedData = { WURFL: wurflWithConsole, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(6);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map physical_form_factor out_of_home_device', (done) => {
        const wurflWithOOH = { ...WURFL, physical_form_factor: 'out_of_home_device', form_factor: 'Desktop' };
        const cachedData = { WURFL: wurflWithOOH, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(8);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map form_factor Desktop to PERSONAL_COMPUTER', (done) => {
        const wurflDesktop = { ...WURFL, form_factor: 'Desktop' };
        const cachedData = { WURFL: wurflDesktop, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(2);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map form_factor Smartphone to PHONE', (done) => {
        const wurflSmartphone = { ...WURFL, form_factor: 'Smartphone' };
        const cachedData = { WURFL: wurflSmartphone, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(4);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map form_factor Tablet to TABLET', (done) => {
        const wurflTablet = { ...WURFL, form_factor: 'Tablet' };
        const cachedData = { WURFL: wurflTablet, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(5);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map form_factor Smart-TV to CONNECTED_TV', (done) => {
        const wurflSmartTV = { ...WURFL, form_factor: 'Smart-TV' };
        const cachedData = { WURFL: wurflSmartTV, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(3);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map form_factor Other Non-Mobile to CONNECTED_DEVICE', (done) => {
        const wurflOtherNonMobile = { ...WURFL, form_factor: 'Other Non-Mobile' };
        const cachedData = { WURFL: wurflOtherNonMobile, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(6);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should map form_factor Other Mobile to MOBILE_OR_TABLET', (done) => {
        const wurflOtherMobile = { ...WURFL, form_factor: 'Other Mobile' };
        const cachedData = { WURFL: wurflOtherMobile, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.equal(1);
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should return undefined when form_factor is missing', (done) => {
        const wurflNoFormFactor = { ...WURFL };
        delete wurflNoFormFactor.form_factor;
        const cachedData = { WURFL: wurflNoFormFactor, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.be.undefined;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });

      it('should return undefined for unknown form_factor', (done) => {
        const wurflUnknownFormFactor = { ...WURFL, form_factor: 'UnknownDevice' };
        const cachedData = { WURFL: wurflUnknownFormFactor, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        const callback = () => {
          expect(reqBidsConfigObj.ortb2Fragments.global.device.devicetype).to.be.undefined;
          done();
        };

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});
      });
    });

    describe('LCE Error Handling', function () {
      beforeEach(function () {
        // Setup empty cache to force LCE
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};
      });

      it('should set LCE_ERROR enrichment type when LCE device detection throws error', (done) => {
        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });

        const callback = () => {
          const device = reqBidsConfigObj.ortb2Fragments.global.device;

          // Should have minimal fallback data
          expect(device.js).to.equal(1);

          // UA-dependent fields should not be set when error occurs
          expect(device.devicetype).to.be.undefined;
          expect(device.os).to.be.undefined;

          // Trigger auction to verify enrichment type in beacon
          const auctionDetails = {
            bidsReceived: [
              { requestId: 'req1', bidderCode: 'bidder1', adUnitCode: 'ad1', cpm: 1.5, currency: 'USD' }
            ],
            adUnits: [
              {
                code: 'ad1',
                bids: [{ bidder: 'bidder1' }]
              }
            ]
          };

          endAuction(auctionDetails, { params: {} }, null);

          // Check beacon was sent with lcefailed enrichment type
          expect(sendBeaconStub.calledOnce).to.be.true;
          const beaconCall = sendBeaconStub.getCall(0);
          const payload = JSON.parse(beaconCall.args[1]);
          expect(payload).to.have.property('enrichment', 'lcefailed');

          done();
        };

        // Stub _getDeviceInfo to throw an error
        const originalGetDeviceInfo = window.navigator.userAgent;
        Object.defineProperty(window.navigator, 'userAgent', {
          get: () => {
            throw new Error('User agent access failed');
          },
          configurable: true
        });

        wurflSubmodule.getBidRequestData(reqBidsConfigObj, callback, { params: {} }, {});

        // Restore
        Object.defineProperty(window.navigator, 'userAgent', {
          value: originalGetDeviceInfo,
          configurable: true
        });
      });
    });

    describe('onAuctionEndEvent: SUA in beacon payload', () => {
      const mockSUA = {
        source: 2,
        platform: { brand: 'Android', version: ['13', '0', '0'] },
        browsers: [{ brand: 'Chromium', version: ['130', '0', '6723', '58'] }],
        mobile: 1,
        model: 'Pixel 5',
        architecture: 'arm',
        bitness: '64'
      };

      beforeEach(() => {
        reqBidsConfigObj.ortb2Fragments.global.device = {};
        reqBidsConfigObj.ortb2Fragments.bidder = {};

        sandbox.stub(prebidGlobalModule, 'getGlobal').returns({
          getHighestCpmBids: () => []
        });
      });

      afterEach(() => {
        __testing__.setResolvedSUA(null);
        __testing__.setSuaPromise(null);
      });

      it('should include SUA in beacon payload when resolvedSUA is populated', () => {
        // The beacon path is synchronous: it reads resolvedSUA, which is primed by
        // the suaPromise chain started in getBidRequestData. For this unit test we
        // seed it directly to exercise the beacon code path without timing concerns.
        __testing__.setResolvedSUA(mockSUA);

        const cachedData = { WURFL, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const auctionDetails = {
          bidsReceived: [],
          adUnits: [{ code: 'ad1', bids: [{ bidder: 'bidder1' }] }]
        };

        endAuction(auctionDetails, { params: {} }, {});

        expect(sendBeaconStub.calledOnce).to.be.true;
        const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
        expect(payload).to.have.property('sua');
        expect(payload.sua).to.deep.equal(mockSUA);
      });

      it('should set sua to null in beacon payload when resolvedSUA is unavailable', () => {
        // resolvedSUA is null by default (reset by init()). This also covers the
        // pathological case where the suaPromise has not resolved before auction end.

        const cachedData = { WURFL, wurfl_pbjs };
        sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'hasLocalStorage').returns(true);

        const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

        const auctionDetails = {
          bidsReceived: [],
          adUnits: [{ code: 'ad1', bids: [{ bidder: 'bidder1' }] }]
        };

        endAuction(auctionDetails, { params: {} }, {});

        expect(sendBeaconStub.calledOnce).to.be.true;
        const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
        expect(payload).to.have.property('sua', null);
      });
    });

    // Targeted tests for defensive/edge branches flagged as uncovered by the PR's
    // coverage report. Grouped here to keep the additions easy to review.
    describe('branch coverage', () => {
      afterEach(() => {
        __testing__.setSuaPromise(null);
        __testing__.setResolvedSUA(null);
      });

      describe('storage and async load fallbacks', () => {
        beforeEach(() => {
          // Deterministic async load: SUA already resolved (no navigator.userAgentData call).
          __testing__.setSuaPromise(Promise.resolve(null));
          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};
        });

        it('uses LCE and skips the cache write when localStorage is unavailable', (done) => {
          sandbox.stub(storage, 'hasLocalStorage').returns(false);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(false);
          const setStub = sandbox.stub(storage, 'setDataInLocalStorage');

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            setTimeout(() => {
              // getObjectFromStorage short-circuits (no storage) and setObjectToStorage
              // never reaches setDataInLocalStorage.
              expect(setStub.called).to.be.false;
              done();
            }, 0);
          }, { params: {} }, {});
        });

        it('falls back to LCE when the cached payload is not valid JSON', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns('{ not-valid-json');
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          sandbox.stub(storage, 'setDataInLocalStorage');

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            // Parse error is swallowed and LCE enrichment still runs.
            expect(reqBidsConfigObj.ortb2Fragments.global.device.js).to.equal(1);
            setTimeout(done, 0);
          }, { params: {} }, {});
        });

        it('swallows errors raised while writing the WURFL cache', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          const setStub = sandbox.stub(storage, 'setDataInLocalStorage').throws(new Error('quota exceeded'));

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            setTimeout(() => {
              expect(setStub.called).to.be.true;
              done();
            }, 0);
          }, { params: {} }, {});
        });

        it('logs an error when the async WURFL.js response has no wurfl_pbjs', (done) => {
          window.WURFLPromises = { complete: Promise.resolve({ WURFL }) };
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          const setStub = sandbox.stub(storage, 'setDataInLocalStorage');

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            setTimeout(() => {
              // Missing wurfl_pbjs → the response is rejected and no cache write happens.
              expect(setStub.called).to.be.false;
              done();
            }, 0);
          }, { params: {} }, {});
        });

        it('handles a rejected async WURFL.js completion promise', (done) => {
          window.WURFLPromises = { complete: Promise.reject(new Error('network error')) };
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          sandbox.stub(storage, 'setDataInLocalStorage');

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            setTimeout(done, 0);
          }, { params: {} }, {});
        });

        it('loads WURFL.js without SUA when the SUA promise rejects', (done) => {
          __testing__.setSuaPromise(Promise.reject(new Error('sua unavailable')));
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          sandbox.stub(storage, 'setDataInLocalStorage');

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            setTimeout(() => {
              // The rejected SUA promise is swallowed and the script still loads.
              expect(fetchExternalScriptStub.called).to.be.true;
              done();
            }, 0);
          }, { params: {} }, {});
        });

        it('swallows synchronous errors thrown while loading WURFL.js', (done) => {
          // Removing WURFLPromises makes the load callback throw synchronously.
          window.WURFLPromises = undefined;
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            setTimeout(done, 0);
          }, { params: {} }, {});
        });
      });

      describe('enrichment edge cases', () => {
        beforeEach(() => {
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};
        });

        it('does not overwrite device fields already set by the publisher', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs }));
          reqBidsConfigObj.ortb2Fragments.global.device = { make: 'PublisherMake' };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            expect(reqBidsConfigObj.ortb2Fragments.global.device.make).to.equal('PublisherMake');
            done();
          }, { params: {} }, {});
        });

        it('skips FPD enrichment when the global ortb2 fragment is missing', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs }));
          const req = {
            adUnits: [{ bids: [{ bidder: 'bidder1' }] }],
            ortb2Fragments: { bidder: {} }
          };

          wurflSubmodule.getBidRequestData(req, () => {
            // No global fragment to enrich: nothing thrown, bidder still processed.
            expect(req.ortb2Fragments.global).to.be.undefined;
            expect(req.ortb2Fragments.bidder.bidder1).to.exist;
            done();
          }, { params: {} }, {});
        });

        it('coerces empty WURFL numeric capabilities to undefined', (done) => {
          const cachedData = {
            WURFL: { ...WURFL, density_class: '', ajax_support_javascript: '' },
            wurfl_pbjs
          };
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify(cachedData));

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            const device = reqBidsConfigObj.ortb2Fragments.global.device;
            expect(device).to.not.have.property('pxratio');
            expect(device).to.not.have.property('js');
            done();
          }, { params: {} }, {});
        });

        it('handles a cached response with no caps array', (done) => {
          const { caps, ...pbjsNoCaps } = wurfl_pbjs;
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs: pbjsNoCaps }));

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            const device = reqBidsConfigObj.ortb2Fragments.global.device;
            // No caps to resolve → empty ext.wurfl, and the bidder still gets a device object.
            expect(device.ext.wurfl).to.deep.equal({});
            expect(reqBidsConfigObj.ortb2Fragments.bidder.bidder1.device).to.exist;
            done();
          }, { params: {} }, {});
        });
      });

      describe('LCE device detection for additional user agents', () => {
        let originalUserAgent;

        const setUA = (value) => {
          Object.defineProperty(navigator, 'userAgent', { value, configurable: true, writable: true });
        };

        beforeEach(() => {
          __testing__.setSuaPromise(Promise.resolve(null));
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          sandbox.stub(storage, 'setDataInLocalStorage');
          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};
          originalUserAgent = navigator.userAgent;
        });

        afterEach(() => {
          setUA(originalUserAgent);
        });

        const expectDevice = (ua, assertions) => (done) => {
          setUA(ua);
          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            assertions(reqBidsConfigObj.ortb2Fragments.global.device);
            setTimeout(done, 0);
          }, { params: {} }, {});
        };

        it('parses iOS 26 iPhone user agents', expectDevice(
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
          (device) => {
            expect(device.os).to.equal('iOS');
            expect(device.osv).to.equal('26.0');
          }
        ));

        it('parses iPadOS 26 user agents', expectDevice(
          'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
          (device) => {
            expect(device.os).to.equal('iPadOS');
            expect(device.osv).to.equal('26.0');
          }
        ));

        it('handles Android user agents without a version number', expectDevice(
          'Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
          (device) => {
            expect(device.os).to.equal('Android');
            expect(device.devicetype).to.equal(4); // PHONE
            expect(device.osv).to.equal('');
          }
        ));

        it('detects Android tablets (no "Mobile" token)', expectDevice(
          'Mozilla/5.0 (Linux; Android 12; SM-T500) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          (device) => {
            expect(device.os).to.equal('Android');
            expect(device.devicetype).to.equal(5); // TABLET
          }
        ));

        it('parses ChromeOS user agents', expectDevice(
          'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          (device) => {
            expect(device.os).to.equal('ChromeOS');
            expect(device.osv).to.equal('14541.0.0');
          }
        ));

        it('parses Tizen smart-TV user agents', expectDevice(
          'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) 76.0.3809.146 TV Safari/537.36',
          (device) => {
            expect(device.os).to.equal('Tizen');
            expect(device.osv).to.equal('6.0');
            expect(device.devicetype).to.equal(3); // CONNECTED_TV
          }
        ));

        it('parses Roku set-top-box user agents', expectDevice(
          // Synthetic UA crafted to exercise the Roku OS version regex.
          'Roku/DVP 9C 1.2.3/4.5.6',
          (device) => {
            expect(device.os).to.equal('Roku OS');
            expect(device.osv).to.equal('4.5.6');
          }
        ));

        it('parses PlayStation 4 user agents', expectDevice(
          'Mozilla/5.0 (PlayStation 4/8.03) AppleWebKit/605.1.15 (KHTML, like Gecko)',
          (device) => {
            expect(device.os).to.equal('PlayStation OS');
            expect(device.osv).to.equal('8.03');
          }
        ));

        it('parses PlayStation 3 user agents', expectDevice(
          // Synthetic UA crafted to exercise the PS3 version regex fallback.
          'Mozilla/5.0 (PLAYSTATION 3 4.80)',
          (device) => {
            expect(device.os).to.equal('PlayStation OS');
            expect(device.osv).to.equal('4.80');
          }
        ));
      });

      describe('beacon edge cases', () => {
        beforeEach(() => {
          sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
          sandbox.stub(storage, 'hasLocalStorage').returns(true);
          sandbox.stub(prebidGlobalModule, 'getGlobal').returns({ getHighestCpmBids: () => [] });
          reqBidsConfigObj.ortb2Fragments.global.device = {};
          reqBidsConfigObj.ortb2Fragments.bidder = {};
        });

        const auctionDetails = { bidsReceived: [], adUnits: [] };

        it('applies probabilistic sampling when the rate is between 0 and 100', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs: { ...wurfl_pbjs, sampling_rate: 50 } }));
          sandbox.stub(Math, 'random').returns(0.1); // 10 < 50 → beacon sent
          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            endAuction(auctionDetails, { params: {} }, {});
            expect(sendBeaconStub.calledOnce).to.be.true;
            done();
          }, { params: {} }, {});
        });

        it('returns NO consent when GDPR applies but vendorData carries no purpose', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs }));
          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          const userConsent = { gdpr: { gdprApplies: true, vendorData: {} } };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            endAuction(auctionDetails, { params: {} }, userConsent);
            const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
            expect(payload).to.have.property('consent_class', 0);
            done();
          }, { params: {} }, {});
        });

        it('sets the error consent class when consent evaluation throws', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs }));
          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          // Enumerable getter that throws, forcing getConsentClass into its catch.
          const userConsent = {};
          Object.defineProperty(userConsent, 'coppa', { enumerable: true, get() { throw new Error('boom'); } });

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            endAuction(auctionDetails, { params: {} }, userConsent);
            const payload = JSON.parse(sendBeaconStub.getCall(0).args[1]);
            expect(payload).to.have.property('consent_class', -1); // CONSENT_CLASS.ERROR
            done();
          }, { params: {} }, {});
        });

        it('uses the configured statsHost override for the beacon URL', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs }));
          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          const cfg = { params: { statsHost: 'https://custom-stats.example.com' } };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            endAuction(auctionDetails, cfg, {});
            expect(sendBeaconStub.getCall(0).args[0]).to.equal('https://custom-stats.example.com/v2/prebid/stats');
            done();
          }, cfg, {});
        });

        it('aborts the beacon when the statsHost is not a valid URL', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs }));
          const sendBeaconStub = sandbox.stub(dep, 'sendBeacon').returns(true);
          const cfg = { params: { statsHost: 'not a valid url' } };

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            endAuction(auctionDetails, cfg, {});
            expect(sendBeaconStub.called).to.be.false;
            done();
          }, cfg, {});
        });

        it('logs when the fetch fallback beacon rejects', (done) => {
          sandbox.stub(storage, 'getDataFromLocalStorage').returns(JSON.stringify({ WURFL, wurfl_pbjs }));
          sandbox.stub(dep, 'sendBeacon').returns(false);
          const fetchStub = sandbox.stub(dep, 'fetch').returns(Promise.reject(new Error('offline')));

          wurflSubmodule.getBidRequestData(reqBidsConfigObj, () => {
            endAuction(auctionDetails, { params: {} }, {});
            expect(fetchStub.calledOnce).to.be.true;
            setTimeout(done, 0); // let the rejected promise's .catch run
          }, { params: {} }, {});
        });
      });
    });
  });
});
