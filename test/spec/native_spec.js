import { expect } from 'chai';
import {
  fireNativeTrackers,
  nativeBidIsValid,
  getAssetMessage,
  getAllAssetsMessage,
  toLegacyResponse,
  decorateAdUnitsWithNativeParams,
  isOpenRTBBidRequestValid,
  isNativeOpenRTBBidValid,
  toOrtbNativeRequest,
  toOrtbNativeResponse,
  legacyPropertiesToOrtbNative,
  fireImpressionTrackers,
  fireClickTrackers,
  setNativeResponseProperties, getNativeRenderingData,
  convertOrtbRequestToProprietaryNative, fromOrtbNativeRequest
} from 'src/native.js';

import { stubAuctionIndex } from '../helpers/indexStub.js';
import { auctionManager } from '../../src/auctionManager.js';
import { getRenderingData } from '../../src/adRendering.js';
import { getCreativeDefaultRendererSource, PUC_MIN_VERSION } from '../../src/creativeRenderers.js';
import { deepSetValue } from '../../src/utils.js';
import * as pixels from '../../src/utils/pixels.js';
import { EVENT_TYPE_IMPRESSION, TRACKER_METHOD_IMG, TRACKER_METHOD_JS } from 'src/eventTrackers.js';
const utils = require('src/utils');

const bid = {
  adId: '123',
  adUnitId: 'au',
  bidder: 'testBidder',
  native: {
    title: 'Native Creative',
    body: 'Cool description great stuff',
    cta: 'Do it',
    image: {
      url: 'http://cdn.example.com/p/creative-image/image.png',
      height: 83,
      width: 127,
    },
    icon: {
      url: 'http://cdn.example.com/p/creative-image/icon.jpg',
      height: 742,
      width: 989,
    },
    sponsoredBy: 'AppNexus',
    clickUrl: 'https://www.link.example',
    clickTrackers: ['https://tracker.example'],
    impressionTrackers: ['https://impression.example'],
    javascriptTrackers: '<script src="http://www.foobar.js"></script>',
    privacyLink: 'https://privacy-link.example',
    ext: {
      foo: 'foo-value',
      baz: 'baz-value',
    },
  },
};

const ortbBid = {
  adId: '123',
  adUnitId: 'au',
  native: {
    ortb: {
      assets: [
        {
          id: 0,
          title: {
            text: 'Native Creative'
          }
        },
        {
          id: 1,
          data: {
            value: 'Cool description great stuff'
          }
        },
        {
          id: 2,
          data: {
            value: 'Do it'
          }
        },
        {
          id: 3,
          img: {
            url: 'http://cdn.example.com/p/creative-image/image.png',
            h: 83,
            w: 127
          }
        },
        {
          id: 4,
          img: {
            url: 'http://cdn.example.com/p/creative-image/icon.jpg',
            h: 742,
            w: 989
          }
        },
        {
          id: 5,
          data: {
            value: 'AppNexus',
            type: 1
          }
        }
      ],
      link: {
        url: 'https://www.link.example'
      },
      privacy: 'https://privacy-link.example',
      ver: '1.2'
    }
  }
};

const completeNativeBid = {
  adId: '123',
  adUnitId: 'au',
  native: {
    ...bid.native,
    ...ortbBid.native
  }
};

const ortbRequest = {
  assets: [
    {
      id: 0,
      required: 0,
      title: {
        len: 140
      }
    }, {
      id: 1,
      required: 0,
      data: {
        type: 2
      }
    }, {
      id: 2,
      required: 0,
      data: {
        type: 12
      }
    }, {
      id: 3,
      required: 0,
      img: {
        type: 3
      }
    }, {
      id: 4,
      required: 0,
      img: {
        type: 1
      }
    }, {
      id: 5,
      required: 0,
      data: {
        type: 1
      }
    }
  ],
  ver: '1.2'
};

const bidWithUndefinedFields = {
  adUnitId: 'au',
  native: {
    title: 'Native Creative',
    body: undefined,
    cta: undefined,
    sponsoredBy: 'AppNexus',
    clickUrl: 'https://www.link.example',
    clickTrackers: ['https://tracker.example'],
    impressionTrackers: ['https://impression.example'],
    javascriptTrackers: '<script src="http://www.foobar.js"></script>',
    ext: {
      foo: 'foo-value',
      baz: undefined,
    },
  },
};

