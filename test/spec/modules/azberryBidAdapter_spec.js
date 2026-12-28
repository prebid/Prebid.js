import { expect } from 'chai';
import sinon from 'sinon';
import { spec, ENDPOINTS, SYNC_URL, SYNC_SID, TEST_SID } from 'modules/azberryBidAdapter.ts';
import * as utils from 'src/utils.js';

// load modules that register ORTB processors
import 'src/prebid.js';

const SID = 'publisher-sid';

function makeBidRequest(overrides = {}) {
  return {
    bidder: 'azberry',
    params: { sid: SID },
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    adUnitCode: 'div-banner',
    bidId: 'bid-1',
    bidderRequestId: 'bidder-request-1',
    auctionId: 'auction-1',
    transactionId: 'transaction-1',
    ...overrides
  };
}

function makeBidderRequest(bidRequests) {
  return {
    bidderCode: 'azberry',
    auctionId: 'auction-1',
    bidderRequestId: 'bidder-request-1',
    timeout: 1000,
    refererInfo: { page: 'https://publisher.example.com/article', domain: 'publisher.example.com' },
    bids: bidRequests,
    ortb2: { site: { page: 'https://publisher.example.com/article', domain: 'publisher.example.com' } }
  };
}

function build(bidRequests) {
  return spec.buildRequests(bidRequests, makeBidderRequest(bidRequests));
}

describe('Azberry bid adapter', () => {
  let timeZone;

  beforeEach(() => {
    timeZone = 'America/New_York';
    sinon.stub(Intl, 'DateTimeFormat').callsFake(() => ({ resolvedOptions: () => ({ timeZone }) }));
  });

  afterEach(() => {
    Intl.DateTimeFormat.restore();
  });

  it('exposes the bidder code, gvlid and media types', () => {
    expect(spec.code).to.equal('azberry');
    expect(spec.gvlid).to.equal(1548);
    expect(spec.supportedMediaTypes).to.have.members(['banner', 'video', 'native']);
  });

  it('uses the Azberry hosts', () => {
    expect(ENDPOINTS).to.deep.equal({
      us: 'https://us1rtb.oneadtag.com/api/v1/bid',
      eu: 'https://eu1rtb.oneadtag.com/api/v1/bid',
      ap: 'https://ap1rtb.oneadtag.com/api/v1/bid'
    });
    expect(SYNC_URL).to.equal('https://us1rtb-user-sync.oneadtag.com/api/v1/sync/start');
    expect(SYNC_SID).to.equal('prebidaz');
    expect(TEST_SID).to.equal('test-azberry-prebidjs');
  });

  [
    ['America/New_York', 'https://us1rtb.oneadtag.com/api/v1/bid'],
    ['Europe/Istanbul', 'https://eu1rtb.oneadtag.com/api/v1/bid'],
    ['Asia/Tokyo', 'https://ap1rtb.oneadtag.com/api/v1/bid']
  ].forEach(([zone, endpoint]) => {
    it(`sends a user in ${zone} to ${endpoint}`, () => {
      timeZone = zone;
      expect(build([makeBidRequest()])[0].url).to.equal(`${endpoint}?sid=${SID}`);
    });
  });

  it('builds an OpenRTB 2.5 request with the sid in imp.ext.bidder', () => {
    // banner.topframe depends on whether the page is framed; pin it so the test does not depend on the runner
    const inIframe = sinon.stub(utils, 'inIframe').returns(true);
    let request;
    try {
      [request] = build([makeBidRequest()]);
    } finally {
      inIframe.restore();
    }
    expect(request.method).to.equal('POST');
    expect(request.data.imp).to.deep.equal([{
      id: 'bid-1',
      banner: { topframe: 0, format: [{ w: 300, h: 250 }] },
      secure: 1,
      ext: { bidder: { sid: SID } }
    }]);
    expect(request.data.test).to.equal(0);
  });

  it('flags requests for the Azberry test sid as tests', () => {
    const [request] = build([makeBidRequest({ params: { sid: 'test-azberry-prebidjs' } })]);
    expect(request.url).to.equal('https://us1rtb.oneadtag.com/api/v1/bid?sid=test-azberry-prebidjs');
    expect(request.data.test).to.equal(1);
  });

  it('turns a response into bids', () => {
    const [request] = build([makeBidRequest()]);
    const bids = spec.interpretResponse({
      body: {
        id: 'resp',
        seatbid: [{ seat: 'azberry', bid: [{ id: 'b1', impid: 'bid-1', price: 1.5, adm: '<div>ad</div>', crid: 'cr1', w: 300, h: 250, mtype: 1 }] }]
      }
    }, request);
    expect(bids).to.have.lengthOf(1);
    expect(bids[0]).to.include({
      requestId: 'bid-1',
      cpm: 1.5,
      currency: 'USD',
      mediaType: 'banner',
      ad: '<div>ad</div>',
      netRevenue: true,
      ttl: 300
    });
  });

  it('syncs through the Azberry sync host', () => {
    expect(spec.getUserSyncs({ iframeEnabled: true }, [], { gdprApplies: true, consentString: 'CONSENT' })).to.deep.equal([{
      type: 'iframe',
      url: 'https://us1rtb-user-sync.oneadtag.com/api/v1/sync/start?sid=prebidaz&gdpr=1&consent=CONSENT'
    }]);
  });

  it('fires the win notice', () => {
    const pixel = sinon.stub(utils, 'politeTriggerPixel');
    try {
      spec.onBidWon({ nurl: 'https://t.example.com/win?p=${AUCTION_PRICE}', originalCpm: 2.5, cpm: 3 });
      expect(pixel.calledOnceWith('https://t.example.com/win?p=2.5')).to.be.true;
    } finally {
      pixel.restore();
    }
  });
});
