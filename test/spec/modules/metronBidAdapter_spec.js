import { expect } from 'chai';
import { dep, installCreativeApi, spec, syncControl } from 'modules/metronBidAdapter.js';
import { config } from 'src/config.js';

const ENDPOINT = 'https://bid.mtrnx.com/v1/request';

function bannerBid(extra = {}) {
  return {
    bidId: 'bid-1',
    adUnitCode: 'ad-1',
    bidder: 'metron',
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    params: { siteId: 'm-1', placementId: 'pl-1' },
    bidRequestsCount: 4,
    bidderRequestsCount: 2,
    bidderWinsCount: 1,
    ...extra,
  };
}

function bidderRequest(bids, extra = {}) {
  return {
    bidderCode: 'metron',
    auctionStart: Date.now() - 40,
    timeout: 1200,
    refererInfo: {
      page: 'https://publisher.example/article',
      ref: 'https://news.example/story',
      domain: 'publisher.example',
      numIframes: 1,
      reachedTop: true,
      isAmp: false,
      canonicalUrl: 'https://publisher.example/canonical',
      topmostLocation: 'https://publisher.example/top',
    },
    ortb2: {
      site: {
        page: 'https://publisher.example/article',
        domain: 'publisher.example',
      },
      device: {
        ua: 'TestAgent/1.0',
      },
      user: {
        ext: {
          consent: 'CPxxxx',
          eids: [{ source: 'sharedid.org', uids: [{ id: 'abc', atype: 1 }] }],
        },
      },
      regs: {
        ext: { gdpr: 1 },
      },
      source: {
        ext: {
          schain: { ver: '1.0', complete: 1, nodes: [{ asi: 'publisher.example', sid: 'pub-1', hp: 1 }] },
        },
      },
    },
    bids,
    ...extra,
  };
}

function built(bid = bannerBid(), request = bidderRequest([bid])) {
  return spec.buildRequests([bid], request);
}

