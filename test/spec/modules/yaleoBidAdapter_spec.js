import { cloneDeep } from "lodash";
import sinon from 'sinon';
import { config } from "src/config.js";
import * as utils from "src/utils.js";
import { spec } from "../../../modules/yaleoBidAdapter.ts";

const PLACEMENT_ID = '9c752583-d856-4b44-a227-c0ce6c7a8cfa';

const bannerBidRequestBase = {
  adUnitCode: 'banner-ad-unit-code',
  auctionId: 'banner-auction-id',
  bidId: 'banner-bid-id',
  bidder: 'yaleo',
  bidderRequestId: 'banner-bidder-request-id',
  mediaTypes: { banner: [[300, 250]] },
  params: { placementId: PLACEMENT_ID },
};

const bannerServerResponseBase = {
  body: {
    id: 'banner-server-response-id',
    seatbid: [
      {
        bid: [
          {
            id: 'banner-seatbid-bid-id',
            impid: 'banner-bid-id',
            price: 0.05,
            adm: '<div>banner-ad</div>',
            adid: 'banner-ad-id',
            adomain: ['audienzz.com', 'yaleo.com'],
            iurl: 'iurl',
            cid: 'banner-campaign-id',
            crid: 'banner-creative-id',
            cat: [],
            w: 300,
            h: 250,
            mtype: 1,
          },
        ],
        seat: 'yaleo',
      },
    ],
    cur: 'USD',
  },
};

