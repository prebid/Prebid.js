import { expect } from 'chai';
import { spec, getRefererCandidates, largestAdSize } from 'modules/bidglassBidAdapter.js';
import { config } from 'src/config.js';
import { detectReferer } from 'src/refererDetection.js';
import { redactor } from 'src/activities/redactor.js';
import { activityParams } from 'src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from 'src/activities/modules.js';
import { deepClone } from 'src/utils.js';
import 'modules/allowActivities.js';

const PUB = 'https://pub.example';
const ADS = 'https://adserver.example';
const SUB = 'https://ads.pub.example';
const FORUM = 'https://forum.example';
const WRAPPER = 'https://wrapper.example';
const DESKTOP = { width: 1920, height: 1080 };
const PHONE = { width: 360, height: 740 };

/**
 * Mock window chain, top first and Prebid's window last. Reading anything but `top` and `parent` of a frame whose
 * origin differs from Prebid's throws, as cross-origin access does in a browser.
 */
function mockFrames(frames, screen = DESKTOP) {
  const scriptOrigin = frames[frames.length - 1].origin;
  const mocks = frames.map((f, i) => {
    const mock = {};
    const values = {
      location: { href: f.href, protocol: f.href.split('//')[0], ancestorOrigins: frames.slice(0, i).map(a => a.origin).reverse() },
      document: { referrer: f.referrer ?? '', querySelector: (selector) => (selector.includes('canonical') && f.canonical ? { href: f.canonical } : null) },
      context: f.context,
      screen
    };
    values['innerWidth'] = f.size[0];
    values['innerHeight'] = f.size[1];
    Object.entries(values).forEach(([name, value]) => Object.defineProperty(mock, name, {
      get() {
        if (f.origin !== scriptOrigin) throw new Error('SecurityError: cross-origin frame');
        return value;
      }
    }));
    return mock;
  });
  mocks.forEach((mock, i) => {
    mock.top = mocks[0];
    mock.parent = mocks[Math.max(0, i - 1)];
    mock.self = mock;
  });
  return mocks[mocks.length - 1];
}

/** The bidder request an auction would give Bid Glass if Prebid ran in `win`. */
function bidderRequestFor(win, bidderCode = 'bidglass') {
  const refererInfo = redactor(activityParams(MODULE_TYPE_BIDDER, bidderCode)).refererInfo(deepClone(detectReferer(win)()));
  return { bidderCode, refererInfo };
}

function candidatesFor(frames, { adSize = [300, 250], screen = DESKTOP } = {}) {
  const win = mockFrames(frames, screen);
  return getRefererCandidates(bidderRequestFor(win), adSize, win);
}

const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch (e) {
    return null;
  }
};

// A site registers hosts with Bid Glass, and its pages are on a registered host or under one. Every site here
// registers its domain under ".example": the last two labels of any of its hosts.
const domainOf = (url) => {
  try {
    return new URL(url).hostname.split('.').slice(-2).join('.');
  } catch (e) {
    return null;
  }
};

/**
 * What Bid Glass's server records for a bid request. A candidate counts when it is on the request's origin (the
 * Origin header, which is the origin of the window Prebid runs in) or, when the site's registered host covers
 * that origin, anywhere that host covers. The first one that counts is recorded, then the origin itself if it is
 * covered; otherwise the bid is refused (null). `registered` is any address on the site.
 */
function recorded(frames, registered, options) {
  const requestOrigin = frames[frames.length - 1].origin;
  const site = domainOf(registered);
  const sameSite = domainOf(requestOrigin) === site;
  return candidatesFor(frames, options)
    .filter(url => originOf(url) === requestOrigin || (sameSite && domainOf(url) === site))
    .concat(requestOrigin)
    .find(url => domainOf(url) === site) ?? null;
}

