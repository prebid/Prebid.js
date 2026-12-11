import 'src/prebid.js';
import { expect } from 'chai';
import sinon from 'sinon';
import adapterManager from 'src/adapterManager.js';
import { newBidder } from 'src/adapters/bidderFactory.js';
import { config } from 'src/config.js';
import { hook } from 'src/hook.js';
import * as refererDetection from 'src/refererDetection.js';
import { userSync } from 'src/userSync.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from 'src/activities/activities.js';
import { registerActivityControl } from 'src/activities/rules.js';
import { spec as beachfront } from 'modules/beachfrontBidAdapter.js';
import { spec as bmtm } from 'modules/bmtmBidAdapter.js';
import { spec as gopl } from 'modules/goplBidAdapter.js';
import { spec as logan } from 'modules/loganBidAdapter.js';
import { spec as lucead } from 'modules/luceadBidAdapter.js';
import { spec as nextMillennium } from 'modules/nextMillenniumBidAdapter.js';
import { spec as richaudience } from 'modules/richaudienceBidAdapter.js';

describe('pageDetail with bid adapters', function () {
  const page = 'https://publisher.example/private/story?secret=1';
  const home = 'https://publisher.example/';
  const originalRefererInfo = {
    page,
    domain: 'publisher.example',
    location: page,
    topmostLocation: page,
    canonicalUrl: page,
    frameLocation: page,
    ref: 'https://referrer.example/private',
    stack: [page],
    legacy: { referer: page, canonicalUrl: page, stack: [page] }
  };
  const adUnits = [{
    code: 'page-detail-test',
    transactionId: 'page-detail-test',
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    bids: [
      { bidder: 'beachfront', params: { appId: 'app', bidfloor: 1 } },
      { bidder: 'bmtm', params: { placement_id: 1 } },
      { bidder: 'gopl', params: { siteId: 'site' } },
      { bidder: 'logan', params: { placementId: 1 } },
      { bidder: 'lucead', params: { placementId: '1' } },
      { bidder: 'nextMillennium', params: { group_id: '123' } },
      { bidder: 'richaudience', params: { pid: 'placement' } }
    ]
  }];
  let sandbox;

  beforeEach(function () {
    hook.ready();
    sandbox = sinon.createSandbox();
    sandbox.stub(refererDetection, 'getUnredactedRefererInfo').returns(originalRefererInfo);
  });

  afterEach(function () {
    sandbox.restore();
    config.resetConfig();
  });

  function requests() {
    const fragments = { global: { site: { page, domain: 'publisher.example' } }, bidder: {} };
    return Object.fromEntries(adapterManager.makeBidRequests(adUnits, Date.now(), 'page-detail-auction', 1000, [], fragments)
      .map(request => [request.bidderCode, request]));
  }

  it('passes reduced page details from the activity control into adapter requests', function () {
    config.setConfig({ pageDetail: { reduce: true } });
    const reqs = requests();
    Object.values(reqs).forEach(req => {
      expect(req.refererInfo).to.include({ page: home, domain: 'publisher.example', ref: null });
    });

    const beachfrontData = beachfront.buildRequests(reqs.beachfront.bids, reqs.beachfront)[0].data;
    expect(beachfrontData).to.include({ page: home, domain: 'publisher.example' });
    expect(logan.buildRequests(reqs.logan.bids, reqs.logan).data).to.include({ host: 'publisher.example', page: '/' });
    const bmtmSite = JSON.parse(bmtm.buildRequests(reqs.bmtm.bids, reqs.bmtm)[0].data).site;
    expect(bmtmSite).to.include({ name: 'publisher.example', page: home });
    expect(bmtmSite.publisher.domain).to.equal('publisher.example');
    expect(JSON.parse(lucead.buildRequests(reqs.lucead.bids, reqs.lucead).data).domain).to.equal('publisher.example');
    const next = JSON.parse(nextMillennium.buildRequests(reqs.nextMillennium.bids, reqs.nextMillennium)[0].data);
    expect(next.site).to.include({ page: home, domain: 'publisher.example' });
    expect(next.imp[0].ext.prebid.storedrequest.id).to.equal('g123;300x250;publisher.example');
    expect(JSON.parse(richaudience.buildRequests(reqs.richaudience.bids, reqs.richaudience)[0].data).referer).to.equal(encodeURIComponent(home));
    expect(gopl.getUserSyncs({ pixelEnabled: true }, [], {}, undefined, undefined, undefined, reqs.gopl.refererInfo)[0].url)
      .to.include('host=publisher.example&');
    expect(originalRefererInfo.page).to.equal(page);
  });

  it('keeps full paths when allowed and applies bidder-specific overrides', function () {
    config.setConfig({ pageDetail: { reduce: true } });
    const unregister = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'page detail test', ({ componentName }) => {
      if (componentName === 'logan') return { allow: true };
    }, 1);
    try {
      const reqs = requests();
      expect(logan.buildRequests(reqs.logan.bids, reqs.logan).data.page).to.equal('/private/story');
      expect(beachfront.buildRequests(reqs.beachfront.bids, reqs.beachfront)[0].data.page).to.equal(home);
      expect(reqs.logan.refererInfo.page).to.equal(page);
      expect(reqs.beachfront.refererInfo.page).to.equal(home);
    } finally {
      unregister();
    }
  });

  it('passes the reduced page through the real user-sync callback', function () {
    config.setConfig({ pageDetail: { reduce: true } });
    const req = requests().richaudience;
    sandbox.stub(userSync, 'canBidderRegisterSync').callsFake(type => type === 'image');
    const registerSync = sandbox.stub(userSync, 'registerSync');
    sandbox.stub(userSync, 'bidderDone');
    const addBidResponse = sinon.stub();
    addBidResponse.reject = sinon.stub();
    const ajax = (url, callbacks) => callbacks.success('{}', { getResponseHeader: () => null });
    newBidder(richaudience).callBids(req, addBidResponse, sinon.stub(), ajax, sinon.stub(), config.callbackWithBidder('richaudience'));
    expect(registerSync.calledOnce).to.be.true;
    expect(registerSync.firstCall.args[2]).to.include(`referrer=${encodeURIComponent(home)}`);
    expect(registerSync.firstCall.args[2]).not.to.include('private');
  });
});
