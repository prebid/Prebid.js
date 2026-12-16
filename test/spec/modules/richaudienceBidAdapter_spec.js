// import or require modules necessary for the test, e.g.:
import { expect } from 'chai'; // may prefer 'assert' in place of 'expect'
import {
  spec
} from 'modules/richaudienceBidAdapter.js';
import { config } from 'src/config.js';
import { userSync } from 'src/userSync.js';
import * as utils from 'src/utils.js';
import * as refererDetection from 'src/refererDetection.js';
import sinon from 'sinon';

describe('Richaudience adapter tests', function () {
  var DEFAULT_PARAMS_NEW_SIZES = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    mediaTypes: {
      banner: {
        sizes: [
          [300, 250], [300, 600], [728, 90], [970, 250]]
      }
    },
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site',
      keywords: 'key1=value1;key2=value2'
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    ortb2Imp: {
      ext: {
        tid: '29df2112-348b-4961-8863-1b33684d95e6',
      }
    },
    user: {}
  }];

  var DEFAULT_PARAMS_NEW_DSA = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    mediaTypes: {
      banner: {
        sizes: [
          [300, 250], [300, 600], [728, 90], [970, 250]]
      }
    },
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site',
      keywords: 'key1=value1;key2=value2'
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    ortb2: {
      regs: {
        ext: {
          dsa: {
            dsarequired: 2,
            pubrender: 1,
            datatopub: 1,
            transparency: [
              {
                domain: 'richaudience.com',
                dsaparams: [1, 3, 6]
              },
              {
                domain: 'adpone.com',
                dsaparams: [8, 10, 12]
              },
              {
                domain: 'sunmedia.com',
                dsaparams: [14, 16, 18]
              }
            ]
          }
        }
      }
    },
    user: {}
  }];

  var DEFAULT_PARAMS_NEW_SIZES_GPID = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    ortb2Imp: {
      ext: {
        gpid: '/19968336/header-bid-tag-1#example-2'
      }
    },
    mediaTypes: {
      banner: {
        sizes: [
          [300, 250], [300, 600], [728, 90], [970, 250]]
      }
    },
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site',
      keywords: 'key1=value1;key2=value2'
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6',
    user: {}
  }];

  var DEFAULT_PARAMS_NEW_SIZES_PBADSLOT = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    ortb2Imp: {
      ext: {
        data: {
          pbadslot: '/19968336/header-bid-tag-1#example-2'
        }
      }
    },
    mediaTypes: {
      banner: {
        sizes: [
          [300, 250], [300, 600], [728, 90], [970, 250]]
      }
    },
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site',
      keywords: 'key1=value1;key2=value2'
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6',
    user: {}
  }];

  var DEFAULT_PARAMS_VIDEO_TIMEOUT = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [640, 480],
        mimes: ['video/mp4']
      }
    },
    bidder: 'richaudience',
    params: [{
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site'
    }],
    timeout: 3000,
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6',
    user: {}
  }];

  var DEFAULT_PARAMS_VIDEO_IN = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [640, 480],
        mimes: ['video/mp4']
      }
    },
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site'
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6',
    user: {}
  }];

  var DEFAULT_PARAMS_VIDEO_OUT = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    mediaTypes: {
      video: {
        context: 'outstream',
        playerSize: [640, 480],
        mimes: ['video/mp4']
      }
    },
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site'
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6',
    user: {}
  }];

  var DEFAULT_PARAMS_BANNER_OUTSTREAM = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    mediaTypes: {
      banner: {
        sizes: [[300, 250], [600, 300]]
      }
    },
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      pid: 'ADb1f40rmi',
      supplyType: 'site'
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6',
    user: {}
  }];

  var DEFAULT_PARAMS_APP = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    sizes: [
      [300, 250],
      [300, 600],
      [728, 90],
      [970, 250]
    ],
    bidder: 'richaudience',
    params: {
      bidfloor: 0.5,
      ifa: 'AAAAAAAAA-BBBB-CCCC-1111-222222220000',
      pid: 'ADb1f40rmi',
      supplyType: 'app',
    },
    auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6'
  }];

  var DEFAULT_PARAMS_WO_OPTIONAL = [{
    adUnitCode: 'test-div',
    bidId: '2c7c8e9c900244',
    sizes: [
      [300, 250],
      [300, 600],
      [728, 90],
      [970, 250]
    ],
    bidder: 'richaudience',
    params: {
      pid: 'ADb1f40rmi',
      supplyType: 'site',
    },
    auctionId: '851adee7-d843-48f9-a7e9-9ff00573fcbf',
    bidRequestsCount: 1,
    bidderRequestId: '1858b7382993ca',
    transactionId: '29df2112-348b-4961-8863-1b33684d95e6'
  }];

  var BID_PARAMS_EIDS = [{
    'bidder': 'richaudience',
    'params': {
      'pid': 'IHOhChZNuI',
      'supplyType': 'site'
    },
    'userIdAsEids': [],
    'sizes': [
      [
        300,
        250
      ],
      [
        300,
        600
      ]
    ],
  }];

  var id5 = {
    'source': 'id5-sync.com',
    'uids': [
      {
        'id': 'id5-string-cookie',
        'atype': 1,
        'ext': {
          'linkType': 2,
          'pba': 'id5-pba',
          'abTestingControlGroup': false
        }
      }
    ]
  };

  var first_id = {
    'source': 'first-id.fr',
    'uids': [
      {
        'id': 'value read from cookie or local storage',
        'atype': 1,
        'ext': {
          'stype': 'ppuid'
        }
      }
    ]
  };

  var three_party_provided = {
    'source': '3rdpartyprovided.com',
    'uids': [
      {
        'id': 'value read from cookie or local storage',
        'atype': 3,
        'ext': {
          'stype': 'dmp'
        }
      }
    ]
  };

  var BID_RESPONSE = {
    body: {
      cpm: 1.50,
      adm: '<!-- script -->',
      media_type: 'js',
      width: 300,
      height: 250,
      creative_id: '189198063',
      netRevenue: true,
      currency: 'USD',
      ttl: 300,
      dealId: 'dealId',
      adomain: ['richaudience.com']
    }
  };

  var BID_RESPONSE_VIDEO = {
    body: {
      cpm: 1.50,
      media_type: 'video',
      width: 1,
      height: 1,
      creative_id: '189198063',
      netRevenue: true,
      currency: 'USD',
      ttl: 300,
      vastXML: '<VAST></VAST>',
      dealId: 'dealId',
      adomain: ['richaudience.com']
    }
  };

  var DEFAULT_PARAMS_GDPR = {
    gdprConsent: {
      consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
      gdprApplies: true
    },
    refererInfo: {
      page: 'http://domain.com',
      numIframes: 0
    }
  };

  it('Referer undefined', function () {
    config.setConfig({
      'currency': { 'adServerCurrency': 'USD' }
    });

    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {}
    });
    const requestContent = JSON.parse(request[0].data);
    expect(requestContent).to.have.property('referer').and.to.equal(null);
    expect(requestContent).to.have.property('referer').and.to.equal(null);
  });

  it('Verify build request to prebid 3.0 display test', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    expect(request[0]).to.have.property('method').and.to.equal('POST');
    const requestContent = JSON.parse(request[0].data);
    expect(requestContent).to.have.property('bidfloor').and.to.equal(0.5);
    expect(requestContent).to.have.property('pid').and.to.equal('ADb1f40rmi');
    expect(requestContent).to.not.have.property('supplyType');
    expect(requestContent).to.have.property('auctionId').and.to.equal('0cb3144c-d084-4686-b0d6-f5dbe917c563');
    expect(requestContent).to.not.have.property('bidId');
    expect(requestContent).to.not.have.property('BidRequestsCount');
    expect(requestContent).to.not.have.property('bidder');
    expect(requestContent).to.not.have.property('bidderRequestId');
    expect(requestContent).to.have.property('tagId').and.to.equal('test-div');
    expect(requestContent).to.have.property('referer').and.to.equal('https%3A%2F%2Fdomain.com');
    expect(requestContent).to.have.property('sizes');
    expect(requestContent.sizes[0]).to.have.property('w').and.to.equal(300);
    expect(requestContent.sizes[0]).to.have.property('h').and.to.equal(250);
    expect(requestContent.sizes[1]).to.have.property('w').and.to.equal(300);
    expect(requestContent.sizes[1]).to.have.property('h').and.to.equal(600);
    expect(requestContent.sizes[2]).to.have.property('w').and.to.equal(728);
    expect(requestContent.sizes[2]).to.have.property('h').and.to.equal(90);
    expect(requestContent.sizes[3]).to.have.property('w').and.to.equal(970);
    expect(requestContent.sizes[3]).to.have.property('h').and.to.equal(250);
    expect(requestContent).to.have.property('transactionId').and.to.equal('29df2112-348b-4961-8863-1b33684d95e6');
    expect(requestContent).to.have.property('timeout').and.to.equal(600);
    expect(requestContent).to.not.have.property('numIframes');
    expect(typeof requestContent.scr_rsl === 'string');
    expect(typeof requestContent.gpid === 'string');
    expect(requestContent).to.have.property('kws').and.to.equal('key1=value1;key2=value2');
  });

  it('Verify build request to prebid video inestream', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_VIDEO_IN, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    expect(request[0]).to.have.property('method').and.to.equal('POST');
    const requestContent = JSON.parse(request[0].data);

    expect(requestContent).to.not.have.property('demand');
    expect(requestContent.videoData).to.have.property('format').and.to.equal('instream');
  });

  it('Verify build request to prebid video outstream', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_VIDEO_OUT, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    expect(request[0]).to.have.property('method').and.to.equal('POST');
    const requestContent = JSON.parse(request[0].data);

    expect(requestContent).to.not.have.property('demand');
    expect(requestContent.videoData).to.have.property('format').and.to.equal('outstream');
    expect(request[0].videoData).to.have.property('format').and.to.equal('outstream');
    expect(request[0].adUnitCode).to.equal('test-div');
  });

  describe('video ORTB fields', function () {
    const bidderRequest = {
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    };

    function bidFor(mediaTypes) {
      return [{
        adUnitCode: 'test-div',
        bidId: '2c7c8e9c900244',
        mediaTypes: mediaTypes,
        bidder: 'richaudience',
        params: { pid: 'ADb1f40rmi', supplyType: 'site' },
        auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563'
      }];
    }

    function videoDataFor(video) {
      const request = spec.buildRequests(bidFor({
        video: Object.assign({ playerSize: [640, 480], mimes: ['video/mp4'] }, video)
      }), bidderRequest);
      return JSON.parse(request[0].data).videoData;
    }

    it('forwards the plcmt and playbackmethod declared on the ad unit', function () {
      const videoData = videoDataFor({ context: 'instream', plcmt: 2, playbackmethod: [2, 6] });
      expect(videoData).to.have.property('plcmt').and.to.equal(2);
      expect(videoData).to.have.property('playbackmethod').and.to.deep.equal([2, 6]);
    });

    it('forwards the plcmt the core derives for outstream ad units', function () {
      expect(videoDataFor({ context: 'outstream', plcmt: 4 })).to.have.property('plcmt').and.to.equal(4);
    });

    it('omits plcmt and playbackmethod when the ad unit declares neither', function () {
      const videoData = videoDataFor({ context: 'instream' });
      expect(videoData).to.not.have.property('plcmt');
      expect(videoData).to.not.have.property('playbackmethod');
    });

    it('does not send video fields on banner requests', function () {
      const request = spec.buildRequests(DEFAULT_PARAMS_WO_OPTIONAL, bidderRequest);
      expect(JSON.parse(request[0].data).videoData).to.deep.equal({ format: 'banner' });
    });

    it('marks a banner-only ad unit as banner', function () {
      const request = spec.buildRequests(bidFor({ banner: { sizes: [[300, 250]] } }), bidderRequest);
      expect(JSON.parse(request[0].data).videoData).to.deep.equal({ format: 'banner' });
    });

    it('sends both the banner sizes and the video data on multiformat ad units', function () {
      const request = spec.buildRequests(bidFor({
        banner: { sizes: [[300, 250]] },
        video: { context: 'outstream', playerSize: [640, 480], mimes: ['video/mp4'], plcmt: 4 }
      }), bidderRequest);
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent.sizes).to.deep.equal([{ w: 300, h: 250 }]);
      expect(requestContent.videoData.format).to.equal('outstream');
      expect(requestContent.videoData.plcmt).to.equal(4);
    });
  });

  it('announces the prebid channel and version', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_WO_OPTIONAL, {
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const channel = JSON.parse(request[0].data).ext.prebid.channel;
    expect(channel).to.have.property('name').and.to.equal('pbjs');
    expect(channel.version).to.be.a('string').and.to.match(/^\d+\.\d+\.\d+/);
  });

  it('announces the prebid channel on video requests too', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_VIDEO_OUT, {
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const requestContent = JSON.parse(request[0].data);
    expect(requestContent.ext.prebid.channel.name).to.equal('pbjs');
    expect(requestContent.device.ext.visibility).to.have.property('hidden').and.to.be.a('boolean');
  });

  describe('displaymanager', function () {
    const bidderRequest = {
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    };

    function payloadFor(ortb2Imp, bids) {
      const bid = Object.assign({}, (bids || DEFAULT_PARAMS_WO_OPTIONAL)[0], ortb2Imp ? { ortb2Imp } : {});
      return JSON.parse(spec.buildRequests([bid], bidderRequest)[0].data);
    }

    it('announces Prebid.js and its version when the publisher declares nothing', function () {
      const requestContent = payloadFor();
      expect(requestContent).to.have.property('displaymanager').and.to.equal('Prebid.js');
      expect(requestContent.displaymanagerver).to.be.a('string').and.to.match(/^\d+\.\d+\.\d+/);
    });

    it('lets the publisher override both fields through ortb2Imp', function () {
      const requestContent = payloadFor({ displaymanager: 'PublisherPlayer', displaymanagerver: '4.2.0' });
      expect(requestContent).to.have.property('displaymanager').and.to.equal('PublisherPlayer');
      expect(requestContent).to.have.property('displaymanagerver').and.to.equal('4.2.0');
    });

    it('only defaults the field the publisher left out', function () {
      const requestContent = payloadFor({ displaymanager: 'PublisherPlayer' });
      expect(requestContent).to.have.property('displaymanager').and.to.equal('PublisherPlayer');
      expect(requestContent.displaymanagerver).to.be.a('string').and.to.match(/^\d+\.\d+\.\d+/);
    });
  });

  describe('floors', function () {
    const bidderRequestEUR = {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: { page: 'https://domain.com', numIframes: 0 },
      ortb2: { ext: { prebid: { adServerCurrency: 'EUR' } } }
    };

    function bannerBid(overrides) {
      return Object.assign({
        adUnitCode: 'test-div',
        bidId: '2c7c8e9c900244',
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bidder: 'richaudience',
        params: { pid: 'ADb1f40rmi', supplyType: 'site' },
        auctionId: '0cb3144c-d084-4686-b0d6-f5dbe917c563'
      }, overrides);
    }

    it('falls back to params.bidfloor when the floors module is absent', function () {
      const bid = bannerBid({ params: { pid: 'ADb1f40rmi', supplyType: 'site', bidfloor: 0.5 } });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent.bidfloor).to.equal(0.5);
      expect(requestContent.currencyCode).to.equal('EUR');
    });

    it('queries getFloor() in the currency announced in currencyCode', function () {
      const calls = [];
      const bid = bannerBid({
        getFloor: (args) => {
          calls.push(args);
          return { currency: args.currency, floor: 1.2 };
        }
      });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent.bidfloor).to.equal(1.2);
      expect(requestContent.currencyCode).to.equal('EUR');
      expect(calls).to.have.lengthOf(1);
      expect(calls[0]).to.deep.equal({ currency: 'EUR', mediaType: '*', size: '*' });
    });

    it('lets the core resolve the media type instead of picking one', function () {
      const calls = [];
      const bid = bannerBid({
        mediaTypes: { video: { context: 'outstream', playerSize: [640, 480], mimes: ['video/mp4'] } },
        getFloor: (args) => {
          calls.push(args);
          return { currency: args.currency, floor: 0.8 };
        }
      });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      expect(JSON.parse(request[0].data).bidfloor).to.equal(0.8);
      expect(calls.map(c => c.mediaType)).to.deep.equal(['*']);
    });

    it('sends the higher of params.bidfloor and the floors module value', function () {
      const bid = bannerBid({
        params: { pid: 'ADb1f40rmi', supplyType: 'site', bidfloor: 0.5 },
        getFloor: ({ currency }) => ({ currency, floor: 1.2 })
      });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent.bidfloor).to.equal(1.2);
      expect(requestContent.currencyCode).to.equal('EUR');
    });

    it('keeps params.bidfloor when it is the higher of the two', function () {
      const bid = bannerBid({
        params: { pid: 'ADb1f40rmi', supplyType: 'site', bidfloor: 2.5 },
        getFloor: ({ currency }) => ({ currency, floor: 1.2 })
      });
      const requestContent = JSON.parse(spec.buildRequests([bid], bidderRequestEUR)[0].data);
      expect(requestContent.bidfloor).to.equal(2.5);
      expect(requestContent.currencyCode).to.equal('EUR');
    });

    it('omits bidfloor and currencyCode when getFloor() yields no usable floor and there is no param', function () {
      const bid = bannerBid({ getFloor: () => null });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent).to.not.have.property('bidfloor');
      expect(requestContent).to.not.have.property('currencyCode');
    });

    it('announces a floor the module could not convert in its own currency', function () {
      const bid = bannerBid({
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        getFloor: () => ({ currency: 'USD', floor: 0.9 })
      });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      expect(request).to.have.lengthOf(1);
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent.bidfloor).to.equal(0.9);
      expect(requestContent.currencyCode).to.equal('USD');
    });

    it('leaves params.bidfloor out when it cannot be compared with the module floor', function () {
      const bid = bannerBid({
        params: { pid: 'ADb1f40rmi', supplyType: 'site', bidfloor: 2.5 },
        getFloor: () => ({ currency: 'USD', floor: 0.9 })
      });
      const requestContent = JSON.parse(spec.buildRequests([bid], bidderRequestEUR)[0].data);
      expect(requestContent.bidfloor).to.equal(0.9);
      expect(requestContent.currencyCode).to.equal('USD');
    });

    it('falls back to params.bidfloor when getFloor() throws', function () {
      const bid = bannerBid({
        params: { pid: 'ADb1f40rmi', supplyType: 'site', bidfloor: 0.33 },
        getFloor: () => { throw new Error('no floor'); }
      });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent.bidfloor).to.equal(0.33);
      expect(requestContent.currencyCode).to.equal('EUR');
    });

    it('omits bidfloor when getFloor() throws and there is no param', function () {
      const bid = bannerBid({ getFloor: () => { throw new Error('no floor'); } });
      const request = spec.buildRequests([bid], bidderRequestEUR);
      expect(JSON.parse(request[0].data)).to.not.have.property('bidfloor');
    });

    it('defaults the announced currency to USD when no ad server currency is set', function () {
      const bid = bannerBid({ params: { pid: 'ADb1f40rmi', supplyType: 'site', bidfloor: 0.5 } });
      const request = spec.buildRequests([bid], {
        gdprConsent: { consentString: '', gdprApplies: false },
        refererInfo: { page: 'https://domain.com', numIframes: 0 }
      });
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent.bidfloor).to.equal(0.5);
      expect(requestContent.currencyCode).to.equal('USD');
    });
  });

  describe('gdpr test', function () {
    it('Verify build request with GDPR', function () {
      config.setConfig({
        'currency': {
          'adServerCurrency': 'USD'
        },
        consentManagement: {
          cmpApi: 'iab',
          timeout: 8000,
          allowAuctionWithoutConsent: true
        }
      });

      const request = spec.buildRequests(DEFAULT_PARAMS_WO_OPTIONAL, {
        gdprConsent: {
          consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
          gdprApplies: true
        },
        refererInfo: {
          page: 'https://domain.com',
          numIframes: 0
        }
      });
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent).to.have.property('gdpr_consent').and.to.equal('BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA');
    });

    it('Verify adding ifa param', function () {
      const request = spec.buildRequests(DEFAULT_PARAMS_APP, {
        gdprConsent: {
          consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
          gdprApplies: true
        },
        refererInfo: {
          page: 'https://domain.com',
          numIframes: 0
        }
      });
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent).to.have.property('ifa').and.to.equal('AAAAAAAAA-BBBB-CCCC-1111-222222220000');
    });

    it('Verify build request with GDPR without gdprApplies', function () {
      config.setConfig({
        'currency': {
          'adServerCurrency': 'EUR'
        },
        consentManagement: {
          cmp: 'iab',
          consentRequired: true,
          timeout: 8000,
          allowAuctionWithoutConsent: true
        }
      });
      const request = spec.buildRequests(DEFAULT_PARAMS_WO_OPTIONAL, {
        gdprConsent: {
          consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA'
        },
        refererInfo: {
          page: 'https://domain.com',
          numIframes: 0
        }
      });
      const requestContent = JSON.parse(request[0].data);
      expect(requestContent).to.have.property('gdpr_consent').and.to.equal('BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA');
    });
  });

  describe('page visibility test', function () {
    function setPageHidden(hidden) {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    }

    afterEach(function () {
      delete document.hidden;
    });

    function buildAndParse() {
      const request = spec.buildRequests(DEFAULT_PARAMS_WO_OPTIONAL, {
        refererInfo: {
          page: 'https://domain.com',
          numIframes: 0
        }
      });
      return JSON.parse(request[0].data);
    }

    it('reports the page as not hidden when the tab is active', function () {
      setPageHidden(false);
      expect(buildAndParse().device.ext.visibility.hidden).to.equal(false);
    });

    it('reports the page as hidden when the tab is in the background', function () {
      setPageHidden(true);
      expect(buildAndParse().device.ext.visibility.hidden).to.equal(true);
    });
  });

  describe('UID test', function () {
    config.setConfig({
      consentManagement: {
        cmpApi: 'iab',
        timeout: 5000,
        allowAuctionWithoutConsent: true
      },
      userSync: {
        userIds: [{
          name: 'id5Id',
          params: {
            partner: 173, // change to the Partner Number you received from ID5
            pd: 'MT1iNTBjY...' // optional, see table below for a link to how to generate this
          },
          storage: {
            type: 'html5', // 'html5' is the required storage type
            name: 'id5id', // 'id5id' is the required storage name
            expires: 90, // storage lasts for 90 days
            refreshInSeconds: 8 * 3600 // refresh ID every 8 hours to ensure it's fresh
          }
        }],
        auctionDelay: 50 // 50ms maximum auction delay, applies to all userId modules
      }
    });

    it('Verify build return empty users', function () {
      var request = spec.buildRequests(BID_PARAMS_EIDS, DEFAULT_PARAMS_GDPR);
      var requestContent = JSON.parse(request[0].data);

      expect(requestContent.eids).to.deep.equal([]);
    });

    it('Verify build return all users', function () {
      BID_PARAMS_EIDS[0].userIdAsEids = [id5, three_party_provided, first_id];
      var request = spec.buildRequests(BID_PARAMS_EIDS, DEFAULT_PARAMS_GDPR);
      var requestContent = JSON.parse(request[0].data);
      expect(requestContent.eids).to.deep.equal([id5, three_party_provided, first_id]);
    });

    it('Verify build return first-id.fr users', function () {
      BID_PARAMS_EIDS[0].userIdAsEids = [first_id];
      var request = spec.buildRequests(BID_PARAMS_EIDS, DEFAULT_PARAMS_GDPR);
      var requestContent = JSON.parse(request[0].data);
      expect(requestContent.eids).to.deep.equal([first_id]);
    });

    it('Verify build return first-id.fr users', function () {
      BID_PARAMS_EIDS[0].userIdAsEids = [first_id];
      var request = spec.buildRequests(BID_PARAMS_EIDS, DEFAULT_PARAMS_GDPR);
      var requestContent = JSON.parse(request[0].data);
      expect(requestContent.eids).to.deep.equal([first_id]);
    });

    it('Verify build return users []', function () {
      BID_PARAMS_EIDS[0].userIdAsEids = [];
      var request = spec.buildRequests(BID_PARAMS_EIDS, DEFAULT_PARAMS_GDPR);
      var requestContent = JSON.parse(request[0].data);
      expect(requestContent.eids).to.deep.equal([]);
    });

    it('Verify build return users null', function () {
      BID_PARAMS_EIDS[0].userIdAsEids = null;
      var request = spec.buildRequests(BID_PARAMS_EIDS, DEFAULT_PARAMS_GDPR);
      var requestContent = JSON.parse(request[0].data);
      expect(requestContent.eids).to.deep.equal([]);
    });

    it('Verify build return users {}', function () {
      BID_PARAMS_EIDS[0].userIdAsEids = null;
      var request = spec.buildRequests(BID_PARAMS_EIDS, DEFAULT_PARAMS_GDPR);
      var requestContent = JSON.parse(request[0].data);
      expect(requestContent.eids).to.deep.equal([]);
    });
  });

  it('Verify interprete response', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const bids = spec.interpretResponse(BID_RESPONSE, request[0]);
    expect(bids).to.have.lengthOf(1);
    const bid = bids[0];
    expect(bid.requestId).to.equal('2c7c8e9c900244');
    expect(bid.cpm).to.equal(1.50);
    expect(bid.ad).to.equal('<!-- script -->');
    expect(bid.mediaType).to.equal('js');
    expect(bid.width).to.equal(300);
    expect(bid.height).to.equal(250);
    expect(bid.creativeId).to.equal('189198063');
    expect(bid.netRevenue).to.equal(true);
    expect(bid.currency).to.equal('USD');
    expect(bid.ttl).to.equal(300);
    expect(bid.dealId).to.equal('dealId');
    expect(bid.meta.advertiserDomains[0]).to.equal('richaudience.com');
  });

  it('response without adomain does not throw and returns empty advertiserDomains', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const response = { body: { ...BID_RESPONSE.body } };
    delete response.body.adomain;

    const bids = spec.interpretResponse(response, request[0]);
    expect(bids).to.have.lengthOf(1);
    expect(bids[0].meta.advertiserDomains).to.deep.equal([]);
  });

  it('returns [] when cpm is 0 or undefined', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const zeroCpm = { body: { ...BID_RESPONSE.body, cpm: 0 } };
    expect(spec.interpretResponse(zeroCpm, request[0])).to.deep.equal([]);

    const noCpm = { body: { ...BID_RESPONSE.body } };
    delete noCpm.body.cpm;
    expect(spec.interpretResponse(noCpm, request[0])).to.deep.equal([]);
  });

  it('returns [] when the creative for the media type is missing', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const noAdm = { body: { ...BID_RESPONSE.body } };
    delete noAdm.body.adm;
    expect(spec.interpretResponse(noAdm, request[0])).to.deep.equal([]);

    const noVast = { body: { ...BID_RESPONSE_VIDEO.body } };
    delete noVast.body.vastXML;
    expect(spec.interpretResponse(noVast, request[0])).to.deep.equal([]);
  });

  it('returns [] on an empty no-bid body without throwing', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    expect(spec.interpretResponse({ body: {} }, request[0])).to.deep.equal([]);
    expect(spec.interpretResponse({ body: null }, request[0])).to.deep.equal([]);
    expect(spec.interpretResponse({}, request[0])).to.deep.equal([]);
  });

  it('builds a video bid without a renderer when the request carries no videoData', function () {
    const bidRequest = { bidId: 'req-1', tagId: 'test-div', data: JSON.stringify({ bidId: 'req-1' }) };
    const bids = spec.interpretResponse(BID_RESPONSE_VIDEO, bidRequest);
    expect(bids).to.have.lengthOf(1);
    expect(bids[0].vastXml).to.equal('<VAST></VAST>');
    expect(bids[0].renderer).to.equal(undefined);
  });

  it('no banner media response inestream', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_VIDEO_IN, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const bids = spec.interpretResponse(BID_RESPONSE_VIDEO, request[0]);
    expect(bids).to.have.lengthOf(1);
    const bid = bids[0];
    expect(bid.cpm).to.equal(1.50);
    expect(bid.mediaType).to.equal('video');
    expect(bid.vastXml).to.equal('<VAST></VAST>');
    expect(bid.cpm).to.equal(1.50);
    expect(bid.width).to.equal(1);
    expect(bid.height).to.equal(1);
    expect(bid.creativeId).to.equal('189198063');
    expect(bid.netRevenue).to.equal(true);
    expect(bid.currency).to.equal('USD');
    expect(bid.ttl).to.equal(300);
    expect(bid.dealId).to.equal('dealId');
    expect(bid.meta.advertiserDomains[0]).to.equal('richaudience.com');
  });

  it('no banner media response outstream', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_VIDEO_OUT, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const bids = spec.interpretResponse(BID_RESPONSE_VIDEO, request[0]);
    expect(bids).to.have.lengthOf(1);
    const bid = bids[0];
    expect(bid.cpm).to.equal(1.50);
    expect(bid.mediaType).to.equal('video');
    expect(bid.vastXml).to.equal('<VAST></VAST>');
    expect(bid.renderer.url).to.equal('https://cdn3.richaudience.com/prebidVideo/player.js');
    expect(bid.renderer.adUnitCode).to.equal('test-div');
    expect(bid.cpm).to.equal(1.50);
    expect(bid.width).to.equal(1);
    expect(bid.height).to.equal(1);
    expect(bid.creativeId).to.equal('189198063');
    expect(bid.netRevenue).to.equal(true);
    expect(bid.currency).to.equal('USD');
    expect(bid.ttl).to.equal(300);
    expect(bid.dealId).to.equal('dealId');
  });

  it('interpretResponse reads the render context from the request without parsing its data', function () {
    const request = {
      bidId: '2c7c8e9c900244',
      tagId: 'test-div',
      videoData: { format: 'outstream' },
      data: 'not-json'
    };

    let bids;
    expect(() => { bids = spec.interpretResponse(BID_RESPONSE_VIDEO, request); }).to.not.throw();
    expect(bids).to.have.lengthOf(1);
    expect(bids[0].mediaType).to.equal('video');
    expect(bids[0].vastXml).to.equal('<VAST></VAST>');
    expect(bids[0].renderer.url).to.equal('https://cdn3.richaudience.com/prebidVideo/player.js');
  });

  it('banner media and response VAST', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_BANNER_OUTSTREAM, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {
        page: 'https://domain.com',
        numIframes: 0
      }
    });

    const bids = spec.interpretResponse(BID_RESPONSE_VIDEO, request[0]);
    const bid = bids[0];
    expect(bid.mediaType).to.equal('video');
    expect(bid.vastXml).to.equal('<VAST></VAST>');
    expect(bid.renderer.url).to.equal('https://cdn3.richaudience.com/prebidVideo/player.js');
  });

  it('Verifies bidder_code', function () {
    expect(spec.code).to.equal('richaudience');
  });

  it('Verifies bidder aliases', function () {
    expect(spec.aliases).to.have.lengthOf(1);
    expect(spec.aliases[0]).to.deep.equal({ code: 'ra', gvlid: 108 });
  });

  it('Verifies bidder gvlid', function () {
    expect(spec.gvlid).to.equal(108);
  });

  it('Verifies bidder supportedMediaTypes', function () {
    expect(spec.supportedMediaTypes).to.have.lengthOf(2);
    expect(spec.supportedMediaTypes[0]).to.equal('banner');
    expect(spec.supportedMediaTypes[1]).to.equal('video');
  });

  it('Verifies if bid request is valid', function () {
    expect(spec.isBidRequestValid(DEFAULT_PARAMS_NEW_SIZES[0])).to.equal(true);
    expect(spec.isBidRequestValid(DEFAULT_PARAMS_WO_OPTIONAL[0])).to.equal(true);
    expect(spec.isBidRequestValid({})).to.equal(false);
    expect(spec.isBidRequestValid({
      params: {}
    })).to.equal(false);
    expect(spec.isBidRequestValid({
      params: {
        pid: 'ADb1f40rmi'
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        supplyType: 'site'
      }
    })).to.equal(false);
    expect(spec.isBidRequestValid({
      params: {
        supplyType: 'app'
      }
    })).to.equal(false);
    expect(spec.isBidRequestValid({
      params: {
        pid: 'ADb1f40rmi',
        supplyType: 'site'
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        pid: ['1gCB5ZC4XL', '1a40xk8qSV'],
        supplyType: 'site'
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        pid: 'ADb1f40rmi',
        supplyType: 'site'
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        pid: 'ADb1f40rmi',
        supplyType: 'app',
        ifa: 'AAAAAAAAA-BBBB-CCCC-1111-222222220000',
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        pid: 'ADb1f40rmi',
        supplyType: 'site',
        bidfloor: 0.50,
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        pid: 'ADb1f40rmi',
        supplyType: 'site',
        bidfloor: 0.50,
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        pid: ['1gCB5ZC4XL', '1a40xk8qSV'],
        bidfloor: 0.50,
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        pid: ['1gCB5ZC4XL', '1a40xk8qSV'],
        supplyType: 'site',
        bidfloor: 0.50,
      }
    })).to.equal(true);
    expect(spec.isBidRequestValid({
      params: {
        supplyType: 'site',
        bidfloor: 0.50,
        ifa: 'AAAAAAAAA-BBBB-CCCC-1111-222222220000',
      }
    })).to.equal(false);
    expect(spec.isBidRequestValid({
      params: {
        pid: ['1gCB5ZC4XL', '1a40xk8qSV'],
        supplyType: 'site',
        bidfloor: 0.50,
        ifa: 'AAAAAAAAA-BBBB-CCCC-1111-222222220000',
      }
    })).to.equal(true);
  });

  it('should pass schain', function () {
    const schain = {
      'ver': '1.0',
      'complete': 1,
      'nodes': [{
        'asi': 'richaudience.com',
        'sid': '00001',
        'hp': 1
      }, {
        'asi': 'richaudience-2.com',
        'sid': '00002',
        'hp': 1
      }]
    };

    DEFAULT_PARAMS_NEW_SIZES[0].ortb2 = {
      source: {
        ext: {
          schain: {
            'ver': '1.0',
            'complete': 1,
            'nodes': [{
              'asi': 'richaudience.com',
              'sid': '00001',
              'hp': 1
            }, {
              'asi': 'richaudience-2.com',
              'sid': '00002',
              'hp': 1
            }]
          }
        }
      }
    };

    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {}
    });
    const requestContent = JSON.parse(request[0].data);
    expect(requestContent).to.have.property('schain').to.deep.equal(schain);
  });

  it('should pass DSA', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_DSA, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {}
    });
    const requestContent = JSON.parse(request[0].data);
    expect(requestContent).to.have.property('dsa').property('dsarequired').and.to.equal(2);
    expect(requestContent).to.have.property('dsa').property('pubrender').and.to.equal(1);
    expect(requestContent).to.have.property('dsa').property('datatopub').and.to.equal(1);
    expect(requestContent.dsa.transparency[0]).to.have.property('domain').and.to.equal('richaudience.com');
  });

  it('should pass gpid with gpid', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES_GPID, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {}
    });
    const requestContent = JSON.parse(request[0].data);
    expect(requestContent).to.have.property('gpid').and.to.equal('/19968336/header-bid-tag-1#example-2');
  });
  it('should pass gpid with pbadslot', function () {
    const request = spec.buildRequests(DEFAULT_PARAMS_NEW_SIZES_PBADSLOT, {
      gdprConsent: {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      refererInfo: {}
    });
    const requestContent = JSON.parse(request[0].data);
    expect(requestContent).to.have.property('gpid').and.to.equal('/19968336/header-bid-tag-1#example-2');
  });

  describe('onTimeout', function () {
    beforeEach(function () {
      sinon.stub(utils, 'triggerPixel');
    });

    afterEach(function () {
      utils.triggerPixel.restore();
    });
    it('onTimeout exist as a function', () => {
      expect(spec.onTimeout).to.exist.and.to.be.a('function');
    });
    it('should send timeouts', function () {
      spec.onTimeout(DEFAULT_PARAMS_VIDEO_TIMEOUT);
      expect(utils.triggerPixel.called).to.equal(true);
      expect(utils.triggerPixel.firstCall.args[0]).to.equal('https://s.richaudience.com/err/?ec=6&ev=3000&pla=ADb1f40rmi&int=PREBID&pltfm=&node=&dm=' + window.location.host);
    });
    it('should take the timeout domain from the frame location in refererInfo', function () {
      const getRefererInfo = sinon.stub(refererDetection, 'getRefererInfo').returns({ domain: 'publisher.example', frameLocation: 'https://frame.example:8443/ad' });
      try {
        spec.onTimeout(DEFAULT_PARAMS_VIDEO_TIMEOUT);
      } finally {
        getRefererInfo.restore();
      }
      expect(utils.triggerPixel.firstCall.args[0]).to.match(/&dm=frame\.example:8443$/);
    });
  });

  describe('userSync', function () {
    it('reads the referer with the registered code, so alias page-detail rules apply', function () {
      const getRefererInfo = sinon.stub(refererDetection, 'getRefererInfo').returns({ page: 'https://publisher.example/page' });
      try {
        spec.getUserSyncs.call({ ...spec, code: 'ra' }, { iframeEnabled: false, pixelEnabled: true }, [], {});
        expect(getRefererInfo.lastCall.args[0]).to.include({ componentType: 'bidder', componentName: 'ra' });
      } finally {
        getRefererInfo.restore();
      }
    });

    let sandbox;
    // the syncOptions core passes to getUserSyncs under the userSync config the test set, for the sync types under
    // test; the others are left off
    function coreSyncOptions(types = ['iframe', 'image']) {
      return {
        iframeEnabled: types.includes('iframe') && userSync.canBidderRegisterSync('iframe', 'richaudience'),
        pixelEnabled: types.includes('image') && userSync.canBidderRegisterSync('image', 'richaudience'),
      };
    }
    beforeEach(function () {
      sandbox = sinon.createSandbox();
    });
    afterEach(function () {
      sandbox.restore();
    });
    it('Verifies user syncs iframe include', function () {
      config.setConfig({
        'userSync': { filterSettings: { iframe: { bidders: '*', filter: 'include' } } }
      });

      var syncs = spec.getUserSyncs({
        iframeEnabled: true
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      );
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true,
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: true,
      }, [], { consentString: '', gdprApplies: false });
      expect(syncs).to.have.lengthOf(1);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
      }, [], { consentString: '', gdprApplies: true });
      expect(syncs).to.have.lengthOf(0);
    });
    it('syncs under an include list that names richaudience', function () {
      config.setConfig({
        'userSync': { filterSettings: { iframe: { bidders: ['richaudience'], filter: 'include' } } }
      });
      const syncs = spec.getUserSyncs(coreSyncOptions(), [BID_RESPONSE], { consentString: '', gdprApplies: false });
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');
    });
    it('Verifies user syncs iframe exclude', function () {
      config.setConfig({
        'userSync': { filterSettings: { iframe: { bidders: '*', filter: 'exclude' } } }
      });

      var syncs = spec.getUserSyncs(coreSyncOptions(['iframe']), [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      );
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true,
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs(coreSyncOptions(['iframe']), [], { consentString: '', gdprApplies: false });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
      }, [], { consentString: '', gdprApplies: true });
      expect(syncs).to.have.lengthOf(0);
    });

    it('Verifies user syncs image include', function () {
      config.setConfig({
        'userSync': { filterSettings: { image: { bidders: '*', filter: 'include' } } }
      });

      var syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: true
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        referer: 'http://domain.com',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('image');

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: true
      }, [BID_RESPONSE], {
        consentString: '',
        referer: 'http://domain.com',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('image');

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: true
      }, [], {
        consentString: null,
        referer: 'http://domain.com',
        gdprApplies: false
      });
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('image');
    });

    it('Verifies user syncs image exclude', function () {
      config.setConfig({
        'userSync': { filterSettings: { image: { bidders: '*', filter: 'exclude' } } }
      });

      var syncs = spec.getUserSyncs(coreSyncOptions(['image']), [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        referer: 'http://domain.com',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs(coreSyncOptions(['image']), [BID_RESPONSE], {
        consentString: '',
        referer: 'http://domain.com',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs(coreSyncOptions(['image']), [], {
        consentString: null,
        referer: 'http://domain.com',
        gdprApplies: false
      });
      expect(syncs).to.have.lengthOf(0);
    });

    it('Verifies user syncs iframe/image include', function () {
      config.setConfig({
        'userSync': {
          filterSettings: {
            iframe: { bidders: '*', filter: 'include' },
            image: { bidders: '*', filter: 'include' }
          }
        }
      });

      var syncs = spec.getUserSyncs({
        iframeEnabled: true,
        pixelEnabled: true
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      );
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true,
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: true,
        pixelEnabled: true
      }, [], { consentString: '', gdprApplies: false });
      expect(syncs).to.have.lengthOf(1);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [], { consentString: '', gdprApplies: true });
      expect(syncs).to.have.lengthOf(0);
    });

    it('Verifies user syncs iframe/image exclude', function () {
      config.setConfig({
        'userSync': {
          filterSettings: {
            iframe: { bidders: '*', filter: 'exclude' },
            image: { bidders: '*', filter: 'exclude' }
          }
        }
      });

      var syncs = spec.getUserSyncs(coreSyncOptions(), [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      );
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true,
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs(coreSyncOptions(), [], { consentString: '', gdprApplies: false });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [], { consentString: '', gdprApplies: true });
      expect(syncs).to.have.lengthOf(0);
    });

    it('Verifies user syncs iframe exclude / image include', function () {
      config.setConfig({
        'userSync': {
          filterSettings: {
            iframe: { bidders: '*', filter: 'exclude' },
            image: { bidders: '*', filter: 'include' }
          }
        }
      });

      var syncs = spec.getUserSyncs(coreSyncOptions(), [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      );
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('image');

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true,
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs(coreSyncOptions(), [], { consentString: '', gdprApplies: false });
      expect(syncs).to.have.lengthOf(1);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [], { consentString: '', gdprApplies: true });
      expect(syncs).to.have.lengthOf(0);
    });

    it('Verifies user syncs iframe include / image exclude', function () {
      config.setConfig({
        'userSync': {
          filterSettings: {
            iframe: { bidders: '*', filter: 'include' },
            image: { bidders: '*', filter: 'exclude' }
          }
        }
      });

      var syncs = spec.getUserSyncs({
        iframeEnabled: true,
        pixelEnabled: true
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      },
      );
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true,
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [BID_RESPONSE], {
        consentString: 'BOZcQl_ObPFjWAeABAESCD-AAAAjx7_______9______9uz_Ov_v_f__33e8__9v_l_7_-___u_-33d4-_1vf99yfm1-7ftr3tp_87ues2_Xur__59__3z3_NohBgA',
        gdprApplies: true
      });
      expect(syncs).to.have.lengthOf(0);

      syncs = spec.getUserSyncs({
        iframeEnabled: true,
        pixelEnabled: true
      }, [], { consentString: '', gdprApplies: false });
      expect(syncs).to.have.lengthOf(1);

      syncs = spec.getUserSyncs({
        iframeEnabled: false,
        pixelEnabled: false
      }, [], { consentString: '', gdprApplies: true });
      expect(syncs).to.have.lengthOf(0);
    });

    it('Verifies user syncs iframe/image include with GPP', function () {
      config.setConfig({
        'userSync': { filterSettings: { iframe: { bidders: '*', filter: 'include' } } }
      });

      let syncs = spec.getUserSyncs({ iframeEnabled: true }, [BID_RESPONSE], {
        gppString: 'DBABL~BVVqAAEABgA.QA',
        applicableSections: [7]
      },
      );
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('iframe');

      config.setConfig({
        'userSync': { filterSettings: { image: { bidders: '*', filter: 'include' } } }
      });

      syncs = spec.getUserSyncs({ pixelEnabled: true }, [BID_RESPONSE], {
        gppString: 'DBABL~BVVqAAEABgA.QA',
        applicableSections: [7, 5]
      },
      );
      expect(syncs).to.have.lengthOf(1);
      expect(syncs[0].type).to.equal('image');
    });

    it('Verifies user syncs URL image include with GPP', function () {
      const refererStub = sinon.stub(refererDetection, 'getRefererInfo').returns({ page: 'http://domain.com' });
      const gppConsent = {
        gppString: 'DBACMYA~CP5P4cAP5P4cAPoABAESAlEAAAAAAAAAAAAAA2QAQA2ADZABADYAAAAA.QA2QAQA2AAAA.IA2QAQA2AAAA~BP5P4cAP5P4cAPoABABGBACAAAAAAAAAAAAAAAAAAA.YAAAAAAAAAA',
        applicableSections: [0]
      };
      const result = spec.getUserSyncs({ pixelEnabled: true }, undefined, undefined, undefined, gppConsent);
      refererStub.restore();
      expect(result).to.deep.equal([{
        type: 'image',
        url: `https://sync.richaudience.com/bf7c142f4339da0278e83698a02b0854/?referrer=http%3A%2F%2Fdomain.com&gpp=DBACMYA~CP5P4cAP5P4cAPoABAESAlEAAAAAAAAAAAAAA2QAQA2ADZABADYAAAAA.QA2QAQA2AAAA.IA2QAQA2AAAA~BP5P4cAP5P4cAPoABABGBACAAAAAAAAAAAAAAAAAAA.YAAAAAAAAAA&gpp_sid=0`
      }]);
    });

    it('Verifies image sync is skipped when the page referer is unavailable', function () {
      config.setConfig({
        'userSync': { filterSettings: { image: { bidders: '*', filter: 'include' } } }
      });

      const refererStub = sinon.stub(refererDetection, 'getRefererInfo').returns({ page: null });
      const syncs = spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [BID_RESPONSE], {
        consentString: '',
        gdprApplies: false
      });
      refererStub.restore();
      expect(syncs).to.have.lengthOf(0);
    });
  });
});
