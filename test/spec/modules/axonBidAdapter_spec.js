import { expect } from 'chai';
import { spec, ENDPOINT_URL } from '../../../modules/axonBidAdapter.ts';
import { deepClone } from '../../../src/utils.js';
import * as utils from '../../../src/utils.js';
import sinon from 'sinon';

const bannerBid = {
  adUnitCode: 'div-banner',
  auctionId: 'auction-1',
  bidId: 'bid-1',
  bidder: 'axon',
  bidderRequestId: 'bidder-request-1',
  mediaTypes: { banner: { sizes: [[300, 250], [300, 600]] } },
  params: { publisherId: 'atl-test', placementId: 'test-banner' },
};

const videoBid = {
  adUnitCode: 'div-video',
  auctionId: 'auction-1',
  bidId: 'bid-2',
  bidder: 'axon',
  bidderRequestId: 'bidder-request-1',
  mediaTypes: {
    video: {
      context: 'outstream',
      playerSize: [[640, 360]],
      mimes: ['video/mp4'],
      protocols: [2, 3, 5, 6],
      plcmt: 4,
    },
  },
  params: { publisherId: 'atl-test' },
};

function makeBidderRequest(bids) {
  return {
    bidderCode: 'axon',
    auctionId: 'auction-1',
    bidderRequestId: 'bidder-request-1',
    bids,
    ortb2: {
      site: { page: 'https://www.example.hr/clanak/1', domain: 'example.hr' },
    },
  };
}

