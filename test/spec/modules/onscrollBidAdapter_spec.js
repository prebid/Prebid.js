// File location in the Prebid.js repository: test/spec/modules/onscrollBidAdapter_spec.js
import { expect } from 'chai';
import { spec } from 'modules/onscrollBidAdapter.js';
import * as utils from 'src/utils.js';

describe('onscrollBidAdapter', function () {
  const bannerRequest = {
    bidder: 'onscroll',
    bidId: 'bid-1',
    adUnitCode: 'div-1',
    transactionId: 'tid-1',
    params: { placementId: 'plc_test1234' },
    mediaTypes: { banner: { sizes: [[300, 250], [320, 50]] } },
    sizes: [[300, 250], [320, 50]],
  };
  const videoRequest = {
    bidder: 'onscroll',
    bidId: 'bid-2',
    adUnitCode: 'div-2',
    transactionId: 'tid-2',
    params: { placementId: 'plc_video1234', bidFloor: 1.2 },
    mediaTypes: { video: { context: 'outstream', playerSize: [[640, 360]], mimes: ['video/mp4'], protocols: [2, 3] } },
  };
  const bidderRequest = {
    bidderCode: 'onscroll',
    auctionId: 'auction-1',
    bidderRequestId: 'req-1',
    timeout: 1000,
    refererInfo: { page: 'https://example.com/article', domain: 'example.com', ref: 'https://google.com' },
    ortb2: { site: { page: 'https://example.com/article', domain: 'example.com' }, source: { tid: 'tid-1' } },
  };

  describe('isBidRequestValid', function () {
    it('accepts a string placementId', function () {
      expect(spec.isBidRequestValid(bannerRequest)).to.equal(true);
    });
    it('accepts a numeric placementId', function () {
      expect(spec.isBidRequestValid({ params: { placementId: 123 } })).to.equal(true);
    });
    it('rejects a missing placementId', function () {
      expect(spec.isBidRequestValid({ params: {} })).to.equal(false);
      expect(spec.isBidRequestValid({ params: { placementId: '' } })).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    it('builds one OpenRTB POST with an imp per ad unit', function () {
      const req = spec.buildRequests([bannerRequest, videoRequest], { ...bidderRequest, bids: [bannerRequest, videoRequest] });
      expect(req.method).to.equal('POST');
      expect(req.url).to.equal('https://ssp.onscrollmedia.com/openrtb2/auction');
      expect(req.options.contentType).to.equal('text/plain');
      expect(req.data.imp).to.have.length(2);
      expect(req.data.tmax).to.equal(1000);
    });
    it('sets tagid and ext.onscroll.placementId', function () {
      const req = spec.buildRequests([bannerRequest], { ...bidderRequest, bids: [bannerRequest] });
      const imp = req.data.imp[0];
      expect(imp.tagid).to.equal('plc_test1234');
      expect(imp.ext.onscroll.placementId).to.equal('plc_test1234');
      expect(imp.banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 320, h: 50 }]);
    });
    it('uses params.bidFloor when no floor module is present', function () {
      const withFloor = { ...bannerRequest, params: { placementId: 'plc_test1234', bidFloor: 1.2 } };
      const req = spec.buildRequests([withFloor], { ...bidderRequest, bids: [withFloor] });
      expect(req.data.imp[0].bidfloor).to.equal(1.2);
      expect(req.data.imp[0].bidfloorcur).to.equal('USD');
    });
    if (FEATURES.VIDEO) {
      it('builds a video imp for video ad units', function () {
        const req = spec.buildRequests([videoRequest], { ...bidderRequest, bids: [videoRequest] });
        expect(req.data.imp[0].video).to.exist;
        expect(req.data.imp[0].video.w).to.equal(640);
      });
    }
    it('honours params.endpoint', function () {
      const custom = { ...bannerRequest, params: { placementId: 'x', endpoint: 'https://test.example/auction' } };
      const req = spec.buildRequests([custom], { ...bidderRequest, bids: [custom] });
      expect(req.url).to.equal('https://test.example/auction');
    });
  });

  describe('interpretResponse', function () {
    it('returns bids with notices and advertiser domains', function () {
      const req = spec.buildRequests([bannerRequest], { ...bidderRequest, bids: [bannerRequest] });
      const impId = req.data.imp[0].id;
      const response = {
        body: {
          id: req.data.id,
          cur: 'USD',
          seatbid: [{
            seat: 'onscroll',
            bid: [{
              id: 'b1',
              impid: impId,
              price: 1.75,
              adm: '<div>ad</div>',
              w: 300,
              h: 250,
              mtype: 1,
              crid: 'cr1',
              adomain: ['brand.com'],
              nurl: 'https://ssp.onscrollmedia.com/rtb/win?t=abc',
              burl: 'https://ssp.onscrollmedia.com/rtb/bill?t=abc',
            }],
          }],
        },
      };
      const bids = spec.interpretResponse(response, req);
      expect(bids).to.have.length(1);
      const b = bids[0];
      expect(b.requestId).to.equal('bid-1');
      expect(b.cpm).to.equal(1.75);
      expect(b.ad).to.equal('<div>ad</div>');
      expect(b.mediaType).to.equal('banner');
      expect(b.netRevenue).to.equal(true);
      expect(b.currency).to.equal('USD');
      expect(b.meta.advertiserDomains).to.deep.equal(['brand.com']);
      expect(b.nurl).to.equal('https://ssp.onscrollmedia.com/rtb/win?t=abc');
      expect(b.burl).to.equal('https://ssp.onscrollmedia.com/rtb/bill?t=abc');
    });
    if (FEATURES.VIDEO) {
      it('does not use the win notice as a VAST URL for video', function () {
        const req = spec.buildRequests([videoRequest], { ...bidderRequest, bids: [videoRequest] });
        const response = { body: { id: req.data.id, cur: 'USD', seatbid: [{ bid: [{ id: 'v1', impid: req.data.imp[0].id, price: 3, adm: '<VAST version="4.0"></VAST>', mtype: 2, nurl: 'https://ssp.onscrollmedia.com/rtb/win?t=x' }] }] } };
        const [b] = spec.interpretResponse(response, req);
        expect(b.mediaType).to.equal('video');
        expect(b.vastXml).to.equal('<VAST version="4.0"></VAST>');
        expect(b.vastUrl).to.equal(undefined);
        expect(b.nurl).to.equal('https://ssp.onscrollmedia.com/rtb/win?t=x');
      });
    }
    it('returns no bids for an empty response', function () {
      expect(spec.interpretResponse({ body: null }, {})).to.deep.equal([]);
      expect(spec.interpretResponse({}, {})).to.deep.equal([]);
    });
  });

  describe('notices', function () {
    let pixel;
    beforeEach(function () { pixel = sinon.stub(utils, 'politeTriggerPixel'); });
    afterEach(function () { pixel.restore(); });

    it('fires nurl on win in the background', function () {
      spec.onBidWon({ nurl: 'https://ssp.onscrollmedia.com/rtb/win?t=1' });
      expect(pixel.calledOnceWith('https://ssp.onscrollmedia.com/rtb/win?t=1')).to.equal(true);
    });
    it('fires burl in the background when billable', function () {
      spec.onBidBillable({ burl: 'https://ssp.onscrollmedia.com/rtb/bill?t=1' });
      expect(pixel.calledOnceWith('https://ssp.onscrollmedia.com/rtb/bill?t=1')).to.equal(true);
    });
  });
});
