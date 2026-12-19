import { expect } from 'chai';
import { spec } from 'modules/resetdigitalBidAdapter.js';
import { config } from 'src/config.js';

const br = {
  body: {
    bids: [{
      bid_id: '123',
      cpm: 1.23,
      w: 300,
      h: 250,
      html: '<b>deadbeef</b>',
      crid: 'crid'
    }],
    pixels: [
      { type: 'image', url: 'https://reset.com/image' },
      { type: 'iframe', url: 'https://reset.com/iframe' }
    ]
  }
};

const vr = {
  body: {
    bids: [{
      bid_id: 'abc',
      cpm: 2.34,
      w: 640,
      h: 480,
      vast_url: 'https://demo.tremorvideo.com/proddev/vast/vast_inline_nonlinear.xml',
      crid: 'video_crid'
    }],
    pixels: [
      { type: 'image', url: 'https://reset.com/image' },
      { type: 'iframe', url: 'https://reset.com/iframe' }
    ]
  }
};

describe('resetdigitalBidAdapter', function () {
  const bannerRequest = {
    bidId: '123',
    transactionId: '456',
    mediaTypes: {
      banner: {
        sizes: [[300, 250], [300, 600]]
      }
    },
    params: {
      pubId: '12345'
    }
  };

  const videoRequest = {
    bidId: 'abc',
    transactionId: 'def',
    mediaTypes: {
      video: {
        playerDimension: [640, 480]
      }
    },
    params: {
      pubId: 'CK6gUYp58EGopLJnUvM2'
    }
  };

  describe('codes', function () {
    it('should return a bidder code of resetdigital', function () {
      expect(spec.code).to.equal('resetdigital');
    });
  });

  describe('isBidRequestValid', function () {
    it('should return true if all params present', function () {
      expect(spec.isBidRequestValid(bannerRequest)).to.be.true;
    });

    it('should return false if zone id and pub id missing', function () {
      expect(spec.isBidRequestValid({ ...bannerRequest, params: { pubId: null, zoneId: null } })).to.be.false;
    });
  });

  it('should declare the Google Additional Consent provider ID', function () {
    expect(spec.acpId).to.equal(3163);
  });

  describe('buildRequests', function () {
    let req;
    before(function () {
      req = spec.buildRequests([bannerRequest], { refererInfo: { } });
    });
    let rdata;

    it('should return request object', function () {
      expect(req).to.not.be.null;
    });

    it('should build request data', function () {
      expect(req.data).to.not.be.null;
    });

    it('should post to the default endpoint', function () {
      expect(req.method).to.equal('POST');
      expect(req.url).to.equal('https://adsreq.resetdigital.co/HB');
    });

    it('should post to params.endpoint when provided', function () {
      const customReq = spec.buildRequests([{ ...bannerRequest, params: { ...bannerRequest.params, endpoint: 'https://example.com/custom' } }], { refererInfo: { } });
      expect(customReq.url).to.equal('https://example.com/custom');
    });

    it('should include one request', function () {
      rdata = JSON.parse(req.data);
      expect(rdata.imps.length).to.equal(1);
    });

    it('should include all publisher params', function () {
      expect(rdata.imps[0].zone_id !== null).to.be.true;
    });

    it('should include media types', function () {
      expect(rdata.imps[0].media_types !== null).to.be.true;
    });

    it('should pass user id eids in OpenRTB format', function () {
      const liverampEid = {
        source: 'liveramp.com',
        uids: [{
          id: 'XiR-liveRamp-envelope',
          atype: 1,
          ext: {
            rtiPartner: 'idl',
            stype: 'ppuid'
          }
        }]
      };
      const sharedIdEid = {
        source: 'sharedid.org',
        uids: [{
          id: 'shared-id',
          atype: 1
        }]
      };
      const eids = [liverampEid, sharedIdEid];

      const request = spec.buildRequests([{
        ...bannerRequest,
        userIdAsEids: eids
      }], { refererInfo: {} });
      const payload = JSON.parse(request.data);

      expect(payload.user.eids).to.deep.equal(eids);
      expect(payload.user_ids).to.deep.equal({
        'liveramp.com': {
          id: 'XiR-liveRamp-envelope',
          ext: {
            rtiPartner: 'idl',
            stype: 'ppuid'
          }
        },
        'sharedid.org': {
          id: 'shared-id'
        }
      });
    });
  });

  describe('interpretResponse', function () {
    it('should form compliant banner bid object response', function () {
      const ir = spec.interpretResponse(br, bannerRequest);

      expect(ir.length).to.equal(1);

      const en = ir[0];

      expect(en.requestId != null &&
            en.cpm != null && typeof en.cpm === 'number' &&
            en.width != null && typeof en.width === 'number' &&
            en.height != null && typeof en.height === 'number' &&
            en.ad != null &&
            en.creativeId != null
      ).to.be.true;
    });
    it('should form compliant video object response', function () {
      const ir = spec.interpretResponse(vr, videoRequest);

      expect(ir.length).to.equal(1);

      const en = ir[0];

      expect(en.requestId != null &&
            en.cpm != null && typeof en.cpm === 'number' &&
            en.width != null && typeof en.width === 'number' &&
            en.height != null && typeof en.height === 'number' &&
            (en.vastUrl != null || en.vastXml != null) &&
            en.creativeId != null
      ).to.be.true;
    });
  });

  describe('getUserSyncs', function () {
    it('should return iframe sync', function () {
      const sync = spec.getUserSyncs({ iframeEnabled: true }, [br]);
      expect(sync.length).to.equal(1);
      expect(sync[0].type).to.equal('iframe');
      expect(sync[0].url).to.be.a('string');
    });

    it('should return pixel sync', function () {
      const sync = spec.getUserSyncs({ pixelEnabled: true }, [br]);
      expect(sync.length).to.equal(1);
      expect(sync[0].type).to.equal('image');
      expect(sync[0].url).to.be.a('string');
    });

    it('should return a sync on a no-bid (204, empty body)', function () {
      const sync = spec.getUserSyncs({ iframeEnabled: true }, [{ body: '' }]);
      expect(sync.length).to.equal(1);
      expect(sync[0].type).to.equal('iframe');
    });

    it('should return a sync when there are no server responses', function () {
      const sync = spec.getUserSyncs({ pixelEnabled: true }, []);
      expect(sync.length).to.equal(1);
      expect(sync[0].type).to.equal('image');
    });

    it('should return no syncs when iframe and pixel syncs are disabled', function () {
      const sync = spec.getUserSyncs({}, [br]);
      expect(sync).to.deep.equal([]);
    });

    [
      { syncOptions: { pixelEnabled: true }, type: 'image', origin: 'https://meta.resetdigital.co', pathname: '/pchain' },
      { syncOptions: { iframeEnabled: true }, type: 'iframe', origin: 'https://async.resetdigital.co', pathname: '/async_usersync.html' },
    ].forEach(({ syncOptions, type, origin, pathname }) => {
      it(`should pass gdpr params in the ${type} sync url`, function () {
        const sync = spec.getUserSyncs(
          syncOptions,
          [{ body: '' }],
          { gdprApplies: true, consentString: 'abc' }
        );
        expect(sync[0].type).to.equal(type);
        const url = new URL(sync[0].url);
        expect(url.origin).to.equal(origin);
        expect(url.pathname).to.equal(pathname);
        expect(url.searchParams.get('gdpr')).to.equal('1');
        expect(url.searchParams.get('gdpr_consent')).to.equal('abc');
      });
    });
  });

  describe('schain support', function () {
    it('should include schain in the payload if present in bidderRequest', function () {
      const schain = {
        ver: '1.0',
        complete: 1,
        nodes: [{
          asi: 'example.com',
          sid: '00001',
          hp: 1,
          rid: 'req-1',
          name: 'seller',
          domain: 'example.com'
        }]
      };

      const bidRequest = {
        bidId: 'schain-test-id',
        params: {
          pubId: 'schain-pub'
        }
      };

      const bidderRequest = {
        ortb2: {
          source: {
            ext: {
              schain
            }
          }
        },
        refererInfo: {}
      };

      const request = spec.buildRequests([bidRequest], bidderRequest);
      const payload = JSON.parse(request.data);

      expect(payload.schain).to.deep.equal(schain);
    });

    it('should not include schain if not present in bidderRequest', function () {
      const bidRequest = {
        bidId: 'no-schain-id',
        params: {
          pubId: 'no-schain-pub'
        }
      };

      const bidderRequest = {
        ortb2: {
          source: {
            ext: {}
          }
        },
        refererInfo: {}
      };

      const request = spec.buildRequests([bidRequest], bidderRequest);
      const payload = JSON.parse(request.data);

      expect(payload).to.not.have.property('schain');
    });
  });

  describe('buildRequests details', function () {
    const makeBid = (params = {}, extra = {}) => ({
      bidId: 'bid-1',
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      params: { pubId: '12345', ...params },
      ...extra,
    });
    const build = (bids, bidderRequest = {}) =>
      JSON.parse(spec.buildRequests(bids, { refererInfo: {}, ...bidderRequest }).data);

    it('should send the user sync limit from syncOptions as sync_limit', function () {
      expect(build([makeBid()], { syncOptions: { syncsPerBidder: 3 } }).sync_limit).to.equal(3);
    });

    it('should send a sync_limit of 5 when there is no limit', function () {
      expect(build([makeBid()], { syncOptions: { syncsPerBidder: 0 } }).sync_limit).to.equal(5);
      expect(build([makeBid()]).sync_limit).to.equal(5);
    });

    describe('page meta tags', function () {
      let metas;
      beforeEach(function () {
        metas = [['keywords', 'kw-one,kw-two']].map(([name, content]) => {
          const meta = document.createElement('meta');
          meta.name = name;
          meta.content = content;
          document.head.appendChild(meta);
          return meta;
        });
      });
      afterEach(function () {
        metas.forEach(meta => meta.remove());
        config.resetConfig();
      });

      it('should add the keywords meta tag to each imp\'s keywords', function () {
        const payload = build([makeBid({ keywords: 'a' })]);
        expect(payload.imps[0].keywords.split(',')).to.deep.equal(['a', 'kw-one', 'kw-two']);
      });

      it('should not add the keywords meta tag when transmitPageDetail is denied', function () {
        config.setConfig({ pageDetail: { reduce: true } });
        const payload = build([makeBid({ keywords: 'a' })]);
        expect(payload.imps[0].keywords.split(',').filter(Boolean)).to.deep.equal(['a']);
      });
    });

    it('should include gdpr and ccpa consent in the payload', function () {
      const payload = build([makeBid()], {
        gdprConsent: { gdprApplies: true, consentString: 'consent-string' },
        uspConsent: '1YNN',
      });
      expect(payload.gdpr).to.deep.equal({ applies: true, consent: 'consent-string' });
      expect(payload.ccpa).to.equal('1YNN');
    });

    it('should use the floor from getFloor when it is in USD', function () {
      const payload = build([makeBid({}, { getFloor: () => ({ currency: 'USD', floor: '1.5' }) })]);
      expect(payload.imps[0].bid_floor).to.equal(1.5);
      expect(payload.imps[0].bid_floor_cur).to.equal('USD');
    });

    it('should ignore a getFloor result in another currency', function () {
      const payload = build([makeBid({}, { getFloor: () => ({ currency: 'EUR', floor: 2 }) })]);
      expect(payload.imps[0].bid_floor).to.equal(null);
    });

    it('should accept keywords as a comma separated string or an array', function () {
      const payload = build([
        makeBid({ keywords: 'a,b' }),
        makeBid({ keywords: ['c', 'd'] }, { bidId: 'bid-2' }),
      ]);
      const keywordsOf = (imp) => imp.keywords.split(',').filter(Boolean);
      expect(keywordsOf(payload.imps[0])).to.deep.equal(['a', 'b']);
      expect(keywordsOf(payload.imps[1])).to.deep.equal(['c', 'd']);
    });

    it('should group multi-uid eids by rtiPartner in user_ids', function () {
      const payload = build([makeBid({}, {
        userIdAsEids: [{
          source: 'adserver.org',
          uids: [
            { id: 'tdid-1', atype: 1, ext: { rtiPartner: 'TDID' } },
            { id: 'uid2-1', atype: 3, ext: { rtiPartner: 'UID2' } },
          ],
        }],
      })]);
      expect(payload.user_ids['adserver.org']).to.deep.equal({ TDID: 'tdid-1', UID2: 'uid2-1' });
    });
  });

  describe('interpretResponse edge cases', function () {
    it('should return no bids for an empty body (204 no-bid)', function () {
      expect(spec.interpretResponse({ body: '' }, {})).to.deep.equal([]);
    });

    it('should return no bids when the response has no bids', function () {
      expect(spec.interpretResponse({ body: { bids: [] } }, {})).to.deep.equal([]);
    });
  });

  describe('getUserSyncs without gdprApplies', function () {
    it('should only pass the consent string when gdprApplies is not a boolean', function () {
      const sync = spec.getUserSyncs({ pixelEnabled: true }, [], { consentString: 'abc' });
      const url = new URL(sync[0].url);
      expect(url.searchParams.get('gdpr')).to.equal(null);
      expect(url.searchParams.get('gdpr_consent')).to.equal('abc');
    });
  });
});
