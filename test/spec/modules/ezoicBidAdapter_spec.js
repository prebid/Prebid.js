import { expect } from 'chai';
import { spec } from 'modules/ezoicBidAdapter.js';
import { resetWinDimensions } from 'src/utils.js';
import * as utils from 'src/utils.js';

const ENDPOINT = 'https://g.ezoic.net/ezoic/prebid/adapter';
const SYNC_URL = 'https://g.ezoic.net/ezoic/prebid/adapter/usersync-frame';
const BID_ID = 'ezoic-bid-1';
const AD_UNIT_CODE = 'div-gpt-ad-content-1';
const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function getBidRequest(overrides = {}) {
  return {
    bidder: 'ezoic',
    params: {
      placementId: 'placement-123',
    },
    adUnitCode: AD_UNIT_CODE,
    sizes: [[300, 250]],
    bidId: BID_ID,
    bidderRequestId: 'bidder-request-1',
    auctionId: 'auction-1',
    mediaTypes: {
      banner: {
        sizes: [[300, 250]]
      }
    },
    ...overrides
  };
}

function getVideoBidRequest(overrides = {}) {
  return getBidRequest({
    params: {
      placementId: 'placement-video-1',
    },
    sizes: undefined,
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [[640, 360]],
        plcmt: 1,
        mimes: ['video/mp4'],
        protocols: [2, 3],
        api: [7],
        playbackmethod: [1],
        minduration: 5,
        maxduration: 30
      }
    },
    ortb2Imp: {
      video: {
        plcmt: 1,
        w: 640,
        h: 360
      },
      ext: {
        data: {
          pos: 'preroll'
        }
      }
    },
    ...overrides
  });
}

function getNativeBidRequest(overrides = {}) {
  return getBidRequest({
    params: {
      placementId: 'placement-native-1',
    },
    sizes: undefined,
    mediaTypes: {
      native: {
        ortb: {
          ver: '1.2',
          assets: [{
            id: 1,
            required: 1,
            title: { len: 90 }
          }, {
            id: 2,
            required: 1,
            img: { type: 3, wmin: 300, hmin: 250 }
          }],
          eventtrackers: [{ event: 1, methods: [1, 2] }]
        }
      }
    },
    ortb2Imp: {
      native: {
        request: JSON.stringify({
          ver: '1.2',
          assets: [{ id: 1, required: 1, title: { len: 90 } }]
        })
      },
      ext: {
        data: {
          pos: 'native-feed'
        }
      }
    },
    ...overrides
  });
}

function getMultiformatBidRequest(overrides = {}) {
  return getBidRequest({
    sizes: [[300, 250]],
    mediaTypes: {
      banner: {
        sizes: [[300, 250]]
      },
      video: {
        context: 'instream',
        playerSize: [[640, 360]],
        mimes: ['video/mp4'],
        protocols: [2, 3],
      }
    },
    ...overrides
  });
}

function getOutstreamBidRequest(overrides = {}) {
  return getVideoBidRequest({
    mediaTypes: {
      video: {
        context: 'outstream',
        playerSize: [[640, 360]],
        plcmt: 3
      }
    },
    ortb2Imp: {
      video: {
        plcmt: 3,
        w: 640,
        h: 360
      }
    },
    ...overrides
  });
}

function getOutstreamVastResponse(overrides = {}) {
  return {
    requestId: BID_ID,
    cpm: 3.21,
    currency: 'USD',
    creativeId: 'creative-video',
    mediaType: 'video',
    vastUrl: 'https://vastproxy.ezoic.net/vastadapter/signed-video-token',
    ...overrides
  };
}

function getBidderRequest(overrides = {}) {
  return {
    auctionId: 'auction-1',
    bidderRequestId: 'bidder-request-1',
    timeout: 750,
    refererInfo: {
      page: 'https://example.com/article'
    },
    gdprConsent: {
      gdprApplies: false
    },
    uspConsent: '1---',
    gppConsent: {
      gppString: 'GPP_STRING',
      applicableSections: [7]
    },
    ortb2: {
      site: {
        domain: 'example.com',
        page: 'https://example.com/article'
      }
    },
    ...overrides
  };
}

