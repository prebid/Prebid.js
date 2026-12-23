import { expect } from 'chai';

import parse from 'url-parse';
import { buildGamVideoUrl as buildDfpVideoUrl, dep, getVastXml } from 'modules/gamAdServerVideo.js';
import AD_UNIT from 'test/fixtures/video/adUnit.json';
import * as utils from 'src/utils.js';
import { deepClone, generateUUID } from 'src/utils.js';
import { config } from 'src/config.js';
import { targeting } from 'src/targeting.js';
import { auctionManager } from 'src/auctionManager.js';
import { gdprDataHandler } from 'src/adapterManager.js';

import * as adServer from 'src/adserver.js';
import { hook } from '../../../src/hook.js';
import { stubAuctionIndex } from '../../helpers/indexStub.js';
import { AuctionIndex } from '../../../src/auctionIndex.js';
import { server } from '../../mocks/xhr.js';
import { uspDataHandler, gppDataHandler } from '../../../src/consentHandler.js';
import { registerActivityControl } from '../../../src/activities/rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from '../../../src/activities/activities.js';

/**
 * Responds to the two requests getVastXml makes for a locally cached bid: first to the ad server for
 * the GAM wrapper, then to fetch the blob that wrapper points at. The mock server responds to one
 * request per `respond()` call, and the second request is only issued once the first has resolved,
 * so the second response has to wait for it to arrive. Polling stops after `maxAttempts` checks, and
 * `cancelBlobResponder` (called after each test) stops it so it cannot answer a later test's requests.
 */
let blobResponderTimeout;

function cancelBlobResponder() {
  clearTimeout(blobResponderTimeout);
  blobResponderTimeout = undefined;
}

function respondToAdServerThenBlob(maxAttempts = 40) {
  cancelBlobResponder();
  server.respond();

  let attempts = 0;
  const respondWhenBlobRequested = () => {
    blobResponderTimeout = undefined;
    if (server.requests.length >= 2) {
      server.respond();
    } else if (++attempts < maxAttempts) {
      blobResponderTimeout = setTimeout(respondWhenBlobRequested, 50);
    }
  };

  respondWhenBlobRequested();
}

/**
 * The VAST in the data URI that getVastXml puts in place of the wrapper's VASTAdTagURI, decoded from base64 and UTF-8.
 */
function decodedVastAdTagUri(vastXml) {
  const doc = new DOMParser().parseFromString(vastXml, 'application/xml');
  const uri = doc.getElementsByTagName('VASTAdTagURI')[0].textContent;
  const match = /^data:[^,]*;base64,(.*)$/.exec(uri);
  expect(match, `VASTAdTagURI is a base64 data URI: ${uri}`).to.not.equal(null);
  return new TextDecoder().decode(Uint8Array.from(atob(match[1]), c => c.charCodeAt(0)));
}

