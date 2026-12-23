import { expect } from 'chai';
import { spec } from 'modules/railuBidAdapter.js';
import { BANNER, VIDEO, NATIVE } from 'src/mediaTypes.js';

const ENDPOINT = 'https://api.railu.ai/v1/ortb/bid';
const STAGING = 'https://railu-edge-staging.praevis.workers.dev/v1/ortb/bid';

function bidRequest(overrides = {}) {
  return {
    bidder: 'railu',
    bidId: 'b1',
    adUnitCode: 'banner-1',
    auctionId: 'a1',
    params: { tagid: 't_k3m9p2x7q4w8z6' },
    mediaTypes: { banner: { sizes: [[300, 250], [300, 600]] } },
    ...overrides,
  };
}

function bidderRequestWith(ortb2 = {}, extra = {}) {
  return {
    bidderCode: 'railu',
    bidderRequestId: 'r1',
    auctionId: 'a1',
    timeout: 1200,
    refererInfo: { page: 'https://news.example.com/story', domain: 'news.example.com', topmostLocation: 'https://news.example.com/story' },
    ortb2: { site: { page: 'https://news.example.com/story', domain: 'news.example.com' }, device: { ua: 'Mozilla/5.0 (Macintosh)' }, ...ortb2 },
    ...extra,
  };
}
const bidderRequest = bidderRequestWith();