describe('native.js', function () {
  let sandbox;
  let triggerPixelStub;
  let politeTriggerPixelStub;
  let insertHtmlIntoIframeStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    triggerPixelStub = sandbox.stub(pixels, 'sendPixel');
    politeTriggerPixelStub = sandbox.stub(pixels, 'sendPolitePixel');
    insertHtmlIntoIframeStub = sandbox.stub(pixels, 'writeHtmlIntoIframe');
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('fires impression trackers', function () {
    fireNativeTrackers({}, bid);
    sinon.assert.calledOnce(politeTriggerPixelStub);
    sinon.assert.calledWith(politeTriggerPixelStub, bid.native.impressionTrackers[0]);
    sinon.assert.calledWith(
      insertHtmlIntoIframeStub,
      bid.native.javascriptTrackers
    );
  });

  it('fires click trackers', function () {
    const trackerType = fireNativeTrackers({ action: 'click' }, bid);
    expect(trackerType).to.equal('click');
    sinon.assert.calledOnceWithExactly(politeTriggerPixelStub, bid.native.clickTrackers[0], { credentials: 'include', immediate: true, referrerPolicy: undefined });
    sinon.assert.notCalled(triggerPixelStub);
  });

  describe('native postMessages', () => {
    let adUnit;
    beforeEach(() => {
      adUnit = {};
      sandbox.stub(auctionManager, 'index').get(() => ({
        getAdUnit: () => adUnit
      }));
    });

    Object.entries({
      'returns native data': {
        renderDataHook(next, bidResponse) {
          next.bail({
            native: getNativeRenderingData(bidResponse, adUnit),
            rendererVersion: 'native-render-version'
          });
        },
        renderSourceHook(next) {
          next.bail('mock-native-renderer');
        },
        withRenderer: true
      },
      'does not return native data': {
        renderDataHook(next) {
          next.bail({});
        },
        renderSourceHook(next) {
          next.bail('mock-display-renderer');
        },
        withRenderer: false
      }
    }).forEach(([t, { renderDataHook, renderSourceHook, withRenderer }]) => {
      describe(`when getRenderingData ${t}`, () => {
        before(() => {
          getRenderingData.before(renderDataHook, 100);
          getCreativeDefaultRendererSource.before(renderSourceHook, 100);
        });
        after(() => {
          getRenderingData.getHooks({ hook: renderDataHook }).remove();
          getCreativeDefaultRendererSource.getHooks({ hook: renderSourceHook }).remove();
        });

        function checkRenderer(message) {
          if (withRenderer) {
            expect(message.renderer).to.eql('mock-native-renderer');
            expect(message.rendererVersion).to.eql(PUC_MIN_VERSION);
            Object.entries(message).forEach(([key, val]) => {
              if (!['native', 'adId', 'message', 'assets', 'renderer', 'rendererVersion'].includes(key)) {
                expect(message.native[key]).to.eql(val);
              }
            });
            message.assets.forEach(asset => {
              expect(message.native.assets).to.contain(asset);
            });
          } else {
            expect(message.renderer).to.not.exist;
            expect(message.native).to.not.exist;
          }
        }

        it('creates native asset message', function () {
          const messageRequest = {
            message: 'Prebid Native',
            action: 'assetRequest',
            adId: '123',
            assets: ['hb_native_body', 'hb_native_image', 'hb_native_linkurl'],
          };

          const message = getAssetMessage(messageRequest, bid);

          expect(message.assets.length).to.equal(3);
          expect(message.assets).to.deep.include({
            key: 'body',
            value: bid.native.body,
          });
          expect(message.assets).to.deep.include({
            key: 'image',
            value: bid.native.image.url,
          });
          expect(message.assets).to.deep.include({
            key: 'clickUrl',
            value: bid.native.clickUrl,
          });
          checkRenderer(message);
        });

        it('creates native all asset message', function () {
          const messageRequest = {
            message: 'Prebid Native',
            action: 'allAssetRequest',
            adId: '123',
          };

          const message = getAllAssetsMessage(messageRequest, bid);

          expect(message.assets.length).to.equal(10);
          expect(message.assets).to.deep.include({
            key: 'body',
            value: bid.native.body,
          });
          expect(message.assets).to.deep.include({
            key: 'image',
            value: bid.native.image.url,
          });
          expect(message.assets).to.deep.include({
            key: 'clickUrl',
            value: bid.native.clickUrl,
          });
          expect(message.assets).to.deep.include({
            key: 'title',
            value: bid.native.title,
          });
          expect(message.assets).to.deep.include({
            key: 'icon',
            value: bid.native.icon.url,
          });
          expect(message.assets).to.deep.include({
            key: 'cta',
            value: bid.native.cta,
          });
          expect(message.assets).to.deep.include({
            key: 'sponsoredBy',
            value: bid.native.sponsoredBy,
          });
          expect(message.assets).to.deep.include({
            key: 'foo',
            value: bid.native.ext.foo,
          });
          expect(message.assets).to.deep.include({
            key: 'baz',
            value: bid.native.ext.baz,
          });
          checkRenderer(message);
        });

        it('creates native all asset message with only defined fields', function () {
          const messageRequest = {
            message: 'Prebid Native',
            action: 'allAssetRequest',
            adId: '123',
          };

          const message = getAllAssetsMessage(messageRequest, bidWithUndefinedFields);

          expect(message.assets.length).to.equal(4);
          expect(message.assets).to.deep.include({
            key: 'clickUrl',
            value: bid.native.clickUrl,
          });
          expect(message.assets).to.deep.include({
            key: 'title',
            value: bid.native.title,
          });
          expect(message.assets).to.deep.include({
            key: 'sponsoredBy',
            value: bid.native.sponsoredBy,
          });
          expect(message.assets).to.deep.include({
            key: 'foo',
            value: bid.native.ext.foo,
          });
          checkRenderer(message);
        });

        it('creates native all asset message with complete format', function () {
          const messageRequest = {
            message: 'Prebid Native',
            action: 'allAssetRequest',
            adId: '123',
          };

          const message = getAllAssetsMessage(messageRequest, completeNativeBid);

          expect(message.assets.length).to.equal(10);
          expect(message.assets).to.deep.include({
            key: 'body',
            value: bid.native.body,
          });
          expect(message.assets).to.deep.include({
            key: 'image',
            value: bid.native.image.url,
          });
          expect(message.assets).to.deep.include({
            key: 'clickUrl',
            value: bid.native.clickUrl,
          });
          expect(message.assets).to.deep.include({
            key: 'title',
            value: bid.native.title,
          });
          expect(message.assets).to.deep.include({
            key: 'icon',
            value: bid.native.icon.url,
          });
          expect(message.assets).to.deep.include({
            key: 'cta',
            value: bid.native.cta,
          });
          expect(message.assets).to.deep.include({
            key: 'sponsoredBy',
            value: bid.native.sponsoredBy,
          });
          expect(message.assets).to.deep.include({
            key: 'privacyLink',
            value: ortbBid.native.ortb.privacy,
          });
          expect(message.assets).to.deep.include({
            key: 'foo',
            value: bid.native.ext.foo,
          });
          expect(message.assets).to.deep.include({
            key: 'baz',
            value: bid.native.ext.baz,
          });
          checkRenderer(message);
        });

        it('if necessary, adds ortb response when the request was in ortb', () => {
          const messageRequest = {
            message: 'Prebid Native',
            action: 'allAssetRequest',
            adId: '123',
          };
          adUnit = { mediaTypes: { native: { ortb: ortbRequest } }, nativeOrtbRequest: ortbRequest };
          const message = getAllAssetsMessage(messageRequest, bid);
          const expected = toOrtbNativeResponse(bid.native, ortbRequest);
          expect(message.ortb).to.eql(expected);
          checkRenderer(message);
        });
      });
    });
  });

  const SAMPLE_ORTB_REQUEST = toOrtbNativeRequest({
    title: 'vtitle',
    body: 'vbody',
    video: {
      mimes: ['video/mp4'],
      protocols: [2, 3],
      minduration: 5,
      maxduration: 60
    }
  });
  const SAMPLE_ORTB_RESPONSE = {
    link: {
      url: 'url'
    },
    assets: [
      {
        id: 0,
        title: {
          text: 'vtitle'
        }
      },
      {
        id: 1,
        data: {
          value: 'vbody'
        }
      },
      {
        id: 2,
        video: {
          vasttag: 'https://vast.example/tag.xml'
        }
      }
    ],
    eventtrackers: [
      { event: 1, method: 1, url: 'https://sampleurl.com' },
      { event: 1, method: 2, url: 'https://sampleurljs.com' }
    ],
    imptrackers: ['https://sample-imp.com']
  };
  describe('toLegacyResponse', () => {
    it('returns assets in legacy format for ortb responses', () => {
      const actual = toLegacyResponse(SAMPLE_ORTB_RESPONSE, SAMPLE_ORTB_REQUEST);
      expect(actual.body).to.equal('vbody');
      expect(actual.title).to.equal('vtitle');
      expect(actual.video).to.equal('https://vast.example/tag.xml');
      expect(actual.clickUrl).to.equal('url');
      expect(actual.javascriptTrackers).to.equal('<script async src="https://sampleurljs.com"></script>');
      expect(actual.impressionTrackers.length).to.equal(2);
      expect(actual.impressionTrackers).to.contain('https://sampleurl.com');
      expect(actual.impressionTrackers).to.contain('https://sample-imp.com');
    });

    it('ignores unmatched and unrecognized data assets without setting an undefined property', () => {
      const request = {
        assets: [
          { id: 1, data: { type: 2 } },
          { id: 2, data: {} },
          { id: 3, data: { type: 999 } }
        ]
      };
      const response = {
        assets: [
          { id: 0, data: { value: 'unmatched' } },
          { id: 1, data: { value: 'valid body' } },
          { id: 2, data: { value: 'missing type' } },
          { id: 3, data: { value: 'unknown type' } }
        ]
      };

      const actual = toLegacyResponse(response, request);
      expect(actual.body).to.equal('valid body');
      expect(actual).to.not.have.property('undefined');
      expect(Object.keys(actual)).to.have.members(['clickUrl', 'privacyLink', 'body', 'impressionTrackers']);
    });

    ['img.type', 'title.text', 'data.type', 'video.vasttag'].forEach(prop => {
      it(`does not choke when the request does not have ${prop}, but the response does`, () => {
        const request = { ortb: { assets: [{ id: 1 }] } };
        const response = { ortb: { assets: [{ id: 1 }] } };
        deepSetValue(response, `assets.0.${prop}`, 'value');
        toLegacyResponse(response, request);
      });
    });
  });

  describe('setNativeResponseProperties', () => {
    let adUnit;
    beforeEach(() => {
      adUnit = {
        mediaTypes: {
          native: {},
        },
        nativeParams: {}
      };
    });
    it('sets legacy response', () => {
      adUnit.nativeOrtbRequest = {
        assets: [{
          id: 1,
          data: {
            type: 2
          }
        }]
      };
      const ortbBid = {
        ...bid,
        native: {
          ortb: {
            link: {
              url: 'clickurl'
            },
            assets: [{
              id: 1,
              data: {
                value: 'body'
              }
            }]
          }
        }
      };
      setNativeResponseProperties(ortbBid, adUnit);
      expect(ortbBid.native.clickUrl).to.eql('clickurl');
      expect(ortbBid.native.body).to.eql('body');
    });

    it('sets rendererUrl', () => {
      adUnit.nativeParams.rendererUrl = { url: 'renderer' };
      setNativeResponseProperties(bid, adUnit);
      expect(bid.native.rendererUrl).to.eql('renderer');
    });
    it('sets adTemplate', () => {
      adUnit.nativeParams.adTemplate = 'template';
      setNativeResponseProperties(bid, adUnit);
      expect(bid.native.adTemplate).to.eql('template');
    });
  });
});

