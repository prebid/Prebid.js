import { expect } from 'chai';
import { spec } from '../../../modules/smxspBidAdapter.ts';
import { deepClone } from '../../../src/utils.js';

const ENDPOINT_URL = 'https://ads.deepsmx.com/openrtb/prebid';

const bidRequestBase = {
  adUnitCode: 'div-top',
  auctionId: 'auction-id',
  bidId: 'bid-id-1',
  bidder: 'smxsp',
  bidderRequestId: 'bidder-request-id',
  mediaTypes: { banner: { sizes: [[300, 250], [300, 600]] } },
  params: { accountId: 12, unit: 'home/top' },
};

describe('SmartXSP bid adapter', () => {
  describe('spec', () => {
    it('has the required properties', () => {
      expect(spec).to.have.property('code', 'smxsp');
      expect(spec).to.have.property('gvlid', 1338);
      expect(spec).to.have.property('supportedMediaTypes').that.deep.equals(['banner']);
      expect(spec.getUserSyncs()).to.deep.equal([]);
    });
  });

  describe('isBidRequestValid', () => {
    let bid;

    beforeEach(() => {
      bid = deepClone(bidRequestBase);
    });

    it('accepts a numeric or numeric string accountId', () => {
      expect(spec.isBidRequestValid(bid)).to.be.true;
      bid.params.accountId = '12';
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });

    it('accepts a test bid without accountId', () => {
      bid.params = { test: true };
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });

    it('rejects missing params, bad accountId or bad unit', () => {
      delete bid.params;
      expect(spec.isBidRequestValid(bid)).to.be.false;
      for (const accountId of [undefined, 0, -1, 1.5, 'abc', '', '012', null]) {
        bid = deepClone(bidRequestBase);
        bid.params.accountId = accountId;
        expect(spec.isBidRequestValid(bid), String(accountId)).to.be.false;
      }
      bid = deepClone(bidRequestBase);
      bid.params.unit = '';
      expect(spec.isBidRequestValid(bid)).to.be.false;
      bid.params.unit = 42;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
  });

  describe('buildRequests', () => {
    let bid;
    let bidderRequest;

    beforeEach(() => {
      bid = deepClone(bidRequestBase);
      bidderRequest = {
        bidderCode: 'smxsp',
        auctionId: bid.auctionId,
        bidderRequestId: bid.bidderRequestId,
        bids: [bid],
        ortb2: {
          site: { page: 'https://example.com/article', domain: 'example.com' },
          regs: { ext: { gdpr: 1 } },
          user: { ext: { consent: 'CONSENT_STRING' } },
        },
      };
    });

    it('sends one uncredentialed text/plain POST to the SmartXSP endpoint', () => {
      const request = spec.buildRequests([bid], bidderRequest);
      expect(request.method).to.equal('POST');
      expect(request.url).to.equal(ENDPOINT_URL);
      expect(request.options).to.deep.equal({ withCredentials: false, contentType: 'text/plain' });
    });

    it('builds one banner imp per bid with the SmartXSP params', () => {
      const second = deepClone(bidRequestBase);
      second.bidId = 'bid-id-2';
      second.adUnitCode = 'div-right';
      second.params = { accountId: '12', kv: { section: 'sport' } };
      bidderRequest.bids = [bid, second];

      const request = spec.buildRequests([bid, second], bidderRequest);
      const [imp1, imp2] = request.data.imp;
      expect(imp1.id).to.equal('bid-id-1');
      expect(imp1.banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 300, h: 600 }]);
      expect(imp1.ext.bidder).to.deep.equal({ accountId: 12, unit: 'home/top' });
      expect(imp2.tagid).to.equal('div-right');
      expect(imp2.ext.bidder).to.deep.equal({ accountId: '12', kv: { section: 'sport' } });
    });

    it('keeps an ortb2Imp tagid and flags test bids', () => {
      bid.ortb2Imp = { tagid: 'home/top' };
      bid.params = { accountId: 12, test: true };
      const imp = spec.buildRequests([bid], bidderRequest).data.imp[0];
      expect(imp.tagid).to.equal('home/top');
      expect(imp.ext.bidder.test).to.equal(true);
    });

    it('forwards the page and the consent signals', () => {
      const data = spec.buildRequests([bid], bidderRequest).data;
      expect(data.site.page).to.equal('https://example.com/article');
      expect(data.regs.ext.gdpr).to.equal(1);
      expect(data.user.ext.consent).to.equal('CONSENT_STRING');
    });
  });

  describe('interpretResponse', () => {
    let request;

    beforeEach(() => {
      const bid = deepClone(bidRequestBase);
      request = spec.buildRequests([bid], { bidderCode: 'smxsp', bids: [bid], ortb2: {} });
    });

    it('maps an OpenRTB bid to a Prebid bid in EUR', () => {
      const serverResponse = {
        body: {
          id: request.data.id,
          cur: 'EUR',
          seatbid: [{
            seat: 'smxsp',
            bid: [{
              id: 'decision-token',
              impid: 'bid-id-1',
              price: 2.5,
              adm: '<div>ad</div>',
              w: 300,
              h: 250,
              crid: '700',
              cid: '70',
              adomain: ['advertiser.fr'],
              mtype: 1,
            }],
          }],
        },
      };
      const { bids } = spec.interpretResponse(serverResponse, request);
      expect(bids).to.have.lengthOf(1);
      const b = bids[0];
      expect(b.requestId).to.equal('bid-id-1');
      expect(b.cpm).to.equal(2.5);
      expect(b.currency).to.equal('EUR');
      expect(b.width).to.equal(300);
      expect(b.height).to.equal(250);
      expect(b.ad).to.equal('<div>ad</div>');
      expect(b.creativeId).to.equal('700');
      expect(b.netRevenue).to.equal(true);
      expect(b.ttl).to.equal(300);
      expect(b.mediaType).to.equal('banner');
      expect(b.meta.advertiserDomains).to.deep.equal(['advertiser.fr']);
    });

    it('returns no bid on an empty (204) response', () => {
      expect(spec.interpretResponse({ body: undefined }, request)).to.deep.equal([]);
      expect(spec.interpretResponse({}, request)).to.deep.equal([]);
    });
  });
});
