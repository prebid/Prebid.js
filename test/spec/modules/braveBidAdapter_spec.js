import { expect } from 'chai';
import { spec } from 'modules/braveBidAdapter.js';

const request_native = {
  code: 'brave-native-prebid',
  mediaTypes: {
    native: {
      title: {
        required: true,
        len: 800
      },
      image: {
        required: true,
        len: 80
      },
      sponsoredBy: {
        required: true
      },
      clickUrl: {
        required: true
      },
      privacyLink: {
        required: false
      },
      body: {
        required: true
      },
      icon: {
        required: true,
        sizes: [50, 50]
      }
    }
  },
  bidder: 'brave',
  params: {
    placementId: 'to0QI2aPgkbBZq6vgf0oHitouZduz0qw'
  }
};

const request_banner = {
  code: 'brave-prebid',
  mediaTypes: {
    banner: {
      sizes: [[300, 250]]
    }
  },
  bidder: 'brave',
  params: {
    placementId: 'to0QI2aPgkbBZq6vgf0oHitouZduz0qw'
  }
};

const bidRequest = {
  gdprConsent: {
    consentString: 'HFIDUYFIUYIUYWIPOI87392DSU',
    gdprApplies: true
  },
  uspConsent: 'uspConsentString',
  bidderRequestId: 'testid',
  refererInfo: {
    referer: 'testdomain.com'
  },
  timeout: 700
};

const request_video = {
  code: 'brave-video-prebid',
  mediaTypes: {
    video: {
      minduration: 1,
      maxduration: 999,
      boxingallowed: 1,
      skip: 0,
      mimes: [
        'application/javascript',
        'video/mp4'
      ],
      playerSize: [[768, 1024]],
      protocols: [
        2, 3
      ],
      linearity: 1,
      api: [
        1,
        2
      ]
    }
  },

  bidder: 'brave',
  params: {
    placementId: 'to0QI2aPgkbBZq6vgf0oHitouZduz0qw'
  }

};

const response_banner = {
  id: 'request_id',
  bidid: 'request_imp_id',
  seatbid: [{
    bid: [{
      id: 'bid_id',
      impid: 'request_imp_id',
      price: 5,
      adomain: ['example.com'],
      adm: 'admcode',
      crid: 'crid',
      ext: {
        mediaType: 'banner'
      }
    }]
  }]
};

const response_video = {
  id: 'request_id',
  bidid: 'request_imp_id',
  seatbid: [{
    bid: [{
      id: 'bid_id',
      impid: 'request_imp_id',
      price: 5,
      adomain: ['example.com'],
      adm: 'admcode',
      crid: 'crid',
      ext: {
        mediaType: 'video'
      }
    }],
  }],
};

const imgData = {
  url: `https://example.com/image`,
  w: 1200,
  h: 627
};

const response_native = {
  id: 'request_id',
  bidid: 'request_imp_id',
  seatbid: [{
    bid: [{
      id: 'bid_id',
      impid: 'request_imp_id',
      price: 5,
      adomain: ['example.com'],
      adm: {
        native:
          {
            assets: [
              { id: 1, title: 'dummyText' },
              { id: 3, image: imgData },
              {
                id: 5,
                data: { value: 'organization.name' }
              }
            ],
            link: { url: 'example.com' },
            imptrackers: ['tracker1.com', 'tracker2.com', 'tracker3.com'],
            jstracker: 'tracker1.com'
          }
      },
      crid: 'crid',
      ext: {
        mediaType: 'native'
      }
    }],
  }],
};