describe('validate native openRTB', function () {
  it('should validate openRTB request', function () {
    const openRTBNativeRequest = { assets: [] };
    // assets array can't be empty
    expect(isOpenRTBBidRequestValid(openRTBNativeRequest)).to.eq(false);
    openRTBNativeRequest.assets.push({
      id: 1.5,
      required: 1,
      title: {},
    });

    // asset.id must be integer
    expect(isOpenRTBBidRequestValid(openRTBNativeRequest)).to.eq(false);
    openRTBNativeRequest.assets[0].id = 1;
    // title must have 'len' property
    expect(isOpenRTBBidRequestValid(openRTBNativeRequest)).to.eq(false);
    openRTBNativeRequest.assets[0].title.len = 140;
    // openRTB request is valid
    expect(isOpenRTBBidRequestValid(openRTBNativeRequest)).to.eq(true);

    openRTBNativeRequest.assets.push({
      id: 2,
      required: 1,
      video: {
        mimes: [],
        protocols: [],
        minduration: 50,
      },
    });
    // video asset should have all required properties
    expect(isOpenRTBBidRequestValid(openRTBNativeRequest)).to.eq(false);
    openRTBNativeRequest.assets[1].video.maxduration = 60;
    expect(isOpenRTBBidRequestValid(openRTBNativeRequest)).to.eq(true);
  });

  it('should validate openRTB native bid', function () {
    const openRTBRequest = {
      assets: [
        {
          id: 1,
          required: 1,
        },
        {
          id: 2,
          required: 0,
        },
        {
          id: 3,
          required: 1,
        },
      ],
    };
    const openRTBBid = {
      assets: [
        {
          id: 1,
        },
        {
          id: 2,
        },
      ],
    };

    // link is missing
    expect(isNativeOpenRTBBidValid(openRTBBid, openRTBRequest)).to.eq(false);
    openRTBBid.link = { url: 'www.foo.bar' };
    // required id == 3 is missing
    expect(isNativeOpenRTBBidValid(openRTBBid, openRTBRequest)).to.eq(false);

    openRTBBid.assets[1].id = 3;
    expect(isNativeOpenRTBBidValid(openRTBBid, openRTBRequest)).to.eq(true);
  });
});

