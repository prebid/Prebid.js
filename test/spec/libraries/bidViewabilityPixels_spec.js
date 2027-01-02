import { fireViewabilityPixels, getViewabilityTrackersFromBid } from 'libraries/bidViewabilityPixels/index.js';
import * as pixels from 'src/utils/pixels.js';
import * as sinon from 'sinon';
import { expect } from 'chai';
import { EVENT_TYPE_IMPRESSION, EVENT_TYPE_VIEWABLE, TRACKER_METHOD_IMG, TRACKER_METHOD_JS } from 'src/eventTrackers.js';
import { auctionManager } from 'src/auctionManager.js';

const VIEWABILITY_PIXEL_URLS = [
  'https://domain-1.com/end-point?a=1',
  'https://domain-2.com/end-point/',
  'https://domain-3.com/end-point?a=1'
];

const bidWithViewabilityTrackers = {
  adUnitCode: 'test-unit',
  bidder: 'test-bidder',
  eventtrackers: VIEWABILITY_PIXEL_URLS.map(url => ({
    event: EVENT_TYPE_VIEWABLE,
    method: TRACKER_METHOD_IMG,
    url
  }))
};

describe('bidViewabilityPixels library', function () {
  let sandbox;
  let triggerPixelSpy;
  let insertHtmlIntoIframeSpy;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    triggerPixelSpy = sandbox.stub(pixels, 'sendPixel');
    insertHtmlIntoIframeSpy = sandbox.stub(pixels, 'writeHtmlIntoIframe');
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('getViewabilityTrackersFromBid', function () {
    it('should return { img: [], js: [] } when bid is null, undefined, or has no valid eventtrackers', function () {
      const empty = { img: [], js: [] };
      expect(getViewabilityTrackersFromBid(null)).to.deep.equal(empty);
      expect(getViewabilityTrackersFromBid(undefined)).to.deep.equal(empty);
      expect(getViewabilityTrackersFromBid({ adUnitCode: 'x' })).to.deep.equal(empty);
      expect(getViewabilityTrackersFromBid({ eventtrackers: {} })).to.deep.equal(empty);
      expect(getViewabilityTrackersFromBid({ eventtrackers: 'trackers' })).to.deep.equal(empty);
      expect(getViewabilityTrackersFromBid({ eventtrackers: [] })).to.deep.equal(empty);
    });

    it('should return img and js URLs for viewable trackers', function () {
      const bid = {
        eventtrackers: [
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_IMG, url: 'https://img.com' },
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_JS, url: 'https://js.com' }
        ]
      };
      expect(getViewabilityTrackersFromBid(bid)).to.deep.equal({
        img: ['https://img.com'],
        js: ['https://js.com']
      });
    });

    it('should return only viewable trackers when eventtrackers has mixed event types', function () {
      const bid = {
        eventtrackers: [
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_IMG, url: 'https://viewable.com' },
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'https://impression.com' }
        ]
      };
      expect(getViewabilityTrackersFromBid(bid)).to.deep.equal({
        img: ['https://viewable.com'],
        js: []
      });
    });

    it('should return only js when viewable trackers have JS method only', function () {
      const bid = {
        eventtrackers: [
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_JS, url: 'https://viewable-js.com' }
        ]
      };
      expect(getViewabilityTrackersFromBid(bid)).to.deep.equal({
        img: [],
        js: ['https://viewable-js.com']
      });
    });
  });

  describe('fireViewabilityPixels', function () {
    it('should not call triggerPixel or insertHtmlIntoIframe when bid has no eventtrackers', function () {
      fireViewabilityPixels({ adUnitCode: 'x' });
      expect(triggerPixelSpy.callCount).to.equal(0);
      expect(insertHtmlIntoIframeSpy.callCount).to.equal(0);
    });

    it('should not call triggerPixel or insertHtmlIntoIframe when eventtrackers is empty array', function () {
      fireViewabilityPixels({ bidder: 'test-bidder', eventtrackers: [] });
      expect(triggerPixelSpy.callCount).to.equal(0);
      expect(insertHtmlIntoIframeSpy.callCount).to.equal(0);
    });

    it('should fire one pixel per viewable img URL in eventtrackers', function () {
      fireViewabilityPixels(bidWithViewabilityTrackers);
      expect(triggerPixelSpy.callCount).to.equal(VIEWABILITY_PIXEL_URLS.length);
      VIEWABILITY_PIXEL_URLS.forEach((url, i) => {
        expect(triggerPixelSpy.getCall(i).args[0]).to.equal(url);
      });
    });

    it('should fire viewable JS trackers via insertHtmlIntoIframe with script tag', function () {
      const bid = {
        bidder: 'test-bidder',
        eventtrackers: [
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_JS, url: 'https://viewable-js.com' }
        ]
      };
      fireViewabilityPixels(bid);
      expect(triggerPixelSpy.callCount).to.equal(0);
      expect(insertHtmlIntoIframeSpy.callCount).to.equal(1);
      expect(insertHtmlIntoIframeSpy.getCall(0).args[0]).to.include('script async src="https://viewable-js.com"');
    });

    it('should HTML-escape JS tracker URLs so they cannot break out of the script src attribute', function () {
      const maliciousUrl = 'https://tracker.invalid/"></script><script>alert(document.domain)</script>';
      const bid = {
        bidder: 'test-bidder',
        eventtrackers: [
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_JS, url: maliciousUrl }
        ]
      };
      fireViewabilityPixels(bid);
      expect(insertHtmlIntoIframeSpy.callCount).to.equal(1);
      const markup = insertHtmlIntoIframeSpy.getCall(0).args[0];
      expect(markup).to.include('&quot;');
      expect(markup).to.not.include('"></script><script>');
    });

    function jsBid(...urls) {
      return {
        bidder: 'test-bidder',
        eventtrackers: urls.map(url => ({ event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_JS, url }))
      };
    }

    it('preserves mixed raw and HTML-escaped query separators in viewability scripts', function () {
      fireViewabilityPixels(jsBid('https://tracker.example/pixel?a=1&amp;b=2&c=3'));
      const markup = insertHtmlIntoIframeSpy.firstCall.args[0];
      const doc = new DOMParser().parseFromString(markup, 'text/html');
      expect(doc.querySelector('script').getAttribute('src')).to.equal('https://tracker.example/pixel?a=1&b=2&c=3');
    });

    ['https://tracker.example/pixel', 'HTTPS://tracker.example/pixel'].forEach(url => {
      it(`should accept absolute https JS tracker URL ${url} unchanged`, function () {
        fireViewabilityPixels(jsBid(url));
        expect(insertHtmlIntoIframeSpy.callCount).to.equal(1);
        expect(insertHtmlIntoIframeSpy.getCall(0).args[0]).to.equal(`<script async src="${url}"></script>`);
      });
    });

    [
      'http://tracker.example/pixel',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '',
      '   ',
      undefined,
      null,
      '/pixel',
      'pixel',
      '//tracker.example/pixel',
      'http://',
      'https://',
      'http://[bad'
    ].forEach(url => {
      it(`should not fire JS tracker with invalid URL ${JSON.stringify(url)}`, function () {
        fireViewabilityPixels(jsBid(url));
        expect(insertHtmlIntoIframeSpy.callCount).to.equal(0);
        expect(triggerPixelSpy.callCount).to.equal(0);
      });
    });

    it('should still fire valid JS trackers when others in the list are invalid', function () {
      fireViewabilityPixels(jsBid('https://a.example/x', '/relative', undefined, 'javascript:alert(1)', 'https://b.example/y'));
      expect(insertHtmlIntoIframeSpy.callCount).to.equal(1);
      expect(insertHtmlIntoIframeSpy.getCall(0).args[0]).to.equal(
        '<script async src="https://a.example/x"></script>\n<script async src="https://b.example/y"></script>'
      );
    });

    it('should fire both img (triggerPixel) and js (insertHtmlIntoIframe) viewable trackers', function () {
      const bid = {
        bidder: 'test-bidder',
        eventtrackers: [
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_IMG, url: 'https://img.com' },
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_JS, url: 'https://js.com' }
        ]
      };
      fireViewabilityPixels(bid);
      expect(triggerPixelSpy.callCount).to.equal(1);
      expect(triggerPixelSpy.getCall(0).args[0]).to.equal('https://img.com');
      expect(insertHtmlIntoIframeSpy.callCount).to.equal(1);
      expect(insertHtmlIntoIframeSpy.getCall(0).args[0]).to.include('script async src="https://js.com"');
    });

    it('should only fire EVENT_TYPE_VIEWABLE URLs', function () {
      const bid = {
        bidder: 'test-bidder',
        eventtrackers: [
          { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_IMG, url: 'https://viewable-img.com' },
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'https://impression.com' }
        ]
      };
      fireViewabilityPixels(bid);
      expect(triggerPixelSpy.callCount).to.equal(1);
      expect(triggerPixelSpy.getCall(0).args[0]).to.equal('https://viewable-img.com');
    });

    describe('when bid has native response with eventtrackers (viewable)', function () {
      let getMediaTypesStub;

      beforeEach(function () {
        getMediaTypesStub = sinon.stub();
        sandbox.stub(auctionManager, 'index').get(() => ({ getMediaTypes: getMediaTypesStub }));
      });

      it('should fire viewable trackers from bid.native.ortb.eventtrackers in addition to bid.eventtrackers', function () {
        getMediaTypesStub.returns({});
        const bid = {
          bidder: 'test-bidder',
          eventtrackers: [
            { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_IMG, url: 'https://from-bid.com' }
          ],
          native: {
            ortb: {
              eventtrackers: [
                { event: EVENT_TYPE_VIEWABLE, method: TRACKER_METHOD_IMG, url: 'https://from-native.com' }
              ]
            }
          }
        };
        fireViewabilityPixels(bid);
        expect(triggerPixelSpy.callCount).to.equal(2);
        expect(triggerPixelSpy.getCall(0).args[0]).to.equal('https://from-bid.com');
        expect(triggerPixelSpy.getCall(1).args[0]).to.equal('https://from-native.com');
      });
    });
  });
});
