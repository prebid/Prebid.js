import { expect } from 'chai';
import { spec } from 'modules/refinery89BidAdapter.ts';
import { parseUrl } from 'src/utils.js';
import { config } from 'src/config.js';
import 'modules/priceFloors.js';

const ENDPOINT = 'https://pbs.refinery89.com/openrtb2/auction';

function makeBidRequest(params = { websiteId: '1', adUnitId: '787' }, overrides = {}) {
  return {
    bidder: 'refinery89',
    params,
    adUnitCode: 'mobile-billboard-top',
    bidId: 'bid_1',
    bidderRequestId: 'req_123',
    auctionId: 'auction_1',
    mediaTypes: { banner: { sizes: [[300, 250], [320, 100]] } },
    sizes: [[300, 250], [320, 100]],
    ortb2Imp: { ext: { gpid: '/123/XGNnl-Mobile-Top' } },
    ...overrides
  };
}

function makeBidderRequest(bidRequests, overrides = {}) {
  return {
    bidderCode: 'refinery89',
    bidderRequestId: 'req_123',
    auctionId: 'auction_1',
    auctionStart: 1700000000000,
    timeout: 1500,
    bids: bidRequests,
    refererInfo: { page: 'https://xgn.nl/', domain: 'xgn.nl' },
    ortb2: {
      site: { page: 'https://xgn.nl/', domain: 'xgn.nl', cat: ['IAB9'] },
      device: { ua: 'test-ua', language: 'nl' },
      user: { ext: { eids: [{ source: 'pubcid.org', uids: [{ id: 'abc', atype: 1 }] }] } },
      source: { ext: { schain: { ver: '1.0', complete: 1, nodes: [{ asi: 'refinery89.com', sid: '00001', hp: 1 }] } } }
    },
    ...overrides
  };
}

function buildRequest(bidRequests = [makeBidRequest()], bidderRequestOverrides = {}) {
  return spec.buildRequests(bidRequests, makeBidderRequest(bidRequests, bidderRequestOverrides));
}