describe('validate native', function () {
  const adUnit = {
    adUnitId: 'test_adunit',
    mediaTypes: {
      native: {
        title: {
          required: true,
        },
        body: {
          required: true,
        },
        image: {
          required: true,
          sizes: [150, 50],
          aspect_ratios: [150, 50],
        },
        icon: {
          required: true,
          sizes: [50, 50],
        },
      },
    },
  };

  const validBid = {
    adId: 'abc123',
    requestId: 'test_bid_id',
    adUnitId: 'test_adunit',
    adUnitCode: '123/prebid_native_adunit',
    bidder: 'test_bidder',
    native: {
      body:
        'This is a Prebid Native Creative. There are many like it, but this one is mine.',
      clickTrackers: ['http://my.click.tracker/url'],
      icon: {
        url: 'http://my.image.file/ad_image.jpg',
        height: 75,
        width: 75,
      },
      image: {
        url: 'http://my.icon.file/ad_icon.jpg',
        height: 2250,
        width: 3000,
      },
      clickUrl: 'http://prebid.org/dev-docs/show-native-ads.html',
      impressionTrackers: ['http://my.imp.tracker/url'],
      javascriptTrackers: '<script src="http://www.foobar.js"></script>',
      title: 'This is an example Prebid Native creative',
    },
  };

  const noIconDimBid = {
    adId: 'abc234',
    requestId: 'test_bid_id',
    adUnitId: 'test_adunit',
    adUnitCode: '123/prebid_native_adunit',
    bidder: 'test_bidder',
    native: {
      body:
        'This is a Prebid Native Creative. There are many like it, but this one is mine.',
      clickTrackers: ['http://my.click.tracker/url'],
      icon: 'http://my.image.file/ad_image.jpg',
      image: {
        url: 'http://my.icon.file/ad_icon.jpg',
        height: 2250,
        width: 3000,
      },
      clickUrl: 'http://prebid.org/dev-docs/show-native-ads.html',
      impressionTrackers: ['http://my.imp.tracker/url'],
      javascriptTrackers: '<script src="http://www.foobar.js"></script>',
      title: 'This is an example Prebid Native creative',
    },
  };

  const noImgDimBid = {
    adId: 'abc345',
    requestId: 'test_bid_id',
    adUnitId: 'test_adunit',
    adUnitCode: '123/prebid_native_adunit',
    bidder: 'test_bidder',
    native: {
      body:
        'This is a Prebid Native Creative. There are many like it, but this one is mine.',
      clickTrackers: ['http://my.click.tracker/url'],
      icon: {
        url: 'http://my.image.file/ad_image.jpg',
        height: 75,
        width: 75,
      },
      image: 'http://my.icon.file/ad_icon.jpg',
      clickUrl: 'http://prebid.org/dev-docs/show-native-ads.html',
      impressionTrackers: ['http://my.imp.tracker/url'],
      javascriptTrackers: '<script src="http://www.foobar.js"></script>',
      title: 'This is an example Prebid Native creative',
    },
  };

  beforeEach(function () {});

  afterEach(function () {});

  it('should accept bid if no image sizes are defined', function () {
    decorateAdUnitsWithNativeParams([adUnit]);
    const index = stubAuctionIndex({ adUnits: [adUnit] });
    let result = nativeBidIsValid(validBid, { index });
    expect(result).to.be.true;
    result = nativeBidIsValid(noIconDimBid, { index });
    expect(result).to.be.true;
    result = nativeBidIsValid(noImgDimBid, { index });
    expect(result).to.be.true;
  });

  it('should convert from old-style native to OpenRTB request', () => {
    const adUnit = {
      adUnitId: 'test_adunit',
      mediaTypes: {
        native: {
          title: {
            required: true,
          },
          body: {
            required: true,
            len: 45
          },
          image: {
            required: true,
            sizes: [150, 50],
            aspect_ratios: [{
              min_width: 150,
              min_height: 50
            }]
          },
          icon: {
            required: true,
            aspect_ratios: [{
              min_width: 150,
              min_height: 50
            }]
          },
          address: {},
          privacyLink: {
            required: true
          }
        },
      },
    };

    const ortb = toOrtbNativeRequest(adUnit.mediaTypes.native);
    expect(ortb).to.be.a('object');
    expect(ortb.assets).to.be.a('array');

    // title
    expect(ortb.assets[0]).to.deep.include({
      id: 0,
      required: 1,
      title: {
        len: 140
      }
    });

    // body => data
    expect(ortb.assets[1]).to.deep.include({
      id: 1,
      required: 1,
      data: {
        type: 2,
        len: 45
      }
    });

    // image => image
    expect(ortb.assets[2]).to.deep.include({
      id: 2,
      required: 1,
      img: {
        type: 3, // Main Image
        w: 150,
        h: 50,
      }
    });

    expect(ortb.assets[3]).to.deep.include({
      id: 3,
      required: 1,
      img: {
        type: 1, // Icon Image
        wmin: 150,
        hmin: 50,
      }
    });

    expect(ortb.assets[4]).to.deep.include({
      id: 4,
      required: 0,
      data: {
        type: 9,
      }
    });
    expect(ortb.privacy).to.equal(1);
  });

  it('rejects invalid native request inputs', () => {
    const errorStub = sinon.stub(utils, 'logError');
    try {
      const invalidInputs = [undefined, null, false, 0, 'native', 42, [], new Date()];
      invalidInputs.forEach(input => {
        expect(toOrtbNativeRequest(input)).to.be.undefined;
      });
      sinon.assert.callCount(errorStub, invalidInputs.length);
    } finally {
      errorStub.restore();
    }
  });

  it('accepts an empty plain object as a native request', () => {
    expect(toOrtbNativeRequest({})).to.deep.equal({ ver: '1.2', assets: [] });
  });

  it('should convert legacy video asset to OpenRTB request', () => {
    const ortb = toOrtbNativeRequest({
      video: {
        required: true,
        mimes: ['video/mp4'],
        protocols: [2, 3],
        minduration: 5,
        maxduration: 60
      }
    });
    expect(ortb.assets[0]).to.deep.include({
      id: 0,
      required: 1,
      video: {
        mimes: ['video/mp4'],
        protocols: [2, 3],
        minduration: 5,
        maxduration: 60
      }
    });
  });

  describe('image asset sizes / aspect_ratios with multiple entries', () => {
    let sandbox, logWarnStub, logErrorStub;
    beforeEach(() => {
      sandbox = sinon.createSandbox();
      logWarnStub = sandbox.stub(utils, 'logWarn');
      logErrorStub = sandbox.stub(utils, 'logError');
    });
    afterEach(() => {
      sandbox.restore();
    });

    ['image', 'icon'].forEach(key => {
      it(`should keep only the first of multiple ${key}.sizes, and warn about the rest`, () => {
        const ortb = toOrtbNativeRequest({
          [key]: {
            required: true,
            sizes: [[300, 250], [600, 500], [150, 125]]
          }
        });
        expect(ortb.assets[0].img).to.include({ w: 300, h: 250 });
        expect(ortb.assets[0].img).to.not.have.any.keys('wmin', 'hmin');
        sinon.assert.calledOnce(logWarnStub);
        sinon.assert.calledWith(logWarnStub, sinon.match(`${key}.sizes`), [[600, 500], [150, 125]]);
        sinon.assert.notCalled(logErrorStub);
      });

      it(`should accept a single size wrapped in an array for ${key}.sizes, without warning`, () => {
        const ortb = toOrtbNativeRequest({
          [key]: {
            sizes: [[300, 250]]
          }
        });
        expect(ortb.assets[0].img).to.include({ w: 300, h: 250 });
        sinon.assert.notCalled(logWarnStub);
        sinon.assert.notCalled(logErrorStub);
      });

      it(`should use the first entry's min sizes for multiple ${key}.aspect_ratios, and warn about the rest`, () => {
        const ortb = toOrtbNativeRequest({
          [key]: {
            aspect_ratios: [
              { min_width: 300, min_height: 200, ratio_width: 3, ratio_height: 2 },
              { min_width: 100, min_height: 100, ratio_width: 1, ratio_height: 1 }
            ]
          }
        });
        expect(ortb.assets[0].img).to.include({ wmin: 300, hmin: 200 });
        expect(ortb.assets[0].img.ext).to.eql({ aspectratios: ['3:2', '1:1'] });
        sinon.assert.calledOnce(logWarnStub);
        sinon.assert.calledWith(logWarnStub, sinon.match(`${key}.aspect_ratios`));
      });
    });

    it('should not warn for a single size', () => {
      const ortb = toOrtbNativeRequest({ image: { sizes: [150, 50] } });
      expect(ortb.assets[0].img).to.include({ w: 150, h: 50 });
      sinon.assert.notCalled(logWarnStub);
      sinon.assert.notCalled(logErrorStub);
    });

    it('should not warn when extra aspect_ratios entries only specify ratios', () => {
      toOrtbNativeRequest({
        image: {
          aspect_ratios: [
            { min_width: 300, min_height: 200, ratio_width: 3, ratio_height: 2 },
            { ratio_width: 1, ratio_height: 1 }
          ]
        }
      });
      sinon.assert.notCalled(logWarnStub);
    });

    it('should still reject invalid sizes', () => {
      const ortb = toOrtbNativeRequest({ image: { sizes: [[300, 250], 'bogus'] } });
      expect(ortb.assets[0].img).to.not.have.any.keys('w', 'h');
      sinon.assert.calledOnce(logErrorStub);
    });

    it('should name the asset key in sizes errors', () => {
      toOrtbNativeRequest({ icon: { sizes: ['bogus'] } });
      sinon.assert.calledWith(logErrorStub, sinon.match('icon.sizes'));
    });

    Object.entries({
      'not an array': { min_width: 100, min_height: 100 },
      'empty': [],
    }).forEach(([t, aspectRatios]) => {
      it(`should log an error naming the asset key when aspect_ratios is ${t}`, () => {
        const ortb = toOrtbNativeRequest({ icon: { aspect_ratios: aspectRatios } });
        expect(ortb.assets[0].img).to.not.have.any.keys('wmin', 'hmin', 'ext');
        sinon.assert.calledWith(logErrorStub, sinon.match('icon.aspect_ratios'));
      });
    });

    it('should not throw on null aspect_ratios entries', () => {
      const ortb = toOrtbNativeRequest({
        image: {
          aspect_ratios: [null, { min_width: 100, min_height: 100, ratio_width: 1, ratio_height: 1 }, null]
        }
      });
      expect(ortb.assets[0].img).to.not.have.any.keys('wmin', 'hmin');
      expect(ortb.assets[0].img.ext).to.eql({ aspectratios: ['1:1'] });
      sinon.assert.calledOnce(logErrorStub);
    });

    it('should reject multiple sizes when a non-first entry is invalid', () => {
      const ortb = toOrtbNativeRequest({ image: { sizes: [[300, 250], [600, '500']] } });
      expect(ortb.assets[0].img).to.not.have.any.keys('w', 'h');
      sinon.assert.notCalled(logWarnStub);
      sinon.assert.calledOnce(logErrorStub);
    });

    it('should use the first size and drop min sizes when sizes and multiple aspect_ratios are both given', () => {
      const ortb = toOrtbNativeRequest({
        image: {
          sizes: [[300, 250], [600, 500]],
          aspect_ratios: [
            { min_width: 300, min_height: 200, ratio_width: 3, ratio_height: 2 },
            { min_width: 100, min_height: 100, ratio_width: 1, ratio_height: 1 }
          ]
        }
      });
      expect(ortb.assets[0].img).to.include({ w: 300, h: 250 });
      expect(ortb.assets[0].img).to.not.have.any.keys('wmin', 'hmin');
      expect(ortb.assets[0].img.ext).to.eql({ aspectratios: ['3:2', '1:1'] });
      sinon.assert.calledOnce(logWarnStub);
      sinon.assert.calledWith(logWarnStub, sinon.match('image.sizes'));
      sinon.assert.notCalled(logErrorStub);
    });
  });

  ['bogusKey', 'clickUrl', 'privacyLink'].forEach(nativeKey => {
    it(`should not generate an empty asset for key ${nativeKey}`, () => {
      const ortbReq = toOrtbNativeRequest({
        [nativeKey]: {
          required: true
        }
      });
      expect(ortbReq.assets.length).to.equal(0);
    });
  });

  it('should convert from ortb to old-style native request', () => {
    const openRTBRequest = {
      'ver': '1.2',
      'context': 2,
      'contextsubtype': 20,
      'plcmttype': 11,
      'plcmtcnt': 1,
      'aurlsupport': 0,
      'privacy': 1,
      'eventrackers': [
        {
          'event': 1,
          'methods': [1, 2]
        },
        {
          'event': 2,
          'methods': [1]
        }
      ],
      'assets': [
        {
          'id': 123,
          'required': 1,
          'title': {
            'len': 140
          }
        },
        {
          'id': 128,
          'required': 0,
          'img': {
            'wmin': 836,
            'hmin': 627,
            'type': 3
          }
        },
        {
          'id': 124,
          'required': 1,
          'img': {
            'wmin': 50,
            'hmin': 50,
            'type': 1
          }
        },
        {
          'id': 126,
          'required': 1,
          'data': {
            'type': 1,
            'len': 25
          }
        },
        {
          'id': 127,
          'required': 1,
          'data': {
            'type': 2,
            'len': 140
          }
        },
        {
          'id': 129,
          'required': 1,
          'video': {
            'mimes': ['video/mp4'],
            'protocols': [2, 3],
            'minduration': 5,
            'maxduration': 60
          }
        }
      ]
    };

    const oldNativeRequest = fromOrtbNativeRequest(openRTBRequest);

    expect(oldNativeRequest).to.be.a('object');
    expect(oldNativeRequest.title).to.include({
      required: true,
      len: 140
    });

    expect(oldNativeRequest.image).to.deep.include({
      required: false,
      aspect_ratios: [{
        min_width: 836,
        min_height: 627,
        ratio_width: 4,
        ratio_height: 3
      }]
    });

    expect(oldNativeRequest.icon).to.deep.include({
      required: true,
      aspect_ratios: [{
        min_width: 50,
        min_height: 50,
        ratio_width: 1,
        ratio_height: 1
      }]
    });
    expect(oldNativeRequest.sponsoredBy).to.include({
      required: true,
      len: 25
    });
    expect(oldNativeRequest.body).to.include({
      required: true,
      len: 140
    });
    expect(oldNativeRequest.privacyLink).to.include({
      required: false
    });
    expect(oldNativeRequest.video).to.deep.include({
      required: true,
      mimes: ['video/mp4'],
      protocols: [2, 3],
      minduration: 5,
      maxduration: 60
    });
  });

  if (FEATURES.NATIVE) {
    it('should convert ortb bid requests to proprietary requests', () => {
      const validBidRequests = [{
        bidId: 'bidId3',
        adUnitCode: 'adUnitCode3',
        adUnitId: 'transactionId3',
        mediaTypes: {
          banner: {}
        },
        params: {
          publisher: 'publisher2',
          placement: 'placement3'
        }
      }];
      const resultRequests = convertOrtbRequestToProprietaryNative(validBidRequests);
      expect(resultRequests).to.be.deep.equals(validBidRequests);

      validBidRequests[0].mediaTypes.native = {
        ortb: {
          ver: '1.2',
          context: 2,
          contextsubtype: 20,
          plcmttype: 11,
          plcmtcnt: 1,
          aurlsupport: 0,
          privacy: 1,
          eventrackers: [
            {
              event: 1,
              methods: [1, 2]
            },
            {
              event: 2,
              methods: [1]
            }
          ],
          assets: [
            {
              id: 123,
              required: 1,
              title: {
                len: 140
              }
            },
            {
              id: 128,
              required: 0,
              img: {
                wmin: 836,
                hmin: 627,
                type: 3
              }
            },
            {
              id: 124,
              required: 1,
              img: {
                wmin: 50,
                hmin: 50,
                type: 1
              }
            },
            {
              id: 126,
              required: 1,
              data: {
                type: 1,
                len: 25
              }
            },
            {
              id: 127,
              required: 1,
              data: {
                type: 2,
                len: 140
              }
            }
          ]
        }
      };

      const resultRequests2 = convertOrtbRequestToProprietaryNative(validBidRequests);
      expect(resultRequests2[0].mediaTypes.native).to.deep.include({
        title: {
          required: true,
          len: 140
        },
        icon: {
          required: true,
          aspect_ratios: [{
            min_width: 50,
            min_height: 50,
            ratio_width: 1,
            ratio_height: 1
          }]
        },
        sponsoredBy: {
          required: true,
          len: 25
        },
        body: {
          required: true,
          len: 140
        }
      });
    });
  }
});

