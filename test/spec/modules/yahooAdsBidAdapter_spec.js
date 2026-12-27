import { expect } from 'chai';
import { config } from 'src/config.js';
import { BANNER, VIDEO } from 'src/mediaTypes.js';
import { spec } from 'modules/yahooAdsBidAdapter.js';
import { createEidsArray } from '../../../modules/userId/eids.js';
import { deepAccess } from '../../../src/utils.js';

const DEFAULT_BID_ID = '84ab500420319d';
const DEFAULT_BID_DCN = '2093845709823475';
const DEFAULT_BID_POS = 'header';
const DEFAULT_PUBID = 'PubId';
const DEFAULT_AD_UNIT_CODE = '/19968336/header-bid-tag-1';
const DEFAULT_AD_UNIT_TYPE = 'banner';
const DEFAULT_PARAMS_BID_OVERRIDE = {};
const DEFAULT_VIDEO_CONTEXT = 'instream';
const ADAPTER_VERSION = '2.2.0';
const DEFAULT_BIDDER_CODE = 'yahooAds';
const VALID_BIDDER_CODES = [DEFAULT_BIDDER_CODE, 'yahoossp', 'yahooAdvertising'];
const PREBID_VERSION = '$prebid.version$';
const INTEGRATION_METHOD = 'prebid.js';

// Utility functions
const generateBidRequest = ({ bidderCode, bidId, pos, adUnitCode, adUnitType, bidOverrideObject, videoContext, pubIdMode, ortb2 }) => {
  const bidRequest = {
    adUnitCode,
    auctionId: 'b06c5141-fe8f-4cdf-9d7d-54415490a917',
    bidId,
    bidderRequestsCount: 1,
    bidder: bidderCode,
    bidderRequestId: '7101db09af0db2',
    bidderWinsCount: 0,
    mediaTypes: {},
    params: {
      bidOverride: bidOverrideObject
    },
    src: 'client',
    transactionId: '5b17b67d-7704-4732-8cc9-5b1723e9bcf9',
    ortb2
  };

  const bannerObj = {
    sizes: [[300, 250], [300, 600]]
  };

  const videoObject = {
    context: videoContext,
    playerSize: [[300, 250]],
    mimes: ['video/mp4', 'application/javascript'],
    api: [2]
  };

  if (videoContext === 'outstream') {
    bidRequest.renderer = undefined;
  };

  if (adUnitType === 'banner' || adUnitType === 'dap-o2' || adUnitType === 'dap-up') {
    bidRequest.mediaTypes.banner = bannerObj;
    bidRequest.sizes = [[300, 250], [300, 600]];
  } else if (adUnitType === 'video') {
    bidRequest.mediaTypes.video = videoObject;
  } else if (adUnitType === 'multi-format') {
    bidRequest.mediaTypes.banner = bannerObj;
    bidRequest.sizes = [[300, 250], [300, 600]];
    bidRequest.mediaTypes.video = videoObject;
  } else if (adUnitType === 'native') {
    bidRequest.mediaTypes.native = { a: 123, b: 456 };
  }

  if (pubIdMode === true) {
    bidRequest.params.pubId = DEFAULT_PUBID;
  } else {
    bidRequest.params.dcn = DEFAULT_BID_DCN;
    bidRequest.params.pos = pos || DEFAULT_BID_POS;
  };

  return bidRequest;
};

const generateBidderRequest = (bidRequestArray, adUnitCode, ortb2 = {}) => {
  const bidderRequest = {
    adUnitCode: adUnitCode || 'default-adUnitCode',
    auctionId: 'd4c83a3b-18e4-4208-b98b-63848449c7aa',
    auctionStart: new Date().getTime(),
    bidderCode: bidRequestArray[0].bidder,
    bidderRequestId: '112f1c7c5d399a',
    bids: bidRequestArray,
    refererInfo: {
      page: 'https://publisher-test.com',
      reachedTop: true,
      isAmp: false,
      numIframes: 0,
      stack: ['https://publisher-test.com'],
    },
    uspConsent: '1-Y-',
    gdprConsent: {
      consentString: 'BOtmiBKOtmiBKABABAENAFAAAAACeAAA',
      vendorData: {},
      gdprApplies: true
    },
    gppConsent: {
      gppString: 'DBACNYA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA~1YNN',
      applicableSections: [1, 2, 3]
    },
    start: new Date().getTime(),
    timeout: 1000,
    ortb2
  };

  return bidderRequest;
};

const generateBuildRequestMock = ({ bidderCode, bidId, pos, adUnitCode, adUnitType, bidOverrideObject, videoContext, pubIdMode, ortb2 }) => {
  const bidRequestConfig = {
    bidderCode: bidderCode || DEFAULT_BIDDER_CODE,
    bidId: bidId || DEFAULT_BID_ID,
    pos: pos || DEFAULT_BID_POS,
    adUnitCode: adUnitCode || DEFAULT_AD_UNIT_CODE,
    adUnitType: adUnitType || DEFAULT_AD_UNIT_TYPE,
    bidOverrideObject: bidOverrideObject || DEFAULT_PARAMS_BID_OVERRIDE,
    videoContext: videoContext || DEFAULT_VIDEO_CONTEXT,
    pubIdMode: pubIdMode || false,
    ortb2: ortb2 || {}
  };
  const bidRequest = generateBidRequest(bidRequestConfig);
  const validBidRequests = [bidRequest];
  const bidderRequest = generateBidderRequest(validBidRequests, adUnitCode, ortb2);

  return { bidRequest, validBidRequests, bidderRequest };
};

const generateAdmPayload = (admPayloadType) => {
  let ADM_PAYLOAD;
  switch (admPayloadType) {
    case 'banner':
      ADM_PAYLOAD = '<script>logInfo(\'ad\'); AdPlacement </script>'; // banner
      break;
    case 'video':
      ADM_PAYLOAD = '<VAST></VAST>'; // VAST xml
      break;
    case 'multi-format':
      const admPayloads = [
        '<script>logInfo(\'ad\'); AdPlacement </script>', // banner
        '<VAST></VAST>' // VAST xml
      ];
      const random = Math.floor(Math.random() * admPayloads.length);
      ADM_PAYLOAD = admPayloads[random];
      break;
    case 'dap-o2':
      ADM_PAYLOAD = '<script>o2playerSettings</script>'; // O2 player
      break;
    case 'dap-up':
      ADM_PAYLOAD = '<script>YAHOO.VideoPlatform.VideoPlayer</script>'; // Unified Player
      break;
  };
  return ADM_PAYLOAD;
};

const generateResponseMock = (admPayloadType, vastVersion, videoContext) => {
  const bidResponse = {
    id: 'fc0c35df-21fb-4f93-9ebd-88759dbe31f9',
    impid: '274395c06a24e5',
    adm: generateAdmPayload(admPayloadType),
    price: 1,
    w: 300,
    h: 250,
    crid: 'ssp-placement-name',
    adomain: ['advertiser-domain.com']
  };

  if (vastVersion === 'vast') {
    bidResponse.nurl = 'https://yahoo.com?event=adAttempt';
  };

  const serverResponse = {
    body: {
      id: 'fc0c35df-21fb-4f93-9ebd-88759dbe31f9',
      seatbid: [{ bid: [bidResponse], seat: 13107 }]
    }
  };
  const { validBidRequests, bidderRequest } = generateBuildRequestMock({ adUnitType: admPayloadType, videoContext });
  const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
  return { serverResponse, data, bidderRequest };
};