describe('metronBidAdapter', function () {
  beforeEach(function () {
    sinon.stub(dep, 'schedule');
  });

  afterEach(function () {
    dep.schedule.restore();
  });

  it('reuses the Mile GVL id', function () {
    expect(spec.gvlid).to.equal(1464);
  });

  describe('isBidRequestValid', function () {
    it('accepts banner only', function () {
      expect(spec.supportedMediaTypes).to.deep.equal(['banner']);
      expect(spec.isBidRequestValid(bannerBid())).to.equal(true);
      expect(spec.isBidRequestValid(bannerBid({
        mediaTypes: { video: { playerSize: [640, 480], mimes: ['video/mp4'] } },
      }))).to.equal(false);
      expect(spec.isBidRequestValid(bannerBid({
        mediaTypes: { native: { title: { required: true, len: 80 } } },
      }))).to.equal(false);
      expect(spec.isBidRequestValid(bannerBid({
        mediaTypes: { audio: { mimes: ['audio/mp4'] } },
      }))).to.equal(false);
    });

    it('rejects a bid with no banner', function () {
      expect(spec.isBidRequestValid(bannerBid({ mediaTypes: {} }))).to.equal(false);
      expect(spec.isBidRequestValid({ params: { siteId: 'm-1', placementId: 'pl-1' } })).to.equal(false);
    });

    it('requires siteId and allows a missing placementId', function () {
      expect(spec.isBidRequestValid(bannerBid({ params: { siteId: 'm-1' } }))).to.equal(true);
      expect(spec.isBidRequestValid(bannerBid({ params: { placementId: 'pl-1' } }))).to.equal(false);
      expect(spec.isBidRequestValid(bannerBid({ params: { siteId: '', placementId: 'pl-1' } }))).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    it('posts the OpenRTB body to the metron endpoint', function () {
      const request = built();
      expect(request.method).to.equal('POST');
      expect(request.url).to.equal(ENDPOINT);
      expect(request.data).to.be.an('object');
    });

    it('forwards GDPR, US Privacy, and GPP from the bidder request', function () {
      const bid = bannerBid();
      const request = bidderRequest([bid]);
      delete request.ortb2.user.ext.consent;
      delete request.ortb2.regs.ext.gdpr;
      request.gdprConsent = { gdprApplies: true, consentString: 'CONSENT' };
      request.uspConsent = '1YNN';
      request.gppConsent = { gppString: 'DBACNYA', applicableSections: [2, 7] };
      const data = spec.buildRequests([bid], request).data;
      expect(data.regs.ext.gdpr).to.equal(1);
      expect(data.regs.gdpr).to.equal(1);
      expect(data.user.ext.consent).to.equal('CONSENT');
      expect(data.user.consent).to.equal('CONSENT');
      expect(data.regs.ext.us_privacy).to.equal('1YNN');
      expect(data.regs.us_privacy).to.equal('1YNN');
      expect(data.regs.gpp).to.equal('DBACNYA');
      expect(data.regs.gpp_sid).to.deep.equal([2, 7]);
    });

    it('keeps ortb2 page, device, eids, schain, consent, and gpid', function () {
      const bid = bannerBid({
        ortb2Imp: { ext: { gpid: '/1234/homepage' } },
      });
      const data = spec.buildRequests([bid], bidderRequest([bid])).data;

      expect(data.site.page).to.equal('https://publisher.example/article');
      expect(data.device.ua).to.equal('TestAgent/1.0');
      expect(data.user.ext.eids[0].source).to.equal('sharedid.org');
      expect(data.user.ext.consent).to.equal('CPxxxx');
      expect(data.regs.ext.gdpr).to.equal(1);
      expect(data.source.ext.schain.nodes[0].sid).to.equal('pub-1');
      expect(data.imp[0].ext.gpid).to.equal('/1234/homepage');
    });

    it('adds client signals without replacing publisher values', function () {
      const slot = document.createElement('div');
      slot.id = 'ad-1';
      slot.style.cssText = 'position:fixed;top:0;left:0;width:300px;height:250px;';
      document.body.appendChild(slot);
      const previousConnection = Object.getOwnPropertyDescriptor(navigator, 'connection');
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        get: () => ({ type: 'wifi', effectiveType: '4g', downlink: 8, rtt: 50, saveData: false }),
      });
      try {
        const bid = bannerBid();
        const request = bidderRequest([bid]);
        const data = spec.buildRequests([bid], request).data;
        const imp = data.imp[0];

        expect(data.device.pxratio).to.be.a('number');
        expect(data.device.geo.utcoffset).to.equal(-new Date().getTimezoneOffset());
        expect(data.device.ext.timezone).to.be.a('string').and.not.empty;
        expect(data.device.ext.historyLength).to.equal(undefined);
        expect(data.device.ext.webdriver.navigatorWebdriver).to.be.a('boolean');
        expect(data.device.ext.webdriver.seleniumDetected).to.be.a('boolean');
        expect(data.device.js).to.equal(1);
        expect(data.device.ext.timezoneOffset).to.equal(undefined);
        expect(data.ext.metron.tmaxmax).to.equal(request.timeout);
        expect(data.device.ext.clientTimestamp).to.be.a('number');
        expect(data.device.ext.visibilityState).to.be.a('string');
        expect(data.device.ext.perfTiming).to.equal(undefined);
        expect(data.user.ext.wallets).to.equal(undefined);
        expect(data.ext.wallets).to.equal(undefined);
        expect(data.ext.prebid && data.ext.prebid.runtime).to.equal(undefined);
        expect(data.ext.metron.adUnitCount).to.equal(1);
        expect(data.ext.metron.auctionElapsedMs).to.be.a('number');
        expect(data.tmax + data.ext.metron.auctionElapsedMs).to.equal(request.timeout);
        expect(data.ext.metron.channel).to.deep.equal({ name: 'pbjs', version: '$prebid.version$' });
        expect(data.ext.metron.adapter).to.equal('metron');
        expect(data.ext.prebid && data.ext.prebid.adapter).to.equal(undefined);

        expect(data.site.ext.numIframes).to.equal(undefined);
        expect(data.site.ext.frames.numIframes).to.equal(1);
        expect(data.site.ext.frames.reachedTop).to.equal(true);
        expect(data.site.ext.frames.isAmp).to.equal(false);
        expect(data.site.ext.frames.canonicalUrl).to.equal('https://publisher.example/canonical');
        expect(data.site.ext.frames.topmostLocation).to.equal('https://publisher.example/top');
        expect(data.site.ext.pageDetail && data.site.ext.pageDetail.canonicalUrl).to.equal(undefined);
        expect(data.user.eids[0].source).to.equal('sharedid.org');
        expect(data.user.ext.metron).to.equal(undefined);
        expect(data.user.buyeruid).to.equal(undefined);
        expect(data.regs.gdpr).to.equal(1);
        expect(data.source.schain.nodes[0].sid).to.equal('pub-1');

        expect(data.device.connectiontype).to.equal(2);
        expect(data.device.ext.connection.type).to.equal('wifi');
        expect(data.device.ext.connection.downlink).to.equal(8);
        expect(data.device.ext.net).to.equal(undefined);

        expect(imp.displaymanager).to.equal('Prebid.js');
        expect(imp.displaymanagerver).to.equal('$prebid.version$');
        expect(imp.ext.adUnitCode).to.equal('ad-1');
        expect(imp.ext.counters).to.include({ bidRequestsCount: 4, bidderRequestsCount: 2, bidderWinsCount: 1 });
        expect(imp.ext.auction).to.equal(undefined);
        expect(imp.ext.slot).to.equal(undefined);
        expect(imp.ext.geometry).to.equal(undefined);
        const viewability = imp.metric.find(metric => metric.type === 'viewability');
        expect(viewability.vendor).to.equal('prebid');
        expect(viewability.value).to.be.within(0, 1);
      } finally {
        slot.remove();
        if (previousConnection) Object.defineProperty(navigator, 'connection', previousConnection);
        else delete navigator.connection;
      }
    });

    it('sends the GPT slot path and not targeting or pbadslot', function () {
      const previous = window.googletag;
      const slot = {
        getAdUnitPath: () => '/1234/ad-1',
        getSlotElementId: () => 'ad-1',
        getTargetingKeys: () => ['hb_pb', 'kw'],
        getTargeting: (key) => key === 'hb_pb' ? ['1.20'] : ['news'],
      };
      window.googletag = {
        pubads: () => ({ getSlots: () => [slot] }),
        getTargetingKeys: () => ['hb_bidder'],
        getTargeting: () => ['other'],
      };
      try {
        const imp = spec.buildRequests([bannerBid()], bidderRequest([bannerBid()])).data.imp[0];
        expect(imp.ext.gpt.adUnitPath).to.equal('/1234/ad-1');
        expect(imp.ext.gpt.elementId).to.equal('ad-1');
        expect(imp.ext.gpt.slotTargeting).to.equal(undefined);
        expect(imp.ext.gpt.pageTargeting).to.equal(undefined);
        expect(imp.ext.data && imp.ext.data.pbadslot).to.equal(undefined);
      } finally {
        window.googletag = previous;
      }
    });

    it('sends one request per siteId', function () {
      const first = bannerBid({ bidId: 'bid-a', adUnitCode: 'ad-a', params: { siteId: 'account-a', placementId: 'pl-a' } });
      const second = bannerBid({ bidId: 'bid-b', adUnitCode: 'ad-b', params: { siteId: 'account-b', placementId: 'pl-b' } });
      const requests = spec.buildRequests([first, second], bidderRequest([first, second]));
      expect(requests).to.be.an('array').with.length(2);
      const ids = requests.map(request => request.data.ext.metron.siteId).sort();
      expect(ids).to.deep.equal(['account-a', 'account-b']);
      requests.forEach(request => {
        expect(request.data.imp).to.have.length(1);
        expect(request.data.site.publisher && request.data.site.publisher.id).to.equal(undefined);
      });
    });

    it('forwards first-party OpenRTB fields it did not collect', function () {
      const bid = bannerBid({
        ortb2Imp: {
          tagid: '/1234567/news',
          bidfloor: 1.45,
          bidfloorcur: 'USD',
          instl: 0,
          clickbrowser: 1,
          metric: [{ type: 'click_through_rate', value: 0.012, vendor: 'publisher-rtd' }],
          pmp: { private_auction: 0, deals: [{ id: 'PMP-DEAL-8841', bidfloor: 3.25, bidfloorcur: 'USD' }] },
          ext: {
            gpid: '/1234567/news#slot',
            ae: 1,
            data: { customSlotMeta: { section: 'finance', sticky: true } },
          },
        },
      });
      const request = bidderRequest([bid]);
      request.auctionId = 'auction-1';
      request.bidderRequestId = 'bidder-request-1';
      request.pageViewId = 'pv-1';
      request.ortb2.cur = ['USD'];
      request.ortb2.at = 1;
      request.ortb2.bcat = ['IAB25', 'IAB26'];
      request.ortb2.badv = ['competitor.com'];
      request.ortb2.bapp = ['com.blocked.app'];
      request.ortb2.wseat = ['seat_101'];
      request.ortb2.bseat = ['seat_999'];
      request.ortb2.source.fd = 1;
      request.ortb2.source.tid = 'auction-1';
      request.ortb2.source.pchain = '123456:7890';
      request.ortb2.user.id = 'exch-uid';
      request.ortb2.user.buyeruid = 'buyer-uid';
      request.ortb2.user.yob = 1990;
      request.ortb2.user.keywords = 'investing,technology';
      request.ortb2.user.ext.metronId = 'from-fpd';
      request.ortb2.regs.coppa = 0;
      request.ortb2.regs.gpp = 'DBACNYA';
      request.ortb2.regs.gpp_sid = [2, 7];
      request.ortb2.regs.us_privacy = '1YNN';
      request.ortb2.regs.ext.gpc = '1';
      request.ortb2.regs.ext.dsa = { dsarequired: 2, pubrender: 1 };
      request.ortb2.device.dnt = 0;
      request.ortb2.device.lmt = 0;
      request.ortb2.device.ip = '203.0.113.42';
      request.ortb2.device.geo = { country: 'USA', utcoffset: -480 };
      request.ortb2.device.sua = { model: '', mobile: 0 };
      request.ortb2.site.id = 'site-10023';
      request.ortb2.site.name = 'Example News';
      request.ortb2.site.cat = ['IAB12'];
      request.ortb2.site.search = 'q4 tech earnings';
      request.ortb2.site.publisher = { id: 'pub-00421', name: 'Example Publisher Inc.' };
      request.ortb2.site.content = { id: 'article-1', title: 'Kept title', language: 'en' };
      request.ortb2.ext = { prebid: { adapterVersion: 'kept' } };

      const data = spec.buildRequests([bid], request).data;
      const imp = data.imp[0];

      expect(data.at).to.equal(1);
      expect(data.cur).to.deep.equal(['USD']);
      expect(data.bcat).to.deep.equal(['IAB25', 'IAB26']);
      expect(data.badv).to.deep.equal(['competitor.com']);
      expect(data.bapp).to.deep.equal(['com.blocked.app']);
      expect(data.wseat).to.deep.equal(['seat_101']);
      expect(data.bseat).to.deep.equal(['seat_999']);
      expect(data.source.fd).to.equal(1);
      expect(data.source.tid).to.equal('auction-1');
      expect(data.source.pchain).to.equal('123456:7890');
      expect(data.source.schain.nodes[0].sid).to.equal('pub-1');
      expect(data.user.id).to.equal('exch-uid');
      expect(data.user.buyeruid).to.equal(undefined);
      expect(data.user.yob).to.equal(1990);
      expect(data.user.keywords).to.equal('investing,technology');
      expect(data.user.ext.metronId).to.equal('from-fpd');
      expect(data.user.ext.rawUserIds).to.equal(undefined);
      expect(data.regs.coppa).to.equal(0);
      expect(data.regs.gdpr).to.equal(1);
      expect(data.regs.gpp).to.equal('DBACNYA');
      expect(data.regs.gpp_sid).to.deep.equal([2, 7]);
      expect(data.regs.us_privacy).to.equal('1YNN');
      expect(data.regs.ext.gpc).to.equal('1');
      expect(data.regs.ext.dsa.dsarequired).to.equal(2);
      expect(data.device.dnt).to.equal(0);
      expect(data.device.lmt).to.equal(0);
      expect(data.device.ip).to.equal('203.0.113.42');
      expect(data.device.geo.country).to.equal('USA');
      expect(data.device.geo.utcoffset).to.equal(-480);
      expect(data.device.sua.mobile).to.equal(0);
      expect(data.site.id).to.equal('site-10023');
      expect(data.site.cat).to.deep.equal(['IAB12']);
      expect(data.site.search).to.equal('q4 tech earnings');
      expect(data.site.publisher.id).to.equal('pub-00421');
      expect(data.site.content.title).to.equal('Kept title');
      expect(data.ext.prebid.adapterVersion).to.equal('kept');
      expect(data.ext.prebid.auctionId).to.equal(undefined);
      expect(data.ext.metron.auctionId).to.equal(undefined);
      expect(data.ext.metron.bidderRequestId).to.equal('bidder-request-1');
      expect(data.ext.metron.pageViewId).to.equal('pv-1');
      expect(imp.tagid).to.equal('/1234567/news');
      expect(imp.bidfloor).to.equal(1.45);
      expect(imp.instl).to.equal(0);
      expect(imp.clickbrowser).to.equal(1);
      expect(imp.pmp.deals[0].id).to.equal('PMP-DEAL-8841');
      expect(imp.metric[0].type).to.equal('click_through_rate');
      expect(imp.ext.gpid).to.equal('/1234567/news#slot');
      expect(imp.ext.ae).to.equal(1);
      expect(imp.ext.data.customSlotMeta.section).to.equal('finance');
      expect(imp.ext.rtd).to.equal(undefined);
    });

    it('does not overwrite a publisher pixel ratio or utc offset', function () {
      const request = bidderRequest([bannerBid()]);
      request.ortb2.device.pxratio = 3;
      request.ortb2.device.geo = { utcoffset: 99 };
      const data = spec.buildRequests([bannerBid()], request).data;
      expect(data.device.pxratio).to.equal(3);
      expect(data.device.geo.utcoffset).to.equal(99);
    });

    if (FEATURES.VIDEO) {
      it('builds a video impression from mediaTypes.video', function () {
        const bid = bannerBid({
          bidId: 'video-bid',
          mediaTypes: {
            video: {
              context: 'instream',
              playerSize: [640, 480],
              mimes: ['video/mp4'],
              protocols: [2, 3, 5, 6],
              api: [1, 2],
              plcmt: 1,
              pos: 1,
              minduration: 5,
              maxduration: 30,
              startdelay: 0,
              linearity: 1,
              skip: 1,
              playbackmethod: [1],
            },
          },
          ortb2Imp: { video: { battr: [1, 2] } },
        });
        const imp = spec.buildRequests([bid], bidderRequest([bid])).data.imp[0];

        expect(imp.video).to.include({
          w: 640,
          h: 480,
          plcmt: 1,
          pos: 1,
          minduration: 5,
          maxduration: 30,
          startdelay: 0,
          linearity: 1,
          skip: 1,
        });
        expect(imp.video.mimes).to.deep.equal(['video/mp4']);
        expect(imp.video.protocols).to.deep.equal([2, 3, 5, 6]);
        expect(imp.video.api).to.deep.equal([1, 2]);
        expect(imp.video.playbackmethod).to.deep.equal([1]);
        expect(imp.video.battr).to.deep.equal([1, 2]);
        expect(imp.video).to.not.have.property('context');
        expect(imp.video).to.not.have.property('playerSize');
        expect(imp.banner).to.equal(undefined);
      });
    }

    if (FEATURES.VIDEO) {
      it('keeps banner and video together on a multiformat impression', function () {
        const bid = bannerBid({
          mediaTypes: {
            banner: { sizes: [[300, 250]] },
            video: {
              context: 'outstream',
              playerSize: [[640, 480]],
              mimes: ['video/mp4'],
              plcmt: 4,
            },
          },
        });
        const imp = spec.buildRequests([bid], bidderRequest([bid])).data.imp[0];
        expect(imp.banner.format[0]).to.deep.equal({ w: 300, h: 250 });
        expect(imp.video).to.include({ w: 640, h: 480, plcmt: 4 });
        expect(imp.video.mimes).to.deep.equal(['video/mp4']);
      });
    }

    if (FEATURES.AUDIO) {
      it('builds an audio impression from mediaTypes.audio', function () {
        const bid = bannerBid({
          mediaTypes: {
            audio: {
              mimes: ['audio/mp4', 'audio/mpeg'],
              minduration: 5,
              maxduration: 30,
              protocols: [2, 3, 5, 6],
              startdelay: 0,
              feed: 1,
              stitched: 0,
              nvol: 2,
            },
          },
        });
        const audio = spec.buildRequests([bid], bidderRequest([bid])).data.imp[0].audio;
        expect(audio.mimes).to.deep.equal(['audio/mp4', 'audio/mpeg']);
        expect(audio).to.include({ minduration: 5, maxduration: 30, startdelay: 0, feed: 1, stitched: 0, nvol: 2 });
        expect(audio.protocols).to.deep.equal([2, 3, 5, 6]);
      });
    }

    it('sends siteId and placementId without writing publisher id', function () {
      const withParam = bannerBid({ params: { siteId: 'm-9', placementId: 'pl-9' } });
      const filled = spec.buildRequests([withParam], bidderRequest([withParam])).data;
      expect(filled.ext.metron.siteId).to.equal('m-9');
      expect(filled.site.publisher && filled.site.publisher.id).to.equal(undefined);
      expect(filled.imp[0].ext.placementId).to.equal('pl-9');
      expect(filled.imp[0].tagid).to.equal('pl-9');

      const kept = bannerBid({ params: { siteId: 'm-9', placementId: 'pl-9' }, ortb2Imp: { tagid: 'from-fpd' } });
      const request = bidderRequest([kept]);
      request.ortb2.site.publisher = { id: 'pub-from-fpd' };
      const data = spec.buildRequests([kept], request).data;
      expect(data.ext.metron.siteId).to.equal('m-9');
      expect(data.site.publisher.id).to.equal('pub-from-fpd');
      expect(data.imp[0].ext.placementId).to.equal('pl-9');
      expect(data.imp[0].tagid).to.equal('from-fpd');

      const withoutPlacement = bannerBid({ params: { siteId: 'm-9' } });
      const omitted = spec.buildRequests([withoutPlacement], bidderRequest([withoutPlacement])).data.imp[0];
      expect(omitted.ext.placementId).to.equal(undefined);
      expect(omitted.tagid).to.equal(undefined);
    });
  });

  describe('interpretResponse', function () {
    const sample = {
      body: {
        id: 'response-1',
        cur: 'USD',
        seatbid: [{
          seat: 'appnexus',
          bid: [{
            id: 'seat-bid-1',
            impid: 'bid-1',
            price: 1.5,
            adm: '<div>Test Ad</div>',
            crid: 'creative-1',
            w: 300,
            h: 250,
            mtype: 1,
            burl: 'https://bid.mtrnx.com/burl',
            ext: { prebid: { events: { win: 'https://bid.mtrnx.com/win' } } },
          }],
        }],
      },
    };

    it('maps an OpenRTB banner seatbid to a Prebid bid', function () {
      const request = built();
      const bids = spec.interpretResponse(sample, request);
      expect(bids).to.have.lengthOf(1);
      expect(bids[0].requestId).to.equal('bid-1');
      expect(bids[0].cpm).to.equal(1.5);
      expect(bids[0].width).to.equal(300);
      expect(bids[0].height).to.equal(250);
      expect(bids[0].ad).to.contain('<div>Test Ad</div>');
      expect(bids[0].currency).to.equal('USD');
      expect(bids[0].netRevenue).to.equal(true);
      expect(bids[0].mediaType).to.equal('banner');
      expect(bids[0].meta.mediaType).to.equal('banner');
      expect(bids[0].meta.demandSource).to.equal('appnexus');
      expect(bids[0].adserverTargeting.upstream_partner).to.equal('appnexus');
      expect(bids[0].eventtrackers).to.deep.include({ event: 1, method: 1, url: 'https://bid.mtrnx.com/burl' });
      expect(bids[0].eventtrackers).to.deep.include({ event: 500, method: 1, url: 'https://bid.mtrnx.com/win' });
    });

    it('uses ext.prebid.type when mtype is missing and drops a bid with neither', function () {
      const request = built();
      const bids = spec.interpretResponse({
        body: {
          id: 'response-types',
          cur: 'USD',
          seatbid: [{
            bid: [
              { id: 'typed', impid: 'bid-1', price: 1.2, adm: '<div>ok</div>', ext: { prebid: { type: 'banner' } } },
              { id: 'untyped', impid: 'bid-1', price: 1.1, adm: '<div>no</div>' },
            ],
          }],
        },
      }, request);
      expect(bids).to.have.lengthOf(1);
      expect(bids[0].seatBidId).to.equal('typed');
      expect(bids[0].mediaType).to.equal('banner');
    });

    it('defaults the bid currency to USD when the response omits cur', function () {
      const request = built();
      const bids = spec.interpretResponse({
        body: {
          id: 'response-cur',
          seatbid: [{ bid: [{ id: 'b', impid: 'bid-1', price: 1, adm: '<div>ad</div>', mtype: 1 }] }],
        },
      }, request);
      expect(bids[0].currency).to.equal('USD');
      expect(bids[0].adserverTargeting).to.not.have.property('upstream_partner');
    });

    if (FEATURES.VIDEO) {
      it('maps an OpenRTB video seatbid to a VAST bid', function () {
        const bid = bannerBid({
          bidId: 'video-bid',
          mediaTypes: {
            video: {
              context: 'instream',
              playerSize: [640, 480],
              mimes: ['video/mp4'],
            },
          },
        });
        const request = spec.buildRequests([bid], bidderRequest([bid]));
        const vastXml = '<VAST version="3.0"><Ad id="1"></Ad></VAST>';
        const bids = spec.interpretResponse({
          body: {
            id: 'response-video',
            cur: 'USD',
            seatbid: [{
              bid: [{
                id: 'seat-video-1',
                impid: 'video-bid',
                price: 2.25,
                adm: vastXml,
                nurl: 'https://bid.mtrnx.com/vast/1',
                crid: 'creative-video',
                mtype: 2,
              }],
            }],
          },
        }, request);

        expect(bids).to.have.lengthOf(1);
        expect(bids[0].requestId).to.equal('video-bid');
        expect(bids[0].mediaType).to.equal('video');
        expect(bids[0].cpm).to.equal(2.25);
        expect(bids[0].vastXml).to.equal(vastXml);
        expect(bids[0].vastUrl).to.equal('https://bid.mtrnx.com/vast/1');
        expect(bids[0].playerWidth).to.equal(640);
        expect(bids[0].playerHeight).to.equal(480);
        expect(bids[0].currency).to.equal('USD');
        expect(bids[0].netRevenue).to.equal(true);
        expect(bids[0].ttl).to.equal(300);
      });
    }

    it('returns no bids for an empty seatbid or a missing body', function () {
      const request = built();
      expect(spec.interpretResponse({ body: { id: 'x', seatbid: [] } }, request)).to.deep.equal([]);
      expect(spec.interpretResponse({ body: null }, request)).to.deep.equal([]);
    });
  });

  describe('user sync', function () {
    const syncOptions = { iframeEnabled: true, pixelEnabled: true };

    function allowIframeSync() {
      config.setConfig({
        userSync: {
          syncEnabled: true,
          filterSettings: {
            iframe: { bidders: ['metron'], filter: 'include' }
          }
        }
      });
    }

    function blockIframeSync() {
      config.setConfig({
        userSync: {
          syncEnabled: true,
          filterSettings: {
            iframe: { bidders: ['not-metron'], filter: 'include' },
            image: { bidders: '*', filter: 'include' }
          }
        }
      });
    }

    beforeEach(function () {
      syncControl.pending = true;
      allowIframeSync();
    });

    afterEach(function () {
      syncControl.pending = true;
      config.resetConfig();
    });

    it('asks for the bidder list only when metron iframe sync is allowed', function () {
      const asked = spec.buildRequests([bannerBid()], bidderRequest([bannerBid()])).data;
      expect(asked.ext.metron.syncBidders).to.equal(true);

      blockIframeSync();
      const skipped = spec.buildRequests([bannerBid()], bidderRequest([bannerBid()])).data;
      expect(skipped.ext.metron.syncBidders).to.equal(undefined);
    });

    it('removes a publisher syncBidders value when the adapter is not asking', function () {
      blockIframeSync();
      const request = bidderRequest([bannerBid()]);
      request.ortb2.ext = { metron: { syncBidders: ['rubicon'] } };
      const data = spec.buildRequests([bannerBid()], request).data;
      expect(data.ext.metron.syncBidders).to.equal(undefined);
    });

    it('loads the shared sync page with the metron cookie endpoint and the returned bidders', function () {
      const syncs = spec.getUserSyncs(syncOptions, [
        { body: { id: 'no-list' } },
        { body: { ext: { metron: { syncBidders: [' rubicon ', 'pubmatic', 'rubicon', 'bad code', 1, 'openx'] } } } }
      ], { gdprApplies: true, consentString: 'consent' }, '1YNN', { gppString: 'gpp', applicableSections: [1, 2] });

      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');
      const url = new URL(syncs[0].url);
      expect(url.origin + url.pathname).to.equal('https://scripts.mtrnx.com/user-sync/load-cookie.html');
      expect(url.searchParams.get('endpoint')).to.equal('https://bid.mtrnx.com/cookie_sync');
      expect(url.searchParams.get('bidders')).to.equal('rubicon,pubmatic,openx');
      expect(url.searchParams.get('coop_sync')).to.equal('0');
      expect(url.searchParams.get('gdpr')).to.equal('1');
      expect(url.searchParams.get('gdpr_consent')).to.equal('consent');
      expect(url.searchParams.get('us_privacy')).to.equal('1YNN');
      expect(url.searchParams.get('gpp')).to.equal('gpp');
      expect(url.searchParams.get('gpp_sid')).to.equal('1,2');

      const again = spec.buildRequests([bannerBid()], bidderRequest([bannerBid()])).data;
      expect(again.ext.metron.syncBidders).to.equal(undefined);
      expect(spec.getUserSyncs(syncOptions, [
        { body: { ext: { metron: { syncBidders: ['appnexus'] } } } }
      ])).to.equal(undefined);
    });

    it('keeps asking when the response has no bidder list', function () {
      expect(spec.getUserSyncs(syncOptions, [{ body: { id: 'x' } }, { body: null }])).to.equal(undefined);
      expect(spec.buildRequests([bannerBid()], bidderRequest([bannerBid()])).data.ext.metron.syncBidders).to.equal(true);
    });

    it('stops asking and registers nothing when the server sends an empty list', function () {
      expect(spec.getUserSyncs(syncOptions, [
        { body: { ext: { metron: { syncBidders: [] } } } }
      ])).to.equal(undefined);
      expect(spec.buildRequests([bannerBid()], bidderRequest([bannerBid()])).data.ext.metron.syncBidders).to.equal(undefined);
    });

    it('sends at most ten bidder codes', function () {
      const codes = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'];
      const syncs = spec.getUserSyncs(syncOptions, [
        { body: { ext: { metron: { syncBidders: codes } } } }
      ]);
      expect(new URL(syncs[0].url).searchParams.get('bidders')).to.equal('a,b,c,d,e,f,g,h,i,j');
    });

    it('does not consume the list when iframe sync is disabled for this call', function () {
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [
        { body: { ext: { metron: { syncBidders: ['rubicon'] } } } }
      ])).to.equal(undefined);
      expect(spec.buildRequests([bannerBid()], bidderRequest([bannerBid()])).data.ext.metron.syncBidders).to.equal(true);
    });
  });

  describe('trace', function () {
    beforeEach(function () {
      dep.schedule.callsFake(fn => fn());
      sinon.stub(dep, 'ajax');
    });

    afterEach(function () {
      dep.ajax.restore();
    });

    function sent() {
      return dep.ajax.getCalls().map(call => JSON.parse(call.args[2])[0]);
    }

    it('joins the auction, bids, win, render, and billable event on the auction id and bid id', function () {
      const bid = bannerBid();
      const request = bidderRequest([bid]);
      request.auctionId = 'auction-1';
      request.pageViewId = 'pv-1';
      const serverRequest = spec.buildRequests([bid], request);
      const returned = spec.interpretResponse({
        body: {
          id: 'response-1',
          cur: 'USD',
          seatbid: [{
            bid: [{
              id: 'seat-1',
              impid: 'bid-1',
              price: 1.5,
              adm: '<div>ad</div>',
              crid: 'creative-1',
              w: 300,
              h: 250,
              mtype: 1,
            }],
          }],
        },
      }, serverRequest);
      const won = Object.assign({}, returned[0], {
        auctionId: 'auction-1',
        requestId: 'bid-1',
        adUnitCode: 'ad-1',
        cpm: 1.5,
        width: 300,
        height: 250,
      });
      spec.onBidWon(won);
      spec.onAdRenderSucceeded(won);
      spec.onBidBillable(won);

      const events = sent();
      expect(events.map(event => event.eventType)).to.deep.equal([
        'metron-bidder-request',
        'metron-bidder-bids',
        'metron-bidder-win-notify',
        'metron-bidder-render',
        'metron-bidder-billable',
      ]);
      events.forEach(event => {
        expect(event.bidder).to.equal('metron');
        expect(event.isPBS).to.equal(false);
        expect(event.auctionID).to.equal('auction-1');
        expect(event.metaData.impressionID).to.include('bid-1');
        expect(event.eventType.indexOf('mile-bidder-')).to.equal(-1);
      });
      expect(events[2].cpm).to.equal(1.5);
      expect(events[2].winningSize).to.equal('300x250');
      expect(events[2].siteUID).to.equal('m-1');
      expect(dep.ajax.getCall(0).args[0]).to.equal('https://e01.atmtd.com/bidanalytics-event/json');
      expect(dep.ajax.getCall(0).args[3]).to.include({ method: 'POST', keepalive: true });
      expect(serverRequest.data.ext.metron.auctionId).to.equal(undefined);
    });

    it('reports a timeout with the same bid id', function () {
      spec.onTimeout([{ bidId: 'bid-9', auctionId: 'auction-9', adUnitCode: 'ad-9', timeout: 800, params: { siteId: 'm-1' } }]);
      const event = sent()[0];
      expect(event.eventType).to.equal('metron-bidder-timeout');
      expect(event.auctionID).to.equal('auction-9');
      expect(event.metaData.impressionID).to.deep.equal(['bid-9']);
      expect(event.configuredTimeout).to.equal(800);
      expect(event.bidder).to.equal('metron');
    });
  });

  describe('creative api', function () {
    it('accepts tracking and other calls from the creative', function () {
      expect(window.metron.track).to.be.a('function');
      expect(window.metron.call).to.be.a('function');
      expect(() => window.metron.track('card-view', { position: 2 })).to.not.throw();
      expect(() => window.metron.call('later', { any: true })).to.not.throw();
    });

    it('keeps a hook that replaced a placeholder', function () {
      const previous = window.metron.track;
      let seen = null;
      window.metron.track = function (event) { seen = event; };
      try {
        installCreativeApi(window);
        window.metron.track('kept');
        expect(seen).to.equal('kept');
      } finally {
        window.metron.track = previous;
      }
    });

    it('runs calls the creative queued before the placeholders were installed', function () {
      const previous = window.metron;
      let ran = false;
      window.metron = {
        que: [function (api) {
          ran = true;
          api.track('queued', { position: 1 });
        }],
      };
      try {
        const api = installCreativeApi(window);
        expect(ran).to.equal(true);
        expect(api.que).to.deep.equal([]);
      } finally {
        window.metron = previous;
      }
    });
  });
});