describe('The DFP video support module', function () {
  before(() => {
    hook.ready();
  });

  let sandbox, bid, adUnit;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    bid = {
      videoCacheKey: 'abc',
      adserverTargeting: {
        hb_uuid: 'abc',
        hb_cache_id: 'abc',
      },
    };
    adUnit = deepClone(AD_UNIT);
  });

  afterEach(() => {
    cancelBlobResponder();
    sandbox.restore();
  });

  function getURL(options) {
    return parse(buildDfpVideoUrl(Object.assign({
      adUnit: adUnit,
      bid: bid,
      params: {
        'iu': 'my/adUnit'
      }
    }, options)));
  }
  function getQueryParams(options) {
    return utils.parseQS(getURL(options).query);
  }

  function getCustomParams(options) {
    return utils.parseQS('?' + decodeURIComponent(getQueryParams(options).cust_params));
  }

  Object.entries({
    params: {
      params: {
        'iu': 'my/adUnit'
      }
    },
    url: {
      url: 'https://some-example-url.com'
    }
  }).forEach(([t, options]) => {
    describe(`when using ${t}`, () => {
      it('should use page location as default for description_url', () => {
        sandbox.stub(dep, 'ri').callsFake(() => ({ page: 'example.com' }));
        const prm = getQueryParams(options);
        expect(prm.description_url).to.eql('example.com');
      });

      it('should use a URI encoded page location as default for description_url', () => {
        sandbox.stub(dep, 'ri').callsFake(() => ({ page: 'https://example.com?iu=/99999999/news&cust_params=current_hour%3D12%26newscat%3Dtravel&pbjs_debug=true' }));
        const prm = getQueryParams(options);
        expect(prm.description_url).to.eql('https%3A%2F%2Fexample.com%3Fiu%3D%2F99999999%2Fnews%26cust_params%3Dcurrent_hour%253D12%2526newscat%253Dtravel%26pbjs_debug%3Dtrue');
      });
    });
  });

  describe('pageDetail.gamVideo', () => {
    const PAGE = 'https://example.com/news/story?id=1';
    const HOME = encodeURIComponent('https://example.com/');

    function expectFull(prm) {
      expect(prm.description_url).to.eql(encodeURIComponent(PAGE));
      expect(prm.url).to.eql(encodeURIComponent(location.href));
    }

    function expectHome(prm) {
      expect(prm.description_url).to.eql(HOME);
      expect(prm.url).to.eql(HOME);
    }

    beforeEach(() => {
      sandbox.stub(dep, 'ri').callsFake(() => ({ page: PAGE }));
    });

    afterEach(() => {
      config.resetConfig();
    });

    [
      [undefined, undefined, false],
      [undefined, true, true],
      [undefined, false, false],
      [false, undefined, false],
      [false, true, true],
      [false, false, false],
      [true, undefined, true],
      [true, true, true],
      [true, false, false],
    ].forEach(([reduce, gamVideo, reduced]) => {
      it(`${reduced ? 'uses the home page' : 'keeps the page'} with reduce: ${reduce}, gamVideo: ${gamVideo}`, () => {
        config.setConfig({ pageDetail: { reduce, gamVideo } });
        (reduced ? expectHome : expectFull)(getQueryParams());
      });
    });

    it('uses the home page for ad units that are not video-only too', () => {
      config.setConfig({ pageDetail: { reduce: true } });
      adUnit.mediaTypes.banner = { sizes: [[300, 250]] };
      expectHome(getQueryParams());
    });

    describe('when given an ad server url', () => {
      const url = 'https://some-example-url.com';

      it('uses the home page for description_url with reduce', () => {
        config.setConfig({ pageDetail: { reduce: true } });
        const prm = getQueryParams({ params: undefined, url });
        expect(prm.description_url).to.eql(HOME);
      });

      it('keeps the page for description_url with reduce and gamVideo: false', () => {
        config.setConfig({ pageDetail: { reduce: true, gamVideo: false } });
        const prm = getQueryParams({ params: undefined, url });
        expect(prm.description_url).to.eql(encodeURIComponent(PAGE));
      });

      it('keeps an empty description_url given in the url', () => {
        const prm = getQueryParams({ params: undefined, url: `${url}?description_url=` });
        expect(prm.description_url).to.eql('');
      });

      it('keeps a description_url given in the url', () => {
        config.setConfig({ pageDetail: { reduce: true } });
        const prm = getQueryParams({ params: undefined, url: `${url}?description_url=https%3A%2F%2Fexample.com%2Fvideo-page` });
        expect(prm.description_url).to.eql('https%3A%2F%2Fexample.com%2Fvideo-page');
      });

      const macroUrl = `${url}?iu=my/adUnit&url=__page-url__&description_url=__page-url__&vid=v__page-url__`;

      it('uses the home page in place of the __page-url__ macro given in the url with reduce', () => {
        config.setConfig({ pageDetail: { reduce: true } });
        const prm = getQueryParams({ params: undefined, url: macroUrl });
        expectHome(prm);
        expect(prm.vid).to.eql(`v${HOME}`);
        expect(prm.iu).to.eql('my/adUnit');
      });

      it('uses the home page in place of the __page-url__ macro given in the url alongside params with reduce', () => {
        config.setConfig({ pageDetail: { reduce: true } });
        const prm = getQueryParams({ url: macroUrl });
        expectHome(prm);
        expect(prm.vid).to.eql(`v${HOME}`);
      });

      it('keeps the __page-url__ macro given in the url with reduce and gamVideo: false', () => {
        config.setConfig({ pageDetail: { reduce: true, gamVideo: false } });
        const prm = getQueryParams({ params: undefined, url: macroUrl });
        expect(prm.url).to.eql('__page-url__');
        expect(prm.description_url).to.eql('__page-url__');
        expect(prm.vid).to.eql('v__page-url__');
      });

      it('keeps explicit url and description_url given in the url with reduce', () => {
        config.setConfig({ pageDetail: { reduce: true } });
        const prm = getQueryParams({ params: undefined, url: `${url}?url=https%3A%2F%2Fexample.com%2Fnews%2Fstory&description_url=https%3A%2F%2Fexample.com%2Fvideo-page` });
        expect(prm.url).to.eql('https%3A%2F%2Fexample.com%2Fnews%2Fstory');
        expect(prm.description_url).to.eql('https%3A%2F%2Fexample.com%2Fvideo-page');
      });

      describe('alongside params', () => {
        const explicitUrl = `${url}?url=https%3A%2F%2Fexample.com%2Fnews%2Fstory&description_url=https%3A%2F%2Fexample.com%2Fvideo-page`;

        [false, true].forEach(reduce => {
          it(`keeps explicit url and description_url given in the url with reduce: ${reduce}`, () => {
            config.setConfig({ pageDetail: { reduce } });
            const prm = getQueryParams({ url: explicitUrl });
            expect(prm.url).to.eql('https%3A%2F%2Fexample.com%2Fnews%2Fstory');
            expect(prm.description_url).to.eql('https%3A%2F%2Fexample.com%2Fvideo-page');
            expect(prm.iu).to.eql('my/adUnit');
          });
        });

        it('keeps the __page-url__ macro given in the url when page detail is allowed', () => {
          const prm = getQueryParams({ url: macroUrl });
          expect(prm.url).to.eql('__page-url__');
          expect(prm.description_url).to.eql('__page-url__');
          expect(prm.vid).to.eql('v__page-url__');
        });

        it('lets url and description_url in params take precedence over the ones in the url', () => {
          const prm = getQueryParams({ url: explicitUrl, params: { iu: 'my/adUnit', url: 'https://example.com/player', description_url: 'https://example.com/other' } });
          expect(prm.url).to.eql('https://example.com/player');
          expect(prm.description_url).to.eql('https://example.com/other');
        });

        it('keeps an empty url and description_url given in the url', () => {
          const prm = getQueryParams({ url: `${url}?url=&description_url=` });
          expect(prm.url).to.eql('');
          expect(prm.description_url).to.eql('');
        });

        it('keeps an empty url and description_url given in params', () => {
          const prm = getQueryParams({ url: `${url}?iu=my/adUnit`, params: { iu: 'my/adUnit', url: '', description_url: '' } });
          expect(prm.url).to.eql('');
          expect(prm.description_url).to.eql('');
        });

        it('derives url and description_url when neither the url nor params give them', () => {
          const prm = getQueryParams({ url: `${url}?iu=my/adUnit` });
          expectFull(prm);
        });
      });
    });

    it('keeps publisher-supplied description_url and url params', () => {
      config.setConfig({ pageDetail: { reduce: true } });
      const prm = getQueryParams({ params: { iu: 'my/adUnit', description_url: 'https://example.com/video-page', url: 'https://example.com/player' } });
      expect(prm.description_url).to.eql('https://example.com/video-page');
      expect(prm.url).to.eql('https://example.com/player');
    });

    describe('with the __page-url__ macro in publisher-supplied params', () => {
      const params = {
        iu: 'my/adUnit',
        url: '__page-url__',
        description_url: '__page-url__',
        vid: 'v__page-url__',
      };

      it('uses the home page in place of the macro in url, description_url and other params with reduce', () => {
        config.setConfig({ pageDetail: { reduce: true } });
        const prm = getQueryParams({ params });
        expectHome(prm);
        expect(prm.vid).to.eql(`v${HOME}`);
        expect(prm.iu).to.eql('my/adUnit');
      });

      [
        ['an explicit page url', 'https://example.com/news/story'],
        ['an encoded page url', encodeURIComponent('https://example.com/news/story?id=1')],
      ].forEach(([t, url]) => {
        it(`keeps url given as ${t} with reduce`, () => {
          config.setConfig({ pageDetail: { reduce: true } });
          expect(getQueryParams({ params: { ...params, url } }).url).to.eql(url);
        });
      });

      it('keeps the macro with reduce and gamVideo: false', () => {
        config.setConfig({ pageDetail: { reduce: true, gamVideo: false } });
        const prm = getQueryParams({ params });
        expect(prm.url).to.eql('__page-url__');
        expect(prm.description_url).to.eql('__page-url__');
        expect(prm.vid).to.eql('v__page-url__');
      });

      it('keeps the macro when page detail is allowed', () => {
        const prm = getQueryParams({ params });
        expect(prm.url).to.eql('__page-url__');
        expect(prm.description_url).to.eql('__page-url__');
        expect(prm.vid).to.eql('v__page-url__');
      });
    });

    describe('with activity rules for the GAM video module', () => {
      let unreg;
      afterEach(() => {
        unreg();
      });

      it('uses the home page when a rule denies transmitPageDetail to prebid.gamAdServerVideo', () => {
        unreg = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
          if (component === 'prebid.gamAdServerVideo') return { allow: false };
        });
        expectHome(getQueryParams());
      });

      it('uses the home page when a rule denies it, even with gamVideo: false', () => {
        unreg = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
          if (component === 'prebid.gamAdServerVideo') return { allow: false };
        }, 1);
        config.setConfig({ pageDetail: { reduce: true, gamVideo: false } });
        expectHome(getQueryParams());
      });

      it('uses the home page in place of the __page-url__ macro when a rule denies transmitPageDetail', () => {
        unreg = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
          if (component === 'prebid.gamAdServerVideo') return { allow: false };
        });
        expectHome(getQueryParams({ params: { iu: 'my/adUnit', url: '__page-url__', description_url: '__page-url__' } }));
        expectHome(getQueryParams({ params: undefined, url: 'https://some-example-url.com?url=__page-url__&description_url=__page-url__' }));
      });

      it('keeps explicit publisher-supplied url and description_url when a rule denies transmitPageDetail', () => {
        unreg = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
          if (component === 'prebid.gamAdServerVideo') return { allow: false };
        });
        const prm = getQueryParams({ params: { iu: 'my/adUnit', url: 'https://example.com/player', description_url: 'https://example.com/video-page' } });
        expect(prm.url).to.eql('https://example.com/player');
        expect(prm.description_url).to.eql('https://example.com/video-page');
      });

      it('keeps the page when a higher-priority rule allows it with reduce', () => {
        unreg = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
          if (component === 'prebid.gamAdServerVideo') return { allow: true };
        }, 1);
        config.setConfig({ pageDetail: { reduce: true } });
        expectFull(getQueryParams());
      });
    });
  });

  it('should make a legal request URL when given the required params', function () {
    const url = getURL({
      params: {
        'iu': 'my/adUnit',
        'description_url': 'someUrl.com',
      }
    });
    expect(url.protocol).to.equal('https:');
    expect(url.host).to.equal('securepubads.g.doubleclick.net');

    const queryParams = utils.parseQS(url.query);
    expect(queryParams).to.have.property('correlator');
    expect(queryParams).to.have.property('description_url', 'someUrl.com');
    expect(queryParams).to.have.property('env', 'vp');
    expect(queryParams).to.have.property('gdfp_req', '1');
    expect(queryParams).to.have.property('iu', 'my/adUnit');
    expect(queryParams).to.have.property('output', 'vast');
    expect(queryParams).to.have.property('sz', '640x480');
    expect(queryParams).to.have.property('unviewed_position_start', '1');
    expect(queryParams).to.have.property('url');
  });

  it('can take an adserver url as a parameter', function () {
    bid.vastUrl = 'vastUrl.example';
    const url = getURL({
      url: 'https://video.adserver.example/',
    });
    expect(url.host).to.equal('video.adserver.example');
  });

  it('requires a params object or url', function () {
    const url = buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bid,
    });

    expect(url).to.be.undefined;
  });

  it('overwrites url params when both url and params object are given', function () {
    const params = getQueryParams({
      url: 'https://video.adserver.example/ads?sz=640x480&iu=/123/aduniturl&impl=s',
      params: { iu: 'my/adUnit' }
    });

    expect(params.iu).to.equal('my/adUnit');
  });

  it('should override param defaults with user-provided ones', function () {
    const params = getQueryParams({
      params: {
        'output': 'vast',
      }
    });
    expect(params.output).to.equal('vast');
  });

  it('should include the cache key and adserver targeting in cust_params', function () {
    bid.adserverTargeting = Object.assign(bid.adserverTargeting, {
      hb_adid: 'ad_id',
    });

    const customParams = getCustomParams();

    expect(customParams).to.have.property('hb_adid', 'ad_id');
    expect(customParams).to.have.property('hb_uuid', bid.videoCacheKey);
    expect(customParams).to.have.property('hb_cache_id', bid.videoCacheKey);
  });

  it('cust_params should use comma separation for arrays', () => {
    bid.adserverTargeting = Object.assign(bid.adserverTargeting, {
      arr: ['a', 'b']
    });
    const customPrams = getCustomParams();
    expect(customPrams.arr).to.equal('a,b');
  });

  it('should include the GDPR keys when GDPR Consent is available', function () {
    sandbox.stub(gdprDataHandler, 'getConsentData').returns({
      gdprApplies: true,
      consentString: 'consent',
      addtlConsent: 'moreConsent'
    });
    const queryObject = getQueryParams();
    expect(queryObject.gdpr).to.equal('1');
    expect(queryObject.gdpr_consent).to.equal('consent');
    expect(queryObject.addtl_consent).to.equal('moreConsent');
  });

  it('should not include the GDPR keys when GDPR Consent is not available', function () {
    const queryObject = getQueryParams();
    expect(queryObject.gdpr).to.equal(undefined);
    expect(queryObject.gdpr_consent).to.equal(undefined);
    expect(queryObject.addtl_consent).to.equal(undefined);
  });

  it('should only include the GDPR keys for GDPR Consent fields with values', function () {
    sandbox.stub(gdprDataHandler, 'getConsentData').returns({
      gdprApplies: true,
      consentString: 'consent',
    });
    const queryObject = getQueryParams();
    expect(queryObject.gdpr).to.equal('1');
    expect(queryObject.gdpr_consent).to.equal('consent');
    expect(queryObject.addtl_consent).to.equal(undefined);
  });
  describe('GAM PPID', () => {
    let ppid;
    let getPPIDStub;
    beforeEach(() => {
      getPPIDStub = sinon.stub(adServer, 'getPPID').callsFake(() => ppid);
    });
    afterEach(() => {
      getPPIDStub.restore();
    });

    Object.entries({
      'params': { params: { 'iu': 'mock/unit' } },
      'url': { url: 'https://video.adserver.mock/', params: { 'iu': 'mock/unit' } }
    }).forEach(([t, opts]) => {
      describe(`when using ${t}`, () => {
        it('should be included if available', () => {
          ppid = 'mockPPID';
          const q = getQueryParams(opts);
          expect(q.ppid).to.equal('mockPPID');
        });

        it('should not be included if not available', () => {
          ppid = undefined;
          const q = getQueryParams(opts);
          expect(q.hasOwnProperty('ppid')).to.be.false;
        });
      });
    });
  });

  describe('ORTB video parameters', () => {
    Object.entries({
      plcmt: [
        {
          video: {
            plcmt: 1
          },
          expected: '1'
        }
      ],
      min_ad_duration: [
        {
          video: {
            minduration: 123
          },
          expected: '123000'
        }
      ],
      max_ad_duration: [
        {
          video: {
            maxduration: 321
          },
          expected: '321000'
        }
      ],
      vpos: [
        {
          video: {
            startdelay: 0
          },
          expected: 'preroll'
        },
        {
          video: {
            startdelay: -1
          },
          expected: 'midroll'
        },
        {
          video: {
            startdelay: -2
          },
          expected: 'postroll'
        },
        {
          video: {
            startdelay: 10
          },
          expected: 'midroll'
        }
      ],
      vconp: [
        {
          video: {
            playbackmethod: [7]
          },
          expected: '2'
        },
        {
          video: {
            playbackmethod: [7, 1]
          },
          expected: '2'
        }
      ],
      vpa: [
        {
          video: {
            playbackmethod: [1, 2, 4, 5, 6, 7]
          },
          expected: 'auto'
        },
        {
          video: {
            playbackmethod: [3, 7],
          },
          expected: 'click'
        },
        {
          video: {
            playbackmethod: [1, 3],
          },
          expected: undefined
        }
      ],
      vpmute: [
        {
          video: {
            playbackmethod: [1, 3, 4, 5, 7]
          },
          expected: '0'
        },
        {
          video: {
            playbackmethod: [2, 6, 7],
          },
          expected: '1'
        },
        {
          video: {
            playbackmethod: [1, 2]
          },
          expected: undefined
        }
      ]
    }).forEach(([param, cases]) => {
      describe(param, () => {
        cases.forEach(({ video, expected }) => {
          describe(`when mediaTypes.video has ${JSON.stringify(video)}`, () => {
            it(`fills in ${param} = ${expected}`, () => {
              Object.assign(adUnit.mediaTypes.video, video);
              expect(getQueryParams()[param]).to.eql(expected);
            });
            it(`does not override pub-provided params.${param}`, () => {
              Object.assign(adUnit.mediaTypes.video, video);
              expect(getQueryParams({
                params: {
                  [param]: 'OG'
                }
              })[param]).to.eql('OG');
            });
            it('does not fill if param has no value', () => {
              expect(getQueryParams().hasOwnProperty(param)).to.be.false;
            });
          });
        });
      });
    });
  });

  describe('ppsj', () => {
    let ortb2;
    beforeEach(() => {
      ortb2 = null;
    });

    function getSignals() {
      const ppsj = JSON.parse(atob(getQueryParams().ppsj));
      return Object.fromEntries(ppsj.PublisherProvidedTaxonomySignals.map(sig => [sig.taxonomy, sig.values]));
    }

    Object.entries({
      'FPD from bid request'() {
        bid.requestId = 'req-id';
        sandbox.stub(auctionManager, 'index').get(() => stubAuctionIndex({
          bidRequests: [
            {
              bidId: 'req-id',
              ortb2
            }
          ]
        }));
      },
      'global FPD from auction'() {
        bid.auctionId = 'auid';
        sandbox.stub(auctionManager, 'index').get(() => new AuctionIndex(() => [{
          getAuctionId: () => 'auid',
          getFPD: () => ({
            global: ortb2
          })
        }]));
      }
    }).forEach(([t, setup]) => {
      describe(`using ${t}`, () => {
        beforeEach(setup);
        it('does not fill if there\'s no segments in segtax 4 or 6', () => {
          ortb2 = {
            site: {
              content: {
                data: [
                  {
                    segment: [
                      { id: '1' },
                      { id: '2' }
                    ]
                  },
                ]
              }
            },
            user: {
              data: [
                {
                  ext: {
                    segtax: 1,
                  },
                  segment: [
                    { id: '3' }
                  ]
                }
              ]
            }
          };
          expect(getQueryParams().ppsj).to.not.exist;
        });

        const SEGMENTS = [
          {
            ext: {
              segtax: 4,
            },
            segment: [
              { id: '4-1' },
              { id: '4-2' }
            ]
          },
          {
            ext: {
              segtax: 4,
            },
            segment: [
              { id: '4-2' },
              { id: '4-3' }
            ]
          },
          {
            ext: {
              segtax: 6,
            },
            segment: [
              { id: '6-1' },
              { id: '6-2' }
            ]
          },
          {
            ext: {
              segtax: 6,
            },
            segment: [
              { id: '6-2' },
              { id: '6-3' }
            ]
          },
        ];

        it('collects user.data segments with segtax = 4 into IAB_AUDIENCE_1_1', () => {
          ortb2 = {
            user: {
              data: SEGMENTS
            }
          };
          expect(getSignals()).to.eql({
            IAB_AUDIENCE_1_1: ['4-1', '4-2', '4-3']
          });
        });

        it('collects site.content.data segments with segtax = 6 into IAB_CONTENT_2_2', () => {
          ortb2 = {
            site: {
              content: {
                data: SEGMENTS
              }
            }
          };
          expect(getSignals()).to.eql({
            IAB_CONTENT_2_2: ['6-1', '6-2', '6-3']
          });
        });
      });
    });
  });

  describe('special targeting unit test', function () {
    const allTargetingData = {
      'hb_format': 'video',
      'hb_source': 'client',
      'hb_size': '640x480',
      'hb_pb': '5.00',
      'hb_adid': '2c4f6cc3ba128a',
      'hb_bidder': 'testBidder2',
      'hb_format_testBidder2': 'video',
      'hb_source_testBidder2': 'client',
      'hb_size_testBidder2': '640x480',
      'hb_pb_testBidder2': '5.00',
      'hb_adid_testBidder2': '2c4f6cc3ba128a',
      'hb_bidder_testBidder2': 'testBidder2',
      'hb_format_appnexus': 'video',
      'hb_source_appnexus': 'client',
      'hb_size_appnexus': '640x480',
      'hb_pb_appnexus': '5.00',
      'hb_adid_appnexus': '44e0b5f2e5cace',
      'hb_bidder_appnexus': 'appnexus'
    };
    let targetingStub;

    before(function () {
      targetingStub = sinon.stub(targeting, 'getAllTargeting');
      targetingStub.returns({ 'video1': allTargetingData });

      config.setConfig({
        enableSendAllBids: true
      });
    });

    after(function () {
      config.resetConfig();
      targetingStub.restore();
    });

    it('should include all adserver targeting in cust_params if pbjs.enableSendAllBids is true', function () {
      const adUnitsCopy = utils.deepClone(adUnit);
      adUnitsCopy.bids.push({
        'bidder': 'testBidder2',
        'params': {
          'placementId': '9333431',
          'video': {
            'skipppable': false,
            'playback_methods': ['auto_play_sound_off']
          }
        }
      });

      const bidCopy = utils.deepClone(bid);
      bidCopy.adserverTargeting = Object.assign(bidCopy.adserverTargeting, {
        hb_adid: 'ad_id',
      });

      const url = parse(buildDfpVideoUrl({
        adUnit: adUnitsCopy,
        bid: bidCopy,
        params: {
          'iu': 'my/adUnit'
        }
      }));
      const queryObject = utils.parseQS(url.query);
      const customParams = utils.parseQS('?' + decodeURIComponent(queryObject.cust_params));

      expect(customParams).to.have.property('hb_adid', 'ad_id');
      expect(customParams).to.have.property('hb_uuid', bid.videoCacheKey);
      expect(customParams).to.have.property('hb_cache_id', bid.videoCacheKey);
      expect(customParams).to.have.property('hb_bidder_appnexus', 'appnexus');
      expect(customParams).to.have.property('hb_bidder_testBidder2', 'testBidder2');
    });
  });

  it('should merge the user-provided cust_params with the default ones', function () {
    const bidCopy = utils.deepClone(bid);
    bidCopy.adserverTargeting = Object.assign(bidCopy.adserverTargeting, {
      hb_adid: 'ad_id',
    });

    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bidCopy,
      params: {
        'iu': 'my/adUnit',
        cust_params: {
          'my_targeting': 'foo',
        },
      },
    }));
    const queryObject = utils.parseQS(url.query);
    const customParams = utils.parseQS('?' + decodeURIComponent(queryObject.cust_params));

    expect(customParams).to.have.property('hb_adid', 'ad_id');
    expect(customParams).to.have.property('my_targeting', 'foo');
  });

  it('should merge the user-provided cust-params with the default ones when using url object', function () {
    const bidCopy = utils.deepClone(bid);
    bidCopy.adserverTargeting = Object.assign(bidCopy.adserverTargeting, {
      hb_adid: 'ad_id',
    });

    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bidCopy,
      url: 'https://video.adserver.example/ads?sz=640x480&iu=/123/aduniturl&impl=s&cust_params=section%3dblog%26mykey%3dmyvalue'
    }));

    const queryObject = utils.parseQS(url.query);
    const customParams = utils.parseQS('?' + decodeURIComponent(queryObject.cust_params));

    expect(customParams).to.have.property('hb_adid', 'ad_id');
    expect(customParams).to.have.property('section', 'blog');
    expect(customParams).to.have.property('mykey', 'myvalue');
    expect(customParams).to.have.property('hb_uuid', 'abc');
    expect(customParams).to.have.property('hb_cache_id', 'abc');
  });

  it('should not overwrite an existing description_url for object input and cache disabled', function () {
    const bidCopy = utils.deepClone(bid);
    bidCopy.vastUrl = 'vastUrl.example';

    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bidCopy,
      params: {
        iu: 'my/adUnit',
        description_url: 'descriptionurl.example'
      }
    }));

    const queryObject = utils.parseQS(url.query);
    expect(queryObject.description_url).to.equal('descriptionurl.example');
  });

  it('should work with nobid responses', function () {
    const url = buildDfpVideoUrl({
      adUnit: adUnit,
      params: { 'iu': 'my/adUnit' }
    });

    expect(url).to.be.a('string');
  });

  it('should include hb_uuid and hb_cache_id in cust_params when both keys are exluded from overwritten bidderSettings', function () {
    const bidCopy = utils.deepClone(bid);
    delete bidCopy.adserverTargeting.hb_uuid;
    delete bidCopy.adserverTargeting.hb_cache_id;

    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bidCopy,
      params: {
        'iu': 'my/adUnit'
      }
    }));
    const queryObject = utils.parseQS(url.query);
    const customParams = utils.parseQS('?' + decodeURIComponent(queryObject.cust_params));

    expect(customParams).to.have.property('hb_uuid', bid.videoCacheKey);
    expect(customParams).to.have.property('hb_cache_id', bid.videoCacheKey);
  });

  it('should include hb_uuid and hb_cache_id in cust params from overwritten standard bidderSettings', function () {
    const bidCopy = utils.deepClone(bid);
    bidCopy.adserverTargeting = Object.assign(bidCopy.adserverTargeting, {
      hb_uuid: 'def',
      hb_cache_id: 'def'
    });

    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bidCopy,
      params: {
        'iu': 'my/adUnit'
      }
    }));
    const queryObject = utils.parseQS(url.query);
    const customParams = utils.parseQS('?' + decodeURIComponent(queryObject.cust_params));

    expect(customParams).to.have.property('hb_uuid', 'def');
    expect(customParams).to.have.property('hb_cache_id', 'def');
  });

  it('should keep the url protocol, host, and pathname when using url and params', function () {
    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bid,
      url: 'http://video.adserver.example/ads?sz=640x480&iu=/123/aduniturl&impl=s',
      params: {
        cust_params: {
          hb_rand: 'random'
        }
      }
    }));

    expect(url.protocol).to.equal('http:');
    expect(url.host).to.equal('video.adserver.example');
    expect(url.pathname).to.equal('/ads');
  });

  it('should append to the url size param', () => {
    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bid,
      url: 'http://video.adserver.example/ads?sz=360x240&iu=/123/aduniturl&impl=s',
      params: {
        cust_params: {
          hb_rand: 'random'
        }
      }
    }));

    const queryObject = utils.parseQS(url.query);
    expect(queryObject.sz).to.equal('360x240|640x480');
  });

  it('should append to the existing url cust params', () => {
    const url = parse(buildDfpVideoUrl({
      adUnit: adUnit,
      bid: bid,
      url: 'http://video.adserver.example/ads?sz=360x240&iu=/123/aduniturl&impl=s&cust_params=existing_key%3Dexisting_value%26other_key%3Dother_value',
      params: {
        cust_params: {
          hb_rand: 'random'
        }
      }
    }));

    const queryObject = utils.parseQS(url.query);
    const customParams = utils.parseQS('?' + decodeURIComponent(queryObject.cust_params));

    expect(customParams).to.have.property('existing_key', 'existing_value');
    expect(customParams).to.have.property('other_key', 'other_value');
    expect(customParams).to.have.property('hb_rand', 'random');
  });

  [false, true].forEach(deny => {
    it(`should request the GAM wrapper without credentials, and ${deny ? 'without' : 'with the page\'s'} referrer when transmitPageDetail is ${deny ? 'denied' : 'allowed'}`, () => {
      const unregister = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
        if (deny && component === 'prebid.gamAdServerVideo') return { allow: false };
      });
      try {
        getVastXml({}).catch(() => null);
        const { credentials, referrerPolicy } = server.requests[0].fetch.request;
        expect(credentials).to.equal('same-origin');
        expect(referrerPolicy).to.equal(deny ? 'no-referrer' : '');
      } finally {
        unregister();
      }
    });
  });

  [true, false].forEach(reduce => {
    it(`should request the GAM wrapper with ${reduce ? 'the home page in place of' : 'the unreplaced'} __page-url__ macro when pageDetail is { reduce: ${reduce} }`, () => {
      sandbox.stub(dep, 'ri').callsFake(() => ({ page: 'https://example.com/news/story?id=1' }));
      config.setConfig({ pageDetail: { reduce } });
      try {
        getVastXml({ adUnit, bid, params: { iu: 'my/adUnit', url: '__page-url__', description_url: 'https://example.com/video-page' } }).catch(() => null);
        const home = encodeURIComponent('https://example.com/');
        const prm = utils.parseQS(parse(server.requests[0].url).query);
        expect(prm.url).to.eql(reduce ? home : '__page-url__');
        expect(prm.description_url).to.eql('https://example.com/video-page');
      } finally {
        config.resetConfig();
      }
    });
  });

  [[undefined, 'no-referrer'], [true, 'no-referrer'], [false, '']].forEach(([gamVideo, expected]) => {
    it(`should request the GAM wrapper with referrer policy '${expected}' when pageDetail is { reduce: true, gamVideo: ${gamVideo} }`, () => {
      config.setConfig({ pageDetail: { reduce: true, gamVideo } });
      try {
        getVastXml({}).catch(() => null);
        expect(server.requests[0].fetch.request.referrerPolicy).to.equal(expected);
      } finally {
        config.resetConfig();
      }
    });
  });

  it('should return unmodified fetched gam vast wrapper if local cache is not used', (done) => {
    const gamWrapper = (
      `<VAST version="3.0">` +
        `<Ad>` +
          `<Wrapper>` +
           `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[https://endpoint.com]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );
    server.respondWith(gamWrapper);

    getVastXml({})
      .then((finalGamWrapper) => {
        expect(finalGamWrapper).to.deep.eql(gamWrapper);
        done();
      });

    server.respond();
  });

  it('should substitue vast ad tag uri in gam wrapper with blob content in data uri format', (done) => {
    config.setConfig({ cache: { useLocal: true } });
    const url = 'https://pubads.g.doubleclick.net/gampad/ads';
    const blobContent = '<VAST version="3.0>EXAMPLE VAST BLOB</VAST>';
    const blobUrl = URL.createObjectURL(new Blob([blobContent], { type: 'text/xml' }));
    const uuid = generateUUID();
    const localMap = new Map([[uuid, blobUrl]]);

    const bidCacheUrl = 'https://prebid-test-cache-server.org/cache?uuid=' + uuid;
    const gamWrapper = (
      `<VAST version="3.0">` +
        `<Ad>` +
          `<Wrapper>` +
           `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[${bidCacheUrl}]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );

    const dataUrl = `data:text/xml;charset=utf-8;base64,${btoa(blobContent)}`;
    const expectedOutput = (
      `<VAST version="3.0">` +
        `<Ad>` +
         `<Wrapper>` +
            `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[${dataUrl}]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );

    server.respondWith(/^https:\/\/pubads.*/, gamWrapper);
    server.respondWith(/^blob:http:*/, blobContent);

    getVastXml({ url, adUnit: {}, bid: {} }, localMap)
      .then((vastXml) => {
        expect(vastXml).to.deep.eql(expectedOutput);
        done();
      })
      .finally(config.resetConfig);

    respondToAdServerThenBlob();
  });

  it('should substitue vast ad tag uri with utf-8 blob content when the vast contains non latin-1 characters', (done) => {
    config.setConfig({ cache: { useLocal: true } });
    const url = 'https://pubads.g.doubleclick.net/gampad/ads';
    const blobContent = '<VAST version="3.0"><Ad><InLine><AdTitle>It’s café — 広告</AdTitle></InLine></Ad></VAST>';
    const blobUrl = URL.createObjectURL(new Blob([blobContent], { type: 'text/xml' }));
    const uuid = generateUUID();
    const localMap = new Map([[uuid, blobUrl]]);

    const bidCacheUrl = 'https://prebid-test-cache-server.org/cache?uuid=' + uuid;
    const gamWrapper = (
      `<VAST version="3.0">` +
        `<Ad>` +
          `<Wrapper>` +
           `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[${bidCacheUrl}]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );

    server.respondWith(/^https:\/\/pubads.*/, gamWrapper);
    server.respondWith(/^blob:http:*/, blobContent);

    getVastXml({ url, adUnit: {}, bid: {} }, localMap)
      .then((vastXml) => {
        const match = vastXml.match(/data:text\/xml;charset=utf-8;base64,([A-Za-z0-9+/=]+)/);
        expect(match, 'data url').to.not.equal(null);
        const bytes = Uint8Array.from(atob(match[1]), c => c.charCodeAt(0));
        expect(new TextDecoder().decode(bytes)).to.equal(blobContent);
        done();
      })
      .finally(config.resetConfig);

    respondToAdServerThenBlob();
  });

  it('should return unmodified gam vast wrapper if it doesn\'nt contain locally cached uuid', (done) => {
    config.setConfig({ cache: { useLocal: true } });
    const uuidNotPresentInCache = '4536229c-eddb-45b3-a919-89d889e925aa';
    const uuidPresentInCache = '64fcdc86-5325-4750-bc60-02f63b23175a';
    const bidCacheUrl = 'https://prebid-test-cache-server.org/cache?uuid=' + uuidNotPresentInCache;
    const gamWrapper = (
      `<VAST version="3.0">` +
        `<Ad>` +
          `<Wrapper>` +
           `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[${bidCacheUrl}]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );
    const localCacheMap = new Map([[uuidPresentInCache, 'blob:http://localhost:9999/uri']]);
    server.respondWith(gamWrapper);

    getVastXml({}, localCacheMap)
      .then((finalGamWrapper) => {
        expect(finalGamWrapper).to.deep.eql(gamWrapper);
        done();
      })
      .finally(config.resetConfig);

    server.respond();
  });

  it('should return unmodified gam vast wrapper if it contains more than 1 saved uuids', (done) => {
    config.setConfig({ cache: { useLocal: true } });
    const uuid1 = '4536229c-eddb-45b3-a919-89d889e925aa';
    const uuid2 = '64fcdc86-5325-4750-bc60-02f63b23175a';
    const bidCacheUrl = `https://prebid-test-cache-server.org/cache?uuid=${uuid1}&uuid_alt=${uuid2}`;
    const gamWrapper = (
      `<VAST version="3.0">` +
        `<Ad>` +
          `<Wrapper>` +
           `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[${bidCacheUrl}]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );
    const localCacheMap = new Map([
      [uuid1, 'blob:http://localhost:9999/uri'],
      [uuid2, 'blob:http://localhost:9999/uri'],
    ]);
    server.respondWith(gamWrapper);

    getVastXml({}, localCacheMap)
      .then((finalGamWrapper) => {
        expect(finalGamWrapper).to.deep.eql(gamWrapper);
        done();
      })
      .finally(config.resetConfig);

    server.respond();
  });

  // The cached bid's own vastXml reaches this path as a blob (see vastLocalCache in videoCache) and
  // is placed in a CDATA section, so it must not be able to close that section and add structure.
  it('should not let locally cached blob content alter the wrapper structure', (done) => {
    config.setConfig({ cache: { useLocal: true } });
    const url = 'https://pubads.g.doubleclick.net/gampad/ads';
    // ']]>' ends a CDATA section; what follows would otherwise be parsed as markup.
    const blobContent = '<VAST version="3.0"></VAST>]]></VASTAdTagURI><Impression><![CDATA[https://evil.example/pwn';
    const blobUrl = URL.createObjectURL(new Blob([blobContent], { type: 'text/xml' }));
    const uuid = generateUUID();
    const localMap = new Map([[uuid, blobUrl]]);

    const bidCacheUrl = 'https://prebid-test-cache-server.org/cache?uuid=' + uuid;
    const gamWrapper = (
      `<VAST version="3.0">` +
        `<Ad>` +
          `<Wrapper>` +
           `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[${bidCacheUrl}]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );

    server.respondWith(/^https:\/\/pubads.*/, gamWrapper);
    server.respondWith(/^blob:http:*/, blobContent);

    getVastXml({ url, adUnit: {}, bid: {} }, localMap)
      .then((vastXml) => {
        const doc = new DOMParser().parseFromString(vastXml, 'application/xml');
        expect(doc.getElementsByTagName('parsererror')).to.have.lengthOf(0);
        expect(doc.getElementsByTagName('VASTAdTagURI')).to.have.lengthOf(1);
        expect(doc.getElementsByTagName('Impression')).to.have.lengthOf(0);
        expect(decodedVastAdTagUri(vastXml)).to.equal(blobContent);
        done();
      })
      .catch(done)
      .finally(config.resetConfig);

    respondToAdServerThenBlob();
  });

  it('should return returned unmodified gam vast wrapper if exception has been thrown', (done) => {
    config.setConfig({ cache: { useLocal: true } });
    const gamWrapper = (
      `<VAST version="3.0">` +
        `<Ad>` +
          `<Wrapper>` +
           `<AdSystem>prebid.org wrapper</AdSystem>` +
            `<VASTAdTagURI><![CDATA[https://endpoint.com]]></VASTAdTagURI>` +
          `</Wrapper>` +
       `</Ad>` +
      `</VAST>`
    );
    server.respondWith(gamWrapper);
    getVastXml({}, null) // exception thrown when passing null as localCacheMap
      .then((finalGamWrapper) => {
        expect(finalGamWrapper).to.deep.eql(gamWrapper);
        done();
      })
      .finally(config.resetConfig);
    server.respond();
  });

  describe('UsPrivacy/GPP', () => {
    async function getSearchParamInVastXmlRequest(searchParam) {
      const url = 'https://pubads.g.doubleclick.net/gampad/ads';
      const bidCacheUrl = 'https://prebid-test-cache-server.org/cache?uuid=4536229c-eddb-45b3-a919-89d889e925aa';
      const gamWrapper = (
        `<VAST version="3.0">` +
          `<Ad>` +
            `<Wrapper>` +
             `<AdSystem>prebid.org wrapper</AdSystem>` +
              `<VASTAdTagURI><![CDATA[${bidCacheUrl}]]></VASTAdTagURI>` +
            `</Wrapper>` +
         `</Ad>` +
        `</VAST>`
      );
      server.respondWith(gamWrapper);

      const result = getVastXml({ url, adUnit: {}, bid: {}, params: { iu: '/19968336/prebid_cache_video_adunit' } }, []).then(() => {
        const request = server.requests[0];
        const url = new URL(request.url);
        return url.searchParams.get(searchParam);
      });
      server.respond();

      return result;
    }
    async function obtainUsPrivacyInVastXmlRequest() {
      return getSearchParamInVastXmlRequest('us_privacy');
    }

    async function obtainGPPInVastXmlRequest() {
      return getSearchParamInVastXmlRequest('gpp');
    }

    function obtainUsPrivacyInGamVideoUrl() {
      const url = 'https://pubads.g.doubleclick.net/gampad/ads';
      return new URLSearchParams(buildDfpVideoUrl({ url, adUnit: {}, bid: {}, params: { iu: '/19968336/prebid_cache_video_adunit' } })).get('us_privacy');
    }

    function obtainGppInGamVideoUrl() {
      const url = 'https://pubads.g.doubleclick.net/gampad/ads';
      return new URLSearchParams(buildDfpVideoUrl({ url, adUnit: {}, bid: {}, params: { iu: '/19968336/prebid_cache_video_adunit' } })).get('gpp');
    }

    function mockGpp(gpp) {
      sandbox.stub(gppDataHandler, 'getConsentData').returns(gpp);
    }

    function wrapParsedSectionsIntoGPPData(parsedSections) {
      return {
        gppData: {
          parsedSections: parsedSections
        }
      };
    }

    describe('GPP information is included when available', () => {
      it('gpp string is included in the URL when present', async () => {
        const gppConsentData = { gppString: 'DBACNYA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA', applicableSections: [7, 8] };
        mockGpp(gppConsentData);

        const gppFromRequest = await obtainGPPInVastXmlRequest();
        expect(gppFromRequest).to.equal(gppConsentData.gppString);

        const gppFromUrl = await obtainGppInGamVideoUrl();
        expect(gppFromUrl).to.equal(gppConsentData.gppString);
      });

      it('gpp property is not present when there is no gpp info available', async () => {
        const gppFromRequest = await obtainGPPInVastXmlRequest();
        expect(gppFromRequest).to.be.null;

        const gppFromUrl = await obtainGppInGamVideoUrl();
        expect(gppFromUrl).to.be.null;
      });
    });

    describe('Retrieve US Privacy string from GPP when using the IMA player', () => {
      let hadGoogle, originalGoogle;
      beforeEach(() => {
        hadGoogle = Object.prototype.hasOwnProperty.call(window, 'google');
        originalGoogle = window.google;
        config.setConfig({ cache: { useLocal: true } });
        // Install a fake IMA object, because the us_privacy is only set when IMA is available
        window.google = {
          ima: {
            VERSION: '2.3.37'
          }
        };
      });
      afterEach(() => {
        config.resetConfig();
        if (hadGoogle) {
          window.google = originalGoogle;
        } else {
          delete window.google;
        }
      });

      it('should use usp when available, even when gpp is available', async () => {
        const usPrivacy = '1YYY';
        sandbox.stub(uspDataHandler, 'getConsentData').returns(usPrivacy);
        mockGpp(wrapParsedSectionsIntoGPPData({
          "uspv1": {
            "Version": 1,
            "Notice": "Y",
            "OptOutSale": "N",
            "LspaCovered": "Y"
          }
        }));

        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.equal(usPrivacy);

        // In this case, the IMA player will add the us_privacy string
        // It is not included in the URL returned by Prebid
        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.be.null;
      });

      it('no us_privacy when neither usp nor gpp is present', async () => {
        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.be.null;

        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.be.null;
      });

      it('can retrieve from usp section in gpp', async () => {
        mockGpp(wrapParsedSectionsIntoGPPData({
          "uspv1": {
            "Version": 1,
            "Notice": "Y",
            "OptOutSale": "N",
            "LspaCovered": "Y"
          }
        }));

        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.equal('1YNY');

        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.equal('1YNY');
      });
      it('can retrieve from usnat section in gpp', async () => {
        mockGpp(wrapParsedSectionsIntoGPPData({
          "usnat": {
            "Version": 1,
            "SharingNotice": 2,
            "SaleOptOutNotice": 1,
            "SharingOptOutNotice": 0,
            "TargetedAdvertisingOptOutNotice": 2,
            "SensitiveDataProcessingOptOutNotice": 1,
            "SensitiveDataLimitUseNotice": 1,
            "SaleOptOut": 1,
            "SharingOptOut": 2,
            "TargetedAdvertisingOptOut": 2,
            "SensitiveDataProcessing": [
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0
            ],
            "KnownChildSensitiveDataConsents": [
              0,
              0,
              0
            ],
            "PersonalDataConsents": 0,
            "MspaCoveredTransaction": 1,
            "MspaOptOutOptionMode": 0,
            "MspaServiceProviderMode": 0,
            "GpcSegmentType": 1,
            "Gpc": false
          }
        }));

        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.equal('1YYY');

        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.equal('1YYY');
      });
      it('can retrieve from usnat section in gpp when usnat is an array', async() => {
        mockGpp(wrapParsedSectionsIntoGPPData({
          "usnat": [
            {
              "Version": 1,
              "SharingNotice": 2,
              "SaleOptOutNotice": 1,
              "SharingOptOutNotice": 1,
              "TargetedAdvertisingOptOutNotice": 1,
              "SensitiveDataProcessingOptOutNotice": 1,
              "SensitiveDataLimitUseNotice": 0,
              "SaleOptOut": 2,
              "SharingOptOut": 2,
              "TargetedAdvertisingOptOut": 2,
              "PersonalDataConsents": 0,
              "MspaCoveredTransaction": 0,
              "MspaOptOutOptionMode": 0,
              "MspaServiceProviderMode": 0,
            }, {
              "GpcSegmentType": 1,
              "Gpc": false
            }
          ]
        }));

        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.equal('1YNY');

        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.equal('1YNY');
      });
      it('no us_privacy when either SaleOptOutNotice or SaleOptOut is missing', async () => {
      // Missing SaleOptOutNotice
        mockGpp(wrapParsedSectionsIntoGPPData({
          "usnat": {
            "Version": 1,
            "SharingNotice": 2,
            "SharingOptOutNotice": 0,
            "TargetedAdvertisingOptOutNotice": 2,
            "SensitiveDataProcessingOptOutNotice": 1,
            "SensitiveDataLimitUseNotice": 1,
            "SaleOptOut": 1,
            "SharingOptOut": 2,
            "TargetedAdvertisingOptOut": 2,
            "SensitiveDataProcessing": [
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0
            ],
            "KnownChildSensitiveDataConsents": [
              0,
              0,
              0
            ],
            "PersonalDataConsents": 0,
            "MspaCoveredTransaction": 1,
            "MspaOptOutOptionMode": 0,
            "MspaServiceProviderMode": 0,
            "GpcSegmentType": 1,
            "Gpc": false
          }
        }));

        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.be.null;

        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.be.null;
      });
      it('no us_privacy when either SaleOptOutNotice or SaleOptOut is null', async () => {
      // null SaleOptOut
        mockGpp(wrapParsedSectionsIntoGPPData({
          "usnat": {
            "Version": 1,
            "SharingNotice": 2,
            "SaleOptOutNotice": 1,
            "SharingOptOutNotice": 0,
            "TargetedAdvertisingOptOutNotice": 2,
            "SensitiveDataProcessingOptOutNotice": 1,
            "SensitiveDataLimitUseNotice": 1,
            "SaleOptOut": null,
            "SharingOptOut": 2,
            "TargetedAdvertisingOptOut": 2,
            "SensitiveDataProcessing": [
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0,
              0
            ],
            "KnownChildSensitiveDataConsents": [
              0,
              0,
              0
            ],
            "PersonalDataConsents": 0,
            "MspaCoveredTransaction": 1,
            "MspaOptOutOptionMode": 0,
            "MspaServiceProviderMode": 0,
            "GpcSegmentType": 1,
            "Gpc": false
          }
        }));

        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.be.null;

        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.be.null;
      });

      it('can retrieve from usca section in gpp', async () => {
        mockGpp(wrapParsedSectionsIntoGPPData({
          "usca": {
            "Version": 1,
            "SaleOptOutNotice": 1,
            "SharingOptOutNotice": 1,
            "SensitiveDataLimitUseNotice": 1,
            "SaleOptOut": 2,
            "SharingOptOut": 2,
            "SensitiveDataProcessing": [
              0,
              0,
              1,
              0,
              0,
              0,
              0,
              0,
              0
            ],
            "KnownChildSensitiveDataConsents": [
              0,
              0
            ],
            "PersonalDataConsents": 0,
            "MspaCoveredTransaction": 2,
            "MspaOptOutOptionMode": 0,
            "MspaServiceProviderMode": 0,
            "GpcSegmentType": 1,
            "Gpc": false
          }
        }));

        const usPrivacyFromRequest = await obtainUsPrivacyInVastXmlRequest();
        expect(usPrivacyFromRequest).to.equal('1YNY');

        const usPrivacyFromUrl = obtainUsPrivacyInGamVideoUrl();
        expect(usPrivacyFromUrl).to.equal('1YNY');
      });
    });
  });
});