const page = (origin, path, size = [1280, 800]) => ({ origin, href: `${origin}${path}`, size });
const HOME = page(PUB, '/home');
const adFrame = (origin, href, referrer) => ({ origin, href, referrer, size: [300, 250] });
const contentFrame = (origin, path, referrer, size = [800, 600]) => ({ origin, href: `${origin}${path}`, referrer, size });
// Prebid can read the page, but not the frame between the page and its own
const SANDWICH = [HOME, adFrame(SUB, `${SUB}/wrapper.html`, `${PUB}/`), adFrame(PUB, `${PUB}/slot.html`, `${SUB}/`)];

// [where Prebid runs, frames, registered origin, what Bid Glass records, options]
const LAYOUTS = [
  ['a normal page', [HOME], PUB, `${PUB}/home`],
  ['a normal page with a canonical URL', [{ ...HOME, canonical: `${PUB}/canonical` }], PUB, `${PUB}/home`],
  ['a blank same-origin ad frame', [HOME, adFrame(PUB, 'about:blank', `${PUB}/home`)], PUB, `${PUB}/home`],
  ["the publisher's own ad-frame page", [HOME, adFrame(PUB, `${PUB}/adframe.html`, `${PUB}/home`)], PUB, `${PUB}/home`],
  ['a same-site content frame, first load', [HOME, contentFrame(PUB, '/page-1', `${PUB}/home`)], PUB, `${PUB}/page-1`],
  ['a same-site content frame, after a click', [HOME, contentFrame(PUB, '/page-2', `${PUB}/page-1`)], PUB, `${PUB}/page-2`],
  ['a forum embedded on another site, first load', [page(WRAPPER, '/home'), contentFrame(FORUM, '/page-1', `${WRAPPER}/`)], FORUM, `${FORUM}/page-1`],
  ['a forum embedded on another site, after a click', [page(WRAPPER, '/home'), contentFrame(FORUM, '/page-2', `${FORUM}/page-1`)], FORUM, `${FORUM}/page-2`],
  ['a phone-sized embedded forum with a 300x600 ad', [page(WRAPPER, '/home', [360, 740]), contentFrame(FORUM, '/page-2', `${FORUM}/page-1`, [360, 640])], FORUM, `${FORUM}/page-2`, { adSize: [300, 600], screen: PHONE }],
  ['a phone-sized same-site content frame with a 300x600 ad', [page(PUB, '/home', [360, 740]), contentFrame(PUB, '/page-2', `${PUB}/page-1`, [360, 640])], PUB, `${PUB}/page-2`, { adSize: [300, 600], screen: PHONE }],
  ['a same-site content frame with a 300x600 ad', [HOME, contentFrame(PUB, '/page-2', `${PUB}/page-1`)], PUB, `${PUB}/page-2`, { adSize: [300, 600] }],
  ['a same-site content frame with a 970x250 ad', [HOME, contentFrame(PUB, '/page-2', `${PUB}/page-1`, [1150, 700])], PUB, `${PUB}/page-2`, { adSize: [970, 250] }],
  ["the publisher's own 300x600 ad-frame page", [HOME, { ...adFrame(PUB, `${PUB}/adframe.html`, `${PUB}/home`), size: [300, 600] }], PUB, `${PUB}/home`, { adSize: [300, 600] }],
  ['a phone, full-width ad frame around a 320x50 ad', [page(PUB, '/home', [360, 740]), { ...adFrame(PUB, `${PUB}/adframe.html`, `${PUB}/home`), size: [360, 100] }], PUB, `${PUB}/home`, { adSize: [320, 50], screen: PHONE }],
  ['a blank ad frame inside an embedded forum', [page(WRAPPER, '/home'), contentFrame(FORUM, '/page-2', `${FORUM}/page-1`), adFrame(FORUM, 'about:blank', `${FORUM}/page-2`)], FORUM, `${FORUM}/page-2`],
  ['an ad-server frame on another domain', [HOME, adFrame(ADS, `${ADS}/frame.html`, `${PUB}/`)], PUB, null],
  ["the site's own ad frame inside a frame on another of its hosts", SANDWICH, PUB, `${PUB}/home`],
];