describe('legacyPropertiesToOrtbNative', () => {
  describe('click trakckers', () => {
    it('should convert clickUrl to link.url', () => {
      const native = legacyPropertiesToOrtbNative({ clickUrl: 'some-url' });
      expect(native.link.url).to.eql('some-url');
    });
    it('should convert single clickTrackers to link.clicktrackers', () => {
      const native = legacyPropertiesToOrtbNative({ clickTrackers: 'some-url' });
      expect(native.link.clicktrackers).to.eql([
        'some-url'
      ]);
    });
    it('should convert multiple clickTrackers into link.clicktrackers', () => {
      const native = legacyPropertiesToOrtbNative({ clickTrackers: ['url1', 'url2'] });
      expect(native.link.clicktrackers).to.eql([
        'url1',
        'url2'
      ]);
    });
  });
  describe('impressionTrackers', () => {
    it('should convert a single tracker into an eventtracker entry', () => {
      const native = legacyPropertiesToOrtbNative({ impressionTrackers: 'some-url' });
      expect(native.eventtrackers).to.eql([
        {
          event: 1,
          method: 1,
          url: 'some-url'
        }
      ]);
    });

    it('should convert an array into corresponding eventtracker entries', () => {
      const native = legacyPropertiesToOrtbNative({ impressionTrackers: ['url1', 'url2'] });
      expect(native.eventtrackers).to.eql([
        {
          event: 1,
          method: 1,
          url: 'url1'
        },
        {
          event: 1,
          method: 1,
          url: 'url2'
        }
      ]);
    });
  });
  describe('javascriptTrackers', () => {
    it('should convert a single value into jstracker', () => {
      const native = legacyPropertiesToOrtbNative({ javascriptTrackers: 'some-markup' });
      expect(native.jstracker).to.eql('some-markup');
    });
    it('should merge multiple values into a single jstracker', () => {
      const native = legacyPropertiesToOrtbNative({ javascriptTrackers: ['some-markup', 'some-other-markup'] });
      expect(native.jstracker).to.eql('some-markupsome-other-markup');
    });
  });
  describe('privacylink', () => {
    it('should convert privacyLink to privacy', () => {
      const native = legacyPropertiesToOrtbNative({ privacyLink: 'https:/my-privacy-link.com' });
      expect(native.privacy).to.eql('https:/my-privacy-link.com');
    });
  });
});

