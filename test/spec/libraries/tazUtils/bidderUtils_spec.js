import { expect } from 'chai';
import sinon from 'sinon';
import { createTazBidderSpec, getMediaTypeForBid, getRegionForTimeZone } from 'libraries/tazUtils/bidderUtils.ts';
import * as utils from 'src/utils.js';

// load modules that register ORTB processors
import 'src/prebid.js';
import { setConfig as setCurrencyConfig, resetCurrency } from 'modules/currency.ts';

const CODE = 'testbidder';
const GVLID = 1234;
const ENDPOINTS = {
  us: 'https://us.example.com/bid',
  eu: 'https://eu.example.com/bid',
  ap: 'https://ap.example.com/bid'
};
const SYNC_URL = 'https://sync.example.com/start';
const SYNC_SID = 'sync-sid-x';
const TEST_SID = 'test-sid';
const SID = 'publisher-sid';

const spec = createTazBidderSpec({ code: CODE, gvlid: GVLID, endpoints: ENDPOINTS, syncUrl: SYNC_URL, syncSid: SYNC_SID, testSid: TEST_SID });

function makeBidRequest(overrides = {}) {
  return {
    bidder: CODE,
    params: { sid: SID },
    mediaTypes: { banner: { sizes: [[300, 250], [728, 90]] } },
    adUnitCode: 'div-banner',
    bidId: 'bid-1',
    bidderRequestId: 'bidder-request-1',
    auctionId: 'auction-1',
    transactionId: 'transaction-1',
    ...overrides
  };
}

function makeBidderRequest(bidRequests, ortb2 = {}) {
  return {
    bidderCode: CODE,
    auctionId: 'auction-1',
    bidderRequestId: 'bidder-request-1',
    timeout: 1000,
    refererInfo: { page: 'https://publisher.example.com/article', domain: 'publisher.example.com' },
    bids: bidRequests,
    ortb2: {
      site: { page: 'https://publisher.example.com/article', domain: 'publisher.example.com' },
      ...ortb2
    }
  };
}

function buildSingle(bidRequests, ortb2) {
  const requests = spec.buildRequests(bidRequests, makeBidderRequest(bidRequests, ortb2));
  expect(requests).to.have.lengthOf(1);
  return requests[0];
}