describe('Yaleo bid adapter', () => {
  let bannerBidRequest;

  beforeEach(() => {
    bannerBidRequest = cloneDeep(bannerBidRequestBase);
  });

  describe('spec', () => {
    it('checks that spec has required properties', () => {
      expect(spec).to.have.property('code', 'yaleo');
      expect(spec).to.have.property('supportedMediaTypes').that.includes('banner');
      expect(spec).to.have.property('isBidRequestValid').that.is.a('function');
      expect(spec).to.have.property('buildRequests').that.is.a('function');
      expect(spec).to.have.property('interpretResponse').that.is.a('function');
      expect(spec).to.have.property('gvlid').that.equals(783);
    });
  });

  describe('isBidRequestValid', () => {
    it('returns true when all params are specified', () => {
      bannerBidRequest.params = {
        placementId: PLACEMENT_ID,
        maxCpm: 5.00,
        memberId: 12345,
        forceDarkTheme: true,
      };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.true;
    });

    it('returns true when required params are specified', () => {
      bannerBidRequest.params = { placementId: PLACEMENT_ID };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.true;
    });

    it('returns false when params are empty', () => {
      bannerBidRequest.params = {};
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when params are not specified', () => {
      bannerBidRequest.params = undefined;
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returnsfalse when required params are not specified', () => {
      bannerBidRequest.params = { wrongParam: '12345' };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when placementId is a number', () => {
      bannerBidRequest.params = { placementId: 12345 };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when placementId is a boolean', () => {
      bannerBidRequest.params = { placementId: true };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when placementId is an object', () => {
      bannerBidRequest.params = { placementId: {} };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when placementId is an array', () => {
      bannerBidRequest.params = { placementId: [] };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when placementId is undefined', () => {
      bannerBidRequest.params = { placementId: undefined };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when placementId is null', () => {
      bannerBidRequest.params = { placementId: null };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    it('returns false when placementId is an empty string', () => {
      bannerBidRequest.params = { placementId: '' };
      expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
    });

    describe('invalid params', () => {
      const describeValue = (value) => (typeof value === 'string' ? `"${value}"` : String(value));
      let logWarnStub;

      beforeEach(() => {
        logWarnStub = sinon.stub(utils, 'logWarn');
      });

      afterEach(() => {
        logWarnStub.restore();
      });

      [
        { placementId: PLACEMENT_ID },
        { placementId: PLACEMENT_ID.toUpperCase() },
        { placementId: ` ${PLACEMENT_ID} ` },
        { placementId: PLACEMENT_ID, memberId: 1, maxCpm: 0, forceDarkTheme: false },
        { placementId: PLACEMENT_ID, memberId: 3927, maxCpm: 5.5, forceDarkTheme: true },
      ].forEach((params) => {
        it(`accepts the bid without a warning: ${JSON.stringify(params)}`, () => {
          bannerBidRequest.params = params;
          expect(spec.isBidRequestValid(bannerBidRequest)).to.be.true;
          sinon.assert.notCalled(logWarnStub);
        });
      });

      ['', ' ', '12345', `${PLACEMENT_ID}0`, PLACEMENT_ID.replace(/-/g, ''), 'zz752583-d856-4b44-a227-c0ce6c7a8cfa'].forEach((placementId) => {
        it(`rejects the bid and warns when placementId is not a UUID: "${placementId}"`, () => {
          bannerBidRequest.params = { placementId };
          expect(spec.isBidRequestValid(bannerBidRequest)).to.be.false;
          sinon.assert.calledOnceWithExactly(logWarnStub, `yaleo: placementId must be a UUID, got "${placementId}"`);
        });
      });

      [
        ['memberId', [0, -1, 1.5, NaN, '3927', null, true]],
        ['maxCpm', [-0.01, NaN, Infinity, '5', null]],
        ['forceDarkTheme', ['true', 1, null]],
      ].forEach(([param, values]) => {
        values.forEach((value) => {
          it(`accepts the bid but warns when ${param} is ${describeValue(value)}`, () => {
            bannerBidRequest.params = { placementId: PLACEMENT_ID, [param]: value };
            expect(spec.isBidRequestValid(bannerBidRequest)).to.be.true;
            sinon.assert.calledOnce(logWarnStub);
            expect(logWarnStub.firstCall.args[0]).to.include(`yaleo: ${param} must be`);
          });
        });
      });

      it('warns only about the invalid value', () => {
        bannerBidRequest.params = { placementId: PLACEMENT_ID, memberId: 0 };
        expect(spec.isBidRequestValid(bannerBidRequest)).to.be.true;
        sinon.assert.calledOnceWithExactly(logWarnStub, 'yaleo: memberId must be a positive integer, got "0"');
      });

      it('warns once per invalid optional param', () => {
        bannerBidRequest.params = { placementId: PLACEMENT_ID, memberId: 0, maxCpm: -1, forceDarkTheme: 'true' };
        expect(spec.isBidRequestValid(bannerBidRequest)).to.be.true;
        sinon.assert.callCount(logWarnStub, 3);
      });
    });
  });

  describe('buildRequests', () => {
    afterEach(() => {
      config.resetConfig();
    });

    it('creates a valid banner bid request', () => {
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
        ortb2: {
          site: {
            page: 'http://example.com',
          }
        }
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);

      expect(request.method).to.equal('POST');
      expect(request.url).to.equal('https://bidder.yaleo.com/prebid');
      expect(request.data.imp.length).to.equal(1);
      expect(request.data.imp[0]).to.have.property('banner');
      expect(request.data.site.page).to.be.equal('http://example.com');
    });

    it('uses the production endpoint by default', () => {
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);

      expect(request.url).to.equal('https://bidder.yaleo.com/prebid');
    });

    it('overrides the endpoint via yaleo.endpoint config for an approved Yaleo host', () => {
      config.setConfig({ yaleo: { endpoint: 'https://dev-bidder.yaleo.com/prebid' } });
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);

      expect(request.url).to.equal('https://dev-bidder.yaleo.com/prebid');
    });

    it('ignores an endpoint override that is not a Yaleo host', () => {
      config.setConfig({ yaleo: { endpoint: 'https://bidder.example.com/prebid' } });
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);

      expect(request.url).to.equal('https://bidder.yaleo.com/prebid');
    });

    it('ignores a non-HTTPS endpoint override', () => {
      config.setConfig({ yaleo: { endpoint: 'http://bidder.yaleo.com/prebid' } });
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);

      expect(request.url).to.equal('https://bidder.yaleo.com/prebid');
    });

    it('ignores an unapproved Yaleo subdomain override', () => {
      config.setConfig({ yaleo: { endpoint: 'https://anything.yaleo.com/prebid' } });
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);

      expect(request.url).to.equal('https://bidder.yaleo.com/prebid');
    });

    describe('test mode', () => {
      let getParameterByNameStub;

      const buildRequest = (ortb2) => spec.buildRequests([bannerBidRequest], {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
        ortb2,
      });

      const setTestQueryParam = (value) => {
        getParameterByNameStub = sinon.stub(utils, 'getParameterByName')
          .callsFake((name) => (name === 'yaleo_test' ? value : ''));
      };

      afterEach(() => {
        getParameterByNameStub?.restore();
        getParameterByNameStub = undefined;
      });

      ['true', 'TRUE', 'True'].forEach((value) => {
        it(`sets test: 1 when the page URL has yaleo_test=${value}`, () => {
          setTestQueryParam(value);

          expect(buildRequest().data.test).to.equal(1);
        });
      });

      ['', 'false', '1'].forEach((value) => {
        it(`does not flag the request as a test when yaleo_test is "${value}"`, () => {
          setTestQueryParam(value);

          expect(buildRequest().data.test).to.not.equal(1);
        });
      });

      it('does not flag the request as a test in Prebid.js debug mode', () => {
        config.setConfig({ debug: true });

        const request = buildRequest();

        expect(request.data.test).to.not.equal(1);
        expect(request.data.ext.prebid.debug).to.be.true;
      });

      it('keeps test: 1 set through ortb2', () => {
        expect(buildRequest({ test: 1 }).data.test).to.equal(1);
      });

      it('keeps test: 1 set through ortb2 when yaleo_test=false', () => {
        setTestQueryParam('false');

        expect(buildRequest({ test: 1 }).data.test).to.equal(1);
      });

      it('sets test: 1 when yaleo_test=true and ortb2 sets test: 0', () => {
        setTestQueryParam('true');

        expect(buildRequest({ test: 0 }).data.test).to.equal(1);
      });
    });

    it('checks that all params are passed to the request', () => {
      bannerBidRequest.params = {
        placementId: PLACEMENT_ID,
        maxCpm: 5.00,
        memberId: 12345,
        forceDarkTheme: true,
      };
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);
      const yaleoParams = request.data.imp[0].ext.prebid.bidder.yaleo;

      expect(yaleoParams.placementId).to.equal(PLACEMENT_ID);
      expect(yaleoParams.maxCpm).to.equal(5.00);
      expect(yaleoParams.memberId).to.equal(12345);
      expect(yaleoParams.forceDarkTheme).to.be.true;
    });
  });

  it('checks that only specified params are passed to the request', () => {
    bannerBidRequest.params = {
      placementId: PLACEMENT_ID,
    };

    const bidderRequest = {
      bids: [bannerBidRequest],
      auctionId: bannerBidRequest.auctionId,
      bidderRequestId: bannerBidRequest.bidderRequestId,
    };

    const request = spec.buildRequests([bannerBidRequest], bidderRequest);
    const yaleoParams = request.data.imp[0].ext.prebid.bidder.yaleo;

    expect(yaleoParams).to.deep.equal({ placementId: PLACEMENT_ID });
  });

  describe('interpretResponse', () => {
    let bannerServerResponse;
    beforeEach(() => {
      bannerServerResponse = cloneDeep(bannerServerResponseBase);
    });

    it('parses banner bid response correctly', () => {
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      const request = spec.buildRequests([bannerBidRequest], bidderRequest);
      const response = spec.interpretResponse(bannerServerResponse, request);

      expect(response).to.have.property('bids');
      expect(response.bids.length).to.be.equal(1);
      expect(response.bids[0].cpm).to.equal(0.05);
      expect(response.bids[0].currency).to.equal('USD');
      expect(response.bids[0].mediaType).to.equal('banner');
      expect(response.bids[0].width).to.equal(300);
      expect(response.bids[0].height).to.equal(250);
      expect(response.bids[0].creativeId).to.equal('banner-creative-id');
      expect(response.bids[0].ad).to.equal('<div>banner-ad</div>');
      expect(response.bids[0].bidderCode).to.equal('yaleo');
      expect(response.bids[0].meta.advertiserDomains).to.deep.equal(['audienzz.com', 'yaleo.com']);
      expect(response.bids[0].netRevenue).to.be.true;
      expect(response.bids[0].ttl).to.equal(300);
    });
  });

  describe('getUserSyncs', () => {
    const CONSENT_STRING = 'CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA';
    const PIXEL_ENABLED = { iframeEnabled: false, pixelEnabled: true };
    const PROD_SYNC_URL = `https://ib.adnxs.com/getuid?https%3A%2F%2Fbidder.yaleo.com%2Fsetuid%3Fgdpr%3D1%26gdpr_consent%3D${CONSENT_STRING}%26uid%3D%24UID`;

    const getUidUrl = (setUidQuery, host = 'bidder.yaleo.com') =>
      `https://ib.adnxs.com/getuid?${encodeURIComponent(`https://${host}/setuid?${setUidQuery}&uid=$UID`)}`;

    const gdprConsentWith = ({ purposeOne = true, audienzz = true, xandr = true, restrictions = {}, ...rest } = {}) => ({
      gdprApplies: true,
      consentString: CONSENT_STRING,
      vendorData: {
        purpose: { consents: { 1: purposeOne } },
        vendor: { consents: { 32: xandr, 783: audienzz } },
        publisher: { restrictions },
      },
      ...rest,
    });

    let logWarnStub;

    beforeEach(() => {
      logWarnStub = sinon.stub(utils, 'logWarn');
    });

    afterEach(() => {
      logWarnStub.restore();
      config.resetConfig();
    });

    it('returns an image sync to Xandr that redirects to the production /setuid', () => {
      const syncs = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith());

      expect(syncs).to.deep.equal([{ type: 'image', url: PROD_SYNC_URL }]);
    });

    it('sends gdpr=0 without checking consent when GDPR does not apply', () => {
      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], { gdprApplies: false, consentString: CONSENT_STRING });

      expect(sync.url).to.equal(getUidUrl(`gdpr=0&gdpr_consent=${CONSENT_STRING}`));
    });

    it('leaves out gdpr_consent when GDPR does not apply and there is no consent string', () => {
      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], { gdprApplies: false });

      expect(sync.url).to.equal(getUidUrl('gdpr=0'));
    });

    it('leaves out gdpr when gdprApplies is unknown but consent is given', () => {
      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith({ gdprApplies: undefined }));

      expect(sync.url).to.equal(getUidUrl(`gdpr_consent=${CONSENT_STRING}`));
    });

    it('URL-encodes the consent string inside the redirect', () => {
      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith({ consentString: 'a+b=c' }));

      expect(sync.url).to.equal(getUidUrl('gdpr=1&gdpr_consent=a%2Bb%3Dc'));
    });

    it('forwards US privacy when it does not opt out', () => {
      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith(), '1YN-');

      expect(sync.url).to.equal(getUidUrl(`gdpr=1&gdpr_consent=${CONSENT_STRING}&us_privacy=1YN-`));
    });

    it('forwards the GPP string and its applicable sections', () => {
      const gppConsent = { gppString: 'DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA', applicableSections: [2, 7] };

      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith(), null, gppConsent);

      expect(sync.url).to.equal(getUidUrl(`gdpr=1&gdpr_consent=${CONSENT_STRING}&gpp=${gppConsent.gppString}&gpp_sid=2%2C7`));
    });

    it('syncs when the publisher only requires consent for purpose 1 or restricts other purposes', () => {
      const restrictions = { 1: { 32: 1, 783: 1 }, 2: { 32: 0 } };

      const syncs = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith({ restrictions }));

      expect(syncs).to.deep.equal([{ type: 'image', url: PROD_SYNC_URL }]);
    });

    [
      ['image syncs are not allowed', { syncOptions: { iframeEnabled: true, pixelEnabled: false } }],
      ['there is no consent data', { gdpr: null }],
      ['GDPR applies without a consent string', { gdpr: gdprConsentWith({ consentString: '' }) }],
      ['gdprApplies is unknown without consent data', { gdpr: { consentString: CONSENT_STRING } }],
      ['purpose 1 has no consent', { gdpr: gdprConsentWith({ purposeOne: false }) }],
      ['Audienzz has no vendor consent', { gdpr: gdprConsentWith({ audienzz: false }) }],
      ['Xandr has no vendor consent', { gdpr: gdprConsentWith({ xandr: false }) }],
      ['the publisher does not allow purpose 1 for Xandr', { gdpr: gdprConsentWith({ restrictions: { 1: { 32: 0 } } }) }],
      ['the publisher requires legitimate interest for purpose 1 for Audienzz', { gdpr: gdprConsentWith({ restrictions: { 1: { 783: 2 } } }) }],
      ['US privacy opts out of sale', { usp: '1YY-' }],
      ['COPPA applies', { coppa: true }],
    ].forEach(([description, overrides]) => {
      it(`returns no syncs when ${description}`, () => {
        const { syncOptions = PIXEL_ENABLED, gdpr = gdprConsentWith(), usp = null, coppa = false } = overrides;

        expect(spec.getUserSyncs(syncOptions, [], gdpr, usp, null, coppa)).to.deep.equal([]);
      });
    });

    it('redirects to the dev /setuid when the dev endpoint is configured', () => {
      config.setConfig({ yaleo: { endpoint: 'https://dev-bidder.yaleo.com/prebid' } });

      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith());

      expect(sync.url).to.equal(getUidUrl(`gdpr=1&gdpr_consent=${CONSENT_STRING}`, 'dev-bidder.yaleo.com'));
    });

    it('redirects to the production /setuid when the endpoint override is not approved', () => {
      config.setConfig({ yaleo: { endpoint: 'https://unapproved.example.com/prebid' } });

      const [sync] = spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith());

      expect(sync.url).to.equal(PROD_SYNC_URL);
    });

    it('warns about an unapproved endpoint override only once across requests and syncs', () => {
      const endpointOverride = 'https://warn-once.example.com/prebid';
      config.setConfig({ yaleo: { endpoint: endpointOverride } });
      const bidderRequest = {
        bids: [bannerBidRequest],
        auctionId: bannerBidRequest.auctionId,
        bidderRequestId: bannerBidRequest.bidderRequestId,
      };

      spec.buildRequests([bannerBidRequest], bidderRequest);
      spec.getUserSyncs(PIXEL_ENABLED, [], gdprConsentWith());
      spec.buildRequests([bannerBidRequest], bidderRequest);

      sinon.assert.calledOnceWithExactly(logWarnStub, `yaleo: ignoring unapproved endpoint override "${endpointOverride}"`);
    });
  });
});