describe('BraveBidAdapter', function() {
  describe('isBidRequestValid', function() {
    it('should return true when required params found', function () {
      expect(spec.isBidRequestValid(request_banner)).to.equal(true);
    });

    it('should return false when required params are not passed', function () {
      const bid = Object.assign({}, request_banner);
      bid.params = {
        'IncorrectParam': 0
      };
      expect(spec.isBidRequestValid(bid)).to.equal(false);
    });
  });

  describe('build Native Request', function () {
    const request = spec.buildRequests([request_native], bidRequest);

    it('Creates a ServerRequest object with method, URL and data', function () {
      expect(request).to.exist;
      expect(request.method).to.exist;
      expect(request.url).to.exist;
      expect(request.data).to.exist;
    });

    it('sends bid request to our endpoint via POST', function () {
      expect(request.method).to.equal('POST');
    });

    it('Returns valid URL', function () {
      expect(request.url).to.equal('https://point.braveglobal.tv/?t=2&partner=to0QI2aPgkbBZq6vgf0oHitouZduz0qw');
    });

    it('Returns empty data if no valid requests are passed', function () {
      const serverRequest = spec.buildRequests([]);
      expect(serverRequest).to.be.an('array').that.is.empty;
    });
  });

  describe('build Banner Request', function () {
    const request = spec.buildRequests([request_banner], bidRequest);

    it('Creates a ServerRequest object with method, URL and data', function () {
      expect(request).to.exist;
      expect(request.method).to.exist;
      expect(request.url).to.exist;
      expect(request.data).to.exist;
    });

    it('sends bid request to our endpoint via POST', function () {
      expect(request.method).to.equal('POST');
    });

    it('Returns valid URL', function () {
      expect(request.url).to.equal('https://point.braveglobal.tv/?t=2&partner=to0QI2aPgkbBZq6vgf0oHitouZduz0qw');
    });
  });

  describe('build Video Request', function () {
    const request = spec.buildRequests([request_video], bidRequest);

    it('Creates a ServerRequest object with method, URL and data', function () {
      expect(request).to.exist;
      expect(request.method).to.exist;
      expect(request.url).to.exist;
      expect(request.data).to.exist;
    });

    it('sends bid request to our endpoint via POST', function () {
      expect(request.method).to.equal('POST');
    });

    it('Returns valid URL', function () {
      expect(request.url).to.equal('https://point.braveglobal.tv/?t=2&partner=to0QI2aPgkbBZq6vgf0oHitouZduz0qw');
    });
  });

  describe('bidfloor', function () {
    const floorCalls = [];
    const withFloor = (request, getFloor) => ({ ...request, getFloor: (params) => { floorCalls.push(params); return getFloor(params); } });
    const flatFloor = () => ({ floor: 1.5, currency: 'USD' });

    beforeEach(function () {
      floorCalls.length = 0;
    });

    it('asks for the floor in the request currency', function () {
      const request = spec.buildRequests([withFloor(request_banner, flatFloor)], bidRequest);
      expect(floorCalls).to.deep.equal([{ currency: 'USD', mediaType: 'banner', size: '*' }]);
      expect(request.data.cur).to.deep.equal(['USD']);
      expect(request.data.imp[0].bidfloor).to.equal(1.5);
    });

    it('asks for the floor of the format the imp carries on a multi format ad unit', function () {
      const multiFormat = { ...request_banner, mediaTypes: { video: request_video.mediaTypes.video, banner: request_banner.mediaTypes.banner } };
      const floors = { banner: 1, video: 3 };
      const request = spec.buildRequests([withFloor(multiFormat, ({ mediaType }) => ({ floor: floors[mediaType], currency: 'USD' }))], bidRequest);
      expect(floorCalls[0].mediaType).to.equal('banner');
      expect(request.data.imp[0]).to.have.property('banner');
      expect(request.data.imp[0]).to.not.have.property('video');
      expect(request.data.imp[0].bidfloor).to.equal(1);
    });

    it('asks for the video floor on a video only ad unit', function () {
      const request = spec.buildRequests([withFloor(request_video, flatFloor)], bidRequest);
      expect(floorCalls[0].mediaType).to.equal('video');
      expect(request.data.imp[0]).to.have.property('video');
    });

    it('asks for the native floor on a native only ad unit', function () {
      const request = spec.buildRequests([withFloor(request_native, flatFloor)], bidRequest);
      expect(floorCalls[0].mediaType).to.equal('native');
      expect(request.data.imp[0]).to.have.property('native');
    });

    it('falls back to the default floor when getFloor is missing or returns no floor', function () {
      expect(spec.buildRequests([request_banner], bidRequest).data.imp[0].bidfloor).to.equal(0.05);
      expect(spec.buildRequests([withFloor(request_banner, () => ({}))], bidRequest).data.imp[0].bidfloor).to.equal(0.05);
      expect(spec.buildRequests([withFloor(request_banner, () => undefined)], bidRequest).data.imp[0].bidfloor).to.equal(0.05);
    });

    it('builds an imp without a format when the ad unit has no media types', function () {
      const { mediaTypes, ...noMediaTypes } = request_banner;
      const request = spec.buildRequests([withFloor(noMediaTypes, flatFloor)], bidRequest);
      expect(floorCalls[0]).to.deep.equal({ currency: 'USD', mediaType: undefined, size: '*' });
      expect(request.data.imp[0]).to.not.have.any.keys('banner', 'video', 'native');
    });
  });

  describe('interpretResponse', function () {
    it('Empty response must return empty array', function() {
      const emptyResponse = null;
      const response = spec.interpretResponse(emptyResponse);

      expect(response).to.be.an('array').that.is.empty;
    });

    it('Should interpret banner response', function () {
      const bannerResponse = {
        body: response_banner
      };

      const expectedBidResponse = {
        requestId: response_banner.seatbid[0].bid[0].impid,
        cpm: response_banner.seatbid[0].bid[0].price,
        width: response_banner.seatbid[0].bid[0].w,
        height: response_banner.seatbid[0].bid[0].h,
        ttl: response_banner.ttl || 1200,
        currency: response_banner.cur || 'USD',
        netRevenue: true,
        creativeId: response_banner.seatbid[0].bid[0].crid,
        dealId: response_banner.seatbid[0].bid[0].dealid,
        mediaType: 'banner',
        ad: response_banner.seatbid[0].bid[0].adm
      };

      const bannerResponses = spec.interpretResponse(bannerResponse);

      expect(bannerResponses).to.be.an('array').that.is.not.empty;
      const dataItem = bannerResponses[0];
      expect(dataItem).to.have.all.keys('requestId', 'cpm', 'width', 'height', 'ad', 'ttl', 'creativeId',
        'netRevenue', 'currency', 'dealId', 'mediaType');
      expect(dataItem.requestId).to.equal(expectedBidResponse.requestId);
      expect(dataItem.cpm).to.equal(expectedBidResponse.cpm);
      expect(dataItem.ad).to.equal(expectedBidResponse.ad);
      expect(dataItem.ttl).to.equal(expectedBidResponse.ttl);
      expect(dataItem.creativeId).to.equal(expectedBidResponse.creativeId);
      expect(dataItem.netRevenue).to.be.true;
      expect(dataItem.currency).to.equal(expectedBidResponse.currency);
      expect(dataItem.width).to.equal(expectedBidResponse.width);
      expect(dataItem.height).to.equal(expectedBidResponse.height);
    });

    it('Should interpret video response', function () {
      const videoResponse = {
        body: response_video
      };

      const expectedBidResponse = {
        requestId: response_video.seatbid[0].bid[0].impid,
        cpm: response_video.seatbid[0].bid[0].price,
        width: response_video.seatbid[0].bid[0].w,
        height: response_video.seatbid[0].bid[0].h,
        ttl: response_video.ttl || 1200,
        currency: response_video.cur || 'USD',
        netRevenue: true,
        creativeId: response_video.seatbid[0].bid[0].crid,
        dealId: response_video.seatbid[0].bid[0].dealid,
        mediaType: 'video',
        vastXml: response_video.seatbid[0].bid[0].adm
      };

      const videoResponses = spec.interpretResponse(videoResponse);

      expect(videoResponses).to.be.an('array').that.is.not.empty;
      const dataItem = videoResponses[0];
      expect(dataItem).to.have.all.keys('requestId', 'cpm', 'width', 'height', 'vastXml', 'ttl', 'creativeId',
        'netRevenue', 'currency', 'dealId', 'mediaType');
      expect(dataItem.requestId).to.equal(expectedBidResponse.requestId);
      expect(dataItem.cpm).to.equal(expectedBidResponse.cpm);
      expect(dataItem.vastXml).to.equal(expectedBidResponse.vastXml);
      expect(dataItem.ttl).to.equal(expectedBidResponse.ttl);
      expect(dataItem.creativeId).to.equal(expectedBidResponse.creativeId);
      expect(dataItem.netRevenue).to.be.true;
      expect(dataItem.currency).to.equal(expectedBidResponse.currency);
      expect(dataItem.width).to.equal(expectedBidResponse.width);
      expect(dataItem.height).to.equal(expectedBidResponse.height);
    });

    it('Should interpret native response', function () {
      const nativeResponse = {
        body: response_native
      };

      const expectedBidResponse = {
        requestId: response_native.seatbid[0].bid[0].impid,
        cpm: response_native.seatbid[0].bid[0].price,
        width: response_native.seatbid[0].bid[0].w,
        height: response_native.seatbid[0].bid[0].h,
        ttl: response_native.ttl || 1200,
        currency: response_native.cur || 'USD',
        netRevenue: true,
        creativeId: response_native.seatbid[0].bid[0].crid,
        dealId: response_native.seatbid[0].bid[0].dealid,
        mediaType: 'native',
        native: { clickUrl: response_native.seatbid[0].bid[0].adm.native.link.url }
      };

      const nativeResponses = spec.interpretResponse(nativeResponse);

      expect(nativeResponses).to.be.an('array').that.is.not.empty;
      const dataItem = nativeResponses[0];
      expect(dataItem).to.have.all.keys('requestId', 'cpm', 'width', 'height', 'native', 'ttl', 'creativeId',
        'netRevenue', 'currency', 'dealId', 'mediaType');
      expect(dataItem.requestId).to.equal(expectedBidResponse.requestId);
      expect(dataItem.cpm).to.equal(expectedBidResponse.cpm);
      expect(dataItem.native.clickUrl).to.equal(expectedBidResponse.native.clickUrl);
      expect(dataItem.ttl).to.equal(expectedBidResponse.ttl);
      expect(dataItem.creativeId).to.equal(expectedBidResponse.creativeId);
      expect(dataItem.netRevenue).to.be.true;
      expect(dataItem.currency).to.equal(expectedBidResponse.currency);
      expect(dataItem.width).to.equal(expectedBidResponse.width);
      expect(dataItem.height).to.equal(expectedBidResponse.height);
    });
  });
});

describe('braveBidAdapter consent IDs', function () {
  it('declares its GVL ID', function () {
    expect(spec.gvlid).to.equal(869);
  });
});