describe('fireImpressionTrackers', () => {
  let runMarkup, fetchURL;
  beforeEach(() => {
    runMarkup = sinon.stub();
    fetchURL = sinon.stub();
  });

  function runTrackers(resp) {
    fireImpressionTrackers(resp, {}, { runMarkup, fetchURL });
  }

  it('should run markup in jstracker', () => {
    runTrackers({
      jstracker: 'some-markup'
    });
    sinon.assert.calledWith(runMarkup, 'some-markup');
  });

  it('should fetch each url in imptrackers', () => {
    const urls = ['url1', 'url2'];
    runTrackers({
      imptrackers: urls
    });
    urls.forEach(url => sinon.assert.calledWith(fetchURL, url));
  });

  it('should fetch each url in eventtrackers that use the image method', () => {
    const urls = ['url1', 'url2'];
    runTrackers({
      eventtrackers: urls.map(url => ({ event: 1, method: 1, url }))
    });
    urls.forEach(url => sinon.assert.calledWith(fetchURL, url));
  });

  it('should load as a script each url in eventtrackers that use the js method', () => {
    const urls = ['url1', 'url2'];
    runTrackers({
      eventtrackers: urls.map(url => ({ event: 1, method: 2, url }))
    });
    urls.forEach(url => sinon.assert.calledWith(runMarkup, sinon.match(`script async src="${url}"`)));
  });

  it('escapes native script URLs in both impression and legacy markup', () => {
    const url = 'https://tracker.example/track?a=1&b="two"';
    const resp = { eventtrackers: [{ event: 1, method: 2, url }] };
    const markup = '<script async src="https://tracker.example/track?a=1&amp;b=&quot;two&quot;"></script>';
    runTrackers(resp);
    sinon.assert.calledOnceWithExactly(runMarkup, markup);
    expect(toLegacyResponse(resp, {}).javascriptTrackers).to.equal(markup);
  });

  it('preserves pre-escaped and raw query parameters in impression and legacy markup', () => {
    const url = 'https://tracker.example/track?a=1&amp;b=&quot;two&quot;&c=3&#38;d=4&#x26;e=5&f=%26amp%3B';
    const resp = { eventtrackers: [{ event: 1, method: 2, url }] };
    runTrackers(resp);
    sinon.assert.calledOnce(runMarkup);
    for (const markup of [runMarkup.firstCall.args[0], toLegacyResponse(resp, {}).javascriptTrackers]) {
      const doc = new DOMParser().parseFromString(markup, 'text/html');
      const script = doc.querySelector('script');
      expect(script.getAttribute('src')).to.equal('https://tracker.example/track?a=1&b="two"&c=3&d=4&e=5&f=%26amp%3B');
      expect(script.getAttributeNames()).to.deep.equal(['async', 'src']);
    }
  });

  it('preserves exactly one level of HTML encoding in tracker URLs', () => {
    const url = 'https://tracker.example/track?a=&amp;amp;&b=1';
    runTrackers({ eventtrackers: [{ event: 1, method: 2, url }] });
    const doc = new DOMParser().parseFromString(runMarkup.firstCall.args[0], 'text/html');
    expect(doc.querySelector('script').getAttribute('src')).to.equal('https://tracker.example/track?a=&amp;&b=1');
  });

  it('should not fire trackers that are not impression trakcers', () => {
    runTrackers({
      link: {
        clicktrackers: ['click-url']
      },
      eventtrackers: [{
        event: 2, // not imp
        method: 1,
        url: 'some-url'
      }]
    });
    sinon.assert.notCalled(fetchURL);
    sinon.assert.notCalled(runMarkup);
  });

  describe('when bidResponse mediaTypes.native.ortb.eventtrackers filters allowed trackers', () => {
    let indexStub;
    let getMediaTypesStub;

    beforeEach(() => {
      getMediaTypesStub = sinon.stub();
      indexStub = sinon.stub(auctionManager, 'index').get(() => ({ getMediaTypes: getMediaTypesStub }));
    });

    afterEach(() => {
      indexStub.restore();
    });

    it('fires only image trackers from both formats when the request allows only images', () => {
      getMediaTypesStub.returns({
        native: {
          ortb: {
            eventtrackers: [{ event: EVENT_TYPE_IMPRESSION, methods: [TRACKER_METHOD_IMG] }]
          }
        }
      });
      const bidResponse = { adUnitId: 'au', requestId: 'req' };
      fireImpressionTrackers({
        imptrackers: ['legacy-img-url'],
        jstracker: 'legacy-js-markup',
        eventtrackers: [
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'img-url' },
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_JS, url: 'js-url' }
        ]
      }, bidResponse, { runMarkup, fetchURL });
      expect(fetchURL.args).to.deep.equal([['img-url'], ['legacy-img-url']]);
      sinon.assert.notCalled(runMarkup);
    });

    it('fires only JavaScript trackers from both formats when the request allows only JavaScript', () => {
      getMediaTypesStub.returns({
        native: {
          ortb: {
            eventtrackers: [{ event: EVENT_TYPE_IMPRESSION, methods: [TRACKER_METHOD_JS] }]
          }
        }
      });
      const bidResponse = { adUnitId: 'au', requestId: 'req' };
      fireImpressionTrackers({
        imptrackers: ['legacy-img-url'],
        jstracker: 'legacy-js-markup',
        eventtrackers: [
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'img-url' },
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_JS, url: 'js-url' }
        ]
      }, bidResponse, { runMarkup, fetchURL });
      sinon.assert.notCalled(fetchURL);
      sinon.assert.calledOnceWithExactly(runMarkup, '<script async src="js-url"></script>\nlegacy-js-markup');
    });

    it('skips both formats when the request only allows viewability tracking', () => {
      getMediaTypesStub.returns({
        native: {
          ortb: {
            eventtrackers: [{ event: 2, methods: [TRACKER_METHOD_IMG, TRACKER_METHOD_JS] }]
          }
        }
      });
      const bidResponse = { adUnitId: 'au', requestId: 'req' };
      fireImpressionTrackers({
        imptrackers: ['legacy-img-url'],
        jstracker: 'legacy-js-markup',
        eventtrackers: [
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'imp-img-url' }
        ]
      }, bidResponse, { runMarkup, fetchURL });
      sinon.assert.notCalled(fetchURL);
      sinon.assert.notCalled(runMarkup);
    });

    it('skips both formats for an empty allowlist', () => {
      getMediaTypesStub.returns({
        native: {
          ortb: {
            eventtrackers: []
          }
        }
      });
      const bidResponse = { adUnitId: 'au', requestId: 'req' };
      fireImpressionTrackers({
        eventtrackers: [{ event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'from-eventtrackers' }],
        imptrackers: ['legacy-imp-url'],
        jstracker: 'legacy-js-markup'
      }, bidResponse, { runMarkup, fetchURL });
      sinon.assert.notCalled(fetchURL);
      sinon.assert.notCalled(runMarkup);
    });

    it('applies the image-only request to legacy adapter javascriptTrackers', () => {
      getMediaTypesStub.returns({ native: { ortb: { eventtrackers: [{ event: 1, methods: [1] }] } } });
      runTrackers(legacyPropertiesToOrtbNative({ javascriptTrackers: ['legacy-js-markup'] }));
      sinon.assert.notCalled(runMarkup);
    });

    it('should use default allowed trackers when getMediaTypes returns empty', () => {
      getMediaTypesStub.returns({});
      const bidResponse = { adUnitId: 'au', requestId: 'req' };
      fireImpressionTrackers({
        imptrackers: ['legacy-img-url'],
        jstracker: 'legacy-js-markup',
        eventtrackers: [
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_IMG, url: 'default-img' },
          { event: EVENT_TYPE_IMPRESSION, method: TRACKER_METHOD_JS, url: 'default-js' }
        ]
      }, bidResponse, { runMarkup, fetchURL });
      expect(fetchURL.args).to.deep.equal([['default-img'], ['legacy-img-url']]);
      sinon.assert.calledOnceWithExactly(runMarkup, '<script async src="default-js"></script>\nlegacy-js-markup');
    });
  });
});