describe('tazUtils bidderUtils', () => {
  describe('spec', () => {
    it('takes the bidder code and gvlid from the config', () => {
      expect(spec.code).to.equal(CODE);
      expect(spec.gvlid).to.equal(GVLID);
      expect(spec.supportedMediaTypes).to.have.members(['banner', 'video', 'native']);
    });

    it('keeps specs built from different configs independent', () => {
      const other = createTazBidderSpec({
        code: 'otherbidder',
        gvlid: 1,
        endpoints: { us: 'https://other.example.com/us', eu: 'https://other.example.com/eu', ap: 'https://other.example.com/ap' },
        syncUrl: 'https://other.example.com/sync',
        syncSid: 'other-sid'
      });
      const bids = [makeBidRequest()];
      expect(other.buildRequests(bids, makeBidderRequest(bids))[0].url).to.match(/^https:\/\/other\.example\.com\/(us|eu|ap)\?/);
      expect(spec.buildRequests(bids, makeBidderRequest(bids))[0].url).to.match(/^https:\/\/(us|eu|ap)\.example\.com\/bid\?/);
      expect(other.getUserSyncs({ iframeEnabled: true }, [])[0].url).to.equal('https://other.example.com/sync?sid=other-sid');
      expect(spec.getUserSyncs({ iframeEnabled: true }, [])[0].url).to.equal(`${SYNC_URL}?sid=${SYNC_SID}`);
    });
  });

  describe('isBidRequestValid', () => {
    it('accepts a non-empty sid', () => {
      expect(spec.isBidRequestValid(makeBidRequest())).to.be.true;
    });

    [
      ['missing params', undefined],
      ['missing sid', {}],
      ['empty sid', { sid: '' }],
      ['blank sid', { sid: '   ' }],
      ['numeric sid', { sid: 123 }],
      ['null sid', { sid: null }]
    ].forEach(([name, params]) => {
      it(`rejects ${name}`, () => {
        expect(spec.isBidRequestValid(makeBidRequest({ params }))).to.be.false;
      });
    });

    it('prefixes its warnings with the bidder code', () => {
      const warn = sinon.stub(utils, 'logWarn');
      try {
        spec.isBidRequestValid(makeBidRequest({ params: {} }));
        expect(warn.firstCall.args[0]).to.match(new RegExp(`^${CODE}: `));
      } finally {
        warn.restore();
      }
    });

    it('rejects an audio only ad unit', () => {
      expect(spec.isBidRequestValid(makeBidRequest({ mediaTypes: { audio: { mimes: ['audio/mp4'] } } }))).to.be.false;
    });

    it('accepts an ad unit that has audio next to a supported media type', () => {
      const bid = makeBidRequest({ mediaTypes: { banner: { sizes: [[300, 250]] }, audio: { mimes: ['audio/mp4'] } } });
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });
  });

  describe('buildRequests', () => {
    let timeZone;

    beforeEach(() => {
      timeZone = 'America/New_York';
      sinon.stub(Intl, 'DateTimeFormat').callsFake(() => ({ resolvedOptions: () => ({ timeZone }) }));
    });

    afterEach(() => {
      Intl.DateTimeFormat.restore();
    });

    [
      ['America/New_York', 'us'],
      ['Europe/Istanbul', 'eu'],
      ['Asia/Tokyo', 'ap']
    ].forEach(([zone, region]) => {
      it(`routes a user in ${zone} to the ${region} endpoint`, () => {
        timeZone = zone;
        expect(buildSingle([makeBidRequest()]).url).to.equal(`${ENDPOINTS[region]}?sid=${SID}`);
      });
    });

    it('falls back to the us endpoint when the time zone cannot be read', () => {
      Intl.DateTimeFormat.callsFake(() => { throw new Error('unavailable'); });
      expect(buildSingle([makeBidRequest()]).url).to.equal(`${ENDPOINTS.us}?sid=${SID}`);
    });

    it('sends a single POST to the endpoint with the sid in the query string', () => {
      const request = buildSingle([makeBidRequest()]);
      expect(request.method).to.equal('POST');
      expect(request.url).to.equal(`${ENDPOINTS.us}?sid=${SID}`);
    });

    it('url-encodes the sid', () => {
      const request = buildSingle([makeBidRequest({ params: { sid: 'a b&c' } })]);
      expect(request.url).to.equal(`${ENDPOINTS.us}?sid=a%20b%26c`);
    });

    it('puts every ad unit sharing a sid into one request', () => {
      const bids = [
        makeBidRequest({ bidId: 'bid-1', adUnitCode: 'div-1' }),
        makeBidRequest({ bidId: 'bid-2', adUnitCode: 'div-2' })
      ];
      const request = buildSingle(bids);
      expect(request.data.imp.map(imp => imp.id)).to.have.members(['bid-1', 'bid-2']);
    });

    it('splits ad units with different sids into separate requests', () => {
      const bids = [
        makeBidRequest({ bidId: 'bid-1' }),
        makeBidRequest({ bidId: 'bid-2', params: { sid: 'other' } }),
        makeBidRequest({ bidId: 'bid-3' })
      ];
      const requests = spec.buildRequests(bids, makeBidderRequest(bids));
      expect(requests).to.have.lengthOf(2);
      expect(requests[0].url).to.equal(`${ENDPOINTS.us}?sid=${SID}`);
      expect(requests[0].data.imp.map(imp => imp.id)).to.have.members(['bid-1', 'bid-3']);
      expect(requests[1].url).to.equal(`${ENDPOINTS.us}?sid=other`);
      expect(requests[1].data.imp.map(imp => imp.id)).to.deep.equal(['bid-2']);
    });

    it('trims whitespace around the sid', () => {
      const bids = [
        makeBidRequest({ bidId: 'bid-1', params: { sid: ` ${TEST_SID} ` } }),
        makeBidRequest({ bidId: 'bid-2', params: { sid: TEST_SID } })
      ];
      const request = buildSingle(bids);
      expect(request.url).to.equal(`${ENDPOINTS.us}?sid=${TEST_SID}`);
      expect(request.data.test).to.equal(1);
      expect(request.data.imp.map(imp => imp.ext.bidder.sid)).to.deep.equal([TEST_SID, TEST_SID]);
    });

    it('passes the sid in imp.ext.bidder, the shape Prebid Server sends', () => {
      const request = buildSingle([makeBidRequest()]);
      expect(request.data.imp[0].ext.bidder).to.deep.equal({ sid: SID });
    });

    it('builds banner imps', () => {
      const request = buildSingle([makeBidRequest()]);
      expect(request.data.imp[0].banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 728, h: 90 }]);
    });

    if (FEATURES.VIDEO) {
      it('builds video imps', () => {
        const bid = makeBidRequest({
          mediaTypes: {
            video: { context: 'instream', playerSize: [[640, 480]], mimes: ['video/mp4'], protocols: [2, 3] }
          }
        });
        const imp = buildSingle([bid]).data.imp[0];
        expect(imp.video).to.include({ w: 640, h: 480 });
        expect(imp.video.mimes).to.deep.equal(['video/mp4']);
        expect(imp.banner).to.be.undefined;
      });
    }

    if (FEATURES.NATIVE) {
      it('builds native imps', () => {
        const bid = makeBidRequest({
          mediaTypes: {
            native: {
              ortb: { ver: '1.2', assets: [{ id: 1, required: 1, title: { len: 80 } }] }
            }
          },
          nativeOrtbRequest: { ver: '1.2', assets: [{ id: 1, required: 1, title: { len: 80 } }] }
        });
        const imp = buildSingle([bid]).data.imp[0];
        expect(imp.native).to.exist;
        expect(JSON.parse(imp.native.request).assets[0].title.len).to.equal(80);
      });
    }

    it('does not send audio, from mediaTypes or ortb2Imp', () => {
      const bid = makeBidRequest({
        mediaTypes: { banner: { sizes: [[300, 250]] }, audio: { mimes: ['audio/mp4'], minduration: 5 } },
        ortb2Imp: { audio: { maxduration: 30 } }
      });
      const imp = buildSingle([bid]).data.imp[0];
      expect(imp.audio).to.be.undefined;
      expect(imp.banner).to.exist;
    });

    it('downgrades the request to OpenRTB 2.5', () => {
      const request = buildSingle([makeBidRequest()], {
        regs: { gdpr: 1, us_privacy: '1YNN', gpp: 'GPP', gpp_sid: [7] },
        user: { consent: 'CONSENT', eids: [{ source: 'example.com', uids: [{ id: 'uid' }] }] },
        source: { schain: { ver: '1.0', complete: 1, nodes: [{ asi: 'example.com', sid: '1', hp: 1 }] } },
        device: { sua: { platform: { brand: 'macOS' } } }
      }).data;

      expect(request.regs.gdpr).to.be.undefined;
      expect(request.regs.us_privacy).to.be.undefined;
      expect(request.regs.gpp).to.be.undefined;
      expect(request.regs.ext).to.include({ gdpr: 1, us_privacy: '1YNN', gpp: 'GPP' });
      expect(request.regs.ext.gpp_sid).to.deep.equal([7]);

      expect(request.user.consent).to.be.undefined;
      expect(request.user.eids).to.be.undefined;
      expect(request.user.ext.consent).to.equal('CONSENT');
      expect(request.user.ext.eids).to.have.lengthOf(1);

      expect(request.source.schain).to.be.undefined;
      expect(request.source.ext.schain.nodes[0].asi).to.equal('example.com');

      expect(request.device.sua).to.be.undefined;
      expect(request.device.ext.sua.platform.brand).to.equal('macOS');
    });

    it('passes the test flag from first party data', () => {
      expect(buildSingle([makeBidRequest()]).data.test).to.equal(0);
      expect(buildSingle([makeBidRequest()], { test: 1 }).data.test).to.equal(1);
    });

    it('flags requests for the test sid as tests', () => {
      const bids = [
        makeBidRequest({ bidId: 'bid-1' }),
        makeBidRequest({ bidId: 'bid-2', params: { sid: TEST_SID } })
      ];
      const requests = spec.buildRequests(bids, makeBidderRequest(bids));
      expect(requests.map(request => [request.data.imp[0].id, request.data.test])).to.deep.equal([
        ['bid-1', 0],
        ['bid-2', 1]
      ]);
    });

    it('does not flag any sid as a test when no test sid is configured', () => {
      const noTest = createTazBidderSpec({ code: CODE, gvlid: GVLID, endpoints: ENDPOINTS, syncUrl: SYNC_URL, syncSid: SYNC_SID });
      const bids = [makeBidRequest({ params: { sid: TEST_SID } })];
      expect(noTest.buildRequests(bids, makeBidderRequest(bids))[0].data.test).to.equal(0);
    });

    it('requests in the ad server currency rather than a fixed USD', () => {
      setCurrencyConfig({ adServerCurrency: 'EUR', rates: { USD: { EUR: 0.9 } } });
      try {
        expect(buildSingle([makeBidRequest()]).data.cur).to.deep.equal(['EUR']);
      } finally {
        resetCurrency();
      }
    });

    it('sends site data from first party data', () => {
      const request = buildSingle([makeBidRequest()]).data;
      expect(request.site.page).to.equal('https://publisher.example.com/article');
    });
  });

  describe('getRegionForTimeZone', () => {
    [
      ['America/New_York', 'us'],
      ['America/Sao_Paulo', 'us'],
      ['Pacific/Honolulu', 'us'],
      ['Atlantic/Bermuda', 'us'],
      ['Europe/Berlin', 'eu'],
      ['Europe/Istanbul', 'eu'],
      ['Africa/Lagos', 'eu'],
      ['Atlantic/Canary', 'eu'],
      ['Asia/Jerusalem', 'eu'],
      ['Asia/Riyadh', 'eu'],
      ['Asia/Almaty', 'eu'],
      ['Asia/Novosibirsk', 'eu'],
      ['Indian/Reunion', 'eu'],
      ['Asia/Dubai', 'ap'],
      ['Asia/Muscat', 'ap'],
      ['Asia/Shanghai', 'ap'],
      ['Pacific/Tahiti', 'us'],
      ['Asia/Kolkata', 'ap'],
      ['Asia/Singapore', 'ap'],
      ['Australia/Sydney', 'ap'],
      ['Pacific/Auckland', 'ap'],
      ['Indian/Maldives', 'ap'],
      ['Etc/UTC', 'us'],
      ['', 'us'],
      [undefined, 'us']
    ].forEach(([zone, region]) => {
      it(`maps ${zone === '' ? 'an empty zone' : zone} to ${region}`, () => {
        expect(getRegionForTimeZone(zone)).to.equal(region);
      });
    });
  });

  describe('getMediaTypeForBid', () => {
    const bannerImp = { id: 'i', banner: { format: [{ w: 300, h: 250 }] } };
    const videoImp = { id: 'i', video: { w: 640, h: 480 } };
    const nativeImp = { id: 'i', native: { request: '{}' } };
    const multiImp = { id: 'i', banner: {}, video: {} };

    it('prefers mtype when present', () => {
      expect(getMediaTypeForBid({ mtype: 1 }, multiImp, CODE)).to.equal('banner');
      expect(getMediaTypeForBid({ mtype: 2 }, multiImp, CODE)).to.equal('video');
      expect(getMediaTypeForBid({ mtype: 4 }, multiImp, CODE)).to.equal('native');
    });

    it('rejects audio bids', () => {
      expect(getMediaTypeForBid({ mtype: 3 }, bannerImp, CODE)).to.be.undefined;
    });

    it('prefixes its warnings with the bidder code', () => {
      const warn = sinon.stub(utils, 'logWarn');
      try {
        getMediaTypeForBid({ id: 'b', impid: 'i' }, multiImp, CODE);
        expect(warn.firstCall.args[0]).to.match(new RegExp(`^${CODE}: `));
      } finally {
        warn.restore();
      }
    });

    it('falls back to a single format impression', () => {
      expect(getMediaTypeForBid({}, bannerImp, CODE)).to.equal('banner');
      expect(getMediaTypeForBid({}, videoImp, CODE)).to.equal('video');
      expect(getMediaTypeForBid({}, nativeImp, CODE)).to.equal('native');
    });

    it('rejects a multi format impression without mtype', () => {
      expect(getMediaTypeForBid({}, multiImp, CODE)).to.be.undefined;
    });
  });

  describe('interpretResponse', () => {
    function respond(bidRequests, body) {
      const request = buildSingle(bidRequests);
      return spec.interpretResponse({ body }, request);
    }

    it('returns no bids for an empty body', () => {
      const request = buildSingle([makeBidRequest()]);
      expect(spec.interpretResponse({ body: undefined }, request)).to.deep.equal([]);
      expect(spec.interpretResponse({ body: '' }, request)).to.deep.equal([]);
    });

    it('returns no bids for a response without seatbid', () => {
      expect(respond([makeBidRequest()], { id: 'resp', seatbid: [] })).to.deep.equal([]);
    });

    it('builds a banner bid', () => {
      const bids = respond([makeBidRequest()], {
        id: 'resp',
        cur: 'USD',
        seatbid: [{
          seat: CODE,
          bid: [{
            id: 'b1',
            impid: 'bid-1',
            price: 1.5,
            adm: '<div>ad</div>',
            crid: 'cr1',
            w: 300,
            h: 250,
            adomain: ['advertiser.com'],
            mtype: 1
          }]
        }]
      });
      expect(bids).to.have.lengthOf(1);
      expect(bids[0]).to.include({
        requestId: 'bid-1',
        cpm: 1.5,
        currency: 'USD',
        width: 300,
        height: 250,
        creativeId: 'cr1',
        ad: '<div>ad</div>',
        mediaType: 'banner',
        netRevenue: true,
        ttl: 300
      });
      expect(bids[0].meta.advertiserDomains).to.deep.equal(['advertiser.com']);
    });

    if (FEATURES.VIDEO) {
      it('builds a video bid from an OpenRTB 2.5 response without mtype', () => {
        const bidRequest = makeBidRequest({
          mediaTypes: { video: { context: 'instream', playerSize: [[640, 480]], mimes: ['video/mp4'] } }
        });
        const bids = respond([bidRequest], {
          id: 'resp',
          seatbid: [{ bid: [{ id: 'b1', impid: 'bid-1', price: 2, adm: '<VAST version="3.0"></VAST>', crid: 'cr1', w: 640, h: 480 }] }]
        });
        expect(bids).to.have.lengthOf(1);
        expect(bids[0].mediaType).to.equal('video');
        expect(bids[0].vastXml).to.equal('<VAST version="3.0"></VAST>');
      });
    }

    if (FEATURES.VIDEO) {
      const videoBidRequest = () => makeBidRequest({
        mediaTypes: { video: { context: 'instream', playerSize: [[640, 480]], mimes: ['video/mp4'] } }
      });

      it('keeps the win notice nurl out of vastUrl when the VAST is inline', () => {
        const bids = respond([videoBidRequest()], {
          id: 'resp',
          seatbid: [{
            bid: [{
              id: 'b1',
              impid: 'bid-1',
              price: 2.5,
              adm: '<VAST version="3.0"><Impression>https://t.example.com/i?p=${AUCTION_PRICE}</Impression></VAST>',
              nurl: 'https://t.example.com/win?p=${AUCTION_PRICE}',
              crid: 'cr1',
              w: 640,
              h: 480,
              mtype: 2
            }]
          }]
        });
        expect(bids[0].vastUrl).to.be.undefined;
        expect(bids[0].vastXml).to.equal('<VAST version="3.0"><Impression>https://t.example.com/i?p=2.5</Impression></VAST>');
        expect(bids[0].nurl).to.equal('https://t.example.com/win?p=${AUCTION_PRICE}');
      });

      it('uses nurl as the VAST location when there is no inline VAST', () => {
        const bids = respond([videoBidRequest()], {
          id: 'resp',
          seatbid: [{
            bid: [{ id: 'b1', impid: 'bid-1', price: 2.5, nurl: 'https://t.example.com/vast?p=${AUCTION_PRICE}', crid: 'cr1', w: 640, h: 480, mtype: 2 }]
          }]
        });
        expect(bids[0].vastXml).to.be.undefined;
        expect(bids[0].vastUrl).to.equal('https://t.example.com/vast?p=2.5');
      });
    }

    if (FEATURES.NATIVE) {
      it('keeps nurl on native bids and expands price macros in the creative', () => {
        const nativeOrtb = { ver: '1.2', assets: [{ id: 1, required: 1, title: { len: 80 } }] };
        const bidRequest = makeBidRequest({ mediaTypes: { native: { ortb: nativeOrtb } }, nativeOrtbRequest: nativeOrtb });
        const bids = respond([bidRequest], {
          id: 'resp',
          seatbid: [{
            bid: [{
              id: 'b1',
              impid: 'bid-1',
              price: 1,
              adm: JSON.stringify({
                ver: '1.2',
                assets: [{ id: 1, title: { text: 'Hello' } }],
                link: { url: 'https://advertiser.example.com/?p=${AUCTION_PRICE}' },
                eventtrackers: [{ event: 1, method: 1, url: 'https://t.example.com/imp?p=${AUCTION_PRICE}' }]
              }),
              nurl: 'https://t.example.com/win?p=${AUCTION_PRICE}',
              crid: 'cr1',
              mtype: 4
            }]
          }]
        });
        expect(bids[0].mediaType).to.equal('native');
        expect(bids[0].nurl).to.equal('https://t.example.com/win?p=${AUCTION_PRICE}');
        expect(bids[0].native.ortb.link.url).to.equal('https://advertiser.example.com/?p=1');
        expect(bids[0].native.ortb.eventtrackers[0].url).to.equal('https://t.example.com/imp?p=1');
      });
    }

    it('leaves the banner win notice to the creative', () => {
      const bids = respond([makeBidRequest()], {
        id: 'resp',
        seatbid: [{
          bid: [{ id: 'b1', impid: 'bid-1', price: 1, adm: '<div/>', nurl: 'https://t.example.com/win', crid: 'cr1', w: 300, h: 250, mtype: 1 }]
        }]
      });
      expect(bids[0].nurl).to.be.undefined;
      expect(bids[0].ad).to.include('https://t.example.com/win');
    });

    it('treats a response without cur as USD', () => {
      const bids = respond([makeBidRequest()], {
        id: 'resp',
        seatbid: [{ bid: [{ id: 'b1', impid: 'bid-1', price: 1, adm: '<div/>', crid: 'cr1', w: 300, h: 250, mtype: 1 }] }]
      });
      expect(bids[0].currency).to.equal('USD');
    });

    it('uses the response currency', () => {
      const bids = respond([makeBidRequest()], {
        id: 'resp',
        cur: 'EUR',
        seatbid: [{ bid: [{ id: 'b1', impid: 'bid-1', price: 1, adm: '<div/>', crid: 'cr1', w: 300, h: 250, mtype: 1 }] }]
      });
      expect(bids[0].currency).to.equal('EUR');
    });

    it('attributes an untyped bid on a banner and audio ad unit to banner', () => {
      const bidRequest = makeBidRequest({ mediaTypes: { banner: { sizes: [[300, 250]] }, audio: { mimes: ['audio/mp4'] } } });
      const bids = respond([bidRequest], {
        id: 'resp',
        seatbid: [{ bid: [{ id: 'b1', impid: 'bid-1', price: 1, adm: '<div/>', crid: 'cr1', w: 300, h: 250 }] }]
      });
      expect(bids.map(bid => bid.mediaType)).to.deep.equal(['banner']);
    });

    it('drops audio bids', () => {
      const bids = respond([makeBidRequest()], {
        id: 'resp',
        seatbid: [{
          bid: [
            { id: 'audio', impid: 'bid-1', price: 1, adm: '<div/>', crid: 'c', w: 300, h: 250, mtype: 3 },
            { id: 'plain', impid: 'bid-1', price: 1, adm: '<div/>', crid: 'c', w: 300, h: 250 }
          ]
        }]
      });
      expect(bids.map(bid => [bid.requestId, bid.mediaType])).to.deep.equal([['bid-1', 'banner']]);
    });

    if (FEATURES.VIDEO) {
      it('drops a multi format bid without mtype, keeping a typed one', () => {
        const multi = makeBidRequest({
          mediaTypes: {
            banner: { sizes: [[300, 250]] },
            video: { context: 'outstream', playerSize: [[640, 480]], mimes: ['video/mp4'] }
          }
        });
        const bids = respond([multi], {
          id: 'resp',
          seatbid: [{
            bid: [
              { id: 'ambiguous', impid: 'bid-1', price: 1, adm: '<div/>', crid: 'c', w: 300, h: 250 },
              { id: 'typed', impid: 'bid-1', price: 1, adm: '<div/>', crid: 'c', w: 300, h: 250, mtype: 1 }
            ]
          }]
        });
        expect(bids.map(bid => [bid.requestId, bid.mediaType])).to.deep.equal([['bid-1', 'banner']]);
      });
    }
  });

  describe('onBidWon', () => {
    let pixel;

    beforeEach(() => {
      pixel = sinon.stub(utils, 'politeTriggerPixel');
    });

    afterEach(() => {
      pixel.restore();
    });

    it('fires nurl with the auction price filled from the original cpm', () => {
      spec.onBidWon({ nurl: 'https://t.example.com/win?p=${AUCTION_PRICE}', originalCpm: 2.5, cpm: 3 });
      expect(pixel.calledOnceWith('https://t.example.com/win?p=2.5')).to.be.true;
    });

    it('fills every auction price macro and leaves the bid unchanged', () => {
      const bid = { nurl: 'https://t.example.com/win?p=${AUCTION_PRICE}&q=${AUCTION_PRICE}', originalCpm: 2.5, cpm: 3 };
      spec.onBidWon(bid);
      expect(pixel.calledOnceWith('https://t.example.com/win?p=2.5&q=2.5')).to.be.true;
      expect(bid.nurl).to.equal('https://t.example.com/win?p=${AUCTION_PRICE}&q=${AUCTION_PRICE}');
    });

    it('falls back to cpm when originalCpm is missing', () => {
      spec.onBidWon({ nurl: 'https://t.example.com/win?p=${AUCTION_PRICE}', cpm: 3 });
      expect(pixel.calledOnceWith('https://t.example.com/win?p=3')).to.be.true;
    });

    it('does nothing without nurl', () => {
      spec.onBidWon({ cpm: 3 });
      expect(pixel.called).to.be.false;
    });
  });

  describe('getUserSyncs', () => {
    it('returns nothing when iframe syncs are disabled', () => {
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [])).to.deep.equal([]);
    });

    it('returns an iframe sync without consent params when there is no GDPR data', () => {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);
      expect(syncs).to.deep.equal([{ type: 'iframe', url: `${SYNC_URL}?sid=${SYNC_SID}` }]);
    });

    it('passes GDPR applicability and the consent string', () => {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, [], { gdprApplies: true, consentString: 'CONSENT' });
      const url = new URL(syncs[0].url);
      expect(url.origin + url.pathname).to.equal(SYNC_URL);
      expect(url.searchParams.get('sid')).to.equal(SYNC_SID);
      expect(url.searchParams.get('gdpr')).to.equal('1');
      expect(url.searchParams.get('consent')).to.equal('CONSENT');
    });

    it('reports gdpr=0 when GDPR does not apply', () => {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, [], { gdprApplies: false, consentString: '' });
      const url = new URL(syncs[0].url);
      expect(url.searchParams.get('gdpr')).to.equal('0');
      expect(url.searchParams.get('consent')).to.equal('');
    });
  });

  it('does not mutate the bid requests it is given', () => {
    const bids = [makeBidRequest()];
    const copy = utils.deepClone(bids);
    spec.buildRequests(bids, makeBidderRequest(bids));
    expect(bids).to.deep.equal(copy);
  });
});
