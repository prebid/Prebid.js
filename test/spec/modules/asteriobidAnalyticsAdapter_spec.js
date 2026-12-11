import asteriobidAnalytics, { storage } from 'modules/asteriobidAnalyticsAdapter.js';
import { expect } from 'chai';
import { server } from 'test/mocks/xhr.js';
import * as utils from 'src/utils.js';
import { expectEvents } from '../../helpers/analytics.js';
import { EVENTS } from 'src/constants.js';
import * as refererDetection from 'src/refererDetection.js';
import { config } from 'src/config.js';

const events = require('src/events');

describe('AsterioBid Analytics Adapter', function () {
  const bidWonEvent = {
    'bidderCode': 'appnexus',
    'width': 300,
    'height': 250,
    'adId': '1ebb82ec35375e',
    'mediaType': 'banner',
    'cpm': 0.5,
    'requestId': '1582271863760569973',
    'creative_id': '96846035',
    'creativeId': '96846035',
    'ttl': 60,
    'currency': 'USD',
    'netRevenue': true,
    'auctionId': '9c7b70b9-b6ab-4439-9e71-b7b382797c18',
    'responseTimestamp': 1537521629657,
    'requestTimestamp': 1537521629331,
    'bidder': 'appnexus',
    'adUnitCode': 'div-gpt-ad-1460505748561-0',
    'timeToRespond': 326,
    'size': '300x250',
    'status': 'rendered',
    'eventType': 'bidWon',
    'ad': 'some ad',
    'adUrl': 'ad url'
  };

  describe('AsterioBid Analytic tests', function () {
    beforeEach(function () {
      sinon.stub(events, 'getEvents').returns([]);
    });

    afterEach(function () {
      asteriobidAnalytics.disableAnalytics();
      events.getEvents.restore();
    });

    it('support custom endpoint', function () {
      const custom_url = 'custom url';
      asteriobidAnalytics.enableAnalytics({
        provider: 'asteriobid',
        options: {
          url: custom_url,
          bundleId: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
        }
      });

      expect(asteriobidAnalytics.getOptions().url).to.equal(custom_url);
    });

    it('bid won event', function() {
      const bundleId = 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx';
      asteriobidAnalytics.enableAnalytics({
        provider: 'asteriobid',
        options: {
          bundleId: bundleId
        }
      });

      events.emit(EVENTS.BID_WON, bidWonEvent);
      asteriobidAnalytics.flush();

      expect(server.requests.length).to.equal(1);
      expect(server.requests[0].url).to.equal('https://endpt.asteriobid.com/endpoint');
      expect(server.requests[0].requestBody.substring(0, 2)).to.equal('1:');

      const pmEvents = JSON.parse(server.requests[0].requestBody.substring(2));
      expect(pmEvents.pageViewId).to.exist;
      expect(pmEvents.bundleId).to.equal(bundleId);
      expect(pmEvents.ver).to.equal(1);
      expect(pmEvents.events.length).to.equal(1);
      expect(pmEvents.events[0].eventType).to.equal('bidWon');
      expect(pmEvents.events[0].ad).to.be.undefined;
      expect(pmEvents.events[0].adUrl).to.be.undefined;
    });

    it('track event without errors', function () {
      sinon.spy(asteriobidAnalytics, 'track');

      asteriobidAnalytics.enableAnalytics({
        provider: 'asteriobid',
        options: {
          bundleId: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
        }
      });

      expectEvents().to.beTrackedBy(asteriobidAnalytics.track);
    });
  });

  describe('build utm tag data', function () {
    let getDataFromLocalStorageStub;
    this.timeout(4000);
    beforeEach(function () {
      getDataFromLocalStorageStub = sinon.stub(storage, 'getDataFromLocalStorage');
      getDataFromLocalStorageStub.withArgs('pm_utm_source').returns('utm_source');
      getDataFromLocalStorageStub.withArgs('pm_utm_medium').returns('utm_medium');
      getDataFromLocalStorageStub.withArgs('pm_utm_campaign').returns('utm_camp');
      getDataFromLocalStorageStub.withArgs('pm_utm_term').returns('');
      getDataFromLocalStorageStub.withArgs('pm_utm_content').returns('');
    });
    afterEach(function () {
      getDataFromLocalStorageStub.restore();
      asteriobidAnalytics.disableAnalytics();
    });
    it('should build utm data from local storage', function () {
      asteriobidAnalytics.enableAnalytics({
        provider: 'asteriobid',
        options: {
          bundleId: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
        }
      });
      events.emit(EVENTS.BID_WON, bidWonEvent);
      asteriobidAnalytics.flush();

      const pmEvents = JSON.parse(server.requests[0].requestBody.substring(2));

      expect(pmEvents.utmTags.utm_source).to.equal('utm_source');
      expect(pmEvents.utmTags.utm_medium).to.equal('utm_medium');
      expect(pmEvents.utmTags.utm_campaign).to.equal('utm_camp');
      expect(pmEvents.utmTags.utm_term).to.equal('');
      expect(pmEvents.utmTags.utm_content).to.equal('');
    });
  });

  describe('build page info', function () {
    afterEach(function () {
      asteriobidAnalytics.disableAnalytics();
    });
    it('should build page info', function () {
      asteriobidAnalytics.enableAnalytics({
        provider: 'asteriobid',
        options: {
          bundleId: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
        }
      });
      events.emit(EVENTS.BID_WON, bidWonEvent);
      asteriobidAnalytics.flush();

      const pmEvents = JSON.parse(server.requests[0].requestBody.substring(2));

      expect(pmEvents.pageInfo.domain).to.equal(window.location.hostname);
      expect(pmEvents.pageInfo.referrerDomain).to.equal(utils.parseUrl(document.referrer).hostname);
    });
  });

  describe('page info from refererInfo', function () {
    afterEach(function () {
      asteriobidAnalytics.disableAnalytics();
      config.resetConfig();
    });
    function sendPageInfo() {
      asteriobidAnalytics.enableAnalytics({
        provider: 'asteriobid',
        options: {
          bundleId: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
        }
      });
      events.emit(EVENTS.BID_WON, bidWonEvent);
      asteriobidAnalytics.flush();
      return JSON.parse(server.requests[server.requests.length - 1].requestBody.substring(2)).pageInfo;
    }
    it('reads the domain from refererInfo.frameLocation and the referrer domain from refererInfo.ref', function () {
      const stub = sinon.stub(refererDetection, 'getRefererInfo').returns({
        frameLocation: 'https://frame.example/path?q=1',
        topmostLocation: 'https://top.example/page',
        page: 'https://top.example/page',
        ref: 'https://ref.example/from'
      });
      let pageInfo;
      try {
        pageInfo = sendPageInfo();
      } finally {
        stub.restore();
      }
      expect(pageInfo.domain).to.equal('frame.example');
      expect(pageInfo.referrerDomain).to.equal('ref.example');
    });
    it('sends no referrer domain when transmitPageDetail is denied', function () {
      config.setConfig({ pageDetail: { reduce: true } });
      const pageInfo = sendPageInfo();
      expect(pageInfo.domain).to.equal(window.location.hostname);
      expect(pageInfo).to.not.have.property('referrerDomain');
    });
  });

  describe('event payloads', function () {
    beforeEach(function () {
      sinon.stub(events, 'getEvents').returns([]);
    });
    afterEach(function () {
      asteriobidAnalytics.disableAnalytics();
      events.getEvents.restore();
    });

    it('sends the queued events on auction end, with the configured extras', function () {
      asteriobidAnalytics.enableAnalytics({
        provider: 'asteriobid',
        options: {
          bundleId: 'bundle-1',
          url: 'https://collector.example/endpoint',
          version: 'v7',
          tcf_compliant: true,
          adUnitDict: { 'ad-unit-1': 'Top banner' },
          customParam: { section: 'news' }
        }
      });

      events.emit(EVENTS.AUCTION_INIT, { auctionId: 'a1', timestamp: 1000, timeout: 1500, adUnits: [], bidderRequests: [] });
      events.emit(EVENTS.BID_RESPONSE, {
        bidderCode: 'appnexus',
        adUnitCode: 'ad-unit-1',
        auctionId: 'a1',
        cpm: 0.5,
        currency: 'USD',
        width: 300,
        height: 250,
        ad: '<div>creative</div>'
      });
      events.emit(EVENTS.AD_RENDER_FAILED, { bid: { adId: 'ad1' }, message: 'render failed', reason: 'exception' });
      expect(server.requests.length).to.equal(0);

      events.emit(EVENTS.AUCTION_END, { auctionId: 'a1', adUnitCodes: ['ad-unit-1'], bidsReceived: [] });
      expect(server.requests.length).to.equal(1);
      expect(server.requests[0].url).to.equal('https://collector.example/endpoint');

      const body = JSON.parse(server.requests[0].requestBody.substring(2));
      expect(body.version).to.equal('v7');
      expect(body.tcf_compliant).to.equal(true);
      expect(body.adUnitDict).to.deep.equal({ 'ad-unit-1': 'Top banner' });
      expect(body.customParam).to.deep.equal({ section: 'news' });
      expect(body.events.map(e => e.eventType)).to.deep.equal([
        EVENTS.AUCTION_INIT, EVENTS.BID_RESPONSE, EVENTS.AD_RENDER_FAILED, EVENTS.AUCTION_END
      ]);

      const [init, response, renderFailed, end] = body.events;
      expect(init.timeout).to.equal(1500);
      expect(response).to.include({ bidderCode: 'appnexus', adUnitCode: 'ad-unit-1', cpm: 0.5, currency: 'USD', width: 300, height: 250 });
      expect(response).to.not.have.property('ad');
      expect(renderFailed).to.deep.include({ bid: { adId: 'ad1' }, message: 'render failed', reason: 'exception' });
      expect(end.start).to.equal(1000);
      expect(end.adUnitCodes).to.deep.equal(['ad-unit-1']);
    });
  });
});
