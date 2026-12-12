import { expect } from 'chai';
import { spec, resetRediadsState, getDebugOptions } from '../../../modules/rediadsBidAdapter.js';
import { config } from '../../../src/config.js';
import { getGlobal } from '../../../src/prebidGlobal.js';

describe('rediads Bid Adapter', function () {
  const BIDDER_CODE = 'rediads';
  const STAGING_ENDPOINT_URL =
    'https://stagingbidding.rediads.com/openrtb2/auction';

  const bidRequest = {
    bidder: BIDDER_CODE,
    params: {
      account_id: '12345',
    },
    mediaTypes: {
      banner: {
        sizes: [
          [300, 250],
          [728, 90],
        ],
      },
    },
    adUnitCode: 'adunit-code',
    bidId: '2ab03f1234',
    auctionId: '123456789',
  };

  const bidderRequest = {
    bidderCode: BIDDER_CODE,
    refererInfo: {
      referer: 'http://example.com',
    },
  };

  const resetHash = (originalHash) => {
    // Reset the hash, ensuring no trailing #
    if (originalHash) {
      location.hash = originalHash;
    } else {
      history.replaceState(null, '', location.pathname + location.search);
    }
  };

  describe('isBidRequestValid', function () {
    it('should return true for valid bid requests', function () {
      expect(spec.isBidRequestValid(bidRequest)).to.equal(true);
    });

    it('should return false if account_id is missing', function () {
      const invalidBid = { ...bidRequest, params: {} };
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    it('should build a valid request with correct data', function () {
      const requests = spec.buildRequests([bidRequest], bidderRequest);
      expect(requests).to.be.an('array').that.is.not.empty;

      const request = requests[0];
      expect(request.method).to.equal('POST');
      expect(request.url).that.is.not.empty;

      const sitePublisherId = request?.data?.site?.publisher?.id;
      const appPublisherId = request?.data?.app?.publisher?.id;
      const accountId = request?.data?.ext?.rediads?.params?.account_id;
      expect(sitePublisherId || appPublisherId || accountId).to.be.ok;
    });

    it('should include test flag if testBidsRequested is true', function () {
      const originalHash = location.hash;
      location.hash = '#rediads-test-bids';

      const requests = spec.buildRequests([bidRequest], bidderRequest);
      expect(requests[0].data.test).to.equal(1);

      resetHash(originalHash);
    });

    it('should set staging environtment if stagingEnvRequested is true', function () {
      const originalHash = location.hash;
      location.hash = '#rediads-staging';

      const requests = spec.buildRequests([bidRequest], bidderRequest);
      expect(requests[0].url).to.equal(STAGING_ENDPOINT_URL);

      resetHash(originalHash);
    });
  });

  describe('interpretResponse', function () {
    it('should interpret and return valid bid responses for banner bid', function () {
      const serverResponse = {
        body: {
          seatbid: [
            {
              bid: [
                {
                  price: 1.23,
                  impid: '2ab03f1234',
                  adm: '<div>Ad</div>',
                  crid: 'creative123',
                  w: 123,
                  h: 321,
                },
              ],
            },
          ],
        },
      };
      const requestObj = spec.buildRequests([bidRequest], bidderRequest);
      const bids = spec.interpretResponse(serverResponse, requestObj[0]);
      expect(bids).to.be.an('array').that.is.not.empty;

      const bid = bids[0];
      expect(bid).to.include({
        requestId: '2ab03f1234',
        cpm: 1.23,
        creativeId: 'creative123',
        width: 123,
        height: 321,
        ad: '<div>Ad</div>',
      });
      expect(bid.mediaType).to.equal('banner');
    });

    it('should return an empty array for invalid responses', function () {
      const invalidResponse = { body: {} };
      const updatedBidRequest = { ...bidRequest, params: undefined };
      const requestObj = spec.buildRequests([updatedBidRequest], bidderRequest);
      const bids = spec.interpretResponse(invalidResponse, requestObj[0]);
      expect(bids).to.be.an('array').that.is.empty;
    });
  });

  describe('Miscellaneous', function () {
    it('should support multiple media types', function () {
      expect(spec.supportedMediaTypes).to.include.members([
        'banner',
        'native',
        'video',
      ]);
    });
  });
});

describe('rediads Bid Adapter: enrichment, user sync, gzip and debug', function () {
  const bannerReq = (over = {}) => ({
    bidder: 'rediads',
    params: { account_id: '251102' },
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    adUnitCode: 'div-rw-test',
    bidId: 'b1',
    auctionId: 'a1',
    ...over,
  });
  const bidderRequest = (ortb2 = {}) => ({
    bidderCode: 'rediads',
    auctionId: 'a1',
    pageViewId: 'pv-1',
    refererInfo: { page: 'https://example.com/a', referer: 'https://example.com/a' },
    ortb2,
  });

  beforeEach(function () {
    resetRediadsState();
    config.resetConfig();
    getGlobal().bidderSettings = {};
  });
  afterEach(function () {
    config.resetConfig();
    getGlobal().bidderSettings = {};
  });

  describe('isBidRequestValid', function () {
    it('accepts a numeric account_id', function () {
      expect(spec.isBidRequestValid(bannerReq({ params: { account_id: 251102 } }))).to.equal(true);
    });
    it('rejects an empty account_id and an object slot', function () {
      expect(spec.isBidRequestValid(bannerReq({ params: { account_id: ' ' } }))).to.equal(false);
      expect(spec.isBidRequestValid(bannerReq({ params: { account_id: '1', slot: {} } }))).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    it('keeps ortb2 site.content (upstream wiped it)', function () {
      const [req] = spec.buildRequests([bannerReq()], bidderRequest({ site: { content: { language: 'hi' } } }));
      expect(req.data.site.content.language).to.equal('hi');
    });

    it('sets publisher id as a string, tagid from slot, adapter version and pageViewId', function () {
      const [req] = spec.buildRequests([bannerReq({ params: { account_id: 251102, slot: 77 } })], bidderRequest());
      expect(req.data.site.publisher.id).to.equal('251102');
      expect(req.data.imp[0].tagid).to.equal('77');
      expect(req.data.ext.rediads.adapterVersion).to.match(/^pbjs-/);
      expect(req.data.ext.rediads.pageViewId).to.equal('pv-1');
    });

    it('fills page title only when the publisher did not send one', function () {
      const old = document.title;
      document.title = 'Test page title';
      let [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(req.data.site.content.title).to.equal('Test page title');
      [req] = spec.buildRequests([bannerReq()], bidderRequest({ site: { content: { title: 'Pub title' } } }));
      expect(req.data.site.content.title).to.equal('Pub title');
      document.title = old;
    });

    it('uses the canonical URL from refererInfo, not from the page', function () {
      const link = document.createElement('link');
      link.rel = 'canonical';
      link.href = 'https://example.com/real-address';
      document.head.appendChild(link);
      try {
        const br = bidderRequest();
        br.refererInfo.canonicalUrl = 'https://example.com/masked';
        let [req] = spec.buildRequests([bannerReq()], br);
        expect(req.data.site.content.url).to.equal('https://example.com/masked');
        [req] = spec.buildRequests([bannerReq()], bidderRequest());
        expect(req.data.site.content?.url).to.equal(undefined);
      } finally {
        document.head.removeChild(link);
      }
    });

    it('keeps a refresh_count the publisher sent', function () {
      const r = bannerReq({ ortb2Imp: { ext: { data: { refresh_count: 9 } } } });
      const [req] = spec.buildRequests([r], bidderRequest());
      expect(req.data.imp[0].ext.data.refresh_count).to.equal(9);
    });

    it('sets device.js and counts refreshes per ad unit', function () {
      let [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(req.data.device.js).to.equal(1);
      expect(req.data.imp[0].ext.data.refresh_count).to.equal(0);
      [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(req.data.imp[0].ext.data.refresh_count).to.equal(1);
    });

    it('adds banner.pos and in-view % when the ad div exists', function () {
      const div = document.createElement('div');
      div.id = 'div-rw-geo';
      div.style.cssText = 'position:absolute;top:0;left:0;width:300px;height:250px';
      document.body.appendChild(div);
      const [req] = spec.buildRequests([bannerReq({ adUnitCode: 'div-rw-geo' })], bidderRequest());
      expect(req.data.imp[0].banner.pos).to.equal(1);
      expect(req.data.imp[0].ext.data.inview).to.be.a('number');
      document.body.removeChild(div);
    });

    it('does not override a pos the wrapper already set', function () {
      const div = document.createElement('div');
      div.id = 'div-rw-pos';
      document.body.appendChild(div);
      const r = bannerReq({ adUnitCode: 'div-rw-pos', ortb2Imp: { banner: { pos: 7 } } });
      const [req] = spec.buildRequests([r], bidderRequest());
      expect(req.data.imp[0].banner.pos).to.equal(7);
      document.body.removeChild(div);
    });

    it('gzip is off by default and on with bidderSettings.rediads.gzipEnabled', function () {
      let [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(req.options.endpointCompression).to.equal(false);
      getGlobal().bidderSettings = { rediads: { gzipEnabled: true } };
      [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(req.options.endpointCompression).to.equal(true);
    });

    it('uses a valid endpoint sub-domain and ignores an invalid one', function () {
      let [req] = spec.buildRequests([bannerReq({ params: { account_id: '1', endpoint: 'usbidding' } })], bidderRequest());
      expect(req.url).to.equal('https://usbidding.rediads.com/openrtb2/auction');
      [req] = spec.buildRequests([bannerReq({ params: { account_id: '1', endpoint: 'eu.bidding' } })], bidderRequest());
      expect(req.url).to.equal('https://eu.bidding.rediads.com/openrtb2/auction');
      [req] = spec.buildRequests([bannerReq({ params: { account_id: '1', endpoint: 'evil.com/x?' } })], bidderRequest());
      expect(req.url).to.equal('https://bidding.rediads.com/openrtb2/auction');
    });
  });

  describe('debug switch (#rediads_debug=...)', function () {
    let oldHash;
    beforeEach(function () { oldHash = window.location.hash; });
    afterEach(function () { window.location.hash = oldHash; });

    it('reads options in a fixed order, expands all, ignores unknown words', function () {
      expect(getDebugOptions('')).to.deep.equal([]);
      expect(getDebugOptions('#rediads_debug=log,raw,bogus')).to.deep.equal(['raw']);
      expect(getDebugOptions('#rediads_debug=all')).to.deep.equal(['staging', 'test', 'raw']);
      expect(getDebugOptions('#foo#rediads_debug=RAW')).to.deep.equal(['raw']);
    });

    it('keeps the old #rediads-staging and #rediads-test-bids names', function () {
      expect(getDebugOptions('#rediads-staging#rediads-test-bids')).to.deep.equal(['staging', 'test']);
    });

    it('debug off: live endpoint, no test flag, no ext.rediads.debug', function () {
      window.location.hash = '';
      const [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(req.url).to.equal('https://bidding.rediads.com/openrtb2/auction');
      expect(req.data.test).to.not.equal(1);
      expect(req.data.ext.rediads.debug).to.equal(undefined);
    });

    it('staging + test: staging endpoint, test 1, options sent in ext.rediads.debug', function () {
      window.location.hash = '#rediads_debug=staging,test';
      const [req] = spec.buildRequests([bannerReq({ params: { account_id: '1', endpoint: 'usbidding' } })], bidderRequest());
      expect(req.url).to.equal('https://stagingbidding.rediads.com/openrtb2/auction');
      expect(req.data.test).to.equal(1);
      expect(req.data.ext.rediads.debug).to.deep.equal(['staging', 'test']);
    });

    it('raw turns gzip off even when gzipEnabled is true', function () {
      getGlobal().bidderSettings = { rediads: { gzipEnabled: true } };
      window.location.hash = '#rediads_debug=raw';
      const [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(req.options.endpointCompression).to.equal(false);
      expect(req.url).to.equal('https://bidding.rediads.com/openrtb2/auction');
    });
  });

  describe('interpretResponse', function () {
    const respond = (bid) => {
      const [req] = spec.buildRequests([bannerReq({
        mediaTypes: { banner: { sizes: [[300, 250]] }, video: { context: 'outstream', playerSize: [[640, 360]], mimes: ['video/mp4'] } },
      })], bidderRequest());
      return spec.interpretResponse({ body: { seatbid: [{ bid: [{ impid: req.data.imp[0].id, price: 1, crid: 'c', w: 300, h: 250, ...bid }] }] } }, req);
    };

    it('server mtype wins over the adm guess', function () {
      const bids = respond({ mtype: 1, adm: '<VAST version="4.0"></VAST>' });
      expect(bids[0].mediaType).to.equal('banner');
    });

    it('guesses video for VAST with an xml prolog when mtype is missing', function () {
      const bids = respond({ adm: '  <?xml version="1.0"?><VAST version="4.0"></VAST>' });
      expect(bids[0].mediaType).to.equal('video');
      if (FEATURES.VIDEO) expect(bids[0].vastXml).to.contain('<VAST');
    });

    it('returns [] for an empty body', function () {
      const [req] = spec.buildRequests([bannerReq()], bidderRequest());
      expect(spec.interpretResponse({ body: '' }, req)).to.deep.equal([]);
    });
  });

  describe('getUserSyncs', function () {
    it('returns one cookie.html iframe with consent params, once per page', function () {
      spec.buildRequests([bannerReq()], bidderRequest());
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [],
        { gdprApplies: true, consentString: 'CONSENT' },
        '1YNN',
        { gppString: 'GPP', applicableSections: [7, 8] }
      );
      expect(syncs).to.have.length(1);
      expect(syncs[0].type).to.equal('iframe');
      expect(syncs[0].url).to.equal(
        'https://cdn.rediads.com/cookie.html?account_id=251102&gdpr=1&gdpr_consent=CONSENT&us_privacy=1YNN&gpp=GPP&gpp_sid=7%2C8'
      );
      expect(spec.getUserSyncs({ iframeEnabled: true }, [])).to.deep.equal([]);
    });

    it('returns nothing when iframes are not allowed', function () {
      spec.buildRequests([bannerReq()], bidderRequest());
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [])).to.deep.equal([]);
    });
  });
});
