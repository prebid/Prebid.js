import { expect } from 'chai';
import { spec } from 'modules/caminoBidAdapter.js';
import { BANNER, VIDEO } from 'src/mediaTypes.js';
import { getGlobal } from 'src/prebidGlobal.js';
import { config } from 'src/config.js';
import { registerActivityControl } from 'src/activities/rules.js';
import { ACTIVITY_TRANSMIT_EIDS, ACTIVITY_TRANSMIT_UFPD } from 'src/activities/activities.js';

describe('caminoBidAdapter', function () {
  const bannerBid = {
    bidder: 'camino',
    bidId: 'bid-banner-1',
    adUnitCode: 'banner-div',
    params: { placementId: '12345', publisherId: '987' },
    mediaTypes: {
      banner: { sizes: [[300, 250], [300, 600]] }
    }
  };

  const videoBid = {
    bidder: 'camino',
    bidId: 'bid-video-1',
    adUnitCode: 'video-div',
    params: { placementId: '12345', publisherId: '987' },
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [[640, 480]],
        mimes: ['video/mp4'],
        protocols: [2, 3]
      }
    }
  };

  const bidderRequest = {
    bidderRequestId: 'req-1',
    timeout: 3000,
    refererInfo: { domain: 'example.com', page: 'https://example.com/article', ref: 'https://referrer.com' },
    gdprConsent: { gdprApplies: true, consentString: 'CONSENT_STR' },
    uspConsent: '1YNN',
    ortb2: { regs: { coppa: 1 } }
  };

  // The single request built for bids of one Camino account.
  function buildRequest(bids, request) {
    const requests = spec.buildRequests(bids, request);
    expect(requests).to.have.lengthOf(1);
    return requests[0];
  }

  it('declares the IAB Europe GVL vendor ID', function () {
    expect(spec.gvlid).to.equal(1670);
  });

  describe('isBidRequestValid', function () {
    it('returns true when publisherId is present', function () {
      expect(spec.isBidRequestValid(bannerBid)).to.equal(true);
    });

    it('returns false when params are missing', function () {
      expect(spec.isBidRequestValid({})).to.equal(false);
    });

    it('returns true when placementId is missing', function () {
      expect(spec.isBidRequestValid({ ...bannerBid, params: { publisherId: '987' } })).to.equal(true);
    });

    it('returns false when publisherId is missing', function () {
      expect(spec.isBidRequestValid({ ...bannerBid, params: { placementId: '12345' } })).to.equal(false);
    });

    it('returns false when banner sizes is not an array', function () {
      const bid = { params: { placementId: '12345', publisherId: '987' }, mediaTypes: { banner: { sizes: '300x250' } } };
      expect(spec.isBidRequestValid(bid)).to.equal(false);
    });

    it('returns true for a valid video bid', function () {
      expect(spec.isBidRequestValid(videoBid)).to.equal(true);
    });

    it('returns false when video is missing mimes or protocols', function () {
      const noMimes = { params: { placementId: '12345', publisherId: '987' }, mediaTypes: { video: { context: 'instream', playerSize: [[640, 480]], protocols: [2] } } };
      const noProtocols = { params: { placementId: '12345', publisherId: '987' }, mediaTypes: { video: { context: 'instream', playerSize: [[640, 480]], mimes: ['video/mp4'] } } };
      expect(spec.isBidRequestValid(noMimes)).to.equal(false);
      expect(spec.isBidRequestValid(noProtocols)).to.equal(false);
    });

    it('returns false for a banner with only ratio formats', function () {
      const bid = {
        ...bannerBid,
        mediaTypes: { banner: { sizes: [[16, 9]] } },
        ortb2Imp: { banner: { format: [{ wratio: 16, hratio: 9, wmin: 300 }] } }
      };
      expect(spec.isBidRequestValid(bid)).to.equal(false);
    });

    it('accepts a banner+video ad unit with incomplete video, for its banner part', function () {
      const bid = {
        params: { placementId: '12345', publisherId: '987' },
        mediaTypes: { banner: { sizes: [[300, 250]] }, video: { context: 'instream', playerSize: [[640, 480]] } }
      };
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });
  });

  describe('buildRequests', function () {
    it('sends a single POST with all imps batched', function () {
      const request = buildRequest([bannerBid, videoBid], bidderRequest);
      expect(request.method).to.equal('POST');
      expect(request.url).to.be.a('string');
      const data = JSON.parse(request.data);
      expect(data.id).to.be.a('string');
      expect(data.imp).to.have.lengthOf(2);
    });

    it('sends with Prebid default options', function () {
      const request = buildRequest([bannerBid], bidderRequest);
      expect(request.options).to.equal(undefined);
    });

    it('builds banner format from sizes', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data.imp[0].id).to.equal('bid-banner-1');
      expect(data.imp[0].tagid).to.equal('banner-div');
      expect(data.imp[0].ext.placementId).to.equal('12345');
      expect(data.imp[0].banner.format).to.deep.equal([
        { w: 300, h: 250 },
        { w: 300, h: 600 }
      ]);
    });

    it('omits imp.ext.placementId when the placementId param is not set', function () {
      const bid = { ...bannerBid, params: { publisherId: '987' } };
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.imp[0].ext).to.not.have.property('placementId');
    });

    it('reports viewability and scroll offset as "na" when the slot element is missing', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data.imp[0].banner.ext.viewability).to.equal('na');
      expect(data.imp[0].banner.ext.scrollOffset).to.equal('na');
    });

    it('measures viewability and scroll offset when the slot element exists', function () {
      const element = document.createElement('div');
      element.id = 'banner-div';
      document.body.appendChild(element);
      try {
        const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
        expect(data.imp[0].banner.ext.viewability).to.be.a('number');
        expect(data.imp[0].banner.ext.scrollOffset).to.be.a('number');
        expect(data.imp[0].banner.ext.scrollOffset).to.be.at.least(0);
      } finally {
        document.body.removeChild(element);
      }
    });

    it('builds an OpenRTB video imp from mediaTypes.video', function () {
      const data = JSON.parse(buildRequest([videoBid], bidderRequest).data);
      const video = data.imp[0].video;
      expect(video.mimes).to.deep.equal(['video/mp4']);
      expect(video.protocols).to.deep.equal([2, 3]);
      expect(video.w).to.equal(640);
      expect(video.h).to.equal(480);
      expect(video.plcmt).to.equal(2);
      expect(video.startdelay).to.equal(0);
      expect(video.context).to.be.undefined;
      expect(video.playerSize).to.be.undefined;
    });

    describe('banner+video ad units', function () {
      const multiBid = {
        bidder: 'camino',
        bidId: 'bid-multi-1',
        adUnitCode: 'multi-div',
        params: { placementId: '12345', publisherId: '987' },
        mediaTypes: {
          banner: { sizes: [[300, 250]] },
          video: videoBid.mediaTypes.video
        }
      };

      it('sends only the banner', function () {
        const imp = JSON.parse(buildRequest([multiBid], bidderRequest).data).imp[0];
        expect(imp.banner.format).to.deep.equal([{ w: 300, h: 250 }]);
        expect(imp.video).to.be.undefined;
      });

      it('sends only the banner when the video part is incomplete', function () {
        const bid = { ...multiBid, mediaTypes: { ...multiBid.mediaTypes, video: { context: 'instream', playerSize: [[640, 480]] } } };
        const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
        expect(imp.banner.format).to.deep.equal([{ w: 300, h: 250 }]);
        expect(imp.video).to.be.undefined;
      });

      it('takes from ortb2Imp only the media object of the format sent', function () {
        const bid = { ...multiBid, ortb2Imp: { banner: { battr: [1] }, video: { battr: [2] } } };
        const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
        expect(imp.banner.battr).to.deep.equal([1]);
        expect(imp.video).to.be.undefined;
      });
    });

    it('populates site from refererInfo and publisher param', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data.site.domain).to.equal('example.com');
      expect(data.site.page).to.equal('https://example.com/article');
      expect(data.site.publisher.id).to.equal('987');
    });

    it('prefers the publisher site.page and takes the domain from its host, www. kept', function () {
      const site = { page: 'https://www.example.com/article', domain: 'example.com' };
      const data = JSON.parse(buildRequest([bannerBid], {
        ...bidderRequest,
        refererInfo: { domain: 'www.example.com', page: 'https://www.example.com/article?utm_source=x' },
        ortb2: { site }
      }).data);
      expect(data.site.page).to.equal('https://www.example.com/article');
      expect(data.site.domain).to.equal('www.example.com');
    });

    it('falls back to refererInfo when the publisher sets no site.page', function () {
      const data = JSON.parse(buildRequest([bannerBid], { ...bidderRequest, ortb2: { site: {} } }).data);
      expect(data.site.page).to.equal('https://example.com/article');
      expect(data.site.domain).to.equal('example.com');
    });

    it('sends one request per publisherId', function () {
      const other = { ...bannerBid, bidId: 'bid-banner-2', params: { publisherId: '555' } };
      const requests = spec.buildRequests([bannerBid, videoBid, other], bidderRequest).map((r) => JSON.parse(r.data));
      expect(requests).to.have.lengthOf(2);
      expect(requests[0].site.publisher.id).to.equal('987');
      expect(requests[0].imp.map((imp) => imp.id)).to.deep.equal(['bid-banner-1', 'bid-video-1']);
      expect(requests[1].site.publisher.id).to.equal('555');
      expect(requests[1].imp.map((imp) => imp.id)).to.deep.equal(['bid-banner-2']);
      expect(requests[1].ext.session).to.deep.equal(requests[0].ext.session);
    });

    it('sends the fixed sizes of the publisher ortb2Imp.banner.format, without its ratio entries', function () {
      const bid = {
        ...bannerBid,
        mediaTypes: { banner: { sizes: [[300, 250], [16, 9]] } },
        ortb2Imp: { banner: { format: [{ w: 300, h: 250 }, { wratio: 16, hratio: 9, wmin: 300 }] } }
      };
      const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
      expect(imp.banner.format).to.deep.equal([{ w: 300, h: 250 }]);
    });

    it('keeps the publisher ortb2.site and replaces only publisher.id with the param', function () {
      const site = {
        cat: ['IAB1'],
        keywords: 'news',
        content: { title: 'Article' },
        publisher: { id: 'other-platform-id', name: 'Example Media' }
      };
      const request = buildRequest([bannerBid], { ...bidderRequest, ortb2: { site } });
      const data = JSON.parse(request.data);
      expect(data.site.cat).to.deep.equal(['IAB1']);
      expect(data.site.keywords).to.equal('news');
      expect(data.site.content).to.deep.equal({ title: 'Article' });
      expect(data.site.publisher).to.deep.equal({ id: '987', name: 'Example Media' });
      expect(site.publisher.id).to.equal('other-platform-id');
    });

    it('forwards the publisher bcat, badv and bapp', function () {
      const ortb2 = { bcat: ['IAB25'], badv: ['blocked.com'], bapp: ['com.blocked.app'] };
      const data = JSON.parse(buildRequest([bannerBid], { ...bidderRequest, ortb2 }).data);
      expect(data.bcat).to.deep.equal(['IAB25']);
      expect(data.badv).to.deep.equal(['blocked.com']);
      expect(data.bapp).to.deep.equal(['com.blocked.app']);
    });

    it('omits bcat, badv and bapp when the publisher sets none', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data).to.not.have.any.keys('bcat', 'badv', 'bapp');
    });

    it('keeps the publisher ortb2Imp fields on the imp', function () {
      const bid = {
        ...bannerBid,
        ortb2Imp: { instl: 1, ext: { gpid: '/123/banner', data: { pbadslot: 'slot' } }, banner: { battr: [1, 3], pos: 1 } }
      };
      const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
      expect(imp.instl).to.equal(1);
      expect(imp.ext.gpid).to.equal('/123/banner');
      expect(imp.ext.data).to.deep.equal({ pbadslot: 'slot' });
      expect(imp.ext.placementId).to.equal('12345');
      expect(imp.banner.battr).to.deep.equal([1, 3]);
      expect(imp.banner.pos).to.equal(1);
      expect(imp.banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 300, h: 600 }]);
      expect(imp.banner.ext.viewability).to.equal('na');
    });

    it('keeps the publisher ortb2Imp.video fields on a video imp', function () {
      const bid = { ...videoBid, ortb2Imp: { video: { battr: [6], w: 1, h: 1 } } };
      const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
      expect(imp.video.battr).to.deep.equal([6]);
      expect(imp.video.w).to.equal(640);
      expect(imp.video.h).to.equal(480);
    });

    it('sends the page position from mediaTypes.banner.pos', function () {
      const bid = { ...bannerBid, mediaTypes: { banner: { ...bannerBid.mediaTypes.banner, pos: 1 } } };
      const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
      expect(imp.banner.pos).to.equal(1);
    });

    it('sends the page position from mediaTypes.video.pos', function () {
      const bid = { ...videoBid, mediaTypes: { video: { ...videoBid.mediaTypes.video, pos: 3 } } };
      const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
      expect(imp.video.pos).to.equal(3);
    });

    it('omits the page position when the publisher sets none', function () {
      const imp = JSON.parse(buildRequest([bannerBid], bidderRequest).data).imp[0];
      expect(imp.banner).to.not.have.property('pos');
    });

    it('forwards tmax', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data.tmax).to.equal(3000);
    });

    it('forwards the device Prebid built in ortb2.device unchanged', function () {
      const device = {
        ua: 'Mozilla/5.0',
        w: 960,
        h: 1707,
        language: 'en',
        sua: { platform: { brand: 'macOS' }, mobile: 0 },
        ext: { vpw: 1280, vph: 800 }
      };
      const request = buildRequest([bannerBid], Object.assign({}, bidderRequest, { ortb2: { device } }));
      expect(JSON.parse(request.data).device).to.deep.equal(device);
    });

    it('builds regs with gdpr, us_privacy and coppa', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data.regs.ext.gdpr).to.equal(1);
      expect(data.regs.ext.us_privacy).to.equal('1YNN');
      expect(data.regs.coppa).to.equal(1);
    });

    it('keeps the publisher ortb2.regs, such as ext.gpc and ext.dsa', function () {
      const dsa = { dsarequired: 2, pubrender: 0 };
      const ortb2 = { regs: { coppa: 1, ext: { gpc: '1', dsa } } };
      const data = JSON.parse(buildRequest([bannerBid], { ...bidderRequest, ortb2 }).data);
      expect(data.regs.ext.gpc).to.equal('1');
      expect(data.regs.ext.dsa).to.deep.equal(dsa);
      expect(data.regs.ext.gdpr).to.equal(1);
      expect(data.regs.ext.us_privacy).to.equal('1YNN');
      expect(ortb2.regs.ext.gdpr).to.be.undefined;
    });

    it('sends the GPP consent in regs.gpp and regs.gpp_sid', function () {
      const request = { ...bidderRequest, ortb2: {}, gppConsent: { gppString: 'DBACNY~CPXxRfAPXxRfAAfKABENB', applicableSections: [7] } };
      const data = JSON.parse(buildRequest([bannerBid], request).data);
      expect(data.regs.gpp).to.equal('DBACNY~CPXxRfAPXxRfAAfKABENB');
      expect(data.regs.gpp_sid).to.deep.equal([7]);
      expect(data.regs.ext).to.not.have.property('gpp');
      expect(data.regs.ext).to.not.have.property('gpp_sid');
      expect(request.ortb2).to.deep.equal({});
    });

    it('keeps the GPP fields of the publisher ortb2.regs', function () {
      const ortb2 = { regs: { gpp: 'DBACNY~CPXxRfAPXxRfAAfKABENB', gpp_sid: [2, 6] } };
      const data = JSON.parse(buildRequest([bannerBid], { ...bidderRequest, ortb2 }).data);
      expect(data.regs.gpp).to.equal('DBACNY~CPXxRfAPXxRfAAfKABENB');
      expect(data.regs.gpp_sid).to.deep.equal([2, 6]);
      expect(data.regs.ext).to.not.have.property('gpp');
    });

    it('builds user consent from gdpr', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data.user.ext.consent).to.equal('CONSENT_STR');
    });

    it('includes user eids when present', function () {
      const eids = [{ source: 'example.com', uids: [{ id: 'abc' }] }];
      const bid = Object.assign({}, bannerBid, { userIdAsEids: eids });
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.user.ext.eids).to.deep.equal(eids);
    });

    it('leaves the publisher ortb2.user unchanged across account requests', function () {
      const eids = [{ source: 'example.com', uids: [{ id: 'abc' }] }];
      const ortb2 = { user: { keywords: 'sports', ext: { data: { segment: 'a' } } } };
      const request = { ...bidderRequest, ortb2 };
      const bids = [
        { ...bannerBid, userIdAsEids: eids },
        { ...bannerBid, bidId: 'bid-banner-2', params: { publisherId: '654' }, userIdAsEids: eids }
      ];
      const requests = spec.buildRequests(bids, request);
      expect(requests).to.have.lengthOf(2);
      requests.forEach((req) => {
        const user = JSON.parse(req.data).user;
        expect(user.keywords).to.equal('sports');
        expect(user.ext.data).to.deep.equal({ segment: 'a' });
        expect(user.ext.consent).to.equal('CONSENT_STR');
        expect(user.ext.eids).to.deep.equal(eids);
      });
      expect(ortb2.user).to.deep.equal({ keywords: 'sports', ext: { data: { segment: 'a' } } });
    });

    it('includes schain when present', function () {
      const schain = { ver: '1.0', complete: 1, nodes: [] };
      const bid = Object.assign({}, bannerBid, { ortb2: { source: { ext: { schain } } } });
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.source.ext.schain).to.deep.equal(schain);
    });

    it('forwards frequency counters per imp', function () {
      const bid = Object.assign({}, bannerBid, {
        bidRequestsCount: 3,
        bidderRequestsCount: 2,
        bidderWinsCount: 1
      });
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.imp[0].ext.bidRequestCount).to.equal(3);
      expect(data.imp[0].ext.bidderRequestCount).to.equal(2);
      expect(data.imp[0].ext.bidderWinCount).to.equal(1);
    });

    it('sends a persistent session id and an incrementing refresh count', function () {
      getGlobal().bidderSettings = { camino: { storageAllowed: true } };
      try {
        const first = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
        const second = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
        expect(first.ext.session.id).to.be.a('string');
        expect(second.ext.session.id).to.equal(first.ext.session.id);
        expect(second.ext.session.refreshCount).to.equal(first.ext.session.refreshCount + 1);
      } finally {
        getGlobal().bidderSettings = {};
      }
    });

    it('omits the session id when storage is not allowed', function () {
      const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
      expect(data.ext.session.id).to.be.undefined;
      expect(data.ext.session.refreshCount).to.be.a('number');
    });

    [ACTIVITY_TRANSMIT_EIDS, ACTIVITY_TRANSMIT_UFPD].forEach((activity) => {
      it(`omits and does not store the session id when ${activity} is denied`, function () {
        getGlobal().bidderSettings = { camino: { storageAllowed: true } };
        localStorage.removeItem('camino_sid');
        const unregister = registerActivityControl(activity, 'camino test', () => ({ allow: false }));
        try {
          const data = JSON.parse(buildRequest([bannerBid], bidderRequest).data);
          expect(data.ext.session.id).to.be.undefined;
          expect(data.ext.session.refreshCount).to.be.a('number');
          expect(localStorage.getItem('camino_sid')).to.equal(null);
        } finally {
          unregister();
          getGlobal().bidderSettings = {};
        }
      });
    });

    it('applies a transmitEids rule set for the alias the adapter runs under', function () {
      getGlobal().bidderSettings = { camino: { storageAllowed: true } };
      const unregister = registerActivityControl(ACTIVITY_TRANSMIT_EIDS, 'camino test', (params) => {
        return params.componentName === 'caminoAlias' ? { allow: false } : undefined;
      });
      try {
        const aliased = JSON.parse(buildRequest([bannerBid], { ...bidderRequest, bidderCode: 'caminoAlias' }).data);
        const other = JSON.parse(buildRequest([bannerBid], { ...bidderRequest, bidderCode: 'camino' }).data);
        expect(aliased.ext.session.id).to.be.undefined;
        expect(other.ext.session.id).to.be.a('string');
      } finally {
        unregister();
        localStorage.removeItem('camino_sid');
        getGlobal().bidderSettings = {};
      }
    });

    it('includes bidfloor when getFloor is available', function () {
      const bid = Object.assign({}, bannerBid, {
        getFloor: () => ({ currency: 'USD', floor: 1.25 })
      });
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.imp[0].bidfloor).to.equal(1.25);
      expect(data.imp[0].bidfloorcur).to.equal('USD');
    });

    it('sends the lowest floor across banner sizes', function () {
      const bid = Object.assign({}, bannerBid, {
        getFloor: ({ size }) => ({ currency: 'USD', floor: size[1] === 250 ? 2.0 : 1.5 })
      });
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.imp[0].bidfloor).to.equal(1.5);
    });

    it('requests the video floor with the player size', function () {
      const calls = [];
      const bid = Object.assign({}, videoBid, {
        getFloor(params) {
          calls.push(params);
          return { currency: 'USD', floor: 3 };
        }
      });
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.imp[0].bidfloor).to.equal(3);
      expect(calls).to.deep.equal([{ currency: 'USD', mediaType: 'video', size: [640, 480] }]);
    });

    it('omits bidfloor when the floors module returns another currency', function () {
      const bid = Object.assign({}, bannerBid, {
        getFloor: () => ({ currency: 'EUR', floor: 1.25 })
      });
      const data = JSON.parse(buildRequest([bid], bidderRequest).data);
      expect(data.imp[0].bidfloor).to.be.undefined;
      expect(data.imp[0].bidfloorcur).to.be.undefined;
    });

    describe('floor inherited from ortb2Imp', function () {
      const eurBid = { ...bannerBid, bidId: 'bid-eur', ortb2Imp: { bidfloor: 2, bidfloorcur: 'EUR' } };

      function withConversion(convert, fn) {
        const original = getGlobal().convertCurrency;
        getGlobal().convertCurrency = convert;
        try {
          fn();
        } finally {
          getGlobal().convertCurrency = original;
        }
      }

      it('keeps a USD floor, and one with no currency, as they are', function () {
        const usd = { ...bannerBid, ortb2Imp: { bidfloor: 2, bidfloorcur: 'USD' } };
        const bare = { ...bannerBid, ortb2Imp: { bidfloor: 3 } };
        const imps = JSON.parse(buildRequest([usd, bare], bidderRequest).data).imp;
        expect(imps[0].bidfloor).to.equal(2);
        expect(imps[0].bidfloorcur).to.equal('USD');
        expect(imps[1].bidfloor).to.equal(3);
      });

      it('converts a floor in another currency to USD', function () {
        withConversion((amount, from, to) => {
          expect([from, to]).to.deep.equal(['EUR', 'USD']);
          return amount * 1.1;
        }, () => {
          const imp = JSON.parse(buildRequest([eurBid], bidderRequest).data).imp[0];
          expect(imp.bidfloor).to.be.closeTo(2.2, 0.0001);
          expect(imp.bidfloorcur).to.equal('USD');
        });
      });

      it('drops a floor that cannot be converted and still sends the imp', function () {
        withConversion(() => { throw new Error('no rate'); }, () => {
          const imp = JSON.parse(buildRequest([eurBid], bidderRequest).data).imp[0];
          expect(imp.id).to.equal('bid-eur');
          expect(imp).to.not.have.property('bidfloor');
          expect(imp).to.not.have.property('bidfloorcur');
        });
      });

      it('drops a floor in another currency when the Currency module is absent', function () {
        withConversion(undefined, () => {
          const imp = JSON.parse(buildRequest([eurBid], bidderRequest).data).imp[0];
          expect(imp).to.not.have.property('bidfloor');
          expect(imp).to.not.have.property('bidfloorcur');
        });
      });

      it('prefers the Price Floors module floor over the inherited one', function () {
        const bid = { ...eurBid, getFloor: () => ({ currency: 'USD', floor: 1.25 }) };
        const imp = JSON.parse(buildRequest([bid], bidderRequest).data).imp[0];
        expect(imp.bidfloor).to.equal(1.25);
        expect(imp.bidfloorcur).to.equal('USD');
      });
    });
  });

  describe('interpretResponse', function () {
    it('returns an empty array when seatbid is missing', function () {
      expect(spec.interpretResponse({ body: {} })).to.deep.equal([]);
    });

    it('maps a banner bid', function () {
      const serverResponse = {
        body: {
          id: 'resp-1',
          cur: 'USD',
          seatbid: [{
            bid: [{
              impid: 'bid-banner-1',
              price: 2.5,
              w: 300,
              h: 250,
              crid: 'crid-1',
              adm: '<div>ad</div>',
              adomain: ['advertiser.com'],
              mtype: 1
            }]
          }]
        }
      };
      const [bid] = spec.interpretResponse(serverResponse);
      expect(bid.requestId).to.equal('bid-banner-1');
      expect(bid.cpm).to.equal(2.5);
      expect(bid.currency).to.equal('USD');
      expect(bid.width).to.equal(300);
      expect(bid.height).to.equal(250);
      expect(bid.creativeId).to.equal('crid-1');
      expect(bid.netRevenue).to.equal(true);
      expect(bid.ttl).to.equal(300);
      expect(bid.mediaType).to.equal(BANNER);
      expect(bid.ad).to.equal('<div>ad</div>');
      expect(bid.meta.advertiserDomains).to.deep.equal(['advertiser.com']);
    });

    it('uses the currency of the response', function () {
      const serverResponse = {
        body: {
          id: 'resp-1',
          cur: 'EUR',
          seatbid: [{ bid: [{ impid: 'bid-banner-1', price: 2.5, w: 300, h: 250, adm: '<div>ad</div>', mtype: 1 }] }]
        }
      };
      const [bid] = spec.interpretResponse(serverResponse);
      expect(bid.currency).to.equal('EUR');
    });

    it('defaults the currency to USD when the response has no cur', function () {
      const serverResponse = {
        body: {
          id: 'resp-1',
          seatbid: [{ bid: [{ impid: 'bid-banner-1', price: 2.5, w: 300, h: 250, adm: '<div>ad</div>', mtype: 1 }] }]
        }
      };
      const [bid] = spec.interpretResponse(serverResponse);
      expect(bid.currency).to.equal('USD');
    });

    it('appends a tracking pixel to the ad markup when nurl is present', function () {
      const serverResponse = {
        body: {
          id: 'resp-1',
          seatbid: [{
            bid: [{
              impid: 'bid-banner-1',
              price: 2.5,
              w: 300,
              h: 250,
              adm: '<div>ad</div>',
              nurl: 'https://camino.example/win?price=${AUCTION_PRICE}',
              mtype: 1
            }]
          }]
        }
      };
      const [bid] = spec.interpretResponse(serverResponse);
      expect(bid.ad).to.contain('<div>ad</div>');
      expect(bid.ad).to.contain('https://camino.example/win?price=2.5');
      expect(bid.ad).to.not.contain('AUCTION_PRICE');
    });

    it('maps a video bid to vastXml', function () {
      const serverResponse = {
        body: {
          id: 'resp-1',
          seatbid: [{
            bid: [{
              impid: 'bid-video-1',
              price: 5,
              w: 640,
              h: 480,
              crid: 'crid-2',
              adm: '<VAST></VAST>',
              nurl: 'https://camino.example/win',
              mtype: 2
            }]
          }]
        }
      };
      const [bid] = spec.interpretResponse(serverResponse);
      expect(bid.mediaType).to.equal(VIDEO);
      expect(bid.vastXml).to.equal('<VAST></VAST>');
      expect(bid.vastImpUrl).to.equal('https://camino.example/win');
      expect(bid.ad).to.be.undefined;
      expect(bid.video).to.be.undefined;
    });

    it('maps bid.dur to video.durationSeconds', function () {
      const serverResponse = {
        body: {
          id: 'resp-1',
          seatbid: [{
            bid: [{
              impid: 'bid-video-1',
              price: 5,
              w: 460,
              h: 259,
              adm: '<VAST></VAST>',
              mtype: 2,
              dur: 5
            }]
          }]
        }
      };
      const [bid] = spec.interpretResponse(serverResponse);
      expect(bid.video).to.deep.equal({ durationSeconds: 5 });
    });
  });

  describe('getUserSyncs', function () {
    it('returns an iframe sync when iframe is enabled', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, [], bidderRequest.gdprConsent, bidderRequest.uspConsent);
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');
    });

    it('returns an image sync when only pixels are enabled', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [], bidderRequest.gdprConsent, bidderRequest.uspConsent);
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('image');
    });

    it('prefers the iframe sync when both are enabled', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, []);
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');
    });

    it('returns no syncs when both are disabled', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: false }, []);
      expect(syncs).to.deep.equal([]);
    });

    it('flags COPPA traffic on the iframe and image sync URLs', function () {
      const iframe = spec.getUserSyncs({ iframeEnabled: true }, [], undefined, undefined, undefined, true);
      const image = spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [], undefined, undefined, undefined, true);
      expect(iframe[0].url).to.include('coppa=1');
      expect(image[0].url).to.include('coppa=1');
    });

    it('omits the COPPA flag when COPPA does not apply', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, [], undefined, undefined, undefined, false);
      expect(syncs[0].url).to.not.include('coppa');
    });

    describe('session id forwarding', function () {
      const SID_KEY = 'camino_sid';

      beforeEach(function () {
        config.setConfig({ deviceAccess: true });
        getGlobal().bidderSettings = { camino: { storageAllowed: true } };
      });

      afterEach(function () {
        localStorage.removeItem(SID_KEY);
        getGlobal().bidderSettings = {};
        config.resetConfig();
      });

      it('appends the localStorage session id as sid so the hub can alias it to camino_uid', function () {
        localStorage.setItem(SID_KEY, 'sess-abc-123');
        const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);
        expect(syncs[0].url).to.include('sid=sess-abc-123');
      });

      it('appends sid to the image sync too', function () {
        localStorage.setItem(SID_KEY, 'sess-abc-123');
        const syncs = spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, []);
        expect(syncs[0].url).to.include('sid=sess-abc-123');
      });

      it('omits sid when no session id is stored', function () {
        localStorage.removeItem(SID_KEY);
        const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);
        expect(syncs[0].url).to.not.include('sid=');
      });

      [ACTIVITY_TRANSMIT_EIDS, ACTIVITY_TRANSMIT_UFPD].forEach((activity) => {
        it(`omits sid when ${activity} is denied`, function () {
          localStorage.setItem(SID_KEY, 'sess-abc-123');
          const unregister = registerActivityControl(activity, 'camino test', () => ({ allow: false }));
          try {
            const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);
            expect(syncs[0].url).to.not.include('sid=');
          } finally {
            unregister();
          }
        });
      });

      it('applies a transmitUfpd rule set for the alias the adapter runs under', function () {
        localStorage.setItem(SID_KEY, 'sess-abc-123');
        const unregister = registerActivityControl(ACTIVITY_TRANSMIT_UFPD, 'camino test', (params) => {
          return params.componentName === 'caminoAlias' ? { allow: false } : undefined;
        });
        try {
          const aliasSpec = Object.assign({}, spec, { code: 'caminoAlias' });
          expect(aliasSpec.getUserSyncs({ iframeEnabled: true }, [])[0].url).to.not.include('sid=');
          expect(spec.getUserSyncs({ iframeEnabled: true }, [])[0].url).to.include('sid=sess-abc-123');
        } finally {
          unregister();
        }
      });
    });
  });
});