describe('fireClickTrackers', () => {
  let fetchURL;
  beforeEach(() => {
    fetchURL = sinon.stub();
  });

  function runTrackers(resp, assetId = null) {
    fireClickTrackers(resp, assetId, { fetchURL });
  }

  it('should load each URL in link.clicktrackers', () => {
    const urls = ['url1', 'url2'];
    runTrackers({
      link: {
        clicktrackers: urls
      }
    });
    urls.forEach(url => sinon.assert.calledWith(fetchURL, url));
  });

  it('should load each URL in asset.link.clicktrackers, when response is ORTB', () => {
    const urls = ['asset_url1', 'asset_url2'];
    runTrackers({
      assets: [
        {
          id: 1,
          link: {
            clicktrackers: urls
          }
        }
      ],
    }, 1);
    urls.forEach(url => sinon.assert.calledWith(fetchURL, url));
  });
});

describe('toOrtbNativeResponse', () => {
  it('should work when there are unrequested assets in the response', () => {
    const legacyResponse = {
      'title': 'vtitle',
      'body': 'vbody'
    };
    const request = toOrtbNativeRequest({
      title: {
        required: 'true'
      },

    });
    const ortbResponse = toOrtbNativeResponse(legacyResponse, request);
    expect(ortbResponse.assets.length).to.eql(1);
  });

  it('should not modify the request', () => {
    const legacyResponse = {
      title: 'vtitle'
    };
    const request = toOrtbNativeRequest({
      title: {
        required: true
      }
    });
    const requestCopy = JSON.parse(JSON.stringify(request));
    const response = toOrtbNativeResponse(legacyResponse, request);
    expect(request).to.eql(requestCopy);
    sinon.assert.match(response.assets[0], {
      title: {
        text: 'vtitle'
      }
    });
  });

  it('should accept objects as legacy assets', () => {
    const legacyResponse = {
      icon: {
        url: 'image-url'
      }
    };
    const request = toOrtbNativeRequest({
      icon: {
        required: true
      }
    });
    const response = toOrtbNativeResponse(legacyResponse, request);
    sinon.assert.match(response.assets[0], {
      img: {
        url: 'image-url'
      }
    });
  });

  it('should convert a legacy video asset to an ORTB vasttag', () => {
    const legacyResponse = {
      video: 'https://vast.example/tag.xml'
    };
    const request = toOrtbNativeRequest({
      video: {
        required: true,
        mimes: ['video/mp4'],
        protocols: [2, 3],
        minduration: 5,
        maxduration: 60
      }
    });
    const response = toOrtbNativeResponse(legacyResponse, request);
    sinon.assert.match(response.assets[0], {
      video: {
        vasttag: 'https://vast.example/tag.xml'
      }
    });
  });

  it('should extract vasttag from a legacy video object with content', () => {
    const vastXml = '<?xml version="1.0" encoding="UTF-8"?><VAST version="3.0"></VAST>';
    const legacyResponse = {
      video: { content: vastXml }
    };
    const request = toOrtbNativeRequest({
      video: {
        required: true,
        mimes: ['video/mp4'],
        protocols: [2, 3],
        minduration: 5,
        maxduration: 60
      }
    });
    const response = toOrtbNativeResponse(legacyResponse, request);
    sinon.assert.match(response.assets[0], {
      video: {
        vasttag: vastXml
      }
    });
  });

  it('should substitute ##hb_native_video## from a video object with content', () => {
    const vastXml = '<?xml version="1.0" encoding="UTF-8"?><VAST version="3.0"></VAST>';
    const data = getNativeRenderingData({
      native: { video: { content: vastXml } }
    }, { mediaTypes: { native: {} } });
    expect(data.assets).to.deep.include({ key: 'video', value: vastXml });
  });
});
