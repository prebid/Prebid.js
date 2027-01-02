import { expect } from 'chai';
import sinon from 'sinon';
import * as utils from 'src/utils.js';
import { spec } from 'modules/nexusBidAdapter.js';
import { nexusSpec } from '../../../libraries/nexus/adapter.js';
import { DEMO_BID_ENDPOINT, DEMO_ORIGIN, DEMO_PLACEMENT_ID, REVIEW_PLACEMENT_ID } from '../../../libraries/nexus/contract.js';

describe('Nexus Bid Adapter', function () {
  const size = [300, 250];
  const placementId = 'publisher-top';
  const page = window.origin + '/article?private=value';
  const reviewEndpoint = 'https://us.mybestcpm.com/prebid/bid';
  const slot = (bidId = 'imp-1') => ({ bidId, params: { placementId }, mediaTypes: { banner: { sizes: [size] } } });
  const publishedSlot = (bidId = 'imp-1') => ({ ...slot(bidId), params: { placementId, endpoint: reviewEndpoint } });
  const auction = () => ({ refererInfo: { page, frameLocation: page }, gdprConsent: { gdprApplies: false }, timeout: 800 });
  const winningBid = () => ({ impid: 'imp-1', price: 2, crid: 'review', adm: '<b>${AUCTION_PRICE}</b>', w: 300, h: 250, adomain: ['brand.example'] });
  const call = () => spec.buildRequests([publishedSlot()], auction())[0];
  const body = bid => ({ id: 'imp-1', cur: 'USD', seatbid: [{ bid: [bid] }] });

  function responsiveSlot() {
    const placements = [
      { placementId: 'wide', size: [728, 90] },
      { placementId, size },
      { placementId: 'mobile', size: [320, 50] }
    ];
    return {
      ...slot(),
      params: { endpoint: reviewEndpoint, placements },
      mediaTypes: { banner: { sizes: placements.map(p => p.size) } }
    };
  }

  it('respects banner, format and impression floors in both directions', function () {
    const banner = {
      ext: { bidfloor: 0.75, bidfloorcur: 'USD' },
      format: [
        { w: 300, h: 250, ext: { bidfloor: 1.75, bidfloorcur: 'USD' } },
        { w: 728, h: 90, ext: { bidfloor: 0.5 } }
      ]
    };
    const bid = {
      ...responsiveSlot(),
      ortb2Imp: { bidfloor: 0.25, banner },
      getFloor: () => ({ currency: 'USD', floor: 0.45 })
    };
    const [request] = spec.buildRequests([bid], auction());
    expect(request.data.floor).to.equal(0.75);
    expect(request.data.fallback.floor).to.equal(1.75);
    const interpret = price => spec.interpretResponse({
      body: { ...body({ ...winningBid(), price }), ext: { nexus: { placementId } } }
    }, request);
    expect(interpret(0.8)).to.deep.equal([]);
    expect(interpret(1.75)[0].cpm).to.equal(1.75);
    bid.ortb2Imp.bidfloor = 2;
    expect(spec.buildRequests([bid], auction())[0].data.fallback.floor).to.equal(2);
  });

  it('honors explicit ad unit minimums and rejects invalid shared floors', function () {
    const build = ortb2Imp => spec.buildRequests([{ ...publishedSlot(), ortb2Imp }], auction());
    const minimum = (floorMin, floorMinCur) => ({ ext: { prebid: { floors: { floorMin, floorMinCur } } } });
    expect(build(minimum(1.75, 'USD'))[0].data.floor).to.equal(1.75);
    expect(build(minimum(0.5))[0].data.floor).to.equal(0.5);
    expect(build(minimum(1, 'EUR'))).to.deep.equal([]);
    expect(build(minimum(-1))).to.deep.equal([]);
    for (const ext of [{ bidfloor: -1 }, { bidfloor: NaN }, { bidfloor: '1' }, { bidfloor: 1, bidfloorcur: 'EUR' }]) {
      expect(build({ banner: { ext } })).to.deep.equal([]);
    }
  });

  it('uses the first eligible size after a failed quote and prices the next reserve independently', function () {
    const bid = responsiveSlot();
    for (const fail of [() => ({ currency: 'EUR', floor: 2 }), () => { throw new Error('No rate'); }]) {
      bid.getFloor = sinon.spy(({ size: [w] }) => w === 728 ? fail() : { currency: 'USD', floor: w / 100 });
      const [request] = spec.buildRequests([bid], auction());
      expect(request.data).to.include({ placementId, floor: 3 });
      expect(request.data.fallback).to.deep.equal({ placementId: 'mobile', size: [320, 50], floor: 3.2 });
      expect(bid.getFloor.callCount).to.equal(3);
      expect(spec.interpretResponse({ body: body({ ...winningBid(), price: 3 }) }, request)[0].width).to.equal(300);
    }
    bid.getFloor = () => ({ currency: 'EUR', floor: 2 });
    expect(spec.buildRequests([bid], auction())).to.deep.equal([]);
  });

  it('skips only ineligible format floors and keeps duplicate rules from lowering a floor', function () {
    const bid = responsiveSlot();
    const format = [
      { w: 728, h: 90, ext: { bidfloor: 1, bidfloorcur: 'EUR' } },
      { w: 300, h: 250, ext: { bidfloor: 1.5 } },
      { w: 300, h: 250, ext: { bidfloor: 0.5 } },
      { w: 320, h: 50, ext: { bidfloor: -1 } }
    ];
    bid.ortb2Imp = { banner: { format } };
    const [request] = spec.buildRequests([bid], auction());
    expect(request.data).to.include({ placementId, floor: 1.5 });
    expect(request.data).not.to.have.property('fallback');
    expect(bid.params.placements[0].placementId).to.equal('wide');
  });

  it('never sends a ratio as pixel dimensions, even when Prebid also exposes it in sizes', function () {
    const ratio = { wratio: 16, hratio: 9, wmin: 320 };
    const bid = { ...publishedSlot(), mediaTypes: { banner: { sizes: [[16, 9]], format: [ratio] } } };
    expect(spec.isBidRequestValid(bid)).to.equal(false);
    expect(spec.buildRequests([bid], auction())).to.deep.equal([]);
    const pixels = { w: 16, h: 9 };
    bid.mediaTypes.banner.format = [pixels];
    expect(spec.buildRequests([bid], auction())[0].data.size).to.deep.equal([16, 9]);
    bid.mediaTypes.banner.format = 'invalid';
    expect(spec.buildRequests([bid], auction())).to.deep.equal([]);
    bid.mediaTypes.banner.sizes = [null, [16, 9]];
    bid.mediaTypes.banner.format = [pixels, null];
    expect(spec.buildRequests([bid], auction())[0].data.size).to.deep.equal([16, 9]);
    const mixed = responsiveSlot();
    mixed.ortb2Imp = { banner: { format: [{ wratio: 728, hratio: 90 }, { w: 300, h: 250 }] } };
    const [request] = spec.buildRequests([mixed], auction());
    expect(request.data.placementId).to.equal(placementId);
    expect(request.data).not.to.have.property('fallback');
  });

  it('keeps the reviewer ID out of ordinary auctions and requires a marked test response', function () {
    const review = publishedSlot();
    review.params.placementId = REVIEW_PLACEMENT_ID;
    const build = test => spec.buildRequests([review], { ...auction(), ortb2: { test } });
    expect(build(undefined)).to.deep.equal([]);
    expect(build(0)).to.deep.equal([]);
    const [request] = build(1);
    expect(request.url).to.equal(reviewEndpoint + '?test=1');
    const response = { ...body(winningBid()), ext: { nexus: { test: 1 } } };
    expect(spec.interpretResponse({ body: response }, request)).to.have.lengthOf(1);
    expect(spec.interpretResponse({ body: body(winningBid()) }, request)).to.deep.equal([]);
    const live = { ...request, nexus: { ...request.nexus, test: undefined } };
    expect(spec.interpretResponse({ body: response }, live)).to.deep.equal([]);
    expect(spec.interpretResponse({ body: body(winningBid()) }, live)).to.deep.equal([]);
    review.mediaTypes.banner.sizes = [[728, 90]];
    expect(spec.isBidRequestValid(review)).to.equal(false);
    expect(build(1)).to.deep.equal([]);
  });

  it('excludes both test IDs from the commercial reserve', function () {
    for (const id of [REVIEW_PLACEMENT_ID, DEMO_PLACEMENT_ID]) {
      const bid = responsiveSlot();
      bid.params.placements[1].placementId = id;
      const [request] = spec.buildRequests([bid], auction());
      expect(request.data.fallback.placementId).to.equal('mobile');
      expect(request.data.test).to.equal(undefined);
    }
  });

  it('declines mandatory DSA requirements from either request location even if the other is optional', function () {
    const build = (root, regs) => spec.buildRequests([publishedSlot()], {
      ...auction(), ortb2: { ext: { dsa: root }, regs: { ext: { dsa: regs } } }
    });
    const optional = { dsarequired: 1, datatopub: 1 };
    expect(build(optional, optional)).to.have.lengthOf(1);
    for (const required of [{ dsarequired: 2 }, { dsarequired: 3 }, { datatopub: 2 }]) {
      expect(build(required)).to.deep.equal([]);
      expect(build(required, optional)).to.deep.equal([]);
      expect(build(optional, required)).to.deep.equal([]);
    }
  });

  it('rejects malformed DSA signals in either location and accepts optional flags', function () {
    const build = (root, regs) => spec.buildRequests([publishedSlot()], {
      ...auction(), ortb2: { ext: { dsa: root }, regs: { ext: { dsa: regs } } }
    });
    const optional = { dsarequired: 0, datatopub: 0 };
    expect(build(optional, { dsarequired: 1 })).to.have.lengthOf(1);
    expect(build({ datatopub: 1 }, undefined)).to.have.lengthOf(1);
    for (const invalid of ['invalid', null, [], 0, { dsarequired: '1' }, { datatopub: '2' }, { datatopub: -1 }]) {
      expect(build(invalid, optional)).to.deep.equal([]);
      expect(build(optional, invalid)).to.deep.equal([]);
    }
  });

  it('validates seller domains and IDs on every SupplyChain node before sending', function () {
    const node = { asi: 'Seller-1.Example', sid: 'a:b.c-123', hp: 1 };
    const build = patch => spec.buildRequests([publishedSlot()], {
      ...auction(), ortb2: { source: { schain: { ver: '1.0', complete: 1, nodes: [node, { ...node, ...patch }] } } }
    });
    expect(build({ sid: '2' })[0].data.schain.nodes[0]).to.deep.equal({ ...node, asi: 'seller-1.example' });
    for (const asi of ['seller', 'bad domain', 'a..example', 'seller.test/path', '-a.example', 'a-.example',
      'a.9', 'a.example.', '_a.test', 'a'.repeat(64) + '.test', 'https://a.test', 'a.123']) {
      expect(build({ asi }), asi).to.deep.equal([]);
    }
    for (const sid of ['a b', 'a,b', 'a/b', 'a#b', '  ', 'a\nb', 'a'.repeat(257)]) {
      expect(build({ sid }), sid).to.deep.equal([]);
    }
  });

  it('passes SupplyChain 1.1 with technical participants without changing their order', function () {
    const nodes = [{ asi: 'supply.example', sid: '42', hp: 1 }, { asi: 'tech.example', sid: '12', hp: 0 }];
    const build = schain => spec.buildRequests([publishedSlot()], { ...auction(), ortb2: { source: { schain } } });
    for (const complete of [0, 1, 2]) {
      const schain = { ver: '1.1', complete, nodes };
      const [req] = build(schain);
      expect(req.data.schain).to.deep.equal(schain);
    }
    expect(build({ ver: '1.0', complete: 2, nodes })).to.deep.equal([]);
    expect(build({ ver: '1.1', complete: 3, nodes })).to.deep.equal([]);
    expect(build({ ver: '1.2', complete: 1, nodes })).to.deep.equal([]);
  });

  it('accepts a configured HTTPS host and rejects unapproved destinations', function () {
    expect(call().url).to.equal(reviewEndpoint);
    for (const endpoint of [undefined, 'http://bid.example/prebid/bid', 'https://bid.example/prebid/bid',
      reviewEndpoint + '?tracking=1', reviewEndpoint + '#fragment', reviewEndpoint + '/extra']) {
      const bid = publishedSlot();
      bid.params.endpoint = endpoint;
      expect(spec.isBidRequestValid(bid)).to.equal(false);
      expect(spec.buildRequests([bid], auction())).to.deep.equal([]);
    }
  });

  it('normalizes the approved host and requires the exact bid path without user information', function () {
    const build = endpoint => spec.buildRequests([{ ...slot(), params: { placementId, endpoint } }], auction());
    expect(build('https://US.MYBESTCPM.COM:443/prebid/bid')[0].url).to.equal(reviewEndpoint);
    for (const endpoint of [
      'https://name@us.mybestcpm.com/prebid/bid', 'https://us.mybestcpm.com:9443/prebid/bid',
      'https://us.mybestcpm.com/other/../prebid/bid', 'https://us.mybestcpm.com?x=/prebid/bid',
      'https://us.mybestcpm.com/prebid/bid?', 'https://us.mybestcpm.com/prebid/bid#',
      '//us.mybestcpm.com/prebid/bid', DEMO_BID_ENDPOINT
    ]) {
      expect(build(endpoint), endpoint).to.deep.equal([]);
    }
  });

  it('accepts XID subdomains of approved RTB hosts and rejects other subdomains', function () {
    const approved = new URL(reviewEndpoint);
    approved.hostname = '52.' + approved.hostname;
    const bid = publishedSlot();
    bid.params.endpoint = approved.href;
    expect(spec.isBidRequestValid(bid)).to.equal(true);
    expect(spec.buildRequests([bid], auction())[0].url).to.equal(approved.href);

    for (const prefix of ['0.', '052.', 'other.', '52.other.']) {
      const wrong = new URL(reviewEndpoint);
      wrong.hostname = prefix + wrong.hostname;
      bid.params.endpoint = wrong.href;
      expect(spec.isBidRequestValid(bid)).to.equal(false);
      expect(spec.buildRequests([bid], auction())).to.deep.equal([]);
    }
  });

  it('diagnoses missing and unapproved endpoints without logging the configured address', function () {
    const diagnose = sinon.spy();
    const bidder = nexusSpec(null, { bidderOrigins: [new URL(reviewEndpoint).origin], getOrigin: () => window.origin, diagnose });
    const missing = slot('missing');
    const invalid = publishedSlot('invalid');
    invalid.params.endpoint = 'https://other.example/prebid/bid';
    expect(bidder.isBidRequestValid(missing)).to.equal(false);
    expect(bidder.isBidRequestValid(invalid)).to.equal(false);
    expect(diagnose.args).to.deep.equal([['missing_endpoint', 'missing', placementId], ['invalid_endpoint', 'invalid', placementId]]);
    expect(bidder.buildRequests([missing, publishedSlot(), invalid], auction()).map(req => req.nexus.id)).to.deep.equal(['imp-1']);
    expect(nexusSpec(reviewEndpoint).isBidRequestValid(slot())).to.equal(true);
  });

  it('accepts a public ID and exactly one valid fixed banner size', function () {
    expect(spec.code).to.equal('nexus');
    expect(spec.supportedMediaTypes).to.deep.equal(['banner']);
    expect(spec.isBidRequestValid(publishedSlot())).to.equal(true);
    for (const bid of [null, { ...publishedSlot(), params: {} }, { ...publishedSlot(), params: { placementId: 'x/y' } },
      { ...publishedSlot(), mediaTypes: { video: {} } }, { ...publishedSlot(), mediaTypes: { banner: { sizes: [size, size] } } },
      { ...publishedSlot(), mediaTypes: { banner: { sizes: [[0, 250]] } } }]) {
      expect(spec.isBidRequestValid(bid)).to.equal(false);
    }
  });

  it('builds one simple POST per impression using the origin of the configured page', function () {
    const second = publishedSlot('imp-2');
    second.getFloor = query => {
      expect(query).to.deep.equal({ currency: 'USD', mediaType: 'banner', size });
      return { floor: 1.25, currency: 'USD' };
    };
    const refererInfo = { location: page, page: window.origin + '/canonical', frameLocation: page };
    const [a, b] = spec.buildRequests([publishedSlot(), second], { ...auction(), refererInfo });
    expect(a.method).to.equal('POST');
    expect(new URL(a.url).pathname).to.equal('/prebid/bid');
    expect(a.url).to.equal(b.url);
    expect(a.options).to.include({ contentType: 'text/plain', withCredentials: false });
    expect(b.data).to.deep.equal({
      id: 'imp-2',
      placementId,
      size,
      floor: 1.25,
      timeout: 800,
      origin: window.origin,
      gdpr: 0
    });
    expect(b.nexus.timeout).to.equal(800);
    expect(a.nexus.floor).to.equal(0);
  });

  it('requires the Prebid publisher page and executing frame to match the browser page origin', function () {
    const differentOrigin = 'https://parent.example/article';
    const blocked = [undefined, {}, { page }, { page: differentOrigin, location: page, frameLocation: page },
      { page, location: differentOrigin, frameLocation: page }, { page, location: null, frameLocation: page },
      { page, frameLocation: differentOrigin }, { page, frameLocation: null, stack: [page] },
      { page: '', topmostLocation: page, frameLocation: page }, { legacy: { referer: page }, frameLocation: page }];
    for (const refererInfo of blocked) {
      expect(spec.buildRequests([publishedSlot()], { ...auction(), refererInfo })).to.deep.equal([]);
    }
    for (const refererInfo of [{ page, frameLocation: page }, { topmostLocation: page, frameLocation: page },
      { page, topmostLocation: differentOrigin, frameLocation: page }, { page, stack: [page, window.origin + '/frame'] }]) {
      const [request] = spec.buildRequests([publishedSlot()], { ...auction(), refererInfo });
      expect(request.data.origin).to.equal(window.origin);
    }
  });

  it('strips page details and only accepts HTTP on a loopback host', function () {
    const build = url => spec.buildRequests([publishedSlot()], { ...auction(), refererInfo: { page: url, frameLocation: url } });
    for (const origin of ['https://publisher.example:8443', 'http://localhost:3000', 'http://127.0.0.1', 'http://[::1]:8000']) {
      const [request] = build(origin + '/article/@author?ref=private#section');
      expect(request.data.origin).to.equal(origin);
    }
    for (const url of ['http://publisher.example', 'http://localhost.example', 'https://name@publisher.example/article',
      'blob:https://publisher.example/opaque', 'https://invalid:port', '/relative', 'about:blank']) {
      expect(build(url), url).to.deep.equal([]);
    }
  });

  it('builds requests without optional array helpers on the publisher inputs', function () {
    const stack = [page, window.origin + '/frame'];
    const bids = [publishedSlot(), publishedSlot('imp-2')];
    const cur = ['USD'];
    stack.at = undefined;
    bids.flatMap = undefined;
    cur.includes = undefined;
    const context = { ...auction(), refererInfo: { page, stack }, ortb2: { cur } };
    expect(spec.buildRequests(bids, context).map(req => req.nexus.id)).to.deep.equal(['imp-1', 'imp-2']);
    stack[1] = 'https://other.example/frame';
    expect(spec.buildRequests(bids, context)).to.deep.equal([]);
  });

  it('rejects missing dimensions, duplicate mappings and rewarded inventory', function () {
    const wide = [728, 90];
    const bid = publishedSlot();
    const check = placements => spec.isBidRequestValid({ ...bid, params: { placements, endpoint: reviewEndpoint } });
    const first = { placementId, size };
    expect(check([first, { placementId, size: wide }])).to.equal(false);
    expect(check([first, { placementId: 'other', size }])).to.equal(false);
    expect(check([first, { placementId: 'other', size: new Array(2) }])).to.equal(false);
    expect(check([first, { placementId: 'other', size: wide }])).to.equal(true);
    bid.ortb2Imp = { ext: { prebid: { is_rewarded_inventory: true } } };
    expect(spec.isBidRequestValid(bid)).to.equal(false);
    expect(spec.buildRequests([bid], auction())).to.deep.equal([]);
  });

  it('checks GPP sections across the CMP and both OpenRTB locations without changing their order', function () {
    const gppString = 'DBABLA~HDABY.FYAB.Q';
    const build = (applicableSections, ids, extIds, signal = gppString) => spec.buildRequests([publishedSlot()], {
      ...auction(),
      gppConsent: { gppString, applicableSections },
      ortb2: { regs: { gpp: signal, gpp_sid: ids, ext: { gpp_sid: extIds } } }
    });
    const [request] = build([8, 7], [7, 8], [8, 7]);
    expect(request.data.gppSid).to.deep.equal([8, 7]);
    expect(build([7, 7], [7, 7], [7, 7])).to.deep.equal([]);
    expect(build([8, 7], [7, 7], [8, 7])).to.deep.equal([]);
    expect(build([8, 7], [8, 7], [7])).to.deep.equal([]);
    expect(build([7], [7], [7], 'different')).to.deep.equal([]);
    expect(build([2], [2], [2])).to.deep.equal([]);
    const [noSection] = build([-1], [-1], [-1]);
    expect(noSection.data).to.not.have.property('gpp');
  });

  it('normalizes the seller path and validates every hop without copying extra fields', function () {
    const node = { asi: 'Seller.Example', sid: '42', hp: 0, rid: 'req-1', name: 'unused' };
    const build = nodes => spec.buildRequests([publishedSlot()], {
      ...auction(),
      ortb2: { source: { ext: { schain: { ver: '1.0', complete: 1, nodes } } } }
    });
    const [request] = build([node]);
    expect(request.data.schain.nodes).to.deep.equal([{ asi: 'seller.example', sid: '42', hp: 0, rid: 'req-1' }]);
    expect(build([node, { ...node, hp: 2 }])).to.deep.equal([]);
    expect(build([null])).to.deep.equal([]);
  });

  it('attributes HTTP errors only to an identifiable placement after repricing', function () {
    const diagnose = sinon.spy();
    const bidder = nexusSpec(null, { getOrigin: () => window.origin, bidderOrigins: [new URL(reviewEndpoint).origin], diagnose });
    const bid = responsiveSlot();
    bid.getFloor = sinon.spy(({ size: [w] }) => ({ currency: w === 728 ? 'EUR' : 'USD', floor: 1 }));
    const [request] = bidder.buildRequests([bid], auction());
    for (const id of [request.data.placementId, request.data.fallback.placementId, null, 'unrecognized']) {
      const headers = { 'X-Nexus-Bid-Id': bid.bidId, 'X-Nexus-Placement-Id': id, 'X-Nexus-No-Bid': 'invalid_placement' };
      bidder.onBidderError({
        bidderRequest: { bids: [bid] },
        error: { status: 400, getResponseHeader: name => headers[name] }
      });
    }
    expect(diagnose.args.map(args => args[2])).to.deep.equal([placementId, 'mobile', undefined, undefined]);
    expect(bid.getFloor.callCount).to.equal(3);
  });

  it('only attributes a bidder error when the impression is known', function () {
    const diagnose = sinon.spy();
    const requestDiagnostics = { finish: sinon.spy(), markUnattributedError: sinon.spy() };
    const bidder = nexusSpec(null, { diagnose, requestDiagnostics });
    const bids = [publishedSlot(), publishedSlot('imp-2')];
    bids.find = undefined;
    bidder.onBidderError({ bidderRequest: { bids }, error: { timedOut: true } });
    expect(requestDiagnostics.markUnattributedError.calledOnceWithExactly(bids)).to.equal(true);
    expect(diagnose.called).to.equal(false);
    const error = { status: 500, getResponseHeader: name => name === 'X-Nexus-Bid-Id' ? 'imp-2' : 'unknown' };
    bidder.onBidderError({ bidderRequest: { bids }, error });
    expect(requestDiagnostics.finish.calledOnceWithExactly('imp-2', false)).to.equal(true);
    expect(diagnose.calledOnceWithExactly('requestError', 'imp-2', placementId)).to.equal(true);
  });

  it('forwards Prebid’s timeout even when the auction was queued before dispatch', function () {
    for (const timeout of [800, 2500]) {
      const [request] = spec.buildRequests([publishedSlot()], { ...auction(), timeout, auctionStart: Date.now() - 3000 });
      expect(request.data.timeout).to.equal(timeout);
    }
    for (const timeout of [undefined, Number.NaN, Infinity, 0, -1]) {
      expect(spec.buildRequests([publishedSlot()], { ...auction(), timeout })).to.deep.equal([]);
    }
  });

  it('suppresses unsupported privacy contexts and bids', function () {
    for (const changes of [{ gdprConsent: undefined }, { gdprConsent: { gdprApplies: true } },
      {
        gdprConsent: {
          gdprApplies: true,
          consentString: 'CQvalidTc.signal',
          vendorData: { purpose: { consents: { 2: true } }, vendor: { consents: { 110: true } } }
        }
      },
      { ortb2: { regs: { gdpr: 1 } } }, { ortb2: { regs: { coppa: 1 } } },
      { ortb2: { regs: { ext: { gpc: '1' } } } }, { ortb2: { regs: { gpc: 1 } } }, { uspConsent: '1YNN' },
      { gppConsent: { applicableSections: [7] } }, { ortb2: { regs: { gpp: 'signal' } } }]) {
      expect(spec.buildRequests([publishedSlot()], { ...auction(), ...changes })).to.deep.equal([]);
    }
    const invalid = { ...publishedSlot(), ortb2Imp: { bidfloor: 1, bidfloorcur: 'EUR' } };
    expect(spec.buildRequests([invalid, { ...publishedSlot(), bidId: '/' }], auction())).to.deep.equal([]);
    const unconvertible = { ...publishedSlot(), getFloor: () => ({ floor: 1, currency: 'EUR' }) };
    expect(spec.buildRequests([unconvertible], auction())).to.deep.equal([]);
    const firstPartyFloor = { ...publishedSlot(), ortb2Imp: { bidfloor: 0.5 } };
    expect(spec.buildRequests([firstPartyFloor], auction())[0].nexus.floor).to.equal(0.5);
  });

  it('applies the higher USD floor independently to each size and rejects bids below it', function () {
    const bid = {
      ...slot(),
      params: { endpoint: reviewEndpoint, placements: [{ placementId: 'wide', size: [728, 90] }, { placementId, size }] },
      mediaTypes: { banner: { sizes: [[728, 90], size] } },
      getFloor: ({ size }) => ({ currency: 'USD', floor: size[0] === 728 ? 2 : 1 })
    };
    for (const [bidfloor, primary, reserve] of [[0.5, 2, 1], [1.5, 2, 1.5], [2.5, 2.5, 2.5]]) {
      const [req] = spec.buildRequests([{ ...bid, ortb2Imp: { bidfloor, bidfloorcur: 'USD' } }], auction());
      expect(req.data.floor).to.equal(primary);
      expect(req.data.fallback.floor).to.equal(reserve);
      for (const [id, w, h, floor] of [['wide', 728, 90, primary], [placementId, 300, 250, reserve]]) {
        const interpret = price => spec.interpretResponse({
          body: { ...body({ ...winningBid(), w, h, price }), ext: { nexus: { placementId: id } } }
        }, req);
        expect(interpret(floor - 0.01)).to.deep.equal([]);
        expect(interpret(floor)[0].cpm).to.equal(floor);
      }
    }
  });

  it('keeps impression floors when no rule matches and declines incompatible amounts', function () {
    const build = (ortb2Imp, quote) => spec.buildRequests([{ ...publishedSlot(), ortb2Imp, getFloor: () => quote }], auction());
    for (const quote of [undefined, null, {}, { currency: 'USD', floor: 0 }]) {
      expect(build({ bidfloor: 2.5 }, quote)[0].data.floor).to.equal(2.5);
    }
    for (const imp of [{ bidfloor: 2.5, bidfloorcur: 'EUR' }, { bidfloor: -1 }, { bidfloor: Infinity }, { bidfloor: '2' }]) {
      expect(build(imp, { currency: 'USD', floor: 1 })).to.deep.equal([]);
    }
    for (const floor of [-1, NaN, Infinity, '2']) {
      expect(build({ bidfloor: 1 }, { currency: 'USD', floor })).to.deep.equal([]);
    }
  });

  it('accepts both single-size forms and preserves publisher restrictions per impression', function () {
    const flat = { ...publishedSlot(), mediaTypes: { banner: { sizes: [300, 250] } } };
    expect(spec.isBidRequestValid(flat)).to.equal(true);
    for (const imp of [{ pmp: { private_auction: 1 } }, { pmp: { deals: [{ id: 'private' }] } }, { instl: 1 },
      { rwdd: 1 }, { banner: { mimes: ['image/gif'] } }, { banner: { battr: [1] } }]) {
      const blocked = { ...publishedSlot('blocked'), ortb2Imp: imp };
      expect(spec.isBidRequestValid(blocked)).to.equal(false);
      expect(spec.buildRequests([blocked, flat], auction()).map(r => r.nexus.id)).to.deep.equal(['imp-1']);
    }
    const blockedBanner = { ...publishedSlot(), mediaTypes: { banner: { sizes: [size], btype: [4] } } };
    expect(spec.isBidRequestValid(blockedBanner)).to.equal(false);
    const brokenFloor = { ...publishedSlot(), getFloor: () => { throw new Error('Floor unavailable'); } };
    expect(spec.buildRequests([brokenFloor, flat], auction())).to.have.lengthOf(1);
  });

  it('requires an eligible web auction and routes explicit tests to the test-only URL', function () {
    for (const fields of [{ badv: ['buyer.example'] }, { bcat: ['IAB1'] }, { acat: ['IAB1'] }, { bapp: ['app.id'] },
      { wseat: ['22'] }, { bseat: ['23'] }, { wlang: ['bg'] }, { wlangb: ['bg-BG'] }, { cur: ['EUR'] }, { at: 2 },
      { source: { schain: {} } }, { source: { ext: { schain: {} } } }, { test: '1' }, { app: {} }, { dooh: {} }, { regs: { ext: { dsa: { dsarequired: 2 } } } },
      { regs: { ext: { dsa: { datatopub: 2 } } } }]) {
      expect(spec.buildRequests([publishedSlot()], { ...auction(), ortb2: fields })).to.deep.equal([]);
    }
    const ordinary = { ...auction(), ortb2: { at: 1, cur: ['USD'], test: 0, bcat: [] } };
    const [normal] = spec.buildRequests([publishedSlot()], ordinary);
    const [probe] = spec.buildRequests([publishedSlot()], { ...auction(), ortb2: { test: 1 } });
    expect(normal.url).to.equal(new URL(normal.url).origin + '/prebid/bid');
    expect(probe.url).to.equal(normal.url + '?test=1');
    expect(normal.data).not.to.have.property('test');
    expect(probe.data.test).to.equal(1);
    const bid = { impid: probe.nexus.id, w: 300, h: 250, crid: 'probe', price: 1.2, adm: '<b>Preview</b>' };
    const response = { id: probe.nexus.id, cur: 'USD', seatbid: [{ bid: [bid] }] };
    expect(spec.interpretResponse({ body: response }, { ...probe, url: normal.url })).to.deep.equal([]);
    const [preview] = spec.interpretResponse({ body: { ...response, ext: { nexus: { test: 1 } } } }, probe);
    expect(preview.creativeId).to.equal('probe');
  });

  it('keeps ordinary and demo bidder requests on their own endpoints', function () {
    const endpoint = 'https://bid.example/prebid/bid';
    const demoSlot = { ...slot('demo'), params: { placementId: DEMO_PLACEMENT_ID } };
    const probe = { ...auction(), ortb2: { test: 1 } };
    const onDemo = nexusSpec(endpoint, { getOrigin: () => DEMO_ORIGIN, demoEndpoint: DEMO_BID_ENDPOINT });
    const onPublisher = nexusSpec(endpoint, { getOrigin: () => 'https://publisher.example', demoEndpoint: DEMO_BID_ENDPOINT });
    expect(onDemo.buildRequests([slot(), demoSlot], auction()).map(request => request.url)).to.deep.equal([endpoint]);
    expect(onDemo.buildRequests([slot(), demoSlot], probe).map(request => request.url))
      .to.deep.equal([endpoint + '?test=1', DEMO_BID_ENDPOINT + '?test=1']);
    expect(onPublisher.buildRequests([demoSlot], probe)).to.deep.equal([]);
    const unconfigured = nexusSpec(endpoint, { getOrigin: () => DEMO_ORIGIN });
    expect(unconfigured.buildRequests([demoSlot], probe)).to.deep.equal([]);
  });

  it('only accepts the registered demo size and endpoint, including responsive placements', function () {
    const demo = { ...slot(), params: { placementId: DEMO_PLACEMENT_ID } };
    const info = { page: DEMO_ORIGIN, frameLocation: DEMO_ORIGIN };
    const probe = { ...auction(), refererInfo: info, ortb2: { test: 1 } };
    const wide = [728, 90];
    const wrongSize = { ...demo, mediaTypes: { banner: { sizes: [wide] } } };
    const mapped = { ...wrongSize, params: { placements: [{ placementId: DEMO_PLACEMENT_ID, size: wide }] } };
    const wrongEndpoint = { ...demo, params: { ...demo.params, endpoint: reviewEndpoint } };
    expect(spec.isBidRequestValid(demo)).to.equal(true);
    for (const bid of [wrongSize, mapped, wrongEndpoint]) {
      expect(spec.isBidRequestValid(bid)).to.equal(false);
      expect(spec.buildRequests([bid], probe)).to.deep.equal([]);
    }
    expect(spec.buildRequests([demo], { ...probe, ortb2: { test: 0 } })).to.deep.equal([]);
  });

  it('limits only the demo request to its supported timeout in a mixed test auction', function () {
    const demo = { ...slot('demo'), params: { placementId: DEMO_PLACEMENT_ID } };
    for (const timeout of [800, 1000, 1001, 2500]) {
      const probe = { ...auction(), timeout, refererInfo: { page: DEMO_ORIGIN, frameLocation: DEMO_ORIGIN }, ortb2: { test: 1 } };
      const [preview, other] = spec.buildRequests([demo, publishedSlot()], probe);
      expect(preview.url).to.equal(DEMO_BID_ENDPOINT + '?test=1');
      expect(preview.data.timeout).to.equal(Math.min(timeout, 1000));
      expect(preview.nexus.timeout).to.equal(preview.data.timeout);
      expect(other.data.timeout).to.equal(timeout);
      expect(probe.timeout).to.equal(timeout);
    }
  });

  it('selects a matching responsive placement and passes eligible TCF, GPP and SupplyChain', function () {
    const bidder = nexusSpec('https://bid.example/prebid/bid', { getOrigin: () => 'https://publisher.example', getGvlId: () => 110 });
    const bid = {
      ...slot(),
      params: { placements: [{ size: [728, 90], placementId: 'wide' }, { size, placementId }] }
    };
    const schain = { ver: '1.0', complete: 0, nodes: [{ asi: 'supply.example', sid: '42', hp: 1 }] };
    const gdprConsent = {
      gdprApplies: true,
      consentString: 'CQvalidTc.signal',
      vendorData: { purpose: { consents: { 2: true } }, vendor: { consents: { 110: true } } }
    };
    const gppConsent = { gppString: 'DBABLA~HDABY.FYAB.Q', applicableSections: [7] };
    const [request] = bidder.buildRequests([bid], { ...auction(), gdprConsent, gppConsent, ortb2: { source: { schain } } });
    expect(request.data).to.include({ placementId, gdpr: 1, consent: gdprConsent.consentString, gpp: gppConsent.gppString });
    expect(request.data.schain).to.deep.equal(schain);
    expect(request.data.gppSid).to.deep.equal([7]);
    expect(bidder.buildRequests([bid], { ...auction(), gdprConsent: { ...gdprConsent, vendorData: {} } })).to.deep.equal([]);
    expect(bidder.buildRequests([{ ...bid, params: { ...bid.params, placementId } }], auction())).to.deep.equal([]);
  });

  it('selects sizes in placement order and rejects duplicate mappings even for an unmatched size', function () {
    const placements = [
      { placementId: 'wide', size: [728, 90] },
      { placementId: 'square', size },
      { placementId: 'mobile', size: [320, 50] }
    ];
    const bid = {
      ...slot(),
      params: { placements, endpoint: reviewEndpoint },
      mediaTypes: { banner: { sizes: [[320, 50], size, size] } }
    };
    const [request] = spec.buildRequests([bid], auction());
    expect(request.data.placementId).to.equal('square');
    expect(request.data.fallback.placementId).to.equal('mobile');
    placements[0].placementId = 'square';
    expect(spec.buildRequests([bid], auction())).to.deep.equal([]);
  });

  it('matches a reserve placement and its own USD floor within the original request', function () {
    const bidder = nexusSpec('https://bid.example/prebid/bid', { getOrigin: () => 'https://publisher.example' });
    const bid = {
      bidId: 'banner',
      params: { placements: [{ placementId: 'wide', size: [728, 90] }, { placementId: 'reserve', size: [300, 250] }] },
      mediaTypes: { banner: { sizes: [[728, 90], [300, 250]] } },
      getFloor: ({ size }) => ({ currency: 'USD', floor: size[0] === 728 ? 2 : 1 })
    };
    const [request] = bidder.buildRequests([bid], { timeout: 500, auctionStart: Date.now(), ortb2: { regs: { gdpr: 0 } } });
    expect(request.data.fallback).to.deep.equal({ placementId: 'reserve', size: [300, 250], floor: 1 });
    const offer = { impid: 'banner', crid: '1', w: 300, h: 250, adm: '<b>test</b>', price: 1 };
    const response = {
      id: 'banner',
      cur: 'USD',
      ext: { nexus: { placementId: 'reserve', renderToken: 'A'.repeat(24) } },
      seatbid: [{ bid: [offer] }]
    };
    const [result] = bidder.interpretResponse({ body: response }, request);
    expect(result.cpm).to.equal(1);
    expect(result.ad).to.equal(offer.adm);
    expect(result.meta).to.deep.equal({ advertiserDomains: [] });
    const unexpectedTest = { ...response, ext: { nexus: { ...response.ext.nexus, test: 1 } } };
    expect(bidder.interpretResponse({ body: unexpectedTest }, request)).to.deep.equal([]);
    expect(bidder.interpretResponse({ body: { ...response, ext: { nexus: { placementId: 'wide' } } } }, request)).to.deep.equal([]);
    expect(bidder.interpretResponse({ body: { ...response, ext: { nexus: { placementId: 'unknown' } } } }, request)).to.deep.equal([]);
  });

  it('reports attributed no-bids to the publisher debug callback', function () {
    const diagnostics = [];
    const bidder = nexusSpec('https://bid.example/prebid/bid', {
      getOrigin: () => 'https://publisher.example', diagnose: (...args) => diagnostics.push(args)
    });
    const [request] = bidder.buildRequests([slot()], auction());
    const headers = new Headers({ 'X-Nexus-No-Bid': 'price_floor', 'X-Nexus-Placement-Id': request.nexus.placementId });
    expect(bidder.interpretResponse({ headers }, request)).to.deep.equal([]);
    bidder.onBidderError({
      error: { getResponseHeader: name => name === 'X-Nexus-No-Bid' ? 'invalid_placement' : 'imp-2' },
      bidderRequest: { bids: [slot(), { ...slot('imp-2'), params: { placementId: 'publisher-bottom' } }] }
    });
    expect(diagnostics).to.deep.equal([['price_floor', 'imp-1', request.nexus.placementId],
      ['invalid_placement', 'imp-2', 'publisher-bottom']]);
  });

  it('uses the Prebid bidder timeout callback for bidder-level debug logging', function () {
    const log = sinon.stub(utils, 'logInfo');
    try {
      spec.onTimeout([slot(), slot('imp-late')]);
      expect(log.calledOnceWithExactly('Nexus diagnostic', 'bidTimeout', '', '')).to.equal(true);
    } finally {
      log.restore();
    }
  });

  it('selects the highest eligible net bid across seats and keeps the first bid on equal prices', function () {
    const valid = winningBid();
    const response = body(valid);
    response.seatbid.push({
      bid: [
        { ...valid, price: 4, exp: '30' }, { ...valid, price: 5, exp: 30.5 }, { ...valid, price: 6, exp: null },
        { ...valid, price: 7, adm: '<VAST version="4.0"></VAST>' },
        { ...valid, crid: 'best', price: 3, exp: 60 }, { ...valid, crid: 'equal', price: 3 }
      ]
    });
    const [bid] = spec.interpretResponse({ body: response }, call());
    expect(bid).to.include({ creativeId: 'best', cpm: 3, ttl: 30 });
    expect(spec.interpretResponse()).to.deep.equal([]);
  });

  it('rejects unsolicited deals before ranking open bids across seats', function () {
    const deal = { ...winningBid(), dealid: 'private', crid: 'deal', price: 5 };
    for (const dealid of ['private', '', null]) {
      expect(spec.interpretResponse({ body: body({ ...deal, dealid }) }, call())).to.deep.equal([]);
    }
    const response = body(deal);
    response.seatbid.push({ bid: [winningBid()] });
    const bids = spec.interpretResponse({ body: response }, call());
    expect(bids).to.have.lengthOf(1);
    expect(bids[0]).to.include({ creativeId: 'review', cpm: 2 });
  });

  it('maps a matched USD response to a net bid and caps lifetime', function () {
    const request = call();
    const [bid] = spec.interpretResponse({ body: body(winningBid()) }, request);
    expect(bid).to.include({
      requestId: 'imp-1',
      creativeId: 'review',
      currency: 'USD',
      cpm: 2,
      width: 300,
      height: 250,
      ttl: 30,
      netRevenue: true,
      mediaType: 'banner',
      ad: '<b>2</b>'
    });
    expect(bid.meta.advertiserDomains).to.deep.equal(['brand.example']);
    const [short] = spec.interpretResponse({ body: body({ ...winningBid(), exp: 4, adomain: null }) }, request);
    expect(short.ttl).to.equal(4);
    expect(short.meta.advertiserDomains).to.deep.equal([]);
  });

  it('keeps only non-empty advertiser domains in response order', function () {
    const adomain = ['a.example', null, '  ', 7, 'b.example'];
    const [bid] = spec.interpretResponse({ body: body({ ...winningBid(), adomain }) }, call());
    expect(bid.meta.advertiserDomains).to.deep.equal(['a.example', 'b.example']);
  });

  it('rejects unmatched, unusable and below-floor bids and both empty response forms', function () {
    const request = call();
    for (const changes of [{ impid: 'other' }, { crid: '' }, { w: 301 }, { exp: 0 },
      { price: 0 }, { adm: '<?xml version="1.0"?>' }, { adm: '' }, { nurl: 'https://notice.example' }]) {
      expect(spec.interpretResponse({ body: body({ ...winningBid(), ...changes }) }, request)).to.deep.equal([]);
    }
    for (const envelope of [undefined, { ...body(winningBid()), id: 'other' }, { ...body(winningBid()), cur: 'EUR' },
      { id: 'imp-1', cur: 'USD', seatbid: [null, { bid: [] }] }]) {
      expect(spec.interpretResponse({ body: envelope }, request)).to.deep.equal([]);
    }
    request.nexus.floor = 3;
    expect(spec.interpretResponse({ body: body(winningBid()) }, request)).to.deep.equal([]);
  });
});