// Unit tests
describe('Yahoo Advertising Bid Adapter:', () => {
  beforeEach(() => {
    config.resetConfig();
  });

  it('should have alwaysHasCapacity set to true', function () {
    expect(spec.alwaysHasCapacity).to.be.true;
  });

  describe('Validate basic properties', () => {
    it('should define the correct bidder code', () => {
      expect(spec.code).to.equal('yahooAds');
    });

    it('should define the correct bidder aliases', () => {
      expect(spec.aliases).to.deep.equal([{ 'code': 'yahoossp', 'gvlid': 25 }, { 'code': 'yahooAdvertising', 'gvlid': 25 }]);
    });

    it('should define the correct vendor ID', () => {
      expect(spec.gvlid).to.equal(25);
    });
  });

  describe('getUserSyncs()', () => {
    const IMAGE_PIXEL_URL = 'http://image-pixel.com/foo/bar?1234&baz=true&gdpr=foo&gdpr_consent=bar';
    const IFRAME_ONE_URL = 'http://image-iframe.com/foo/bar?1234&baz=true&us_privacy=hello&gpp=goodbye';
    const IFRAME_TWO_URL = 'http://image-iframe-two.com/foo/bar?1234&baz=true';
    const SERVER_RESPONSES = [{
      body: {
        ext: {
          pixels: `<script>document.write('<iframe src="${IFRAME_ONE_URL}"></iframe>` +
                  `<img src="${IMAGE_PIXEL_URL}"></iframe>` +
                  `<iframe src="${IFRAME_TWO_URL}"></iframe>');</script>`
        }
      }
    }];
    const bidderRequest = generateBuildRequestMock({}).bidderRequest;

    it('should parse mixed-case sync tags and src attributes with whitespace', () => {
      const serverResponses = [{
        body: {
          ext: {
            pixels: `<IMG width="1" SRC = '${IMAGE_PIXEL_URL}'><IFRAME\nSrC\t=\t"${IFRAME_ONE_URL}"></IFRAME>`
          }
        }
      }];
      const syncs = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, serverResponses);

      expect(syncs.map(sync => sync.type)).to.deep.equal(['image', 'iframe']);
      expect(syncs.map(sync => new URL(sync.url).origin)).to.deep.equal([
        new URL(IMAGE_PIXEL_URL).origin,
        new URL(IFRAME_ONE_URL).origin
      ]);
    });

    it('for only iframe enabled syncs', () => {
      const syncOptions = {
        iframeEnabled: true,
        pixelEnabled: false
      };
      const pixelObjects = spec.getUserSyncs(
        syncOptions,
        SERVER_RESPONSES,
        bidderRequest.gdprConsent,
        bidderRequest.uspConsent,
        bidderRequest.gppConsent
      );
      expect(pixelObjects.length).to.equal(2);

      pixelObjects.forEach(pixelObject => {
        expect(pixelObject).to.have.all.keys('type', 'url');
        expect(pixelObject.type).to.equal('iframe');
      });
    });

    it('for only pixel enabled syncs', () => {
      const syncOptions = {
        iframeEnabled: false,
        pixelEnabled: true
      };
      const pixelObjects = spec.getUserSyncs(
        syncOptions,
        SERVER_RESPONSES,
        bidderRequest.gdprConsent,
        bidderRequest.uspConsent,
        bidderRequest.gppConsent
      );
      expect(pixelObjects.length).to.equal(1);
      expect(pixelObjects[0]).to.have.all.keys('type', 'url');
      expect(pixelObjects[0].type).to.equal('image');
    });

    it('for both pixel and iframe enabled syncs', () => {
      const syncOptions = {
        iframeEnabled: true,
        pixelEnabled: true
      };
      const pixelObjects = spec.getUserSyncs(
        syncOptions,
        SERVER_RESPONSES,
        bidderRequest.gdprConsent,
        bidderRequest.uspConsent,
        bidderRequest.gppConsent
      );
      expect(pixelObjects.length).to.equal(3);
      let iframeCount = 0;
      let imageCount = 0;
      pixelObjects.forEach(pixelObject => {
        if (pixelObject.type === 'iframe') {
          iframeCount++;
        } else if (pixelObject.type === 'image') {
          imageCount++;
        }
      });
      expect(iframeCount).to.equal(2);
      expect(imageCount).to.equal(1);
    });

    describe('user consent parameters are updated', () => {
      const syncOptions = {
        iframeEnabled: true,
        pixelEnabled: true
      };
      describe('when all consent data is set', () => {
        it('updates consent params in all user sync URLs', () => {
          const pixelObjects = spec.getUserSyncs(
            syncOptions,
            SERVER_RESPONSES,
            bidderRequest.gdprConsent,
            bidderRequest.uspConsent,
            bidderRequest.gppConsent
          );
          expect(pixelObjects.length).to.equal(3);

          pixelObjects.forEach(pixelObject => {
            const url = pixelObject.url;
            const urlParams = new URL(url).searchParams;
            const expectedParams = {
              'baz': 'true',
              'gdpr_consent': bidderRequest.gdprConsent.consentString,
              'gdpr': bidderRequest.gdprConsent.gdprApplies ? '1' : '0',
              'us_privacy': bidderRequest.uspConsent,
              'gpp': bidderRequest.gppConsent.gppString,
              'gpp_sid': Array.isArray(bidderRequest.gppConsent.applicableSections) ? bidderRequest.gppConsent.applicableSections.join(',') : ''
            };

            for (const [key, value] of Object.entries(expectedParams)) {
              expect(urlParams.get(key), `Updates the ${key} consent param in user sync URL ${url}`).to.equal(value);
            }
          });
        });
      });

      describe('when no consent data is set', () => {
        it('updates consent params in all user sync URLs', () => {
          const pixelObjects = spec.getUserSyncs(
            syncOptions,
            SERVER_RESPONSES,
            undefined,
            undefined,
            undefined
          );
          expect(pixelObjects.length).to.equal(3);

          pixelObjects.forEach(pixelObject => {
            const url = pixelObject.url;
            const urlParams = new URL(url).searchParams;
            const expectedParams = {
              'baz': 'true',
              'gdpr_consent': '',
              'gdpr': '0',
              'us_privacy': '',
              'gpp': '',
              'gpp_sid': ''
            };

            for (const [key, value] of Object.entries(expectedParams)) {
              expect(urlParams.get(key), `Updates the ${key} consent param in user sync URL ${url}`).to.equal(value);
            }
          });
        });
      });
    });
  });

  // Validate Bid Requests
  describe('isBidRequestValid()', () => {
    const INVALID_INPUT = [
      {},
      { params: {} },
      { params: { dcn: '2c9d2b50015a5aa95b70a9b0b5b10012' } },
      { params: { dcn: 1234, pos: 'header' } },
      { params: { dcn: '2c9d2b50015a5aa95b70a9b0b5b10012', pos: 1234 } },
      { params: { dcn: '2c9d2b50015a5aa95b70a9b0b5b10012', pos: '' } },
      { params: { dcn: '', pos: 'header' } },
    ];

    INVALID_INPUT.forEach(input => {
      it(`should determine that the bid is INVALID for the input ${JSON.stringify(input)}`, () => {
        expect(spec.isBidRequestValid(input)).to.be.false;
      });
    });

    it('should determine that the bid is VALID if dcn and pos are present on the params object', () => {
      const validBid = {
        params: {
          dcn: '2c9d2b50015a5aa95b70a9b0b5b10012',
          pos: 'header'
        }
      };
      expect(spec.isBidRequestValid(validBid)).to.be.true;
    });

    it('should mark bid as VALID if bid.params.testing.e2etest = "true" (dcn & pos not required)', () => {
      const validBid = {
        params: {
          dcn: 8888,
          pos: 9999,
          testing: {
            e2etest: true
          }
        }
      };
      expect(spec.isBidRequestValid(validBid)).to.be.true;
    });

    it('should mark bid as VALID if pubId exists instead of dcn & pos', () => {
      const validBid = {
        params: {
          pubId: DEFAULT_PUBID
        }
      };
      expect(spec.isBidRequestValid(validBid)).to.be.true;
    });
  });

  describe('Price Floor module support:', () => {
    it('should read the floor currency from the individual bid', () => {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidRequest.getFloor = sinon.stub().returns({ floor: 5.55, currency: 'EUR' });

      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      sinon.assert.calledWith(bidRequest.getFloor, { currency: 'USD', mediaType: BANNER, size: '*' });
      expect(data.cur).to.deep.equal(['EUR']);
      expect(data.imp[0].bidfloor).to.equal(5.55);
    });

    [null, undefined, false, {}].forEach(floorData => {
      [undefined, 'EUR'].forEach(currency => {
        it(`should build a request when getFloor returns ${JSON.stringify(floorData)} with currency override ${currency}`, () => {
          const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
          bidRequest.getFloor = () => floorData;
          bidRequest.params.bidOverride = { cur: currency, imp: { bidfloor: 1.25 } };

          const requests = spec.buildRequests(validBidRequests, bidderRequest);

          expect(requests).to.have.lengthOf(1);
          expect(requests[0].data.cur).to.deep.equal([currency || 'USD']);
          expect(requests[0].data.imp[0].bidfloor).to.equal(1.25);
        });
      });
    });

    it('should get bidfloor from getFloor method', () => {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidRequest.params.bidOverride = { cur: 'EUR' };
      bidRequest.getFloor = (floorObj) => {
        return {
          floor: bidRequest.floors.values[floorObj.mediaType + '|640x480'],
          currency: floorObj.currency,
          mediaType: floorObj.mediaType
        };
      };
      bidRequest.floors = {
        currency: 'EUR',
        values: {
          'banner|640x480': 5.55
        }
      };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.cur).to.deep.equal(['EUR']);
      expect(data.imp[0].bidfloor).is.a('number');
      expect(data.imp[0].bidfloor).to.equal(5.55);
    });
  });

  describe('Schain module support:', () => {
    it('should not include schain data when schain array is empty', function () {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const globalSchain = {
        ver: '1.0',
        complete: 1,
        nodes: []
      };
      bidRequest.ortb2 = bidRequest.ortb2 || {};
      bidRequest.ortb2.source = bidRequest.ortb2.source || {};
      bidRequest.ortb2.source.ext = bidRequest.ortb2.source.ext || {};
      bidRequest.ortb2.source.ext.schain = globalSchain;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      const schain = data.source.schain;
      expect(schain).to.be.undefined;
    });

    it('should send Global or Bidder specific schain from bid.ortb2.source.ext (2.5 path)', function () {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const globalSchain = {
        ver: '1.0',
        complete: 1,
        nodes: [{
          asi: 'some-platform.com',
          sid: '111111',
          hp: 1
        }]
      };
      bidRequest.ortb2 = bidRequest.ortb2 || {};
      bidRequest.ortb2.source = bidRequest.ortb2.source || {};
      bidRequest.ortb2.source.ext = bidRequest.ortb2.source.ext || {};
      bidRequest.ortb2.source.ext.schain = globalSchain;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      const schain = data.source.schain;
      expect(schain.nodes.length).to.equal(1);
      expect(schain.nodes[0].asi).to.equal('some-platform.com');
      // rid is stamped from the outbound request id (a UUID), original object is not mutated
      expect(schain.nodes[0].rid).to.be.a('string').and.not.equal('');
      expect(globalSchain.nodes[0].rid).to.be.undefined; // original not mutated
    });

    it('should read schain from bidderRequest.ortb2.source.schain (global FPD / Prebid setConfig path)', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const globalSchain = {
        ver: '1.0',
        complete: 1,
        nodes: [{ asi: 'exchange.com', sid: 'pub-1', hp: 1 }]
      };
      // Simulates pbjs.setConfig({ ortb2: { source: { schain: ... } } })
      bidderRequest.ortb2 = bidderRequest.ortb2 || {};
      bidderRequest.ortb2.source = { schain: globalSchain };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.source.schain).to.exist;
      expect(data.source.schain.nodes[0].asi).to.equal('exchange.com');
      expect(data.source.ext.schain).to.be.undefined;
    });

    it('should prefer bidderRequest.ortb2.source.schain over bid.ortb2.source.schain', function () {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const canonicalSchain = {
        ver: '1.0',
        complete: 1,
        nodes: [{ asi: 'canonical.com', sid: 'canonical-1', hp: 1 }]
      };
      const perBidSchain = {
        ver: '1.0',
        complete: 1,
        nodes: [{ asi: 'per-bid.com', sid: 'per-bid-1', hp: 1 }]
      };
      bidderRequest.ortb2 = bidderRequest.ortb2 || {};
      bidderRequest.ortb2.source = { schain: canonicalSchain };
      bidRequest.ortb2 = bidRequest.ortb2 || {};
      bidRequest.ortb2.source = { schain: perBidSchain };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.source.schain.nodes[0].asi).to.equal('canonical.com');
    });
  });

  describe('First party data module - "Site" support (ortb2):', () => {
    // Should not allow invalid "site" data types
    const INVALID_ORTB2_TYPES = [null, [], 123, 'unsupportedKeyName', true, false, undefined];
    INVALID_ORTB2_TYPES.forEach(param => {
      it(`should not allow invalid site types to be added to bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = { site: param };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site).to.deep.equal({
          page: bidderRequest.refererInfo.page,
          id: validBidRequests[0].params.dcn
        });
      });
    });

    // Should add valid "site" params
    const VALID_SITE_STRINGS = ['name', 'domain', 'page', 'ref', 'keywords', 'search'];
    const VALID_SITE_ARRAYS = ['cat', 'sectioncat', 'pagecat'];

    VALID_SITE_STRINGS.forEach(param => {
      it(`should allow supported site keys to be added bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            [param]: 'something'
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site[param]).to.exist;
        expect(data.site[param]).to.be.a('string');
        expect(data.site[param]).to.be.equal(ortb2.site[param]);
      });
    });

    VALID_SITE_ARRAYS.forEach(param => {
      it(`should determine that the ortb2.site Array key is valid and append to the bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            [param]: ['something']
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site[param]).to.exist;
        expect(data.site[param]).to.be.an('array');
        expect(data.site[param]).to.be.equal(ortb2.site[param]);
      });
    });

    // Should not allow invalid "site.content" data types
    INVALID_ORTB2_TYPES.forEach(param => {
      it(`should determine that the ortb2.site.content key is invalid and should not be added to bid-request:  ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            content: param
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site.content).to.be.undefined;
      });
    });

    // Should not allow invalid "site.content" keys
    it(`should not allow invalid ortb2.site.content object keys to be added to bid-request: {custom object}`, () => {
      const ortb2 = {
        site: {
          content: {
            fake: 'news',
            unreal: 'param',
            counterfit: 'data'
          }
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.content).to.be.a('object');
    });

    // Should append valid "site.content" keys
    const VALID_CONTENT_STRINGS = ['id', 'title', 'series', 'season', 'genre', 'contentrating', 'language'];
    VALID_CONTENT_STRINGS.forEach(param => {
      it(`should determine that the ortb2.site String key is valid and append to the bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            content: {
              [param]: 'something'
            }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site.content[param]).to.exist;
        expect(data.site.content[param]).to.be.a('string');
        expect(data.site.content[param]).to.be.equal(ortb2.site.content[param]);
      });
    });

    const VALID_CONTENT_NUMBERS = ['episode', 'prodq', 'context', 'livestream', 'len'];
    VALID_CONTENT_NUMBERS.forEach(param => {
      it(`should determine that the ortb2.site.content Number key is valid and append to the bid-request:  ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            content: {
              [param]: 1234
            }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site.content[param]).to.be.a('number');
        expect(data.site.content[param]).to.be.equal(ortb2.site.content[param]);
      });
    });

    const VALID_PUBLISHER_OBJECTS = ['ext'];
    VALID_PUBLISHER_OBJECTS.forEach(param => {
      it(`should determine that the ortb2.site.publisher Object key is valid and append to the bid-request:  ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            publisher: {
              [param]: { a: '123', b: '456' }
            }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site.publisher[param]).to.be.a('object');
        expect(data.site.publisher[param]).to.be.equal(ortb2.site.publisher[param]);
      });
    });

    const VALID_CONTENT_ARRAYS = ['cat'];
    VALID_CONTENT_ARRAYS.forEach(param => {
      it(`should determine that the ortb2.site Array key is valid and append to the bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            content: {
              [param]: ['something', 'something-else']
            }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site.content[param]).to.be.an('array');
        expect(data.site.content[param]).to.be.equal(ortb2.site.content[param]);
      });
    });

    const VALID_CONTENT_OBJECTS = ['ext'];
    VALID_CONTENT_OBJECTS.forEach(param => {
      it(`should determine that the ortb2.site.content Object key is valid and append to the bid-request:  ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          site: {
            content: {
              [param]: { a: '123', b: '456' }
            }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.site.content[param]).to.be.a('object');
        expect(data.site.content[param]).to.be.equal(ortb2.site.content[param]);
      });
    });
  });

  describe('First party data module - "User" support (ortb2):', () => {
    // Global ortb2.user validations
    // Should not allow invalid "user" data types
    const INVALID_ORTB2_TYPES = [null, [], 'unsupportedKeyName', true, false, undefined];
    INVALID_ORTB2_TYPES.forEach(param => {
      it(`should not allow invalid site types to be added to bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = { user: param };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.user[param]).to.be.undefined;
      });
    });

    // Should add valid "user" params
    const VALID_USER_STRINGS = ['id', 'buyeruid', 'gender', 'keywords', 'customdata'];
    VALID_USER_STRINGS.forEach(param => {
      it(`should allow supported user string keys to be added bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          user: {
            [param]: 'something'
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.user[param]).to.exist;
        expect(data.user[param]).to.be.a('string');
        expect(data.user[param]).to.be.equal(ortb2.user[param]);
      });
    });

    const VALID_USER_NUMBERS = ['yob'];
    VALID_USER_NUMBERS.forEach(param => {
      it(`should allow supported user number keys to be added bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          user: {
            [param]: 1982
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.user[param]).to.exist;
        expect(data.user[param]).to.be.a('number');
        expect(data.user[param]).to.be.equal(ortb2.user[param]);
      });
    });

    const VALID_USER_ARRAYS = ['data'];
    VALID_USER_ARRAYS.forEach(param => {
      it(`should allow supported user Array keys to be added to the bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          user: {
            [param]: ['something']
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.user[param]).to.exist;
        expect(data.user[param]).to.be.an('array');
        expect(data.user[param]).to.be.equal(ortb2.user[param]);
      });
    });

    const VALID_USER_OBJECTS = ['ext'];
    VALID_USER_OBJECTS.forEach(param => {
      it(`should allow supported user extObject keys to be added to the bid-request:  ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          user: {
            [param]: { a: '123', b: '456' }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        const user = data.user;
        expect(user[param]).to.be.a('object');
        // Properties from ortb2.user.ext should be merged into user.ext, not nested
        expect(user[param]).to.be.deep.include({ a: '123', b: '456' });
      });
    });

    // Should allow valid user.data && site.content.data
    const VALID_USER_DATA_STRINGS = ['id', 'name'];
    VALID_USER_DATA_STRINGS.forEach(param => {
      it(`should allow supported user.data & site.content.data strings to be added to the bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          user: {
            data: [{ [param]: 'string' }]
          },
          site: {
            content: {
              data: [{ [param]: 'string' }]
            }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        const user = data.user;
        const site = data.site;
        expect(user.data[0][param]).to.exist;
        expect(user.data[0][param]).to.be.a('string');
        expect(user.data[0][param]).to.be.equal(ortb2.user.data[0][param]);
        expect(site.content.data[0][param]).to.exist;
        expect(site.content.data[0][param]).to.be.a('string');
        expect(site.content.data[0][param]).to.be.equal(ortb2.site.content.data[0][param]);
      });
    });

    const VALID_USER_DATA_ARRAYS = ['segment'];
    VALID_USER_DATA_ARRAYS.forEach(param => {
      it(`should allow supported user data arrays to be added to the bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          user: {
            data: [{ [param]: [{ id: 1 }] }]
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        const user = data.user;
        expect(user.data[0][param]).to.exist;
        expect(user.data[0][param]).to.be.a('array');
        expect(user.data[0][param]).to.be.equal(ortb2.user.data[0][param]);
      });
    });

    const VALID_USER_DATA_OBJECTS = ['ext'];
    VALID_USER_DATA_OBJECTS.forEach(param => {
      it(`should allow supported user data objects to be added to the bid-request: ${JSON.stringify(param)}`, () => {
        const ortb2 = {
          user: {
            data: [{ [param]: { id: 'ext' } }]
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        const user = data.user;
        expect(user.data[0][param]).to.exist;
        expect(user.data[0][param]).to.be.a('object');
        expect(user.data[0][param]).to.be.equal(ortb2.user.data[0][param]);
      });
    });

    // adUnit.ortb2Imp.data (OpenRTB 2.6 moved from ext to top-level)
    it(`should allow adUnit.ortb2Imp.data object (2.6 top-level) to be added to the bid-request`, () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].ortb2Imp = {
        data: {
          pbadslot: 'homepage-top-rect',
          adUnitSpecificAttribute: '123'
        }
      };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].data).to.deep.equal(validBidRequests[0].ortb2Imp.data);
    });

    it(`should allow adUnit.ortb2Imp.ext.data object (2.5 backward compat) to be added to the bid-request`, () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].ortb2Imp = {
        ext: {
          data: {
            pbadslot: 'homepage-top-rect',
            adUnitSpecificAttribute: '123'
          }
        }
      };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].data).to.deep.equal(validBidRequests[0].ortb2Imp.ext.data);
    });
    // adUnit.ortb2Imp.instl
    it(`should allow adUnit.ortb2Imp.instl numeric boolean "1" to be added to the bid-request`, () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].ortb2Imp = {
        instl: 1
      };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].instl).to.deep.equal(validBidRequests[0].ortb2Imp.instl);
    });

    it(`should prevent adUnit.ortb2Imp.instl boolean "true" to be added to the bid-request`, () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].ortb2Imp = {
        instl: true
      };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].instl).to.not.exist;
    });

    it(`should prevent adUnit.ortb2Imp.instl boolean "false" to be added to the bid-request`, () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].ortb2Imp = {
        instl: false
      };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].instl).to.not.exist;
    });
  });

  describe('e2etest mode support:', () => {
    it(`should override DCN & POS when params.testing.e2etest = "true".`, () => {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const params = {
        dcn: '1234',
        pos: '5678',
        testing: {
          e2etest: true
        }
      };
      bidRequest.params = params;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.id).to.be.equal('8a969516017a7a396ec539d97f540011');
      expect(data.imp[0].tagid).to.be.equal('8a969978017a7aaabab4ab0bc01a0009');
      expect(data.imp[0].ext.e2eTestMode).to.be.true;
    });
  });

  describe('GDPR & Consent & GPP:', () => {
    it('should return request objects that do not send cookies if purpose 1 consent is not provided', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidderRequest.gdprConsent = {
        consentString: 'BOtmiBKOtmiBKABABAENAFAAAAACeAAA',
        apiVersion: 2,
        vendorData: {
          purpose: {
            consents: {
              '1': false
            }
          }
        },
        gdprApplies: true
      };
      const options = spec.buildRequests(validBidRequests, bidderRequest)[0].options;
      expect(options.withCredentials).to.be.false;
    });

    it('set the GPP consent data from the data within the bid request', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const clonedBidderRequest = { ...bidderRequest };
      const data = spec.buildRequests(validBidRequests, clonedBidderRequest)[0].data;
      expect(data.regs.gpp).to.equal(bidderRequest.gppConsent.gppString);
      expect(data.regs.gpp_sid).to.eql(bidderRequest.gppConsent.applicableSections);
    });

    it('should omit regs.gpp and regs.gpp_sid when no GPP consent is present', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      delete bidderRequest.gppConsent;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.regs).to.not.have.property('gpp');
      expect(data.regs).to.not.have.property('gpp_sid');
    });

    it('should default regs.gpp_sid to [] when GPP applies but applicableSections is undefined', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidderRequest.gppConsent = { gppString: 'somegppstring' };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.regs.gpp).to.equal('somegppstring');
      expect(data.regs.gpp_sid).to.eql([]);
    });

    it('overrides the GPP consent data using data from the ortb2 config object', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const ortb2 = {
        regs: {
          gpp: 'somegppstring',
          gpp_sid: [6, 7]
        }
      };
      const clonedBidderRequest = { ...bidderRequest, ortb2 };
      const data = spec.buildRequests(validBidRequests, clonedBidderRequest)[0].data;
      expect(data.regs.gpp).to.equal(ortb2.regs.gpp);
      expect(data.regs.gpp_sid).to.eql(ortb2.regs.gpp_sid);
    });

    it('should set regs.coppa to 1 when ortb2.regs.coppa is 1', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const clonedBidderRequest = { ...bidderRequest, ortb2: { regs: { coppa: 1 } } };
      const data = spec.buildRequests(validBidRequests, clonedBidderRequest)[0].data;
      expect(data.regs.coppa).to.equal(1);
    });

    it('should set regs.coppa to 0 when ortb2.regs.coppa is 0', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const clonedBidderRequest = { ...bidderRequest, ortb2: { regs: { coppa: 0 } } };
      const data = spec.buildRequests(validBidRequests, clonedBidderRequest)[0].data;
      expect(data.regs.coppa).to.equal(0);
    });

    it('should not set regs.coppa when ortb2.regs.coppa is not provided', function () {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.regs.coppa).to.be.undefined;
    });
  });

  describe('Endpoint & Impression Request Mode:', () => {
    afterEach(() => {
      config.setConfig({
        yahooAds: {
          singleRequestMode: undefined
        }
      });
    });

    VALID_BIDDER_CODES.forEach(bidderCode => {
      it(`should use the pubId endpoint in single-request mode for ${bidderCode}`, () => {
        config.setConfig({ [bidderCode]: { singleRequestMode: true } });
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ bidderCode, pubIdMode: true });

        const requests = spec.buildRequests(validBidRequests, bidderRequest);

        expect(requests).to.have.lengthOf(1);
        expect(requests[0].url).to.equal('https://c2shb.pubgw.yahoo.com/admax/bid/partners/PBJS');
        expect(requests[0].bidderRequest).to.equal(bidderRequest);
      });

      it(`should route request to config override endpoint for ${bidderCode} override config`, () => {
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ bidderCode });
        const testOverrideEndpoint = 'http://foo.bar.baz.com/bidderRequest';
        const cfg = {};
        cfg[bidderCode] = {
          endpoint: testOverrideEndpoint
        };
        config.setConfig(cfg);
        const response = spec.buildRequests(validBidRequests, bidderRequest)[0];
        expect(response).to.deep.include(
          {
            method: 'POST',
            url: testOverrideEndpoint
          });
      });
    });

    it('should route request to /bidRequest endpoint when dcn & pos present', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const response = spec.buildRequests(validBidRequests, bidderRequest);
      expect(response[0]).to.deep.include({
        method: 'POST',
        url: 'https://c2shb.pubgw.yahoo.com/bidRequest'
      });
    });

    it('should route request to /partners endpoint when pubId is present', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ pubIdMode: true });
      const response = spec.buildRequests(validBidRequests, bidderRequest);
      expect(response[0]).to.deep.include({
        method: 'POST',
        url: 'https://c2shb.pubgw.yahoo.com/admax/bid/partners/PBJS'
      });
    });

    it('should return a single request object for single request mode', () => {
      let { bidRequest, bidderRequest } = generateBuildRequestMock({});
      const BID_ID_2 = '84ab50xxxxx';
      const BID_POS_2 = 'footer';
      const AD_UNIT_CODE_2 = 'test-ad-unit-code-123';
      const { bidRequest: bidRequest2 } = generateBuildRequestMock({ bidId: BID_ID_2, pos: BID_POS_2, adUnitCode: AD_UNIT_CODE_2 });
      const validBidRequests = [bidRequest, bidRequest2];
      bidderRequest.bids = validBidRequests;

      config.setConfig({
        yahooAds: {
          singleRequestMode: true
        }
      });

      const responsePayload = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(responsePayload.imp).to.be.an('array').with.lengthOf(2);

      expect(responsePayload.imp[0]).to.deep.include({
        id: DEFAULT_BID_ID,
        ext: {
          dfp_ad_unit_code: DEFAULT_AD_UNIT_CODE
        }
      });

      expect(responsePayload.imp[1]).to.deep.include({
        id: BID_ID_2,
        ext: {
          dfp_ad_unit_code: AD_UNIT_CODE_2
        }
      });
    });

    it('should select the endpoint from the first bid remaining after filtering', () => {
      config.setConfig({ yahooAds: { singleRequestMode: true } });
      const { bidRequest: videoBid } = generateBuildRequestMock({ adUnitType: 'video' });
      const { bidRequest: bannerBid } = generateBuildRequestMock({ bidId: 'banner-bid', pubIdMode: true });
      const bids = [videoBid, bannerBid];
      const bidderRequest = generateBidderRequest(bids);

      const requests = spec.buildRequests(bids, bidderRequest);

      expect(requests).to.have.lengthOf(1);
      expect(requests[0].url).to.equal('https://c2shb.pubgw.yahoo.com/admax/bid/partners/PBJS');
      expect(requests[0].data.imp.map(imp => imp.id)).to.deep.equal(['banner-bid']);
      expect(requests[0].bidderRequest).to.equal(bidderRequest);
    });

    [false, true].forEach(pubIdMode => {
      it(`should apply e2e testing options in single-request mode (pubIdMode: ${pubIdMode})`, () => {
        config.setConfig({ yahooAds: { singleRequestMode: true } });
        const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({ pubIdMode });
        bidRequest.params.testing = { e2etest: true };

        const request = spec.buildRequests(validBidRequests, bidderRequest)[0];

        expect(request.options.withCredentials).to.equal(false);
        expect(request.data.site.id).to.equal(pubIdMode ? '1234567' : '8a969516017a7a396ec539d97f540011');
        if (!pubIdMode) {
          expect(request.data.imp[0].tagid).to.equal('8a969978017a7aaabab4ab0bc01a0009');
          expect(request.data.imp[0].ext.e2eTestMode).to.equal(true);
        }
        expect(request.bidderRequest).to.equal(bidderRequest);
      });
    });

    it('should preserve each bid TTL through request construction and reordered responses', () => {
      config.setConfig({ yahooAds: { singleRequestMode: true } });
      const { bidRequest: firstBid } = generateBuildRequestMock({});
      const { bidRequest: secondBid } = generateBuildRequestMock({ bidId: 'second-bid-id', adUnitCode: 'second-ad-unit' });
      firstBid.params.ttl = 400;
      secondBid.params.ttl = 500;
      const bids = [firstBid, secondBid];
      const request = spec.buildRequests(bids, generateBidderRequest(bids))[0];
      const { serverResponse } = generateResponseMock('banner');
      const serverBid = serverResponse.body.seatbid[0].bid[0];
      serverResponse.body.seatbid[0].bid = [
        { ...serverBid, impid: secondBid.bidId },
        { ...serverBid, impid: firstBid.bidId }
      ];

      const response = spec.interpretResponse(serverResponse, request);

      expect(response.map(bid => bid.requestId)).to.deep.equal([secondBid.bidId, firstBid.bidId]);
      expect(response.map(bid => bid.ttl)).to.deep.equal([500, 400]);
    });

    ['instream', 'outstream', 'publisher-renderer'].forEach(firstContext => {
      it(`should use each bid's renderer context in single-request mode when the first bid uses ${firstContext}`, () => {
        config.setConfig({ yahooAds: { singleRequestMode: true, mode: VIDEO } });
        const { bidRequest: firstBid } = generateBuildRequestMock({
          adUnitType: 'video',
          videoContext: firstContext === 'publisher-renderer' ? 'outstream' : firstContext
        });
        if (firstContext === 'publisher-renderer') {
          firstBid.renderer = { url: 'https://publisher.example/renderer.js', render: () => {} };
        }
        const { bidRequest: secondBid } = generateBuildRequestMock({
          bidId: 'second-video-bid', adUnitCode: 'second-video-ad-unit', adUnitType: 'video', videoContext: 'outstream'
        });
        const bids = [firstBid, secondBid];
        const request = spec.buildRequests(bids, generateBidderRequest(bids))[0];
        const { serverResponse } = generateResponseMock('video', 'vast');
        const serverBid = serverResponse.body.seatbid[0].bid[0];
        serverResponse.body.seatbid[0].bid = [
          { ...serverBid, impid: secondBid.bidId },
          { ...serverBid, impid: firstBid.bidId }
        ];

        const response = spec.interpretResponse(serverResponse, request);

        expect(response).to.have.lengthOf(2);
        expect(response[0].renderer).to.exist;
        expect(response[0].renderer.adUnitCode).to.equal(secondBid.adUnitCode);
        if (firstContext === 'outstream') {
          expect(response[1].renderer).to.exist;
          expect(response[1].renderer.adUnitCode).to.equal(firstBid.adUnitCode);
        } else {
          expect(response[1].renderer).to.be.undefined;
        }
      });
    });
  });

  describe('Validate request filtering:', () => {
    it('should not return request when no bids are present', function () {
      const request = spec.buildRequests([]);
      expect(request).to.be.undefined;
    });

    it('buildRequests(): should return an array with the correct amount of request objects', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const reqs = spec.buildRequests(validBidRequests, bidderRequest);
      expect(reqs).to.be.an('array').to.have.lengthOf(1);
      expect(reqs[0]).to.be.an('object').that.has.keys('method', 'url', 'data', 'options', 'bidderRequest');
    });
  });

  describe('Request Headers validation:', () => {
    it('should return request objects with the relevant content type declaration', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidderRequest.gdprConsent.gdprApplies = false;
      const options = spec.buildRequests(validBidRequests, bidderRequest)[0].options;
      expect(options).to.deep.equal(
        {
          contentType: 'text/plain',
          withCredentials: true
        });
    });
  });

  describe('User data', () => {
    it('should set the allowed sources user eids', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].userIdAsEids = [
        { source: 'yahoo.com', uids: [{ id: 'connectId_FROM_USER_ID_MODULE', atype: 3 }] },
        { source: 'admixer.net', uids: [{ id: 'admixerId_FROM_USER_ID_MODULE', atype: 3 }] },
        { source: 'adtelligent.com', uids: [{ id: 'adtelligentId_FROM_USER_ID_MODULE', atype: 3 }] },
        { source: 'amxdt.net', uids: [{ id: 'amxId_FROM_USER_ID_MODULE', atype: 1 }] },
        { source: 'britepool.com', uids: [{ id: 'britepoolid_FROM_USER_ID_MODULE', atype: 3 }] },
        { source: 'deepintent.com', uids: [{ id: 'deepintentId_FROM_USER_ID_MODULE', atype: 3 }] },
        { source: 'epsilon.com', uids: [{ id: 'publinkId_FROM_USER_ID_MODULE', atype: 3 }] },
        { source: 'intentiq.com', uids: [{ id: 'intentIqId_FROM_USER_ID_MODULE', atype: 1 }] },
        { source: 'liveramp.com', uids: [{ id: 'idl_env_FROM_USER_ID_MODULE', atype: 3 }] },
        { source: 'intimatemerger.com', uids: [{ id: 'imuid_FROM_USER_ID_MODULE', atype: 1 }] },
        { source: 'criteo.com', uids: [{ id: 'criteoId_FROM_USER_ID_MODULE', atype: 1 }] },
        { source: 'neustar.biz', uids: [{ id: 'fabrickId_FROM_USER_ID_MODULE', atype: 1 }] }
      ];
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.user.eids).to.deep.equal(validBidRequests[0].userIdAsEids);
    });

    it('should not set not allowed user eids sources', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].userIdAsEids = createEidsArray({
        justId: 'justId_FROM_USER_ID_MODULE'
      });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.user.eids).to.deep.equal([]);
    });
  });

  describe('Request Payload oRTB bid validation:', () => {
    it('should generate a valid openRTB bid-request object in the data field', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site).to.deep.equal({
        id: bidderRequest.bids[0].params.dcn,
        page: bidderRequest.refererInfo.page
      });

      expect(data.device).to.deep.equal({
        dnt: 0,
        ua: navigator.userAgent,
        ip: undefined,
        w: window.screen.width,
        h: window.screen.height
      });

      expect(data.regs).to.deep.equal({
        gdpr: 1,
        gpp: bidderRequest.gppConsent.gppString,
        gpp_sid: bidderRequest.gppConsent.applicableSections,
        us_privacy: bidderRequest.uspConsent,
        ext: {
          'us_privacy': bidderRequest.uspConsent
        }
      });

      expect(data.source).to.deep.equal({
        tid: undefined,
        ext: {
          hb: 1,
          adapterver: ADAPTER_VERSION,
          prebidver: PREBID_VERSION,
          integration: {
            name: INTEGRATION_METHOD,
            ver: PREBID_VERSION
          }
        },
        fd: 1
      });

      expect(data.user).to.deep.equal({
        consent: bidderRequest.gdprConsent.consentString,
        eids: [],
        ext: {}
      });

      expect(data.cur).to.deep.equal(['USD']);
    });

    it('should not include source.tid when publisher does not provide it', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.source.tid).to.be.undefined;
    });

    it('should include source.tid from bidderRequest.ortb2.source.tid when provided', () => {
      const ortb2 = {
        source: {
          tid: 'test-transaction-id-12345'
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.source.tid).to.equal('test-transaction-id-12345');
    });

    it('should read source.tid from global ortb2 config when enableTids is true', () => {
      const ortb2 = {
        source: {
          tid: 'global-tid-67890'
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.source.tid).to.equal('global-tid-67890');
      expect(data.source.ext.hb).to.equal(1);
      expect(data.source.fd).to.equal(1);
    });

    it('should include source.tid alongside existing source.ext properties', () => {
      const ortb2 = {
        source: {
          tid: 'test-tid-with-ext'
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.source).to.have.property('tid');
      expect(data.source.tid).to.equal('test-tid-with-ext');
      expect(data.source.ext).to.deep.equal({
        hb: 1,
        adapterver: ADAPTER_VERSION,
        prebidver: PREBID_VERSION,
        integration: {
          name: INTEGRATION_METHOD,
          ver: PREBID_VERSION
        }
      });
      expect(data.source.fd).to.equal(1);
    });

    it('should handle empty source.tid gracefully', () => {
      const ortb2 = {
        source: {
          tid: ''
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.source.tid).to.equal('');
    });

    it('should generate a valid openRTB imp.ext object in the bid-request', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].ext).to.deep.equal({
        dfp_ad_unit_code: DEFAULT_AD_UNIT_CODE
      });
    });

    it('should use siteId value as site.id in the outbound bid-request when using "pubId" integration mode', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ pubIdMode: true });
      validBidRequests[0].params.siteId = '1234567';
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.id).to.equal('1234567');
    });

    it('should use site publisher ortb2 config in default integration mode', () => {
      const ortb2 = {
        site: {
          publisher: {
            ext: {
              publisherblob: 'pblob',
              bucket: 'bucket'
            }
          }
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.publisher).to.deep.equal({
        ext: {
          publisherblob: 'pblob',
          bucket: 'bucket'
        }
      });
    });

    it('should use site publisher ortb2 config when using "pubId" integration mode', () => {
      const ortb2 = {
        site: {
          publisher: {
            ext: {
              publisherblob: 'pblob',
              bucket: 'bucket'
            }
          }
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ pubIdMode: true, ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.publisher).to.deep.equal({
        id: DEFAULT_PUBID,
        ext: {
          publisherblob: 'pblob',
          bucket: 'bucket'
        }
      });
    });

    it('should use placementId value as imp.tagid in the outbound bid-request when using "pubId" integration mode', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ pubIdMode: true });
      validBidRequests[0].params.placementId = 'header-300x250';
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].tagid).to.deep.equal('header-300x250');
    });
  });

  describe('Request Payload oRTB bid.imp validation:', () => {
    it('should generate a valid "Banner" imp object when mode config override is undefined', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].video).to.not.exist;
      expect(data.imp[0].banner).to.deep.equal({
        mimes: ['text/html', 'text/javascript', 'application/javascript', 'image/jpg'],
        format: [{ w: 300, h: 250 }, { w: 300, h: 600 }]
      });
    });

    // Validate Banner imp when config value for mode="banner"
    VALID_BIDDER_CODES.forEach(bidderCode => {
      it(`should generate a valid "Banner" imp object for ${bidderCode} config override`, () => {
        const cfg = {};
        cfg[bidderCode] = {
          mode: BANNER
        };
        config.setConfig(cfg);
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ bidderCode });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.imp[0].video).to.not.exist;
        expect(data.imp[0].banner).to.deep.equal({
          mimes: ['text/html', 'text/javascript', 'application/javascript', 'image/jpg'],
          format: [{ w: 300, h: 250 }, { w: 300, h: 600 }]
        });
      });

      // Validate Video imp
      it(`should generate a valid "Video" only imp object for ${bidderCode} config override`, () => {
        const cfg = {};
        cfg[bidderCode] = {
          mode: VIDEO
        };
        config.setConfig(cfg);
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ bidderCode, adUnitType: 'video' });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.imp[0].banner).to.not.exist;
        expect(data.imp[0].video).to.deep.equal({
          mimes: ['video/mp4', 'application/javascript'],
          w: 300,
          h: 250,
          api: [2],
          protocols: [2, 5],
          startdelay: 0,
          linearity: 1,
          maxbitrate: undefined,
          maxduration: undefined,
          minduration: undefined,
          delivery: undefined,
          pos: undefined,
          playbackmethod: undefined,
          rewarded: undefined,
          placement: undefined,
          plcmt: undefined
        });
      });

      // Validate multi-format Video+banner imp
      it(`should generate a valid multi-format "Video + Banner" imp object for ${bidderCode} config override`, () => {
        const cfg = {};
        cfg[bidderCode] = {
          mode: 'all'
        };
        config.setConfig(cfg);
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ bidderCode, adUnitType: 'multi-format' });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.imp[0].banner).to.deep.equal({
          mimes: ['text/html', 'text/javascript', 'application/javascript', 'image/jpg'],
          format: [{ w: 300, h: 250 }, { w: 300, h: 600 }]
        });
        expect(data.imp[0].video).to.deep.equal({
          mimes: ['video/mp4', 'application/javascript'],
          w: 300,
          h: 250,
          api: [2],
          protocols: [2, 5],
          startdelay: 0,
          linearity: 1,
          maxbitrate: undefined,
          maxduration: undefined,
          minduration: undefined,
          delivery: undefined,
          pos: undefined,
          playbackmethod: undefined,
          rewarded: undefined,
          placement: undefined,
          plcmt: undefined
        });
      });
    });

    // Validate Key-Value Pairs
    it('should generate supported String, Number, Array of Strings, Array of Numbers key-value pairs and append to imp.ext.kvs', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].params.kvp = {
        key1: 'String',
        key2: 123456,
        key3: ['String', 'String', 'String'],
        key4: [1, 2, 3],
        invalidKey1: true,
        invalidKey2: null,
        invalidKey3: ['string', 1234],
        invalidKey4: { a: 1, b: 2 },
        invalidKey5: undefined
      };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].ext.kvs).to.deep.equal({
        key1: 'String',
        key2: 123456,
        key3: ['String', 'String', 'String'],
        key4: [1, 2, 3]
      });
    });
  });

  describe('Multiple adUnit validations:', () => {
    // Multiple banner adUnits
    it('should generate multiple bid-requests for each adUnit - 2 banner only', () => {
      const BID_ID_2 = '84ab50xxxxx';
      const BID_POS_2 = 'footer';
      const AD_UNIT_CODE_2 = 'test-ad-unit-code-123';
      const BID_ID_3 = '84ab50yyyyy';
      const BID_POS_3 = 'hero';
      const AD_UNIT_CODE_3 = 'video-ad-unit';

      let { bidRequest, bidderRequest } = generateBuildRequestMock({}); // banner
      const { bidRequest: bidRequest2 } = generateBuildRequestMock({ bidId: BID_ID_2, pos: BID_POS_2, adUnitCode: AD_UNIT_CODE_2 }); // banner
      const { bidRequest: bidRequest3 } = generateBuildRequestMock({ bidId: BID_ID_3, pos: BID_POS_3, adUnitCode: AD_UNIT_CODE_3, adUnitType: 'video' }); // video (should be filtered)
      const validBidRequests = [bidRequest, bidRequest2, bidRequest3];
      bidderRequest.bids = validBidRequests;

      const reqs = spec.buildRequests(validBidRequests, bidderRequest);
      expect(reqs).to.be.a('array');
      expect(reqs.length).to.equal(2);
      reqs.forEach(req => {
        expect(req.data.imp[0].video).to.not.exist;
        expect(req.data.imp[0].banner).to.deep.equal({
          mimes: ['text/html', 'text/javascript', 'application/javascript', 'image/jpg'],
          format: [{ w: 300, h: 250 }, { w: 300, h: 600 }]
        });
      });
    });

    // Multiple video adUnits
    it('should generate multiple bid-requests for each adUnit - 2 video only', () => {
      const cfg = {};
      cfg[DEFAULT_BIDDER_CODE] = {
        mode: VIDEO
      };
      config.setConfig(cfg);
      const BID_ID_2 = '84ab50xxxxx';
      const BID_POS_2 = 'footer';
      const AD_UNIT_CODE_2 = 'test-ad-unit-code-123';
      const BID_ID_3 = '84ab50yyyyy';
      const BID_POS_3 = 'hero';
      const AD_UNIT_CODE_3 = 'video-ad-unit';

      let { bidRequest, bidderRequest } = generateBuildRequestMock({ adUnitType: 'video' }); // video
      const { bidRequest: bidRequest2 } = generateBuildRequestMock({ bidId: BID_ID_2, pos: BID_POS_2, adUnitCode: AD_UNIT_CODE_2, adUnitType: 'video' }); // video
      const { bidRequest: bidRequest3 } = generateBuildRequestMock({ bidId: BID_ID_3, pos: BID_POS_3, adUnitCode: AD_UNIT_CODE_3 }); // banner (should be filtered)
      const validBidRequests = [bidRequest, bidRequest2, bidRequest3];
      bidderRequest.bids = validBidRequests;

      const reqs = spec.buildRequests(validBidRequests, bidderRequest);
      expect(reqs).to.be.a('array');
      expect(reqs.length).to.equal(2);
      reqs.forEach(req => {
        expect(req.data.imp[0].banner).to.not.exist;
        expect(req.data.imp[0].video).to.deep.equal({
          mimes: ['video/mp4', 'application/javascript'],
          w: 300,
          h: 250,
          api: [2],
          protocols: [2, 5],
          startdelay: 0,
          linearity: 1,
          maxbitrate: undefined,
          maxduration: undefined,
          minduration: undefined,
          delivery: undefined,
          pos: undefined,
          playbackmethod: undefined,
          rewarded: undefined,
          placement: undefined,
          plcmt: undefined
        });
      });
    });
    // Mixed adUnits 1-banner, 1-video, 1-native (should filter out native)
    it('should generate multiple bid-requests for both "video & banner" adUnits', () => {
      const cfg = {};
      cfg[DEFAULT_BIDDER_CODE] = { mode: 'all' };
      config.setConfig(cfg);
      const BID_ID_2 = '84ab50xxxxx';
      const BID_POS_2 = 'footer';
      const AD_UNIT_CODE_2 = 'video-ad-unit';
      const BID_ID_3 = '84ab50yyyyy';
      const BID_POS_3 = 'hero';
      const AD_UNIT_CODE_3 = 'native-ad-unit';

      let { bidRequest, bidderRequest } = generateBuildRequestMock({ adUnitType: 'banner' }); // banner
      const { bidRequest: bidRequest2 } = generateBuildRequestMock({ bidId: BID_ID_2, pos: BID_POS_2, adUnitCode: AD_UNIT_CODE_2, adUnitType: 'video' }); // video
      const { bidRequest: bidRequest3 } = generateBuildRequestMock({ bidId: BID_ID_3, pos: BID_POS_3, adUnitCode: AD_UNIT_CODE_3, adUnitType: 'native' }); // native (should be filtered)
      const validBidRequests = [bidRequest, bidRequest2, bidRequest3];
      bidderRequest.bids = validBidRequests;

      const reqs = spec.buildRequests(validBidRequests, bidderRequest);
      expect(reqs).to.be.a('array');
      expect(reqs.length).to.equal(2);
      reqs.forEach(req => {
        expect(req.data.imp[0].native).to.not.exist;
      });

      const data1 = reqs[0].data;
      expect(data1.imp[0].video).to.not.exist;
      expect(data1.imp[0].banner).to.deep.equal({
        mimes: ['text/html', 'text/javascript', 'application/javascript', 'image/jpg'],
        format: [{ w: 300, h: 250 }, { w: 300, h: 600 }]
      });

      const data2 = reqs[1].data;
      expect(data2.imp[0].banner).to.not.exist;
      expect(data2.imp[0].video).to.deep.equal({
        mimes: ['video/mp4', 'application/javascript'],
        w: 300,
        h: 250,
        api: [2],
        protocols: [2, 5],
        startdelay: 0,
        linearity: 1,
        maxbitrate: undefined,
        maxduration: undefined,
        minduration: undefined,
        delivery: undefined,
        pos: undefined,
        playbackmethod: undefined,
        rewarded: undefined,
        placement: undefined,
        plcmt: undefined
      });
    });
  });

  describe('Video params firstlook & bidOverride validations:', () => {
    VALID_BIDDER_CODES.forEach(bidderCode => {
      it(`should first look at params.bidOverride for video placement data for ${bidderCode} config override`, () => {
        const cfg = {};
        cfg[bidderCode] = {
          mode: VIDEO
        };
        config.setConfig(cfg);
        const bidOverride = {
          imp: {
            video: {
              mimes: ['video/mp4'],
              w: 400,
              h: 350,
              api: [1],
              protocols: [1, 3],
              startdelay: 0,
              linearity: 1,
              maxbitrate: 400000,
              maxduration: 3600,
              minduration: 1500,
              delivery: 1,
              pos: 123456,
              playbackmethod: 1,
              rewarded: 1,
              placement: 1,
              plcmt: 1
            }
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ bidderCode, adUnitType: 'video', bidOverrideObject: bidOverride });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.imp[0].video).to.deep.equal(bidOverride.imp.video);
      });

      it(`should second look at bid.mediaTypes.video for video placement data for ${bidderCode} config override`, () => {
        const cfg = {};
        cfg[bidderCode] = {
          mode: VIDEO
        };
        config.setConfig(cfg);
        const { bidRequest, bidderRequest } = generateBuildRequestMock({ bidderCode, adUnitType: 'video' });
        bidRequest.mediaTypes.video = {
          mimes: ['video/mp4'],
          playerSize: [400, 350],
          api: [1],
          protocols: [1, 3],
          startdelay: 0,
          linearity: 1,
          maxbitrate: 400000,
          maxduration: 3600,
          minduration: 1500,
          delivery: 1,
          pos: 123456,
          playbackmethod: 1,
          placement: 1,
          plcmt: 1
        };
        const validBidRequests = [bidRequest];
        bidderRequest.bids = validBidRequests;
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.imp[0].video).to.deep.equal({
          mimes: ['video/mp4'],
          w: 400,
          h: 350,
          api: [1],
          protocols: [1, 3],
          startdelay: 0,
          linearity: 1,
          maxbitrate: 400000,
          maxduration: 3600,
          minduration: 1500,
          delivery: 1,
          pos: 123456,
          playbackmethod: 1,
          placement: 1,
          plcmt: 1,
          rewarded: undefined
        });
      });

      it(`should use params.bidOverride.device.ip override for ${bidderCode} config override`, () => {
        const cfg = {};
        cfg[bidderCode] = {
          mode: 'all'
        };
        config.setConfig(cfg);
        const bidOverride = {
          device: {
            ip: '1.2.3.4'
          }
        };
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ bidderCode, adUnitType: 'video', bidOverrideObject: bidOverride });
        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
        expect(data.device.ip).to.deep.equal(bidOverride.device.ip);
      });
    });
  });
  // #endregion buildRequests():

  describe('interpretResponse()', () => {
    describe('for mediaTypes: "banner"', () => {
      it('should insert banner payload into response[0].ad', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('banner');
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].ad).to.equal('<script>logInfo(\'ad\'); AdPlacement </script>');
        expect(response[0].mediaType).to.equal('banner');
      });
    });

    describe('for mediaTypes: "video"', () => {
      beforeEach(() => {
        config.setConfig({
          yahooAds: {
            mode: VIDEO
          }
        });
      });

      afterEach(() => {
        config.setConfig({
          yahooAds: {
            mode: undefined
          }
        });
      });

      it('should insert video VPAID payload into vastXml', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('video');
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].ad).to.be.undefined;
        expect(response[0].vastXml).to.equal('<VAST></VAST>');
        expect(response[0].mediaType).to.equal('video');
      });

      describe('wrapped in video players for display inventory', () => {
        beforeEach(() => {
          config.setConfig({
            yahooAds: {
              mode: undefined
            }
          });
        });

        it('should insert video DAP O2 Player into ad', () => {
          const { serverResponse, bidderRequest } = generateResponseMock('dap-o2', 'vpaid');
          const response = spec.interpretResponse(serverResponse, { bidderRequest });
          expect(response[0].ad).to.equal('<script>o2playerSettings</script>');
          expect(response[0].vastUrl).to.be.undefined;
          expect(response[0].vastXml).to.be.undefined;
          expect(response[0].mediaType).to.equal('banner');
        });

        it('should insert video DAP Unified Player into ad', () => {
          const { serverResponse, bidderRequest } = generateResponseMock('dap-up', 'vpaid');
          const response = spec.interpretResponse(serverResponse, { bidderRequest });
          expect(response[0].ad).to.equal('<script>YAHOO.VideoPlatform.VideoPlayer</script>');
          expect(response[0].vastUrl).to.be.undefined;
          expect(response[0].vastXml).to.be.undefined;
          expect(response[0].mediaType).to.equal('banner');
        });
      });
    });

    describe('Support Advertiser domains', () => {
      it('should append bid-response adomain to meta.advertiserDomains', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('banner');
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].meta.advertiserDomains).to.be.a('array');
        expect(response[0].meta.advertiserDomains[0]).to.equal('advertiser-domain.com');
      });
    });

    describe('bid response Ad ID / Creative ID', () => {
      it('should use adId if it exists in the bid-response', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('banner');
        const adId = 'bid-response-adId';
        serverResponse.body.seatbid[0].bid[0].adId = adId;
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].adId).to.equal(adId);
      });

      it('should use impid if adId does not exist in the bid-response', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('banner');
        const impid = '25b6c429c1f52f';
        serverResponse.body.seatbid[0].bid[0].impid = impid;
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].adId).to.equal(impid);
      });

      it('should use crid if adId & impid do not exist in the bid-response', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('banner');
        const crid = 'passback-12579';
        serverResponse.body.seatbid[0].bid[0].impid = undefined;
        serverResponse.body.seatbid[0].bid[0].crid = crid;
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].adId).to.equal(crid);
      });
    });

    describe('Time To Live (ttl)', () => {
      VALID_BIDDER_CODES.forEach(bidderCode => {
        const UNSUPPORTED_TTL_FORMATS = ['string', [1, 2, 3], true, false, null, undefined];
        UNSUPPORTED_TTL_FORMATS.forEach(param => {
          it(`should not allow unsupported global ${bidderCode}.ttl formats and default to 300`, () => {
            const { serverResponse, bidderRequest } = generateResponseMock('banner');
            const cfg = {};
            cfg['yahooAds'] = { ttl: param };
            config.setConfig(cfg);
            const response = spec.interpretResponse(serverResponse, { bidderRequest });
            expect(response[0].ttl).to.equal(300);
          });

          it('should not allow unsupported params.ttl formats and default to 300', () => {
            const { serverResponse, bidderRequest } = generateResponseMock('banner');
            bidderRequest.bids[0].params.ttl = param;
            const response = spec.interpretResponse(serverResponse, { bidderRequest });
            expect(response[0].ttl).to.equal(300);
          });
        });

        const UNSUPPORTED_TTL_VALUES = [-1, 3601];
        UNSUPPORTED_TTL_VALUES.forEach(param => {
          it('should not allow invalid global config ttl values 3600 < ttl < 0 and default to 300', () => {
            const { serverResponse, bidderRequest } = generateResponseMock('banner');
            config.setConfig({
              yahooAds: { ttl: param }
            });
            const response = spec.interpretResponse(serverResponse, { bidderRequest });
            expect(response[0].ttl).to.equal(300);
          });

          it('should not allow invalid params.ttl values 3600 < ttl < 0 and default to 300', () => {
            const { serverResponse, bidderRequest } = generateResponseMock('banner');
            bidderRequest.bids[0].params.ttl = param;
            const response = spec.interpretResponse(serverResponse, { bidderRequest });
            expect(response[0].ttl).to.equal(300);
          });
        });

        [1, 3600].forEach(param => {
          it(`should accept a ttl of ${param}, the ends of the documented 1 - 3600 range`, () => {
            const { serverResponse, bidderRequest } = generateResponseMock('banner');
            config.setConfig({ yahooAds: { ttl: param } });
            const response = spec.interpretResponse(serverResponse, { bidderRequest });
            expect(response[0].ttl).to.equal(param);
          });
        });

        it('should use the answered bid\'s params.ttl when the response is for the whole bidder request (singleRequestMode)', () => {
          // earlier tests leave a global yahooAds.ttl, which would take precedence
          config.resetConfig();
          const { serverResponse, bidderRequest } = generateResponseMock('banner');
          bidderRequest.bids[0].bidId = serverResponse.body.seatbid[0].bid[0].impid;
          bidderRequest.bids[0].params.ttl = 900;
          const response = spec.interpretResponse(serverResponse, { bidderRequest });
          expect(response[0].ttl).to.equal(900);
        });

        it('should give precedence to Global ttl over params.ttl ', () => {
          const { serverResponse, bidderRequest } = generateResponseMock('banner');
          config.setConfig({
            yahooAds: { ttl: 500 }
          });
          bidderRequest.bids[0].params.ttl = 400;
          const response = spec.interpretResponse(serverResponse, { bidderRequest });
          expect(response[0].ttl).to.equal(500);
        });
      });
    });

    describe('Aliasing support', () => {
      it('should return undefined as the bidder code value', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('banner');
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].bidderCode).to.be.undefined;
      });
    });

    describe('Renderer:', () => {
      it('should create and set renderer when bidder request context is outstream, bidder request renderer is falsy, and bid response mediaType is VIDEO', () => {
        config.setConfig({
          yahooAds: {
            mode: VIDEO
          }
        });
        const { serverResponse, bidderRequest } = generateResponseMock('video', 'vast');
        bidderRequest.mediaTypes = {
          video: {
            context: 'outstream'
          }
        };
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(deepAccess(bidderRequest, 'mediaTypes.video.context')).to.equal('outstream');
        expect(bidderRequest.renderer).to.be.undefined;
        expect(response[0].mediaType).to.equal('video');
        expect(response[0].renderer).to.not.be.undefined;
      });

      it('should create a renderer from the answered bid\'s outstream context when the response is for the whole bidder request (singleRequestMode)', () => {
        config.setConfig({
          yahooAds: {
            mode: VIDEO
          }
        });
        const { serverResponse, bidderRequest } = generateResponseMock('video', 'vast');
        bidderRequest.bids[0].bidId = serverResponse.body.seatbid[0].bid[0].impid;
        bidderRequest.bids[0].mediaTypes = {
          video: {
            context: 'outstream'
          }
        };
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(response[0].mediaType).to.equal('video');
        expect(response[0].renderer).to.not.be.undefined;
      });

      it('should not create and set renderer when bidder request renderer is falsy and bid response mediaType is VIDEO, but bidder request context is not outstream,', () => {
        config.setConfig({
          yahooAds: {
            mode: VIDEO
          }
        });
        const { serverResponse, bidderRequest } = generateResponseMock('video', 'vast');
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(deepAccess(bidderRequest, 'mediaTypes.video.context')).to.not.equal('outstream');
        expect(bidderRequest.renderer).to.be.undefined;
        expect(response[0].mediaType).to.equal('video');
        expect(response[0].renderer).to.be.undefined;
      });

      it('should not create and set renderer when bidder request context is outstream and bid response mediaType is VIDEO, but bidder request renderer is not falsy', () => {
        config.setConfig({
          yahooAds: {
            mode: VIDEO
          }
        });
        const { serverResponse, bidderRequest } = generateResponseMock('video', 'vast');
        bidderRequest.mediaTypes = {
          video: {
            context: 'outstream'
          }
        };
        bidderRequest.renderer = 'not falsy';
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(deepAccess(bidderRequest, 'mediaTypes.video.context')).to.equal('outstream');
        expect(bidderRequest.renderer).to.not.be.undefined;
        expect(response[0].mediaType).to.equal('video');
        expect(response[0].renderer).to.be.undefined;
      });

      it('should not create and set renderer when bidder request context is outstream and bidder request renderer is falsy, but bid response mediaType is not VIDEO', () => {
        const { serverResponse, bidderRequest } = generateResponseMock('banner');
        bidderRequest.mediaTypes = {
          video: {
            context: 'outstream'
          }
        };
        const response = spec.interpretResponse(serverResponse, { bidderRequest });
        expect(deepAccess(bidderRequest, 'mediaTypes.video.context')).to.equal('outstream');
        expect(bidderRequest.renderer).to.be.undefined;
        expect(response[0].mediaType).to.not.equal('video');
        expect(response[0].renderer).to.be.undefined;
      });
    });
  });

  describe('OpenRTB 2.6 compliance:', () => {
    [
      { gpp: 'top-level-gpp' },
      { ext: { gpp: 'legacy-gpp' } }
    ].forEach(regs => {
      it(`should default GPP sections to [] when only a GPP string is supplied: ${JSON.stringify(regs)}`, () => {
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2: { regs } });

        const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

        expect(data.regs.gpp).to.equal(regs.gpp || regs.ext.gpp);
        expect(data.regs.gpp_sid).to.deep.equal([]);
      });
    });

    it('should read legacy GPP sections when top-level sections are missing', () => {
      const ortb2 = { regs: { gpp: 'top-level-gpp', ext: { gpp: 'legacy-gpp', gpp_sid: [7] } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });

      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.regs.gpp).to.equal('top-level-gpp');
      expect(data.regs.gpp_sid).to.deep.equal([7]);
    });

    it('should prefer top-level GPP sections, including an empty array, over legacy sections', () => {
      const ortb2 = { regs: { gpp: 'top-level-gpp', gpp_sid: [], ext: { gpp_sid: [7] } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });

      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.regs.gpp_sid).to.deep.equal([]);
    });

    it('should use text/plain content type and not send custom headers', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const request = spec.buildRequests(validBidRequests, bidderRequest)[0];
      expect(request.options.contentType).to.equal('text/plain');
      expect(request.options.customHeaders).to.be.undefined;
    });

    it('should place us_privacy at regs top-level AND keep in regs.ext for backward compat', () => {
      // OpenRTB 2.6: us_privacy promoted from regs.ext.us_privacy to regs.us_privacy.
      // It is also kept in regs.ext.us_privacy for 2.5 backward compat.
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.regs.us_privacy).to.equal(bidderRequest.uspConsent);
      expect(data.regs.ext['us_privacy']).to.equal(bidderRequest.uspConsent);
    });

    it('should not set us_privacy fields when uspConsent is absent', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      delete bidderRequest.uspConsent;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.regs.us_privacy).to.equal('');
      expect(data.regs.ext['us_privacy']).to.equal('');
    });

    it('should override us_privacy from ortb2.regs.us_privacy (2.6 top-level)', () => {
      const ortb2 = { regs: { us_privacy: '1YYN' } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.regs.us_privacy).to.equal('1YYN');
      expect(data.regs.ext['us_privacy']).to.equal('1YYN');
    });

    it('should override us_privacy from ortb2.regs.ext.us_privacy (2.5 backward compat)', () => {
      const ortb2 = { regs: { ext: { us_privacy: '1YYN' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.regs.us_privacy).to.equal('1YYN');
      expect(data.regs.ext['us_privacy']).to.equal('1YYN');
    });

    it('should place gdpr, gpp, gpp_sid at regs top-level (not in regs.ext)', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.regs.gdpr).to.exist;
      expect(data.regs.gpp).to.exist;
      expect(data.regs.gpp_sid).to.exist;
      expect(data.regs.ext.gdpr).to.be.undefined;
      expect(data.regs.ext.gpp).to.be.undefined;
      expect(data.regs.ext.gpp_sid).to.be.undefined;
    });

    it('should place user.consent and user.eids at user top-level (not in user.ext)', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      validBidRequests[0].userIdAsEids = [
        { source: 'yahoo.com', uids: [{ id: 'testId', atype: 3 }] }
      ];
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.user.consent).to.exist;
      expect(data.user.eids).to.exist;
      expect(data.user.eids).to.be.an('array').with.lengthOf(1);
      expect(data.user.ext.consent).to.be.undefined;
      expect(data.user.ext.eids).to.be.undefined;
    });

    it('should place source.schain at source top-level (not in source.ext)', () => {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const globalSchain = {
        ver: '1.0',
        complete: 1,
        nodes: [{ asi: 'test.com', sid: '111', hp: 1 }]
      };
      bidRequest.ortb2 = { source: { schain: globalSchain } };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      expect(data.source.schain).to.exist;
      expect(data.source.schain.nodes).to.be.an('array');
      expect(data.source.ext.schain).to.be.undefined;
    });

    it('should handle schain in 2.5 location (fallback)', () => {
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const schain25 = {
        ver: '1.0',
        complete: 1,
        nodes: [{ asi: 'legacy.com', sid: '222', hp: 1 }]
      };
      bidRequest.ortb2 = { source: { ext: { schain: schain25 } } };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;

      // Should still place at top-level even when reading from ext
      expect(data.source.schain).to.exist;
      expect(data.source.schain.nodes[0].asi).to.equal('legacy.com');
    });

    it('should override regs.gdpr from ortb2.regs.gdpr (2.6 top-level)', () => {
      const ortb2 = { regs: { gdpr: 0 } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      // gdprConsent says gdpr applies, but ortb2.regs.gdpr overrides to 0
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.regs.gdpr).to.equal(0);
    });

    it('should override regs.gdpr from ortb2.regs.ext.gdpr (2.5 backward compat)', () => {
      const ortb2 = { regs: { ext: { gdpr: 0 } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.regs.gdpr).to.equal(0);
      expect(data.regs.ext.gdpr).to.be.undefined;
    });

    it('should handle gpp/gpp_sid from ortb2.regs in 2.5 location (fallback)', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const ortb2 = {
        regs: {
          ext: {
            gpp: 'legacy_gpp_string',
            gpp_sid: [8, 9]
          }
        }
      };
      const clonedBidderRequest = { ...bidderRequest, ortb2 };
      const data = spec.buildRequests(validBidRequests, clonedBidderRequest)[0].data;

      // Should still place at top-level even when reading from ext
      expect(data.regs.gpp).to.equal('legacy_gpp_string');
      expect(data.regs.gpp_sid).to.eql([8, 9]);
    });

    it('should use cattax default value of 1 when not provided in ortb2', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.cattax).to.equal(1);
    });

    it('should use cattax value from ortb2 when provided', () => {
      const ortb2 = { cattax: 6 };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.cattax).to.equal(6);
    });

    it('should include wlangb from ortb2 when provided', () => {
      const ortb2 = { wlangb: ['en', 'fr'] };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.wlangb).to.deep.equal(['en', 'fr']);
    });

    it('should not include wlangb when not provided in ortb2', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.wlangb).to.be.undefined;
    });

    it('should include device.sua from ortb2.device.sua when provided', () => {
      const sua = {
        browsers: [{ brand: 'Chrome', version: ['108'] }],
        platform: { brand: 'Windows', version: '10.0' },
        mobile: 0
      };
      const ortb2 = { device: { sua } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.ortb2 = ortb2;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.device.sua).to.deep.equal(sua);
    });

    it('should not include device.sua when not provided in ortb2', () => {
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({});
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.device.sua).to.be.undefined;
    });

    it('should use site.inventorypartnerdomain from ortb2.site (2.6 top-level)', () => {
      const ortb2 = { site: { inventorypartnerdomain: 'partner.example.com' } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.inventorypartnerdomain).to.equal('partner.example.com');
    });

    it('should fall back to site.ext.inventoryPartnerDomain (2.5 backward compat) when 2.6 field absent', () => {
      const ortb2 = { site: { ext: { inventoryPartnerDomain: 'legacy-partner.example.com' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.inventorypartnerdomain).to.equal('legacy-partner.example.com');
    });

    it('should prefer site.inventorypartnerdomain (2.6) over site.ext.inventoryPartnerDomain (2.5) when both present', () => {
      const ortb2 = { site: { inventorypartnerdomain: 'new-partner.example.com', ext: { inventoryPartnerDomain: 'old-partner.example.com' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.inventorypartnerdomain).to.equal('new-partner.example.com');
    });

    it('should use user.kwarray from ortb2.user (2.6 top-level)', () => {
      const ortb2 = { user: { kwarray: ['sports', 'tech'] } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.kwarray).to.deep.equal(['sports', 'tech']);
    });

    it('should fall back to user.ext.kwarray (2.5 backward compat) when 2.6 field absent', () => {
      const ortb2 = { user: { ext: { kwarray: ['legacy-kw1', 'legacy-kw2'] } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.kwarray).to.deep.equal(['legacy-kw1', 'legacy-kw2']);
    });

    it('should prefer user.kwarray (2.6) over user.ext.kwarray (2.5) when both present', () => {
      const ortb2 = { user: { kwarray: ['new-kw'], ext: { kwarray: ['old-kw'] } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.kwarray).to.deep.equal(['new-kw']);
    });

    it('should not include user.ext.kwarray in user.ext after promotion', () => {
      const ortb2 = { user: { ext: { kwarray: ['kw1'], someOtherKey: 'value' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.kwarray).to.deep.equal(['kw1']);
      expect(data.user.ext.kwarray).to.be.undefined;
      expect(data.user.ext.someOtherKey).to.equal('value');
    });

    it('should pick up user.eids from ortb2.user (2.6 top-level) when userIdAsEids is empty', () => {
      const fpdEids = [{ source: 'liveramp.com', uids: [{ id: 'lr-from-fpd', atype: 3 }] }];
      const ortb2 = { user: { eids: fpdEids } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      validBidRequests[0].userIdAsEids = [];
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.eids).to.deep.equal(fpdEids);
    });

    it('should fall back to user.ext.eids (2.5 backward compat) when 2.6 field absent', () => {
      const legacyEids = [{ source: 'criteo.com', uids: [{ id: 'criteo-from-fpd-ext', atype: 1 }] }];
      const ortb2 = { user: { ext: { eids: legacyEids } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      validBidRequests[0].userIdAsEids = [];
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.eids).to.deep.equal(legacyEids);
    });

    it('should merge FPD user.eids with userIdAsEids and de-duplicate by source+uids', () => {
      const idModuleEids = [{ source: 'yahoo.com', uids: [{ id: 'connectId', atype: 3 }] }];
      const fpdEids = [
        { source: 'yahoo.com', uids: [{ id: 'connectId', atype: 3 }] },
        { source: 'liveramp.com', uids: [{ id: 'lr-from-fpd', atype: 3 }] }
      ];
      const ortb2 = { user: { eids: fpdEids } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      validBidRequests[0].userIdAsEids = idModuleEids;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.eids).to.deep.equal([
        { source: 'yahoo.com', uids: [{ id: 'connectId', atype: 3 }] },
        { source: 'liveramp.com', uids: [{ id: 'lr-from-fpd', atype: 3 }] }
      ]);
    });

    it('should ignore FPD user.eids with unsupported sources', () => {
      const ortb2 = { user: { eids: [{ source: 'unsupported.example.com', uids: [{ id: 'x', atype: 1 }] }] } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      validBidRequests[0].userIdAsEids = [];
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.eids).to.deep.equal([]);
    });

    it('should not duplicate FPD eids into user.ext after promotion', () => {
      const fpdEids = [{ source: 'criteo.com', uids: [{ id: 'criteo-id', atype: 1 }] }];
      const ortb2 = { user: { ext: { eids: fpdEids, someOtherKey: 'value' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      validBidRequests[0].userIdAsEids = [];
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.eids).to.deep.equal(fpdEids);
      expect(data.user.ext.eids).to.be.undefined;
      expect(data.user.ext.someOtherKey).to.equal('value');
    });

    it('should fall back to ortb2.user.consent (2.6) when gdprConsent did not populate it', () => {
      const ortb2 = { user: { consent: 'fpd-consent-string-26' } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.gdprConsent = { gdprApplies: false, consentString: '' };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.consent).to.equal('fpd-consent-string-26');
    });

    it('should fall back to ortb2.user.ext.consent (2.5) when neither gdprConsent nor 2.6 path is set', () => {
      const ortb2 = { user: { ext: { consent: 'fpd-consent-string-25' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      bidderRequest.gdprConsent = { gdprApplies: false, consentString: '' };
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.consent).to.equal('fpd-consent-string-25');
      expect(data.user.ext.consent).to.be.undefined;
    });

    it('should keep gdprConsent.consentString over FPD consent when gdpr applies', () => {
      const ortb2 = { user: { consent: 'fpd-consent-should-be-ignored' } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.user.consent).to.equal(bidderRequest.gdprConsent.consentString);
    });

    it('should transform content.network string (2.5 backward compat) to an object with id and name', () => {
      const ortb2 = { site: { content: { network: 'yahoonetwork' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.content.network).to.deep.equal({ id: 'yahoonetwork', name: 'yahoonetwork' });
    });

    it('should pass content.network object (2.6) through unchanged', () => {
      const networkObj = { id: 'net1', name: 'Yahoo Network', domain: 'yahoo.com' };
      const ortb2 = { site: { content: { network: networkObj } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.content.network).to.deep.equal(networkObj);
    });

    it('should transform content.channel string (2.5 backward compat) to an object with id and name', () => {
      const ortb2 = { site: { content: { channel: 'sports' } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.content.channel).to.deep.equal({ id: 'sports', name: 'sports' });
    });

    it('should pass content.channel object (2.6) through unchanged', () => {
      const channelObj = { id: 'ch1', name: 'Sports Channel', domain: 'sports.yahoo.com' };
      const ortb2 = { site: { content: { channel: channelObj } } };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.content.channel).to.deep.equal(channelObj);
    });

    it('should include video pod fields from mediaTypes.video when provided', () => {
      config.setConfig({ yahooAds: { mode: VIDEO } });
      const { bidRequest, validBidRequests, bidderRequest } = generateBuildRequestMock({ adUnitType: 'video' });
      bidRequest.mediaTypes.video.podid = 'pod_1';
      bidRequest.mediaTypes.video.podseq = 1;
      bidRequest.mediaTypes.video.maxseq = 4;
      bidRequest.mediaTypes.video.poddur = 120;
      bidRequest.mediaTypes.video.slotinpod = 2;
      bidRequest.mediaTypes.video.mincpmpersec = 0.5;
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].video.podid).to.equal('pod_1');
      expect(data.imp[0].video.podseq).to.equal(1);
      expect(data.imp[0].video.maxseq).to.equal(4);
      expect(data.imp[0].video.poddur).to.equal(120);
      expect(data.imp[0].video.slotinpod).to.equal(2);
      expect(data.imp[0].video.mincpmpersec).to.equal(0.5);
    });

    it('should include video pod fields from params.bidOverride when provided', () => {
      config.setConfig({ yahooAds: { mode: VIDEO } });
      const bidOverride = {
        imp: {
          video: {
            podid: 'pod_override',
            podseq: 2,
            maxseq: 5,
            poddur: 60,
            slotinpod: 1,
            mincpmpersec: 1.0
          }
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ adUnitType: 'video', bidOverrideObject: bidOverride });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].video.podid).to.equal('pod_override');
      expect(data.imp[0].video.podseq).to.equal(2);
      expect(data.imp[0].video.maxseq).to.equal(5);
      expect(data.imp[0].video.poddur).to.equal(60);
      expect(data.imp[0].video.slotinpod).to.equal(1);
      expect(data.imp[0].video.mincpmpersec).to.equal(1.0);
    });

    it('should not include video pod fields when not provided', () => {
      config.setConfig({ yahooAds: { mode: VIDEO } });
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ adUnitType: 'video' });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.imp[0].video.podid).to.be.undefined;
      expect(data.imp[0].video.podseq).to.be.undefined;
      expect(data.imp[0].video.maxseq).to.be.undefined;
      expect(data.imp[0].video.poddur).to.be.undefined;
      expect(data.imp[0].video.slotinpod).to.be.undefined;
      expect(data.imp[0].video.mincpmpersec).to.be.undefined;
    });
  });

  describe('content.data, filtered requests and multi-bid seatbids:', () => {
    it('should send every ortb2.site.content.data segment, not just the last one', () => {
      const ortb2 = {
        site: {
          content: {
            data: [
              { name: 'provider-a', segment: [{ id: '1' }] },
              { name: 'provider-b', segment: [{ id: '2' }] }
            ]
          }
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.content.data).to.deep.equal(ortb2.site.content.data);
    });

    it('should keep site inventory when app content data is also provided', () => {
      const ortb2 = {
        site: {
          content: { data: [{ name: 'site-provider', segment: [{ id: 'site-segment' }] }] }
        },
        app: {
          content: {
            data: [
              { name: 'provider-a', segment: [{ id: '1' }] },
              { id: 'provider-b', ext: { segtax: 4 } }
            ]
          }
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.page).to.equal(bidderRequest.refererInfo.page);
      expect(data.site.content.data).to.deep.equal(ortb2.site.content.data);
      expect(data).to.not.have.property('app');
    });

    it('should send a site request without app when only app content data is provided', () => {
      const ortb2 = {
        app: {
          content: { data: [{ name: 'provider-a', segment: [{ id: '1' }] }] }
        }
      };
      const { validBidRequests, bidderRequest } = generateBuildRequestMock({ ortb2 });
      const data = spec.buildRequests(validBidRequests, bidderRequest)[0].data;
      expect(data.site.page).to.equal(bidderRequest.refererInfo.page);
      expect(data).to.not.have.property('app');
    });

    [true, undefined].forEach(singleRequestMode => {
      it(`should return no requests when every bid is filtered out by mode (singleRequestMode: ${singleRequestMode})`, () => {
        config.setConfig({ yahooAds: { singleRequestMode } });
        // default mode is banner, so a video-only ad unit is filtered out
        const { validBidRequests, bidderRequest } = generateBuildRequestMock({ adUnitType: 'video' });
        expect(spec.buildRequests(validBidRequests, bidderRequest)).to.deep.equal([]);
      });
    });

    it('should return every bid in a seatbid, each with its own request\'s settings', () => {
      const { serverResponse, bidderRequest } = generateResponseMock('banner');
      const { bidRequest: bidRequest2 } = generateBuildRequestMock({ bidId: 'second-bid-id', adUnitCode: 'second-ad-unit' });
      bidderRequest.bids[0].bidId = serverResponse.body.seatbid[0].bid[0].impid;
      bidderRequest.bids[0].params.ttl = 400;
      bidRequest2.params.ttl = 500;
      bidderRequest.bids.push(bidRequest2);
      serverResponse.body.seatbid[0].bid.push({
        ...serverResponse.body.seatbid[0].bid[0],
        impid: 'second-bid-id',
        price: 2,
        crid: 'second-creative'
      });

      const response = spec.interpretResponse(serverResponse, { bidderRequest });
      expect(response).to.have.lengthOf(2);
      expect(response.map(bid => bid.requestId)).to.deep.equal([serverResponse.body.seatbid[0].bid[0].impid, 'second-bid-id']);
      expect(response.map(bid => bid.adId)).to.deep.equal([serverResponse.body.seatbid[0].bid[0].impid, 'second-bid-id']);
      expect(response.map(bid => bid.cpm)).to.deep.equal([1, 2]);
      expect(response.map(bid => bid.ttl)).to.deep.equal([400, 500]);
    });

    it('should not reuse an adId when several bids answer the same imp', () => {
      const { serverResponse, bidderRequest } = generateResponseMock('banner');
      const firstBid = serverResponse.body.seatbid[0].bid[0];
      serverResponse.body.seatbid[0].bid.push({ ...firstBid, price: 2, crid: 'other-creative' });

      const response = spec.interpretResponse(serverResponse, { bidderRequest });
      expect(response).to.have.lengthOf(2);
      expect(response[0].adId).to.equal(firstBid.impid);
      expect(response[1]).to.not.have.property('adId');
      expect(response[1].requestId).to.equal(firstBid.impid);
    });

    it('should skip seatbids without a bid array and keep parsing the rest', () => {
      const { serverResponse, bidderRequest } = generateResponseMock('banner');
      serverResponse.body.seatbid.unshift(null, { seat: 'empty' }, { seat: 'not-an-array', bid: {} }, { seat: 'no-bids', bid: [] }, { seat: 'null-bid', bid: [null] });

      const response = spec.interpretResponse(serverResponse, { bidderRequest });
      expect(response).to.have.lengthOf(1);
      expect(response[0].requestId).to.equal(serverResponse.body.seatbid[5].bid[0].impid);
    });
  });
});