describe('Refinery89 Bid Adapter', () => {
  it('should declare the Refinery89 GVL id', () => {
    expect(spec.gvlid).to.equal(1264);
  });

  describe('isBidRequestValid', () => {
    it('should return true with websiteId and adUnitId', () => {
      const bid = { params: { websiteId: '1', adUnitId: '787' } };
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });

    it('should return false without websiteId', () => {
      const bid = { params: { adUnitId: '787' } };
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });

    it('should return false without adUnitId', () => {
      const bid = { params: { websiteId: '1' } };
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
  });

  describe('buildRequests', () => {
    it('should return no request without bids', () => {
      expect(spec.buildRequests([], makeBidderRequest([]))).to.deep.equal([]);
    });

    it('should POST to PBS without overriding the default ajax options', () => {
      const request = buildRequest();
      expect(request.method).to.equal('POST');
      expect(request.url).to.equal(ENDPOINT);
      // bidderFactory then sends text/plain with credentials, so PBS gets its uids cookie
      expect(request.options).to.be.undefined;
    });

    it('should point each imp at its stored impression and not at an unknown PBS bidder', () => {
      const imp = buildRequest().data.imp[0];
      expect(imp.id).to.equal('bid_1');
      expect(imp.ext.prebid.storedrequest).to.deep.equal({ id: '787' });
      expect(imp.ext.prebid.bidder).to.be.undefined;
      expect(imp.banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 320, h: 100 }]);
    });

    it('should stringify numeric websiteId and adUnitId', () => {
      const request = buildRequest([makeBidRequest({ websiteId: 1, adUnitId: 787 })]);
      expect(request.data.imp[0].ext.prebid.storedrequest.id).to.equal('787');
      expect(request.data.site.publisher.id).to.equal('1');
      expect(request.data.ext.prebid.storedrequest.id).to.equal('1');
    });

    it('should point the request at the stored request of the website', () => {
      const { data } = buildRequest();
      expect(data.ext.prebid.storedrequest).to.deep.equal({ id: '1' });
    });

    it('should request the stored test response only in test mode', () => {
      const testImp = buildRequest([makeBidRequest({ websiteId: '1', adUnitId: 'r89-test', test: true })]).data.imp[0];
      expect(testImp.ext.prebid.storedrequest).to.deep.equal({ id: 'r89-test' });
      expect(testImp.ext.prebid.storedauctionresponse).to.deep.equal({ id: 'r89-test' });
      expect(buildRequest().data.imp[0].ext.prebid.storedauctionresponse).to.be.undefined;
    });

    it('should ignore inline bidders and always use the stored impression', () => {
      const bidders = { appnexus: { placementId: 13144370 } };
      const imp = buildRequest([makeBidRequest({ websiteId: '1', adUnitId: '787', bidders })]).data.imp[0];
      expect(imp.ext.prebid.bidder).to.be.undefined;
      expect(imp.ext.prebid.storedrequest).to.deep.equal({ id: '787' });
    });

    it('should pass first party data, user ids, schain and gpid through', () => {
      const { data } = buildRequest();
      expect(data.site.publisher.id).to.equal('1');
      expect(data.site.cat).to.deep.equal(['IAB9']);
      expect(data.device.ua).to.equal('test-ua');
      expect(data.user.ext.eids[0].source).to.equal('pubcid.org');
      expect(data.source.ext.schain.nodes[0].sid).to.equal('00001');
      expect(data.imp[0].ext.gpid).to.equal('/123/XGNnl-Mobile-Top');
    });

    it('should pass the publisher blocking lists through', () => {
      const bid = makeBidRequest(undefined, {
        ortb2Imp: { banner: { battr: [1, 3] } }
      });
      const ortb2 = { bcat: ['IAB25'], badv: ['blocked.com'] };
      const { data } = buildRequest([bid], { ortb2 });
      expect(data.bcat).to.deep.equal(['IAB25']);
      expect(data.badv).to.deep.equal(['blocked.com']);
      expect(data.imp[0].banner.battr).to.deep.equal([1, 3]);
    });

    it('should send the floor for each imp when one is available', () => {
      const bid = makeBidRequest(undefined, {
        getFloor: () => ({ floor: 0.42, currency: 'USD' })
      });
      const imp = buildRequest([bid]).data.imp[0];
      expect(imp.bidfloor).to.equal(0.42);
      expect(imp.bidfloorcur).to.equal('USD');
    });

    it('should cap tmax at 500ms by default', () => {
      expect(buildRequest(undefined, { timeout: 1500 }).data.tmax).to.equal(500);
      expect(buildRequest(undefined, { timeout: undefined }).data.tmax).to.equal(500);
    });

    it('should take tmax from params, ignoring invalid values', () => {
      const withTmax = (tmax) => buildRequest([makeBidRequest({ websiteId: '1', adUnitId: '787', tmax })]).data.tmax;
      expect(withTmax(400)).to.equal(400);
      expect(withTmax('450')).to.equal(450);
      expect(withTmax(0)).to.equal(500);
      expect(withTmax('abc')).to.equal(500);
    });

    it('should fall back to ortb2.tmax, with params.tmax taking precedence', () => {
      expect(buildRequest(undefined, { timeout: 1500, ortb2: { tmax: 200 } }).data.tmax).to.equal(200);
      const bid = makeBidRequest({ websiteId: '1', adUnitId: '787', tmax: 400 });
      expect(buildRequest([bid], { timeout: 1500, ortb2: { tmax: 200 } }).data.tmax).to.equal(400);
      expect(buildRequest(undefined, { timeout: 1500, ortb2: { tmax: 3000 } }).data.tmax).to.equal(1400);
    });

    it('should keep tmax below the Prebid timeout', () => {
      const bid = makeBidRequest({ websiteId: '1', adUnitId: '787', tmax: 2000 });
      expect(buildRequest([bid], { timeout: 1500 }).data.tmax).to.equal(1400);
      expect(buildRequest(undefined, { timeout: 250 }).data.tmax).to.equal(150);
      expect(buildRequest(undefined, { timeout: 150 }).data.tmax).to.equal(75);
      expect(buildRequest(undefined, { timeout: 50 }).data.tmax).to.equal(25);
    });

    it('should not set gdpr when there is no CMP', () => {
      expect(buildRequest().data.regs?.ext?.gdpr).to.be.undefined;
    });

    it('should pass consent through when a CMP is present', () => {
      const ortb2 = {
        regs: { ext: { gdpr: 1, us_privacy: '1YNN' } },
        user: { ext: { consent: 'CONSENT' } }
      };
      const { data } = buildRequest(undefined, { ortb2 });
      expect(data.regs.ext.gdpr).to.equal(1);
      expect(data.regs.ext.us_privacy).to.equal('1YNN');
      expect(data.user.ext.consent).to.equal('CONSENT');
    });
  });

  describe('interpretResponse', () => {
    function makeResponse(bid = {}) {
      return {
        body: {
          id: 'req_123',
          cur: 'EUR',
          seatbid: [{
            seat: 'appnexus',
            bid: [{
              id: 'pbs_bid_1',
              impid: 'bid_1',
              price: 2.5,
              w: 300,
              h: 250,
              adm: '<div>Ad</div>',
              crid: 'creative_1',
              adomain: ['advertiser.com'],
              burl: 'https://billing.example/win',
              ext: { prebid: { type: 'banner' } },
              ...bid
            }]
          }],
          ext: {
            responsetimemillis: { appnexus: 120, pubmatic: 80 },
            errors: { pubmatic: [{ code: 1, message: 'timeout' }] }
          }
        }
      };
    }

    it('should return no bids for an empty response', () => {
      const request = buildRequest();
      expect(spec.interpretResponse({ body: undefined }, request)).to.deep.equal([]);
      expect(spec.interpretResponse({ body: { id: 'req_123', seatbid: [] } }, request)).to.deep.equal([]);
    });

    it('should parse banner bids and keep them as refinery89 bids', () => {
      const request = buildRequest();
      const [bid] = spec.interpretResponse(makeResponse(), request);
      expect(bid.requestId).to.equal('bid_1');
      expect(bid.cpm).to.equal(2.5);
      expect(bid.currency).to.equal('EUR');
      expect(bid.width).to.equal(300);
      expect(bid.height).to.equal(250);
      expect(bid.ad).to.equal('<div>Ad</div>');
      expect(bid.creativeId).to.equal('creative_1');
      expect(bid.mediaType).to.equal('banner');
      expect(bid.netRevenue).to.be.true;
      expect(bid.ttl).to.equal(300);
      expect(bid.bidderCode).to.be.undefined;
      expect(bid.meta.advertiserDomains).to.deep.equal(['advertiser.com']);
      expect(bid.meta.demandSource).to.equal('appnexus');
    });

    it('should turn burl into a win tracker', () => {
      const [bid] = spec.interpretResponse(makeResponse(), buildRequest());
      expect(JSON.stringify(bid.eventtrackers)).to.include('https://billing.example/win');
    });

    if (FEATURES.VIDEO) {
      it('should parse video bids', () => {
        const videoBid = makeBidRequest(undefined, {
          mediaTypes: { video: { context: 'outstream', playerSize: [[640, 360]], mimes: ['video/mp4'], protocols: [2, 3] } }
        });
        const request = buildRequest([videoBid]);
        expect(request.data.imp[0].video.w).to.equal(640);
        expect(request.data.imp[0].video.protocols).to.deep.equal([2, 3]);
        const [bid] = spec.interpretResponse(makeResponse({ adm: '<VAST></VAST>', ext: { prebid: { type: 'video' } } }), request);
        expect(bid.mediaType).to.equal('video');
        expect(bid.vastXml).to.equal('<VAST></VAST>');
      });

      it('should ask PBS to cache the VAST of video imps only', () => {
        const videoBid = makeBidRequest(undefined, {
          mediaTypes: { video: { context: 'instream', playerSize: [[640, 360]], mimes: ['video/mp4'] } }
        });
        expect(buildRequest([videoBid]).data.ext.prebid.cache).to.deep.equal({ vastxml: {} });
        expect(buildRequest().data.ext.prebid.cache).to.be.undefined;
      });

      it('should keep the VAST cache options the publisher set in ortb2', () => {
        const videoBid = makeBidRequest(undefined, {
          mediaTypes: { video: { context: 'outstream', playerSize: [[640, 360]], mimes: ['video/mp4'] } }
        });
        const ortb2 = { ext: { prebid: { cache: { vastxml: { returnCreative: true } } } } };
        expect(buildRequest([videoBid], { ortb2 }).data.ext.prebid.cache).to.deep.equal({ vastxml: { returnCreative: true } });
      });

      it('should set the vastUrl from the PBS cache', () => {
        const videoBid = makeBidRequest(undefined, {
          mediaTypes: { video: { context: 'instream', playerSize: [[640, 360]], mimes: ['video/mp4'] } }
        });
        const request = buildRequest([videoBid]);
        const cache = { vastXml: { url: 'https://cache.example/cache?uuid=abc', cacheId: 'abc' } };
        const [bid] = spec.interpretResponse(makeResponse({ adm: '<VAST></VAST>', ext: { prebid: { type: 'video', cache } } }), request);
        expect(bid.vastUrl).to.equal('https://cache.example/cache?uuid=abc');
        expect(bid.videoCacheKey).to.equal('abc');
      });
    }

    it('should not mutate the server response', () => {
      const response = makeResponse();
      spec.interpretResponse(response, buildRequest());
      expect(response.body.ext.responsetimemillis).to.deep.equal({ appnexus: 120, pubmatic: 80 });
    });
  });

  describe('getUserSyncs', () => {
    function syncResponse(bidders) {
      return [{ body: { ext: { responsetimemillis: Object.fromEntries(bidders.map(b => [b, 100])) } } }];
    }

    it('should not sync without iframes', () => {
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, syncResponse(['appnexus']))).to.deep.equal([]);
    });

    it('should leave out the bidders the publisher excluded from iframe syncs', () => {
      try {
        config.setConfig({ userSync: { filterSettings: { all: { bidders: ['excluded_a'], filter: 'exclude' } } } });
        let [sync] = spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['excluded_a', 'allowed_a']));
        expect(parseUrl(sync.url).search.bidders).to.equal('allowed_a');
        config.setConfig({ userSync: { filterSettings: { iframe: { bidders: ['excluded_b'], filter: 'exclude' } } } });
        [sync] = spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['excluded_b', 'excluded_a']));
        expect(parseUrl(sync.url).search.bidders).to.equal('excluded_a');
        config.setConfig({ userSync: { filterSettings: { iframe: { bidders: ['included_c'], filter: 'include' } } } });
        [sync] = spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['other_c']));
        expect(parseUrl(sync.url).search.bidders).to.equal('other_c');
      } finally {
        config.resetConfig();
      }
    });

    it('should not sync when COPPA applies', () => {
      expect(spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['coppa_bidder']), null, null, null, true)).to.deep.equal([]);
      const [sync] = spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['coppa_bidder']), null, null, null, false);
      expect(parseUrl(sync.url).search.bidders).to.equal('coppa_bidder');
    });

    it('should not treat the PBS cache timing as a bidder', () => {
      const [sync] = spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['cache', 'sync_after_cache']));
      expect(parseUrl(sync.url).search.bidders).to.equal('sync_after_cache');
      expect(spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['cache']))).to.deep.equal([]);
    });

    it('should leave gdpr out of the sync without a CMP and send 0 when it does not apply', () => {
      const [noCmp] = spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['sync_no_cmp']));
      expect(parseUrl(noCmp.url).search).to.not.have.property('gdpr');
      const [notApplies] = spec.getUserSyncs({ iframeEnabled: true }, syncResponse(['sync_gdpr_off']), { gdprApplies: false });
      expect(parseUrl(notApplies.url).search.gdpr).to.equal('0');
    });

    it('should cookie-sync the PBS bidders through load-cookie.html with consent', () => {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        syncResponse(['sync_a', 'sync_b']),
        { gdprApplies: true, consentString: 'CONSENT' },
        '1YNN',
        { gppString: 'GPP', applicableSections: [2, 6] }
      );
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');
      expect(syncs[0].url.startsWith('https://tags.refinery89.com/prebid/load-cookie.html?')).to.be.true;
      const { search } = parseUrl(syncs[0].url);
      expect(search.endpoint).to.equal('https://pbs.refinery89.com/cookie_sync');
      expect(search.bidders.split(',').sort()).to.deep.equal(['sync_a', 'sync_b']);
      expect(search.gdpr).to.equal('1');
      expect(search.gdpr_consent).to.equal('CONSENT');
      expect(search.us_privacy).to.equal('1YNN');
      expect(search.gpp).to.equal('GPP');
      expect(search.gpp_sid).to.equal('2,6');
      expect(search.coop_sync).to.equal('0');
    });

    it('should not sync the same bidder twice and cap the number of bidders', () => {
      const many = Array.from({ length: 15 }, (_, i) => `cap_${i}`);
      const first = parseUrl(spec.getUserSyncs({ iframeEnabled: true }, syncResponse(many))[0].url).search.bidders.split(',');
      expect(first).to.have.lengthOf(10);
      const second = parseUrl(spec.getUserSyncs({ iframeEnabled: true }, syncResponse(many))[0].url).search.bidders.split(',');
      expect(second).to.have.lengthOf(5);
      expect(second.some(b => first.includes(b))).to.be.false;
      expect(spec.getUserSyncs({ iframeEnabled: true }, syncResponse(many))).to.deep.equal([]);
    });
  });
});