describe('railuBidAdapter', function () {
  describe('spec', function () {
    it('has the bidder code and the media types it serves', function () {
      expect(spec.code).to.equal('railu');
      expect(spec.supportedMediaTypes).to.deep.equal([BANNER, ...(FEATURES.VIDEO ? [VIDEO] : []), ...(FEATURES.NATIVE ? [NATIVE] : [])]);
    });
  });

  describe('isBidRequestValid', function () {
    it('accepts banner, video and native ad units with no params', function () {
      expect(spec.isBidRequestValid(bidRequest({ params: {} }))).to.equal(true);
      expect(spec.isBidRequestValid(bidRequest({ mediaTypes: { video: { playerSize: [[640, 360]] } } }))).to.equal(FEATURES.VIDEO);
      expect(spec.isBidRequestValid(bidRequest({ mediaTypes: { native: {} } }))).to.equal(FEATURES.NATIVE);
    });
    it('rejects an ad unit with no media type', function () {
      expect(spec.isBidRequestValid(bidRequest({ mediaTypes: {} }))).to.equal(false);
      expect(spec.isBidRequestValid({})).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    it('sends one OpenRTB POST per auction to the Railu endpoint', function () {
      const reqs = spec.buildRequests([bidRequest(), bidRequest({ bidId: 'b2', adUnitCode: 'banner-2' })], bidderRequest);
      expect(reqs).to.have.lengthOf(1);
      expect(reqs[0].method).to.equal('POST');
      expect(reqs[0].url).to.equal(ENDPOINT);
      const body = reqs[0].data;
      expect(body.imp.map((i) => i.id)).to.deep.equal(['b1', 'b2']);
      expect(body.imp[0].banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 300, h: 600 }]);
      expect(body.site.page).to.equal('https://news.example.com/story');
      expect(body.test).to.equal(undefined);
    });

    it('sends the tag ID as imp.tagid and leaves imp.ext.tid to the transaction ID', function () {
      const imp = spec.buildRequests([bidRequest({ ortb2Imp: { ext: { tid: 'txn-1' } } })], bidderRequest)[0].data.imp[0];
      expect(imp.tagid).to.equal('t_k3m9p2x7q4w8z6');
      expect(imp.ext.tid).to.not.equal('t_k3m9p2x7q4w8z6');
    });

    if (FEATURES.VIDEO) {
      it('carries the video player constraints', function () {
        const v = { context: 'instream', playerSize: [[640, 360]], mimes: ['video/mp4'], protocols: [2, 3], minduration: 5, maxduration: 30, plcmt: 1 };
        const body = spec.buildRequests([bidRequest({ mediaTypes: { video: v } })], bidderRequest)[0].data;
        expect(body.imp[0].video).to.include({ w: 640, h: 360, minduration: 5, maxduration: 30, plcmt: 1 });
        expect(body.imp[0].video.mimes).to.deep.equal(['video/mp4']);
      });
    }

    if (FEATURES.NATIVE) {
      it('uses the native request Prebid built', function () {
        const nativeOrtbRequest = { ver: '1.2', assets: [{ id: 7, required: 1, title: { len: 90 } }] };
        const body = spec.buildRequests([bidRequest({ mediaTypes: { native: {} }, nativeOrtbRequest })], bidderRequest)[0].data;
        expect(JSON.parse(body.imp[0].native.request).assets).to.deep.equal(nativeOrtbRequest.assets);
      });
    }

    it('passes the consent signals and the publisher blocks from first-party data', function () {
      const br = bidderRequestWith({ regs: { ext: { gdpr: 1, us_privacy: '1YNN' }, gpp: 'GPP', gpp_sid: [7] }, user: { ext: { consent: 'CONSENT' } }, badv: ['blocked.example'], bcat: ['IAB25'] });
      const body = spec.buildRequests([bidRequest()], br)[0].data;
      expect(body.regs.ext).to.include({ gdpr: 1, us_privacy: '1YNN' });
      expect(body.regs.gpp).to.equal('GPP');
      expect(body.user.ext.consent).to.equal('CONSENT');
      expect(body.badv).to.deep.equal(['blocked.example']);
      expect(body.bcat).to.deep.equal(['IAB25']);
    });

    it('keeps private marketplace deals and the private-auction flag', function () {
      const pmp = { private_auction: 1, deals: [{ id: 'deal-1', bidfloor: 4 }] };
      const imp = spec.buildRequests([bidRequest({ ortb2Imp: { pmp } })], bidderRequest)[0].data.imp[0];
      expect(imp.pmp).to.deep.equal(pmp);
    });

    it('keeps a floor below one dollar', function () {
      const imp = spec.buildRequests([bidRequest({ ortb2Imp: { bidfloor: 0.35, bidfloorcur: 'USD' } })], bidderRequest)[0].data.imp[0];
      expect(imp.bidfloor).to.equal(0.35);
    });

    it('sets OpenRTB test = 1 from params.test or from ortb2.test', function () {
      expect(spec.buildRequests([bidRequest({ params: { test: true } })], bidderRequest)[0].data.test).to.equal(1);
      expect(spec.buildRequests([bidRequest({ params: {} })], bidderRequestWith({ test: 1 }))[0].data.test).to.equal(1);
    });

    it('lets params.test: false keep an ad unit live when ortb2.test is set', function () {
      expect(spec.buildRequests([bidRequest({ params: { test: false } })], bidderRequestWith({ test: 1 }))[0].data.test).to.equal(undefined);
    });

    it('never mixes test and live ad units in one request, in either order', function () {
      const live = bidRequest({ bidId: 'live' }); const test = bidRequest({ bidId: 'tst', params: { test: true } });
      for (const units of [[live, test], [test, live]]) {
        const reqs = spec.buildRequests(units, bidderRequest);
        expect(reqs.map((r) => [r.data.imp.map((i) => i.id), r.data.test])).to.have.deep.members([[['live'], undefined], [['tst'], 1]]);
      }
    });

    it('sends each ad unit to its own endpoint, in either order', function () {
      const prod = bidRequest({ bidId: 'prod' }); const stg = bidRequest({ bidId: 'stg', params: { endpoint: STAGING } });
      for (const units of [[prod, stg], [stg, prod]]) {
        const reqs = spec.buildRequests(units, bidderRequest);
        expect(reqs.map((r) => [r.url, r.data.imp.map((i) => i.id)])).to.have.deep.members([[ENDPOINT, ['prod']], [STAGING, ['stg']]]);
      }
    });

    it('falls back to topmostLocation when no page URL is known', function () {
      const br = bidderRequestWith({ site: {} }, { refererInfo: { page: null, topmostLocation: 'https://top.example.com/a' } });
      expect(spec.buildRequests([bidRequest()], br)[0].data.site.page).to.equal('https://top.example.com/a');
    });

    it('sends text/plain so the request needs no CORS preflight', function () {
      expect(spec.buildRequests([bidRequest()], bidderRequest)[0].options).to.deep.equal({ contentType: 'text/plain', withCredentials: false });
    });

    if (FEATURES.VIDEO) {
      it('sends every declared format, in the order the ad unit declares them', function () {
        const mediaTypes = { video: { context: 'instream', playerSize: [[640, 360]] }, banner: { sizes: [[300, 250]] } };
        const imp = spec.buildRequests([bidRequest({ mediaTypes })], bidderRequest)[0].data.imp[0];
        expect(imp.banner).to.exist; expect(imp.video).to.exist;
        expect(imp.ext.railu.formats).to.deep.equal(['video', 'banner']);
      });
    }
  });

  describe('interpretResponse', function () {
    const request = () => spec.buildRequests([
      bidRequest(),
      bidRequest({ bidId: 'v1', adUnitCode: 'video-1', mediaTypes: { video: { context: 'instream', playerSize: [[640, 360]] } } }),
    ], bidderRequest)[0];

    if (FEATURES.VIDEO) {
      it('turns the BidResponse into Prebid bids', function () {
        const serverResponse = {
          body: {
            id: 'r1',
            cur: 'USD',
            seatbid: [{
              seat: 'railu',
              bid: [
                { id: 'x1', impid: 'b1', price: 2.5, adm: '<div>ad</div>', crid: 'cr1', w: 300, h: 250, mtype: 1, adomain: ['brand.example'], dealid: 'deal-1' },
                { id: 'x2', impid: 'v1', price: 12, adm: '<VAST version="4.2"></VAST>', crid: 'cr2', w: 640, h: 360, mtype: 2, ext: { railu: { iid: 'iid-1' } } },
              ]
            }]
          }
        };
        const bids = spec.interpretResponse(serverResponse, request());
        expect(bids).to.have.lengthOf(2);
        expect(bids[0]).to.include({ requestId: 'b1', cpm: 2.5, currency: 'USD', width: 300, height: 250, creativeId: 'cr1', netRevenue: true, ttl: 300, mediaType: 'banner', ad: '<div>ad</div>', dealId: 'deal-1' });
        expect(bids[0].meta.advertiserDomains).to.deep.equal(['brand.example']);
        expect(bids[1]).to.include({ requestId: 'v1', cpm: 12, mediaType: 'video', vastXml: '<VAST version="4.2"></VAST>' });
        expect(bids[1].vastUrl).to.equal('https://api.railu.ai/serve/inner?iid=iid-1');
      });
    }

    if (FEATURES.NATIVE) {
      it('maps native assets onto the ids Prebid asked for', function () {
        const nativeOrtbRequest = { ver: '1.2', assets: [{ id: 7, required: 1, title: { len: 90 } }, { id: 9, required: 1, img: { type: 3 } }] };
        const req = spec.buildRequests([bidRequest({ bidId: 'n1', mediaTypes: { native: {} }, nativeOrtbRequest })], bidderRequest)[0];
        const adm = JSON.stringify({ native: { ver: '1.2', assets: [{ id: 1, title: { text: 'Hello' } }, { id: 2, img: { url: 'https://img.example/a.png', w: 1200, h: 627 } }], link: { url: 'https://brand.example' } } });
        const bids = spec.interpretResponse({ body: { seatbid: [{ bid: [{ impid: 'n1', price: 3, adm, crid: 'cr3', mtype: 4 }] }] } }, req);
        expect(bids[0].mediaType).to.equal('native');
        expect(bids[0].native.ortb.assets.map((a) => a.id)).to.deep.equal([7, 9]);
        expect(bids[0].native.ortb.link.url).to.equal('https://brand.example');
      });
    }

    if (FEATURES.NATIVE) {
      it('keeps native image ids the request asked for, so an icon and a main image do not swap', function () {
        const nativeOrtbRequest = { ver: '1.2', assets: [{ id: 2, required: 1, img: { type: 3 } }, { id: 3, required: 1, img: { type: 1 } }] };
        const req = spec.buildRequests([bidRequest({ bidId: 'n2', mediaTypes: { native: {} }, nativeOrtbRequest })], bidderRequest)[0];
        const adm = JSON.stringify({ native: { assets: [{ id: 3, img: { url: 'https://img.example/icon.png' } }, { id: 2, img: { url: 'https://img.example/main.png' } }], link: { url: 'https://brand.example' } } });
        const bids = spec.interpretResponse({ body: { seatbid: [{ bid: [{ impid: 'n2', price: 1, adm, mtype: 4 }] }] } }, req);
        expect(bids[0].native.ortb.assets.map((a) => [a.id, a.img.url])).to.deep.equal([[3, 'https://img.example/icon.png'], [2, 'https://img.example/main.png']]);
      });
    }

    if (FEATURES.NATIVE) {
      it('drops a native answer with no click destination', function () {
        const nativeOrtbRequest = { ver: '1.2', assets: [{ id: 1, required: 1, title: { len: 90 } }] };
        const req = spec.buildRequests([bidRequest({ bidId: 'n3', mediaTypes: { native: {} }, nativeOrtbRequest })], bidderRequest)[0];
        const adm = JSON.stringify({ native: { assets: [{ id: 1, title: { text: 'Hi' } }] } });
        expect(spec.interpretResponse({ body: { seatbid: [{ bid: [{ impid: 'n3', price: 1, adm, mtype: 4 }] }] } }, req)).to.deep.equal([]);
      });
    }

    it('reads the format from the bid mtype and takes that format\'s size when the bid has none', function () {
      const mediaTypes = { banner: { sizes: [[300, 250]] }, video: { context: 'instream', playerSize: [[640, 360]] } };
      const req = spec.buildRequests([bidRequest({ mediaTypes })], bidderRequest)[0];
      const bids = spec.interpretResponse({ body: { seatbid: [{ bid: [{ impid: 'b1', price: 1, adm: '<div>ad</div>', mtype: 1 }] }] } }, req);
      expect(bids[0]).to.include({ mediaType: 'banner', ad: '<div>ad</div>', width: 300, height: 250 });
    });

    it('returns no bids for an empty or no-fill answer', function () {
      expect(spec.interpretResponse({ body: { id: 'r1', nbr: 0, seatbid: [] } }, request())).to.deep.equal([]);
      expect(spec.interpretResponse({}, request())).to.deep.equal([]);
    });
  });

  describe('getUserSyncs', function () {
    it('asks for no user syncs', function () {
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true })).to.deep.equal([]);
    });
  });
});