describe('Bid Glass Adapter', function () {
  describe('isBidRequestValid', function () {
    const bid = {
      'bidder': 'bidglass',
      'params': {
        'adUnitId': '3'
      },
      'adUnitCode': 'bidglass-testunit',
      'sizes': [[300, 250], [300, 600]],
      'bidId': '30b31c1838de1e',
      'bidderRequestId': '22edbae2733bf6',
      'auctionId': '1d1a030790a475',
    };

    it('should return true when required params found', function () {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return false when required params are not passed', function () {
      const invalidBid = Object.assign({}, bid);
      delete invalidBid.params;
      invalidBid.params = {};
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    const bidRequests = [{
      'bidder': 'bidglass',
      'params': {
        'adUnitId': '3'
      },
      'adUnitCode': 'bidglass-testunit',
      'sizes': [[300, 250], [300, 600]],
      'bidId': '30b31c1838de1e',
      'bidderRequestId': '22edbae2733bf6',
      'auctionId': '1d1a030790a475',
    }];

    let request;
    before(function () {
      request = spec.buildRequests(bidRequests);
    });

    it('sends bid request to our endpoint via POST', function () {
      expect(request.method).to.equal('POST');
    });

    it('sets withCredentials to false', function () {
      expect(request.options.withCredentials).to.equal(false);
    });
  });

  describe('referer candidates', function () {
    afterEach(function () {
      config.resetConfig();
    });

    describe('Bid Glass records the page the ad is shown on', function () {
      LAYOUTS.forEach(([name, frames, registered, expected, options]) => {
        it(`${expected ?? 'refuses the bid'} when Prebid runs in ${name}`, function () {
          expect(recorded(frames, registered, options)).to.equal(expected);
        });
      });
    });

    it('lists the page before an ad-slot sized document', function () {
      expect(candidatesFor([HOME, adFrame(PUB, `${PUB}/adframe.html`, `${PUB}/home`)])).to.eql([`${PUB}/home`, `${PUB}/adframe.html`]);
    });

    it('lists what the browser disclosed about a frame it cannot read', function () {
      expect(candidatesFor([HOME, adFrame(ADS, `${ADS}/frame.html`, `${PUB}/home?a=1`)])).to.eql([`${PUB}/home?a=1`, `${ADS}/frame.html`]);
      expect(candidatesFor([HOME, adFrame(ADS, `${ADS}/frame.html`, '')])).to.eql([PUB, `${ADS}/frame.html`]);
    });

    it('lists only the origin when the referrer says no more than the site', function () {
      expect(candidatesFor([HOME, adFrame(ADS, `${ADS}/frame.html`, `${PUB}/`)])).to.eql([PUB, `${ADS}/frame.html`]);
      expect(candidatesFor([HOME, adFrame(ADS, `${ADS}/frame.html`, PUB)])).to.eql([PUB, `${ADS}/frame.html`]);
    });

    describe('in a frame that has navigated itself', function () {
      const WWW = 'https://www.pub.example';
      const SLOTS = 'https://ads.pub.example';
      const frames = [page(WWW, '/article'), adFrame(SLOTS, `${SLOTS}/slot-b.html`, `${SLOTS}/slot-a.html`)];

      it("does not take the frame's earlier page for the page above it", function () {
        expect(candidatesFor(frames)).to.eql([WWW, `${SLOTS}/slot-b.html`]);
      });

      it('records the site above it, as an ad request from the same frame does', function () {
        expect(recorded(frames, WWW)).to.equal(WWW);
      });

      it("records the frame's own address when it is on another site than the page", function () {
        const elsewhere = [page(WRAPPER, '/article'), adFrame(SLOTS, `${SLOTS}/slot-b.html`, `${SLOTS}/slot-a.html`)];
        expect(candidatesFor(elsewhere)).to.eql([WRAPPER, `${SLOTS}/slot-b.html`]);
        expect(recorded(elsewhere, SLOTS)).to.equal(`${SLOTS}/slot-b.html`);
      });

      it('keeps the referrer when the browser lists no usable origin for the ancestor', function () {
        const sandboxedTop = { origin: 'null', href: `${PUB}/page`, size: [1280, 800] };
        expect(candidatesFor([sandboxedTop, adFrame(PUB, `${PUB}/ad.html`, `${PUB}/page`)])).to.eql([`${PUB}/page`, `${PUB}/ad.html`]);
      });
    });

    it('does not list a page URL that comes from the AMP runtime', function () {
      const ampTop = page('https://cdn.ampproject.org', '/c/s/pub.example/home', [360, 740]);
      const ampAdFrame = { ...adFrame(ADS, `${ADS}/frame.html`, 'https://cdn.ampproject.org/'), context: { sourceUrl: `${PUB}/home` } };
      expect(candidatesFor([ampTop, ampAdFrame], { screen: PHONE })).to.eql([`${ADS}/frame.html`]);
    });

    it('is empty without refererInfo', function () {
      expect(getRefererCandidates(undefined, [300, 250])).to.eql([]);
      expect(getRefererCandidates({}, [300, 250])).to.eql([]);
    });

    it('lists a page it can read before a nearer frame it cannot read', function () {
      expect(candidatesFor(SANDWICH)).to.eql([`${PUB}/home`, SUB, `${PUB}/slot.html`]);
    });

    it('lists the frames it cannot read nearest first', function () {
      const frames = [HOME, adFrame(SUB, `${SUB}/outer.html`, `${PUB}/`), adFrame(ADS, `${ADS}/inner.html`, `${SUB}/`), adFrame(PUB, `${PUB}/slot.html`, `${ADS}/`)];
      expect(candidatesFor(frames)).to.eql([`${PUB}/home`, ADS, SUB, `${PUB}/slot.html`]);
    });

    it('with maxNestedIframes below its own depth, only knows the window Prebid runs in', function () {
      config.setConfig({ maxNestedIframes: 1 });
      expect(candidatesFor([HOME, adFrame(PUB, `${PUB}/adframe.html`, `${PUB}/home`)])).to.eql([`${PUB}/adframe.html`]);
    });

    describe('when the publisher denies transmitPageDetail', function () {
      beforeEach(function () {
        config.setConfig({ pageDetail: { reduce: true } });
      });

      LAYOUTS.forEach(([name, frames, , , options]) => {
        it(`lists no more than sites when Prebid runs in ${name}`, function () {
          const candidates = candidatesFor(frames, options);
          expect(candidates).to.not.be.empty;
          candidates.forEach(url => expect(url).to.equal(originOf(url)));
        });
      });

      it('still lets Bid Glass record the site, as one whose page is not known', function () {
        expect(recorded([HOME], PUB)).to.equal(PUB);
        expect(recorded([page(WRAPPER, '/home'), contentFrame(FORUM, '/page-2', `${FORUM}/page-1`)], FORUM)).to.equal(FORUM);
      });

      it("keeps the page's site ahead of a nearer frame it cannot read", function () {
        expect(candidatesFor(SANDWICH)).to.eql([PUB, SUB]);
      });

      it('does not send the home page it was given in place of the page', function () {
        expect(candidatesFor([page(PUB, '/')])).to.eql([PUB]);
      });

      it('lists full URLs when the publisher exempts Bid Glass with allowActivities', function () {
        config.setConfig({
          allowActivities: {
            transmitPageDetail: { rules: [{ condition: ({ componentName }) => componentName === 'bidglass', allow: true }] }
          }
        });
        expect(recorded([HOME, contentFrame(PUB, '/page-2', `${PUB}/page-1`)], PUB)).to.equal(`${PUB}/page-2`);
      });
    });

    describe('in the request', function () {
      const bidRequests = [
        { bidder: 'bidglass', params: { adUnitId: '3' }, sizes: [[300, 250], [300, 600]], bidId: '30b31c1838de1e' },
        { bidder: 'bidglass', params: { adUnitId: '4' }, sizes: [728, 90], bidId: '40b31c1838de1f' },
      ];

      it('sends the candidates as refs, and the first one as ref', function () {
        const bidderRequest = bidderRequestFor(window);
        const data = JSON.parse(spec.buildRequests(deepClone(bidRequests), bidderRequest).data);
        expect(data.refs).to.eql(getRefererCandidates(bidderRequest, [300, 600], window));
        expect(data.refs).to.not.be.empty;
        expect(data.ref).to.equal(data.refs[0]);
      });

      it('sends no origins read from the window itself', function () {
        const data = JSON.parse(spec.buildRequests(deepClone(bidRequests), bidderRequestFor(window)).data);
        expect(data).to.not.have.property('ori');
      });

      it('measures the ad by its largest size, however the sizes are written', function () {
        expect(largestAdSize([{ sizes: [[300, 250], [970, 250]] }])).to.eql([970, 250]);
        expect(largestAdSize([{ sizes: [970, 250] }])).to.eql([970, 250]);
        expect(largestAdSize([{ sizes: '300x250,970x250' }])).to.eql([970, 250]);
        expect(largestAdSize([{ sizes: [[300, 250]] }, { sizes: [728, 90] }, { sizes: [[300, 600]] }])).to.eql([300, 600]);
        expect(largestAdSize([{ sizes: undefined }, { sizes: null }, { sizes: [] }, {}])).to.eql([0, 0]);
        expect(largestAdSize([])).to.eql([0, 0]);
      });

      it('builds a request when a bid has no sizes', function () {
        const bidderRequest = bidderRequestFor(window);
        [undefined, null, []].forEach(sizes => {
          const data = JSON.parse(spec.buildRequests([{ bidder: 'bidglass', params: { adUnitId: '3' }, sizes, bidId: '30b31c1838de1e' }], bidderRequest).data);
          expect(data.refs).to.eql(getRefererCandidates(bidderRequest, [0, 0], window));
        });
      });

      it('sends no candidates without a bidder request', function () {
        const data = JSON.parse(spec.buildRequests(deepClone(bidRequests)).data);
        expect(data.refs).to.eql([]);
        expect(data.ref).to.equal(null);
      });
    });
  });

  describe('interpretResponse', function () {
    let serverRequest, serverResponse;
    beforeEach(function () {
      serverRequest = {
        data: JSON.stringify({
          'reqId': '30b31c1838de1e',
          'gdprApplies': '1',
          'gdprConsent': 'BOJObISOJObISAABAAENAA4AAAAAo',
          'gppString': 'DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA',
          'gppSid': '7,8',
        })
      };
      serverResponse = {
        body: {
          'bidResponses': [{
            'ad': '<script src="https://bid.glass/hb-unit/999999.js?t=tokenstring&replaceme" async></script>',
            'cpm': '0.01',
            'creativeId': '-1',
            'width': '300',
            'height': '250',
            'requestId': '30b31c1838de1e',
            'meta': {
              'advertiserDomains': ['https://example.com']
            }
          }]
        }
      };
    });

    it('should get the correct bid response', function () {
      const expectedResponse = [{
        'requestId': '30b31c1838de1e',
        'cpm': 0.01,
        'width': 300,
        'height': 250,
        'creativeId': '-1',
        'dealId': null,
        'currency': 'USD',
        'mediaType': 'banner',
        'netRevenue': true,
        'ttl': 10,
        'ad': '<script src="https://bid.glass/hb-unit/999999.js?t=tokenstring&gdprApplies=1&gdprConsent=BOJObISOJObISAABAAENAA4AAAAAo&gppString=DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA&gppSid=7%2C8" async></script>',
        'meta': {
          'advertiserDomains': ['https://example.com']
        }
      }];

      const result = spec.interpretResponse(serverResponse, serverRequest);
      expect(result[0]).to.deep.equal(expectedResponse[0]);
    });

    it('handles empty bid response', function () {
      const response = {
        body: {
          'bidResponses': []
        }
      };
      const result = spec.interpretResponse(response, serverRequest);
      expect(result.length).to.equal(0);
    });
  });
});