describe('Ezoic adapter', function () {
  let sandbox;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });

  afterEach(function () {
    // The adapter caches a generated pageview id/epoch on window for the
    // life of the page; reset it between tests so each test starts fresh.
    delete window.__ezoicPrebidAdapter;
    sandbox.restore();
    resetWinDimensions();
  });

  it('declares Ezoic Inc GVL vendor id for Prebid TCF enforcement', function () {
    expect(spec.gvlid).to.equal(347);
  });

  it('declares banner, video, and native support', function () {
    expect(spec.supportedMediaTypes).to.include('banner');
    expect(spec.supportedMediaTypes).to.include('video');
    expect(spec.supportedMediaTypes).to.include('native');
  });

  describe('isBidRequestValid', function () {
    it('returns true for a bid request with no params', function () {
      expect(spec.isBidRequestValid(getBidRequest({ params: {} }))).to.equal(true);
    });

    it('returns true when params is omitted', function () {
      expect(spec.isBidRequestValid(getBidRequest({ params: undefined }))).to.equal(true);
    });

    it('returns true for a banner request with params', function () {
      expect(spec.isBidRequestValid(getBidRequest())).to.equal(true);
    });

    it('returns true for a non-empty placementId', function () {
      expect(spec.isBidRequestValid(getBidRequest({
        params: { placementId: 'abc' }
      }))).to.equal(true);
    });

    it('returns true for a video-only unit', function () {
      expect(spec.isBidRequestValid(getVideoBidRequest())).to.equal(true);
    });

    it('returns true for a native-only unit', function () {
      expect(spec.isBidRequestValid(getNativeBidRequest())).to.equal(true);
    });

    it('returns false when mediaTypes is missing', function () {
      expect(spec.isBidRequestValid({})).to.equal(false);
    });

    it('returns false when mediaTypes is empty', function () {
      expect(spec.isBidRequestValid(getBidRequest({ mediaTypes: {} }))).to.equal(false);
    });

    it('returns false when mediaTypes has only an unsupported type', function () {
      expect(spec.isBidRequestValid(getBidRequest({ mediaTypes: { audio: {} } }))).to.equal(false);
    });

    it('returns false when params is an array', function () {
      expect(spec.isBidRequestValid(getBidRequest({ params: [] }))).to.equal(false);
    });

    it('returns false when params is a string', function () {
      expect(spec.isBidRequestValid(getBidRequest({ params: 'x' }))).to.equal(false);
    });

    it('returns false when placementId is empty', function () {
      expect(spec.isBidRequestValid(getBidRequest({ params: { placementId: '' } }))).to.equal(false);
    });

    it('returns false when placementId is whitespace', function () {
      expect(spec.isBidRequestValid(getBidRequest({ params: { placementId: '   ' } }))).to.equal(false);
    });

    it('returns false when placementId is a number', function () {
      expect(spec.isBidRequestValid(getBidRequest({ params: { placementId: 123 } }))).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    it('posts Prebid and ORTB metadata to the fixed adapter endpoint', function () {
      sandbox.stub(utils.getWindowTop(), 'innerWidth').value(1280);
      resetWinDimensions();
      const bidderRequest = getBidderRequest({
        ortb2: {
          site: {
            domain: 'example.com',
            page: 'https://example.com/article',
            cat: ['IAB13']
          },
          device: {
            geo: {
              country: 'CA'
            }
          },
          user: {
            ext: {
              eids: [{ source: 'pubcid.org', uids: [{ id: 'pubcid-1', atype: 1 }] }]
            }
          }
        }
      });
      const request = spec.buildRequests([getBidRequest({
        params: {
          placementId: 'placement-123',
          unknownParam: 'should-not-be-forwarded',
          adPositionId: 1100
        }
      })], bidderRequest);

      expect(request.method).to.equal('POST');
      expect(request.url).to.equal(ENDPOINT);
      expect(request.options.contentType).to.equal('text/plain');
      expect(request.options.withCredentials).to.equal(true);

      const payload = JSON.parse(request.data);
      expect(payload.auctionId).to.equal('auction-1');
      expect(payload.timeout).to.equal(750);
      expect(payload.page.url).to.equal('https://example.com/article');
      expect(payload.ortb2.site.cat).to.deep.equal(['IAB13']);
      expect(payload.ortb2.device.geo.country).to.equal('CA');
      expect(payload.ortb2.user.ext.eids[0].source).to.equal('pubcid.org');
      expect(payload.gdprConsent).to.deep.equal(bidderRequest.gdprConsent);
      expect(payload.uspConsent).to.equal(bidderRequest.uspConsent);
      expect(payload.gppConsent).to.deep.equal(bidderRequest.gppConsent);
      expect(payload.ezoic.formFactorId).to.equal(1);
      expect(payload.ezoic.country).to.equal('CA');
      expect(payload).to.not.have.property('buyeruids');
      expect(payload.imps).to.have.lengthOf(1);
      expect(payload.imps[0].requestId).to.equal(BID_ID);
      expect(payload.imps[0].adUnitCode).to.equal(AD_UNIT_CODE);
      expect(payload.imps[0].sizes[0]).to.deep.equal([300, 250]);
      expect(payload.imps[0].params).to.deep.equal({
        placementId: 'placement-123'
      });
    });

    it('generates and reuses adapter pageview metadata across auctions', function () {
      sandbox.stub(Date, 'now').returns(1714752000000);

      const firstRequest = spec.buildRequests([getBidRequest()], getBidderRequest());
      const secondRequest = spec.buildRequests([getBidRequest({ bidId: 'ezoic-bid-2' })], getBidderRequest());
      const firstPayload = JSON.parse(firstRequest.data);
      const secondPayload = JSON.parse(secondRequest.data);

      expect(firstPayload.ezoic.pageviewId).to.be.a('string').and.not.equal('');
      expect(firstPayload.ezoic.pageviewId).to.match(UUID_V4_REGEX);
      expect(firstPayload.ezoic.pageviewId).to.equal(secondPayload.ezoic.pageviewId);
      expect(firstPayload.ezoic.pageviewIdSource).to.equal('adapter_generated');
      expect(firstPayload.ezoic.pageviewEpoch).to.equal(1714752000);
      expect(secondPayload.ezoic.pageviewEpoch).to.equal(1714752000);
    });

    it('prefers core pageViewId and refreshes epoch when it changes', function () {
      const nowStub = sandbox.stub(Date, 'now').returns(1714752000000);

      const firstRequest = spec.buildRequests([getBidRequest()], getBidderRequest({
        pageViewId: 'core-pageview-1'
      }));
      const secondRequest = spec.buildRequests([getBidRequest({ bidId: 'ezoic-bid-2' })], getBidderRequest({
        pageViewId: 'core-pageview-1'
      }));
      const firstPayload = JSON.parse(firstRequest.data);
      const secondPayload = JSON.parse(secondRequest.data);

      expect(firstPayload.ezoic.pageviewId).to.equal('core-pageview-1');
      expect(firstPayload.ezoic.pageviewIdSource).to.equal('prebid_core');
      expect(firstPayload.ezoic.pageviewEpoch).to.equal(1714752000);
      expect(secondPayload.ezoic.pageviewId).to.equal('core-pageview-1');
      expect(secondPayload.ezoic.pageviewEpoch).to.equal(1714752000);

      nowStub.returns(1714752600000);

      const thirdRequest = spec.buildRequests([getBidRequest({ bidId: 'ezoic-bid-3' })], getBidderRequest({
        pageViewId: 'core-pageview-2'
      }));
      const thirdPayload = JSON.parse(thirdRequest.data);

      expect(thirdPayload.ezoic.pageviewId).to.equal('core-pageview-2');
      expect(thirdPayload.ezoic.pageviewIdSource).to.equal('prebid_core');
      expect(thirdPayload.ezoic.pageviewEpoch).to.equal(1714752600);
    });

    it('falls back to adapter-generated pageview metadata when core omits pageViewId', function () {
      sandbox.stub(Date, 'now').returns(1714752000000);

      const request = spec.buildRequests([getBidRequest()], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(payload.ezoic.pageviewId).to.match(UUID_V4_REGEX);
      expect(payload.ezoic.pageviewIdSource).to.equal('adapter_generated');
      expect(payload.ezoic.pageviewEpoch).to.equal(1714752000);
    });

    it('falls back to the topmost location in refererInfo, not the frame URL, when the page URL is not available', function () {
      const request = spec.buildRequests([getBidRequest()], getBidderRequest({
        refererInfo: { page: null, topmostLocation: 'https://publisher.example/article', frameLocation: 'https://frame.example/player/1?ep=4' }
      }));
      expect(JSON.parse(request.data).page.url).to.equal('https://publisher.example/article');
    });

    it('passes a single banner size to getFloor', function () {
      const getFloor = sinon.stub().returns({ currency: 'USD', floor: 0.75 });
      const request = spec.buildRequests([getBidRequest({ getFloor })], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(getFloor.calledOnce).to.equal(true);
      expect(getFloor.firstCall.args[0]).to.deep.equal({
        currency: 'USD',
        mediaType: 'banner',
        size: [300, 250]
      });
      expect(payload.imps[0].floor).to.equal(0.75);
      expect(payload.imps[0].floorCur).to.equal('USD');
    });

    it('queries the wildcard floor for multiformat ad units', function () {
      const getFloor = sinon.stub().returns({ currency: 'USD', floor: 0.6 });
      const bid = getBidRequest({
        getFloor,
        mediaTypes: {
          banner: { sizes: [[300, 250]] },
          video: { context: 'outstream', playerSize: [[640, 360]] }
        }
      });

      const request = spec.buildRequests([bid], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(getFloor.calledOnce).to.equal(true);
      expect(getFloor.firstCall.args[0]).to.deep.equal({
        currency: 'USD',
        mediaType: '*',
        size: '*'
      });
      expect(payload.imps[0].floor).to.equal(0.6);
      expect(payload.imps[0].floorCur).to.equal('USD');
    });

    it('forwards getFloor currency as floorCur when it is not USD', function () {
      const getFloor = sinon.stub().returns({ floor: 1.5, currency: 'EUR' });
      const request = spec.buildRequests([getBidRequest({ getFloor })], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(payload.imps[0].floor).to.equal(1.5);
      expect(payload.imps[0].floorCur).to.equal('EUR');
    });

    it('defaults floorCur to USD when getFloor omits currency', function () {
      const getFloor = sinon.stub().returns({ floor: 0.5 });
      const request = spec.buildRequests([getBidRequest({ getFloor })], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(payload.imps[0].floor).to.equal(0.5);
      expect(payload.imps[0].floorCur).to.equal('USD');
    });

    it('omits floor and floorCur when getFloor is absent', function () {
      const request = spec.buildRequests([getBidRequest()], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(payload.imps[0]).to.not.have.property('floor');
      expect(payload.imps[0]).to.not.have.property('floorCur');
    });

    it('posts video media type details and asks Prebid floors for video size', function () {
      const getFloor = sinon.stub().returns({ currency: 'USD', floor: 1.25 });
      const bid = getVideoBidRequest({ getFloor });

      const request = spec.buildRequests([bid], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(getFloor.calledOnce).to.equal(true);
      expect(getFloor.firstCall.args[0]).to.deep.equal({
        currency: 'USD',
        mediaType: 'video',
        size: [640, 360]
      });
      expect(payload.imps[0].sizes).to.deep.equal([]);
      expect(payload.imps[0].mediaTypes).to.deep.equal({
        video: bid.mediaTypes.video
      });
      expect(payload.imps[0].floor).to.equal(1.25);
      expect(payload.imps[0].floorCur).to.equal('USD');
      expect(payload.imps[0].ortb2Imp.video.plcmt).to.equal(1);
    });

    it('posts native media type details and asks Prebid floors for native', function () {
      const getFloor = sinon.stub().returns({ currency: 'USD', floor: 0.95 });
      const bid = getNativeBidRequest({ getFloor });

      const request = spec.buildRequests([bid], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(getFloor.calledOnce).to.equal(true);
      expect(getFloor.firstCall.args[0]).to.deep.equal({
        currency: 'USD',
        mediaType: 'native',
        size: '*'
      });
      expect(payload.imps[0].sizes).to.deep.equal([]);
      expect(payload.imps[0].mediaTypes).to.deep.equal({
        native: bid.mediaTypes.native
      });
      expect(payload.imps[0].floor).to.equal(0.95);
      expect(payload.imps[0].floorCur).to.equal('USD');
      expect(payload.imps[0].ortb2Imp.native.request).to.be.a('string');
    });

    it('sources the floor from the Prebid floors module and drops legacy floor params', function () {
      const getFloor = sinon.stub().returns({ currency: 'USD', floor: 5.15 });
      const request = spec.buildRequests([getBidRequest({
        getFloor,
        params: {
          placementId: 'placement-123',
          floor: 0.4,
          bidfloor: 0.4,
          bidfloorcur: 'USD'
        }
      })], getBidderRequest());
      const payload = JSON.parse(request.data);

      expect(payload.imps[0].params).to.deep.equal({ placementId: 'placement-123' });
      expect(payload.imps[0].floor).to.equal(5.15);
      expect(payload.imps[0].floorCur).to.equal('USD');
      expect(getFloor.calledOnce).to.equal(true);
    });

    it('returns undefined when there are no valid bid requests', function () {
      expect(spec.buildRequests([], getBidderRequest())).to.equal(undefined);
    });

    it('attaches the validBidRequests as bidderRequest.bids on the built request', function () {
      const bid = getBidRequest();
      const request = spec.buildRequests([bid], getBidderRequest());

      expect(request.bidderRequest.bids).to.deep.equal([bid]);
    });
  });

  describe('interpretResponse', function () {
    it('returns no bids for an explicit no-bid response', function () {
      const result = spec.interpretResponse({ body: { nobid: true } }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('returns no bids when the response body is empty', function () {
      const result = spec.interpretResponse({}, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('normalizes a bid into a Prebid banner bid response', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'banner',
            ad: '<div>ad</div>',
            dealId: 'deal-1',
            meta: {
              advertiserDomains: ['advertiser.example']
            },
            ttl: 120,
            netRevenue: true,
            nurl: 'https://g.ezoic.net/win',
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0]).to.include({
        requestId: BID_ID,
        cpm: 1.23,
        currency: 'USD',
        width: 300,
        height: 250,
        creativeId: 'creative-1',
        ad: '<div>ad</div>',
        dealId: 'deal-1',
        ttl: 120,
        netRevenue: true,
        mediaType: 'banner',
      });
      expect(result[0].nurl).to.be.undefined;
      expect(result[0].meta.advertiserDomains).to.deep.equal(['advertiser.example']);
    });

    it('omits meta.advertiserDomains when the server omits meta', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'banner',
            ad: '<div>ad</div>',
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0].meta).to.not.have.property('advertiserDomains');
    });

    it('omits meta.advertiserDomains when the server sends meta without it', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'banner',
            ad: '<div>ad</div>',
            meta: {
              mediaType: 'banner'
            },
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0].meta).to.deep.equal({ mediaType: 'banner' });
      expect(result[0].meta).to.not.have.property('advertiserDomains');
    });

    it('omits meta.advertiserDomains when the server sends an empty array', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'banner',
            ad: '<div>ad</div>',
            meta: {
              advertiserDomains: []
            },
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0].meta).to.not.have.property('advertiserDomains');
    });

    it('filters empty advertiserDomains and keeps non-empty strings', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'banner',
            ad: '<div>ad</div>',
            meta: {
              advertiserDomains: ['', 'a.example']
            },
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0].meta.advertiserDomains).to.deep.equal(['a.example']);
    });

    it('normalizes explicit video VAST responses into Prebid video bids', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 3.21,
            currency: 'USD',
            width: 640,
            height: 360,
            creativeId: 'creative-video',
            mediaType: 'video',
            vastUrl: 'https://vastproxy.ezoic.net/vastadapter/signed-video-token',
            ttl: 120,
            netRevenue: true,
          }]
        }
      }, {
        bidderRequest: {
          bids: [getVideoBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0]).to.include({
        requestId: BID_ID,
        cpm: 3.21,
        currency: 'USD',
        width: 640,
        height: 360,
        creativeId: 'creative-video',
        mediaType: 'video',
        vastUrl: 'https://vastproxy.ezoic.net/vastadapter/signed-video-token',
        ttl: 120,
        netRevenue: true,
      });
      expect(result[0].ad).to.equal(undefined);
    });

    it('drops explicit video responses for banner-only requests', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 3.21,
            currency: 'USD',
            width: 640,
            height: 360,
            creativeId: 'creative-video',
            mediaType: 'video',
            vastUrl: 'https://vastproxy.ezoic.net/vastadapter/signed-video-token',
            ad: '<div>video fallback markup</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('drops responses that omit mediaType even when width, height, and ad are present', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            ad: '<div>ad</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('drops responses with an unknown mediaType', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'audio',
            ad: '<div>ad</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('drops responses with a case-mismatched mediaType', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'Banner',
            ad: '<div>ad</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('drops banner responses for video-only requests', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            mediaType: 'banner',
            ad: '<div>ad</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getVideoBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('normalizes outstream VAST URL responses (setup validation is left to core)', function () {
      // No renderer here on purpose: core's checkVideoBidSetup owns
      // outstream setup validation (renderer vs useCacheKey/cache config),
      // so the adapter returns the bid regardless.
      const result = spec.interpretResponse({
        body: {
          bids: [getOutstreamVastResponse({
            width: 640,
            height: 360,
          })]
        }
      }, {
        bidderRequest: {
          bids: [getOutstreamBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0]).to.include({
        requestId: BID_ID,
        cpm: 3.21,
        currency: 'USD',
        width: 640,
        height: 360,
        creativeId: 'creative-video',
        mediaType: 'video',
        vastUrl: 'https://vastproxy.ezoic.net/vastadapter/signed-video-token'
      });
      expect(result[0].ad).to.equal(undefined);
    });

    it('drops bids with non-numeric or negative cpm values', function () {
      const request = {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      };
      const baseBid = {
        requestId: BID_ID,
        currency: 'USD',
        width: 300,
        height: 250,
        creativeId: 'creative-1',
        mediaType: 'banner',
        ad: '<div>ad</div>',
      };

      expect(spec.interpretResponse({
        body: { bids: [{ ...baseBid, cpm: 'not-a-number' }] }
      }, request)).to.deep.equal([]);

      expect(spec.interpretResponse({
        body: { bids: [{ ...baseBid, cpm: -0.01 }] }
      }, request)).to.deep.equal([]);

      expect(spec.interpretResponse({
        body: { bids: [{ ...baseBid, cpm: 0 }] }
      }, request)).to.have.lengthOf(1);
    });

    it('uses video playerSize for multiformat video bids missing width and height', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 2.5,
            currency: 'USD',
            creativeId: 'creative-video',
            mediaType: 'video',
            vastUrl: 'https://vastproxy.ezoic.net/vastadapter/signed-video-token'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getMultiformatBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0].width).to.equal(640);
      expect(result[0].height).to.equal(360);
    });

    it('uses banner size for multiformat banner bids missing width and height', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 1.5,
            currency: 'USD',
            creativeId: 'creative-banner',
            mediaType: 'banner',
            ad: '<div>ad</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getMultiformatBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0].width).to.equal(300);
      expect(result[0].height).to.equal(250);
      expect(result[0].mediaType).to.equal('banner');
    });

    it('normalizes native ORTB responses into Prebid native bids', function () {
      const nativeResponse = {
        ortb: {
          link: {
            url: 'https://advertiser.example/landing',
            clicktrackers: ['https://tracker.example/click']
          },
          assets: [{
            id: 1,
            title: { text: 'Native title' }
          }, {
            id: 2,
            img: { url: 'https://cdn.example/image.jpg', w: 300, h: 250 }
          }],
          eventtrackers: [{ event: 1, method: 1, url: 'https://tracker.example/imp' }]
        }
      };
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 2.34,
            currency: 'USD',
            creativeId: 'creative-native',
            mediaType: 'native',
            native: nativeResponse,
            ttl: 120,
            netRevenue: true,
          }]
        }
      }, {
        bidderRequest: {
          bids: [getNativeBidRequest()]
        }
      });

      expect(result).to.have.lengthOf(1);
      expect(result[0]).to.include({
        requestId: BID_ID,
        cpm: 2.34,
        currency: 'USD',
        creativeId: 'creative-native',
        mediaType: 'native',
        ttl: 120,
        netRevenue: true,
      });
      expect(result[0].native).to.deep.equal(nativeResponse);
      expect(result[0].ad).to.equal(undefined);
      expect(result[0].width).to.equal(undefined);
      expect(result[0].height).to.equal(undefined);
    });

    it('drops native responses for banner-only requests', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            cpm: 2.34,
            currency: 'USD',
            creativeId: 'creative-native',
            mediaType: 'native',
            native: {
              ortb: {
                link: { url: 'https://advertiser.example/landing' },
                assets: [{ id: 1, title: { text: 'Native title' } }]
              }
            }
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('drops bids that cannot be matched to an original request', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: 'unknown',
            cpm: 1.23,
            currency: 'USD',
            width: 300,
            height: 250,
            creativeId: 'creative-1',
            ad: '<div>ad</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });

    it('drops bids missing required fields (cpm, creativeId)', function () {
      const result = spec.interpretResponse({
        body: {
          bids: [{
            requestId: BID_ID,
            width: 300,
            height: 250,
            ad: '<div>ad</div>'
          }]
        }
      }, {
        bidderRequest: {
          bids: [getBidRequest()]
        }
      });

      expect(result).to.deep.equal([]);
    });
  });

  describe('getUserSyncs', function () {
    it('returns no syncs when iframe syncing is disabled', function () {
      expect(spec.getUserSyncs({ iframeEnabled: false }, [])).to.deep.equal([]);
    });

    it('returns no syncs when syncOptions is missing', function () {
      expect(spec.getUserSyncs(undefined, [])).to.deep.equal([]);
    });

    it('returns a single iframe sync at the fixed usersync-frame URL when iframe syncing is enabled', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);

      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');
      expect(syncs[0].url.indexOf(SYNC_URL)).to.equal(0);
    });

    it('propagates GDPR consent onto the sync URL', function () {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [],
        { gdprApplies: true, consentString: 'CONSENT_STRING' }
      );

      const url = new URL(syncs[0].url);
      expect(url.searchParams.get('gdpr')).to.equal('1');
      expect(url.searchParams.get('gdpr_consent')).to.equal('CONSENT_STRING');
    });

    it('sends gdpr=0 and an empty gdpr_consent when the CMP says GDPR does not apply', function () {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [],
        { gdprApplies: false }
      );

      const url = new URL(syncs[0].url);
      expect(url.searchParams.get('gdpr')).to.equal('0');
      expect(url.searchParams.get('gdpr_consent')).to.equal('');
    });

    it('omits the gdpr param when gdprApplies is still unknown, but keeps the consent string', function () {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [],
        { gdprApplies: undefined, consentString: 'CONSENT_STRING' }
      );

      const url = new URL(syncs[0].url);
      expect(url.searchParams.has('gdpr')).to.equal(false);
      expect(url.searchParams.get('gdpr_consent')).to.equal('CONSENT_STRING');
    });

    it('does not treat a truthy non-boolean gdprApplies as a known value', function () {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [],
        { gdprApplies: 1 }
      );

      expect(new URL(syncs[0].url).searchParams.has('gdpr')).to.equal(false);
    });

    it('omits gdpr and sends empty consent when gdprConsent is not provided at all', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);

      const url = new URL(syncs[0].url);
      expect(url.searchParams.has('gdpr')).to.equal(false);
      expect(url.searchParams.get('gdpr_consent')).to.equal('');
    });

    it('propagates GPP consent onto the sync URL', function () {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [],
        undefined,
        undefined,
        { gppString: 'GPP_STRING', applicableSections: [7, 8] }
      );

      const url = new URL(syncs[0].url);
      expect(url.searchParams.get('gpp')).to.equal('GPP_STRING');
      expect(url.searchParams.get('gpp_sid')).to.equal('7,8');
    });

    it('sends empty gpp/gpp_sid when gppConsent is not provided', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);

      const url = new URL(syncs[0].url);
      expect(url.searchParams.get('gpp')).to.equal('');
      expect(url.searchParams.get('gpp_sid')).to.equal('');
    });

    it('propagates USP (CCPA) consent onto the sync URL', function () {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [],
        undefined,
        '1YNN'
      );

      const url = new URL(syncs[0].url);
      expect(url.searchParams.get('us_privacy')).to.equal('1YNN');
    });

    it('sends an empty us_privacy when uspConsent is not provided', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);

      const url = new URL(syncs[0].url);
      expect(url.searchParams.get('us_privacy')).to.equal('');
    });

    it('does not include a redirect ("r") param', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true }, []);

      const url = new URL(syncs[0].url);
      expect(url.searchParams.has('r')).to.equal(false);
    });

    it('ignores any bidder list in the response: the sync URL only carries consent signals', function () {
      const syncs = spec.getUserSyncs(
        { iframeEnabled: true },
        [{ body: { usersync: { bidders: ['rubicon', 'medianet'] } } }],
        { gdprApplies: true, consentString: 'CONSENT_STRING' }
      );

      expect(syncs).to.have.lengthOf(1);
      const url = new URL(syncs[0].url);
      expect(url.searchParams.has('bidders')).to.equal(false);
      expect(Array.from(url.searchParams.keys()).sort()).to.deep.equal(['gdpr', 'gdpr_consent', 'gpp', 'gpp_sid', 'us_privacy']);
    });
  });
});
