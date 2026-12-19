import { spec } from '../../../modules/zeta_globalBidAdapter.js';

describe('Zeta Bid Adapter', function() {
  const bannerRequest = [{
    bidId: 12345,
    auctionId: 67890,
    mediaTypes: {
      banner: {
        sizes: [[300, 250]],
      }
    },
    refererInfo: {
      page: 'testprebid.com'
    },
    params: {
      placement: 12345,
      user: {
        uid: 12345,
        buyeruid: 12345
      },
      device: {
        ip: '111.222.33.44',
        geo: {
          country: 'USA'
        }
      },
      definerId: '44253',
      test: 1
    }
  }];

  it('Test the bid validation function', function() {
    const validBid = spec.isBidRequestValid(bannerRequest[0]);
    const invalidBid = spec.isBidRequestValid(null);

    expect(validBid).to.be.true;
    expect(invalidBid).to.be.false;
  });

  it('Test the request processing function', function () {
    const request = spec.buildRequests(bannerRequest, bannerRequest[0]);
    expect(request).to.not.be.empty;

    const payload = request.data;
    expect(payload).to.not.be.empty;
  });

  const responseBody = {
    id: '12345',
    seatbid: [
      {
        bid: [
          {
            id: 'auctionId',
            impid: 'impId',
            price: 0.0,
            adm: 'adMarkup',
            crid: 'creativeId',
            h: 250,
            w: 300
          }
        ]
      }
    ],
    cur: 'USD'
  };

  it('Test the response parsing function', function () {
    const receivedBid = responseBody.seatbid[0].bid[0];
    const response = {};
    response.body = responseBody;

    const bidResponse = spec.interpretResponse(response, null);
    expect(bidResponse).to.not.be.empty;

    const bid = bidResponse[0];
    expect(bid).to.not.be.empty;
    expect(bid.ad).to.equal(receivedBid.adm);
    expect(bid.cpm).to.equal(receivedBid.price);
    expect(bid.height).to.equal(receivedBid.h);
    expect(bid.width).to.equal(receivedBid.w);
    expect(bid.requestId).to.equal(receivedBid.impid);
  });
});

describe('Zeta Global alias GVL IDs', function () {
  it('gives the same-company aliases the parent GVL ID', function () {
    expect(spec.gvlid).to.equal(469);
    expect(spec.aliases).to.deep.include({ code: 'zeta', gvlid: 469 });
  });
});

describe('Zeta Global bid validation, endpoint and user syncs', function () {
  function makeBid(params) {
    return {
      bidId: 'bid-1',
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      params: {
        user: { buyeruid: 'buyer-1' },
        device: { ip: '111.222.33.44' },
        definerId: '44253',
        ...params
      }
    };
  }

  it('rejects bids without a buyeruid, a device IP or a definerId', function () {
    expect(spec.isBidRequestValid(makeBid({ user: {} }))).to.equal(false);
    expect(spec.isBidRequestValid(makeBid({ device: {} }))).to.equal(false);
    expect(spec.isBidRequestValid(makeBid({ definerId: '' }))).to.equal(false);
    expect(spec.isBidRequestValid(makeBid({}))).to.equal(true);
  });

  it('posts to the shared endpoint for the Prebid definer and to a definer path otherwise', function () {
    const bidderRequest = { bidderRequestId: 'req-1', refererInfo: { page: 'https://example.com/' } };
    expect(spec.buildRequests([makeBid({})], bidderRequest).url).to.equal('https://prebid.rfihub.com/prebid');
    expect(spec.buildRequests([makeBid({ definerId: '777' })], bidderRequest).url).to.equal('https://prebid.rfihub.com/prebid/777');
  });

  it('sends the definerId, page and test flag in the payload', function () {
    const request = spec.buildRequests([makeBid({ definerId: '777', test: 1 })], { bidderRequestId: 'req-1', refererInfo: { page: 'https://example.com/' } });
    const payload = JSON.parse(request.data);
    expect(payload.id).to.equal('req-1');
    expect(payload.ext.definerId).to.equal('777');
    expect(payload.site.page).to.equal('https://example.com/');
    expect(payload.test).to.equal(1);
    expect(payload.imp[0].id).to.equal('bid-1');
  });

  it('returns no bids for an empty response body', function () {
    expect(spec.interpretResponse({ body: {} })).to.deep.equal([]);
  });

  it('returns an iframe sync for the definer when iframes are enabled', function () {
    expect(spec.getUserSyncs({ iframeEnabled: true }, [], '777')).to.deep.equal([
      { type: 'iframe', url: 'https://p.rfihub.com/cm?in=1&pub=777' }
    ]);
  });

  it('uses the Prebid definer for the sync when none is given', function () {
    expect(spec.getUserSyncs({ iframeEnabled: true }, [], '')).to.deep.equal([
      { type: 'iframe', url: 'https://p.rfihub.com/cm?in=1&pub=44253' }
    ]);
  });

  it('returns no syncs when iframes are not enabled', function () {
    expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [], '777')).to.deep.equal([]);
  });
});