describe('Axon bid adapter', () => {
  describe('spec', () => {
    it('has bidder code, GVL ID and supported media types', () => {
      expect(spec.code).to.equal('axon');
      expect(spec.gvlid).to.equal(1679);
      expect(spec.supportedMediaTypes).to.deep.equal(['banner', 'video']);
    });

    it('registers no user syncs', () => {
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [])).to.deep.equal([]);
    });

    it('does not define onTimeout or onBidWon', () => {
      expect(spec.onTimeout).to.be.undefined;
      expect(spec.onBidWon).to.be.undefined;
    });
  });

  describe('isBidRequestValid', () => {
    let bid;
    beforeEach(() => {
      bid = deepClone(bannerBid);
    });

    it('accepts publisherId with or without placementId', () => {
      expect(spec.isBidRequestValid(bid)).to.be.true;
      delete bid.params.placementId;
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });

    it('rejects missing params', () => {
      delete bid.params;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });

    it('rejects missing, empty or non-string publisherId', () => {
      bid.params = {};
      expect(spec.isBidRequestValid(bid)).to.be.false;
      bid.params = { publisherId: '' };
      expect(spec.isBidRequestValid(bid)).to.be.false;
      bid.params = { publisherId: 123 };
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });

    it('rejects non-string placementId', () => {
      bid.params = { publisherId: 'atl-test', placementId: 5 };
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
  });

  describe('buildRequests', () => {
    it('sends one POST to the fixed endpoint without credentials', () => {
      const bid = deepClone(bannerBid);
      const request = spec.buildRequests([bid], makeBidderRequest([bid]));
      expect(request.method).to.equal('POST');
      expect(request.url).to.equal(ENDPOINT_URL);
      expect(request.url).to.equal('https://bid.adtechlab.eu/v1/prebid');
      expect(request.options.withCredentials).to.equal(false);
    });

    it('builds one imp per bid with Axon params in imp.ext.axon', () => {
      const banner = deepClone(bannerBid);
      const video = deepClone(videoBid);
      const request = spec.buildRequests([banner, video], makeBidderRequest([banner, video]));
      const [imp1, imp2] = request.data.imp;
      expect(request.data.imp).to.have.lengthOf(2);
      expect(imp1.id).to.equal('bid-1');
      expect(imp1.banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 300, h: 600 }]);
      expect(imp1.ext.axon).to.deep.equal({ publisherId: 'atl-test', placementId: 'test-banner' });
      expect(imp2.id).to.equal('bid-2');
      expect(imp2.video.w).to.equal(640);
      expect(imp2.video.h).to.equal(360);
      expect(imp2.video.mimes).to.deep.equal(['video/mp4']);
      expect(imp2.ext.axon).to.deep.equal({ publisherId: 'atl-test' });
    });

    it('sets currency to EUR and the adapter version', () => {
      const bid = deepClone(bannerBid);
      const request = spec.buildRequests([bid], makeBidderRequest([bid]));
      expect(request.data.cur).to.deep.equal(['EUR']);
      expect(request.data.ext.axon.adapterVersion).to.equal('1.0.0');
    });

    it('passes page data from ortb2', () => {
      const bid = deepClone(bannerBid);
      const request = spec.buildRequests([bid], makeBidderRequest([bid]));
      expect(request.data.site.page).to.equal('https://www.example.hr/clanak/1');
      expect(request.data.site.domain).to.equal('example.hr');
    });

    it('passes GDPR and GPP consent through', () => {
      const bid = deepClone(bannerBid);
      const bidderRequest = makeBidderRequest([bid]);
      bidderRequest.ortb2.regs = { ext: { gdpr: 1 }, gpp: 'GPP-STRING', gpp_sid: [2] };
      bidderRequest.ortb2.user = { ext: { consent: 'TCF-STRING' } };
      const request = spec.buildRequests([bid], bidderRequest);
      expect(request.data.regs.ext.gdpr).to.equal(1);
      expect(request.data.user.ext.consent).to.equal('TCF-STRING');
      expect(request.data.regs.gpp).to.equal('GPP-STRING');
      expect(request.data.regs.gpp_sid).to.deep.equal([2]);
    });

    it('passes the supply chain through', () => {
      const bid = deepClone(bannerBid);
      const bidderRequest = makeBidderRequest([bid]);
      const schain = { ver: '1.0', complete: 1, nodes: [{ asi: 'example.hr', sid: '1', hp: 1 }] };
      bidderRequest.ortb2.source = { ext: { schain } };
      const request = spec.buildRequests([bid], bidderRequest);
      expect(request.data.source.ext.schain).to.deep.equal(schain);
    });
  });

  describe('interpretResponse', () => {
    let banner;
    let video;
    let request;

    beforeEach(() => {
      banner = deepClone(bannerBid);
      video = deepClone(videoBid);
      request = spec.buildRequests([banner, video], makeBidderRequest([banner, video]));
    });

    it('returns no bids for an empty response (204)', () => {
      expect(spec.interpretResponse({ body: undefined }, request)).to.deep.equal([]);
      expect(spec.interpretResponse({ body: '' }, request)).to.deep.equal([]);
    });

    it('parses banner and video bids in EUR', () => {
      const serverResponse = {
        body: {
          id: request.data.id,
          cur: 'EUR',
          seatbid: [{
            seat: 'axon',
            bid: [
              {
                id: 'r1',
                impid: 'bid-1',
                price: 0.42,
                adm: '<div>axon test</div>',
                crid: 'axon-test-banner',
                w: 300,
                h: 250,
                mtype: 1,
                adomain: ['adtechlab.eu'],
              },
              {
                id: 'r2',
                impid: 'bid-2',
                price: 1.5,
                adm: '<VAST version="4.0"></VAST>',
                crid: 'axon-test-video',
                w: 640,
                h: 360,
                mtype: 2,
                adomain: ['adtechlab.eu'],
              },
            ],
          }],
        },
      };
      const result = spec.interpretResponse(serverResponse, request);
      const bids = Array.isArray(result) ? result : result.bids;
      expect(bids).to.have.lengthOf(2);

      const [b1, b2] = bids;
      expect(b1.requestId).to.equal('bid-1');
      expect(b1.cpm).to.equal(0.42);
      expect(b1.currency).to.equal('EUR');
      expect(b1.netRevenue).to.equal(true);
      expect(b1.ttl).to.equal(300);
      expect(b1.mediaType).to.equal('banner');
      expect(b1.ad).to.equal('<div>axon test</div>');
      expect(b1.creativeId).to.equal('axon-test-banner');
      expect(b1.meta.advertiserDomains).to.deep.equal(['adtechlab.eu']);

      expect(b2.requestId).to.equal('bid-2');
      expect(b2.mediaType).to.equal('video');
      expect(b2.vastXml).to.equal('<VAST version="4.0"></VAST>');
    });

    it('ignores bids for unknown imps', () => {
      const serverResponse = {
        body: {
          id: request.data.id,
          seatbid: [{ bid: [{ id: 'x', impid: 'unknown', price: 1, adm: '<div></div>', mtype: 1, crid: 'c' }] }],
        },
      };
      const result = spec.interpretResponse(serverResponse, request);
      const bids = Array.isArray(result) ? result : result.bids;
      expect(bids).to.have.lengthOf(0);
    });
    it('keeps server eventtrackers and the own-origin targeting pixel, drops a foreign one', () => {
      const origin = new URL(ENDPOINT_URL).origin;
      const imp1 = request.data.imp[0].id;
      const serverResponse = {
        body: {
          id: request.data.id,
          cur: 'EUR',
          seatbid: [{
            bid: [
              {
                id: 'w1',
                impid: imp1,
                price: 1.2,
                adm: '<div>a</div>',
                crid: 'c1',
                w: 300,
                h: 250,
                mtype: 1,
                ext: { axon: { st: origin + '/v1/ev?e=st&t=abc' }, eventtrackers: [{ event: 500, method: 1, url: origin + '/v1/ev?e=win&t=abc' }, { event: 1, method: 1, url: origin + '/v1/ev?e=imp&t=abc' }] }
              },
              {
                id: 'w2',
                impid: imp1,
                price: 1.1,
                adm: '<div>b</div>',
                crid: 'c2',
                w: 300,
                h: 250,
                mtype: 1,
                ext: { axon: { st: 'https://evil.example/px' } }
              },
            ],
          }],
        },
      };
      const result = spec.interpretResponse(serverResponse, request);
      const bids = Array.isArray(result) ? result : result.bids;
      expect(bids).to.have.lengthOf(2);
      expect(bids[0].ext.axon.st).to.equal(origin + '/v1/ev?e=st&t=abc');
      expect(bids[0].eventtrackers.map(t => t.event)).to.deep.equal([500, 1]);
      expect(bids[1].ext?.axon?.st).to.equal(undefined);
    });
  });

  describe('onSetTargeting', () => {
    let pixel;
    beforeEach(() => { pixel = sinon.stub(utils, 'politeTriggerPixel'); });
    afterEach(() => { pixel.restore(); });

    it('fires the targeting pixel on the bid server origin', () => {
      const url = new URL(ENDPOINT_URL).origin + '/v1/ev?e=st&t=abc';
      spec.onSetTargeting({ bidder: 'axon', ext: { axon: { st: url } } });
      expect(pixel.calledOnceWith(url, 'omit')).to.equal(true);
    });

    it('fires nothing without a pixel or for another origin', () => {
      spec.onSetTargeting({ bidder: 'axon' });
      spec.onSetTargeting({ bidder: 'axon', ext: { axon: { st: 'https://evil.example/px' } } });
      expect(pixel.called).to.equal(false);
    });
  });
});
