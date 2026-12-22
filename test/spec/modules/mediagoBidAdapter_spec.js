import { expect } from 'chai';
import {
  spec,
  getPmgUID,
  storage,
  THIRD_PARTY_COOKIE_ORIGIN,
  COOKIE_KEY_MGUID,
  getCurrentTimeToUTCString
} from 'modules/mediagoBidAdapter.js';
import { getPageTitle, getPageDescription, getPageKeywords, getConnectionDownLink } from '../../../libraries/fpdUtils/pageInfo.js';
import { activityParams } from 'src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from 'src/activities/modules.js';
import { config } from 'src/config.js';
import * as storageManager from 'src/storageManager.js';
import { transformSizesOrtb } from '../../../libraries/sizeUtils/tranformSize.js';
import * as utils from 'src/utils.js';
import * as pixels from 'src/utils/pixels.js';
import { expectWinPixelsFollowBidderRules } from '../../helpers/winPixels.js';

const pageDetailParams = () => activityParams(MODULE_TYPE_BIDDER, 'mediago');

describe('mediago:BidAdapterTests', function () {
  const bidRequestData = {
    bidderCode: 'mediago',
    auctionId: '7fae02a9-0195-472f-ba94-708d3bc2c0d9',
    bidderRequestId: '4fec04e87ad785',
    bids: [
      {
        bidder: 'mediago',
        params: {
          token: '85a6b01e41ac36d49744fad726e3655d',
          siteId: 'siteId_01',
          zoneId: 'zoneId_01',
          publisher: '52',
          position: 'left',
          referrer: 'https://trace.mediago.io',
          bidfloor: 0.01,
          ortb2Imp: {
            ext: {
              gpid: 'adslot_gpid',
              tid: 'tid_01',
              data: {
                browsi: {
                  browsiViewability: 'NA'
                },
                adserver: {
                  name: 'adserver_name',
                  adslot: 'adslot_name'
                },
                pbadslot: '/12345/my-gpt-tag-0'
              }
            }
          }
        },
        mediaTypes: {
          banner: {
            sizes: [[300, 250]],
            pos: 'left'
          }
        },
        ortb2: {
          site: {
            cat: ['IAB2'],
            keywords: 'power tools, drills, tools=industrial',
            content: {
              keywords: 'video, source=streaming'
            },
            publisher: {
              domain: 'mediago.io'
            },
          },
          user: {
            ext: {
              data: {}
            }
          }
        },
        adUnitCode: 'regular_iframe',
        transactionId: '7b26fdae-96e6-4c35-a18b-218dda11397d',
        sizes: [[300, 250]],
        bidId: '54d73f19c9d47a',
        bidderRequestId: '4fec04e87ad785',
        auctionId: '883a346a-6d62-4adb-a600-0f3a869061d1',
        src: 'client',
        bidRequestsCount: 1,
        bidderRequestsCount: 1,
        bidderWinsCount: 0
      }
    ],
    gdprConsent: {
      consentString: 'BOJ8RZsOJ8RZsABAB8AAAAAZ+A==',
      gdprApplies: true,
      apiVersion: 2,
      vendorData: {
        purpose: {
          consents: {
            1: false
          }
        }
      }
    },
    userIdAsEids: [
      { source: 'adserver.org', uids: [{ id: 'sample-userid' }] },
      { source: 'criteo.com', uids: [{ id: 'sample-criteo-userid' }] },
      { source: 'netid.de', uids: [{ id: 'sample-netId-userid' }] },
      { source: 'liveramp.com', uids: [{ id: 'sample-idl-userid' }] },
      { source: 'uidapi.com', uids: [{ id: 'sample-uid2-value' }] },
      { source: 'puburl.com', uids: [{ id: 'pubid1' }] },
      { source: 'puburl2.com', uids: [{ id: 'pubid2' }, { id: 'pubid2-123' }] }
    ]
  };
  let request = [];

  it('mediago:validate_pub_params', function () {
    expect(
      spec.isBidRequestValid({
        bidder: 'mediago',
        params: {
          token: ['85a6b01e41ac36d49744fad726e3655d'],
          publisher: ['test_publisher']
        }
      })
    ).to.equal(true);
  });

  it('should return false when token is missing', function () {
    expect(spec.isBidRequestValid({ bidder: 'mediago' })).to.be.false;
    expect(spec.isBidRequestValid({ bidder: 'mediago', params: {} })).to.be.false;
    expect(spec.isBidRequestValid({ bidder: 'mediago', params: { publisher: 'pub1' } })).to.be.false;
  });

  it('should return false when token is empty string', function () {
    expect(spec.isBidRequestValid({ bidder: 'mediago', params: { token: '' } })).to.be.false;
  });

  it('uses the current bid publisher rather than a previous validation', function () {
    const bid = { ...bidRequestData.bids[0], params: { token: 'test-token', publisher: 'pub-xyz' } };
    expect(spec.isBidRequestValid(bid)).to.be.true;
    spec.isBidRequestValid({ bidder: 'mediago', params: { token: 'other-token', publisher: 'other-publisher' } });
    const request = spec.buildRequests([bid], bidRequestData);
    expect(request.url).to.include('tn=test-token');
    expect(JSON.parse(request.data).site.publisher.id).to.equal('pub-xyz');
    const withoutPublisher = { ...bid, params: { token: 'test-token' } };
    expect(JSON.parse(spec.buildRequests([withoutPublisher], bidRequestData).data).site.publisher.id).to.be.undefined;
  });

  it('separates requests by token and publisher and keeps same-account impressions together', function () {
    const base = bidRequestData.bids[0];
    const makeBid = (bidId, token, publisher) => ({ ...base, bidId, params: { token, publisher } });
    const bids = [
      makeBid('one', 'token-a', 'pub-a'),
      makeBid('two', 'token-a', 'pub-a'),
      { ...makeBid('three', 'token-b', 'pub-b'), mediaTypes: { native: {} }, nativeOrtbRequest: { ver: '1.2', assets: [] } },
      makeBid('four', 'token-a', 'pub-c')
    ];
    bids.forEach(bid => expect(spec.isBidRequestValid(bid)).to.be.true);
    const requests = spec.buildRequests(bids, bidRequestData);
    expect(requests).to.have.lengthOf(3);
    expect(requests.map(req => req.url.split('tn=')[1])).to.deep.equal(['token-a', 'token-b', 'token-a']);
    expect(requests.map(req => JSON.parse(req.data).site.publisher.id)).to.deep.equal(['pub-a', 'pub-b', 'pub-c']);
    expect(requests.map(req => JSON.parse(req.data).imp.map(imp => imp.id))).to.deep.equal([['one', 'two'], ['three'], ['four']]);
    expect(Object.keys(requests[0]._mediaTypeMap)).to.have.members(['one', 'two']);
    expect(requests[1]._mediaTypeMap).to.deep.equal({ three: 'native' });
    expect(JSON.parse(requests[1].data).imp[0].native).to.exist;
    expect(requests[2]._mediaTypeMap).to.deep.equal({ four: 'banner' });
    expect(spec.buildRequests([], bidRequestData)).to.deep.equal([]);
  });

  it('mediago:validate_generated_params', function () {
    request = spec.buildRequests(bidRequestData.bids, bidRequestData);
    const req_data = JSON.parse(request.data);
    expect(req_data.imp).to.have.lengthOf(1);

    const banner = req_data.imp[0].banner;
    expect(banner.w).to.equal(300);
    expect(banner.h).to.equal(250);
    expect(banner.format).to.deep.equal([{ w: 300, h: 250 }]);
  });

  it('mediago:validate_transactionId_in_request', function () {
    request = spec.buildRequests(bidRequestData.bids, bidRequestData);
    const req_data = JSON.parse(request.data);
    expect(req_data.imp[0].ext.transactionId).to.equal('7b26fdae-96e6-4c35-a18b-218dda11397d');
  });

  it('mediago:validate_pbjs_source_and_version_in_request', function () {
    request = spec.buildRequests(bidRequestData.bids, bidRequestData);
    const req_data = JSON.parse(request.data);
    expect(req_data.ext.pbjsversion).to.be.a('string');
    expect(req_data.ext.pbjsversion.length).to.be.above(0);
  });

  describe('page title and meta tags', function () {
    let topDoc, originalTitle, metas;

    beforeEach(function () {
      topDoc = utils.getWindowTop().document;
      originalTitle = topDoc.title;
      topDoc.title = 'Page Title';
      metas = [['description', 'Page Description'], ['keywords', 'k1, k2']].map(([name, content]) => {
        const meta = topDoc.createElement('meta');
        meta.setAttribute('name', name);
        meta.setAttribute('content', content);
        topDoc.head.appendChild(meta);
        return meta;
      });
    });

    afterEach(function () {
      metas.forEach(meta => meta.remove());
      topDoc.title = originalTitle;
      config.resetConfig();
    });

    it('should send the page title, description and keywords', function () {
      const payload = JSON.parse(spec.buildRequests(bidRequestData.bids, bidRequestData).data);
      expect(payload.ext.page).to.include({ title: 'Page Title', desc: 'Page Description', keywords: 'k1, k2' });
    });

    it('should not send them when transmitPageDetail is denied', function () {
      config.setConfig({ pageDetail: { reduce: true } });
      const payload = JSON.parse(spec.buildRequests(bidRequestData.bids, bidRequestData).data);
      expect(payload.ext.page).to.not.have.any.keys('title', 'desc', 'keywords');
    });
  });

  describe('mediago: buildRequests', function() {
    describe('getPmgUID function', function() {
      let sandbox;

      beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(storage, 'getCookie');
        sandbox.stub(storage, 'setCookie');
        sandbox.stub(utils, 'generateUUID').returns('new-uuid');
        sandbox.stub(storage, 'cookiesAreEnabled');
      });

      afterEach(() => {
        sandbox.restore();
      });

      it('should generate new UUID and set cookie when no existing cookie', () => {
        storage.cookiesAreEnabled.callsFake(() => true);
        storage.getCookie.callsFake(() => null);
        const uid = getPmgUID();
        expect(uid).to.equal('new-uuid');
        expect(storage.setCookie.calledOnce).to.be.true;
      });

      it('should return existing UUID from cookie without setting new one', () => {
        storage.cookiesAreEnabled.callsFake(() => true);
        storage.getCookie.callsFake(() => 'existing-uuid');
        const uid = getPmgUID();
        expect(uid).to.equal('existing-uuid');
        expect(storage.setCookie.called).to.be.false;
      });

      it('should return undefined when cookies are not enabled', () => {
        storage.cookiesAreEnabled.callsFake(() => false);
        const uid = getPmgUID();
        expect(uid).to.be.undefined;
        expect(storage.setCookie.called).to.be.false;
      });

      it('should ignore gdprConsent parameter (not used by implementation)', () => {
        storage.cookiesAreEnabled.callsFake(() => true);
        storage.getCookie.callsFake(() => null);
        expect(getPmgUID({ gdprApplies: true, consentString: 'BOJ8RZsOJ8RZsABAB8AAAAAZ+A==' })).to.equal('new-uuid');
        expect(getPmgUID({ gdprApplies: false })).to.equal('new-uuid');
        expect(getPmgUID(undefined)).to.equal('new-uuid');
      });
    });

    describe('buyeruid and user.id logic', function() {
      let sandbox;

      const makeBidRequests = (overrides = {}) => [{
        bidder: 'mediago',
        params: { token: 'test-token' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        sizes: [[300, 250]],
        bidId: 'bid-1',
        adUnitCode: 'ad-1',
        userIdAsEids: [],
        ...overrides
      }];

      const baseBidderRequest = {
        bidderRequestId: 'req-1',
        refererInfo: { domain: 'example.com', page: 'https://example.com' },
        timeout: 2000,
        ortb2: {},
      };

      beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(storage, 'getCookie');
        sandbox.stub(storage, 'setCookie');
        sandbox.stub(storage, 'cookiesAreEnabled').returns(true);
        sandbox.stub(utils, 'generateUUID').returns('generated-uuid');
      });

      afterEach(() => {
        sandbox.restore();
      });

      it('should use mguid cookie as buyeruid when available', () => {
        storage.getCookie.callsFake((key) => {
          if (key === '__mguid_') return 'mguid-value';
          if (key === '__pmguid_') return 'pmguid-value';
          return null;
        });

        const bidRequests = makeBidRequests();
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.user.buyeruid).to.equal('mguid-value');
      });

      it('should leave buyeruid undefined when mguid is not available', () => {
        storage.getCookie.callsFake((key) => {
          if (key === '__pmguid_') return 'pmguid-value';
          return null;
        });

        const bidRequests = makeBidRequests();
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.user.buyeruid).to.be.undefined;
      });

      it('should use crumbs.pubcid as user.id with highest priority', () => {
        storage.getCookie.returns(null);
        const bidRequests = makeBidRequests({
          crumbs: { pubcid: 'crumbs-pubcid-value' },
          userIdAsEids: [{ source: 'pubcid.org', uids: [{ id: 'eids-pubcid-value' }] }],
        });
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.user.id).to.equal('crumbs-pubcid-value');
      });

      it('should fallback to pubcid.org eid when crumbs.pubcid is absent', () => {
        storage.getCookie.returns(null);
        const bidRequests = makeBidRequests({
          userIdAsEids: [{ source: 'pubcid.org', uids: [{ id: 'eids-pubcid-value' }] }],
        });
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.user.id).to.equal('eids-pubcid-value');
      });

      it('should fallback to sharedid.org when both crumbs.pubcid and pubcid.org are absent', () => {
        storage.getCookie.returns(null);
        const bidRequests = makeBidRequests({
          userIdAsEids: [{ source: 'sharedid.org', uids: [{ id: 'eids-sharedid-value' }] }],
        });
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.user.id).to.equal('eids-sharedid-value');
      });

      it('should have undefined user.id when no pubcid source is available', () => {
        storage.getCookie.returns(null);
        const bidRequests = makeBidRequests({
          userIdAsEids: [{ source: 'criteo.com', uids: [{ id: 'criteo-id' }] }],
        });
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.user.id).to.be.undefined;
      });
    });

    describe('getDeviceOs branch coverage', function() {
      let sandbox;
      let originalUAD;

      const makeBidRequest = () => [{
        bidder: 'mediago',
        params: { token: 'test-token' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        sizes: [[300, 250]],
        bidId: 'bid-os-test',
        adUnitCode: 'ad-os-test',
        userIdAsEids: [],
      }];

      const baseBidderRequest = {
        bidderRequestId: 'req-os-1',
        refererInfo: { domain: 'example.com', page: 'https://example.com' },
        timeout: 2000,
        ortb2: {},
      };

      beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(storage, 'getCookie').returns(null);
        sandbox.stub(storage, 'setCookie');
        sandbox.stub(storage, 'cookiesAreEnabled').returns(true);
        originalUAD = navigator.userAgentData;
      });

      afterEach(() => {
        sandbox.restore();
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: originalUAD });
        try { delete navigator.platform; } catch (e) {}
      });

      it('should use navigator.platform when userAgentData is unavailable', function() {
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: undefined });
        const bidRequests = makeBidRequest();
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.device.os).to.be.a('string');
        expect(payload.device.os.length).to.be.above(0);
      });

      it('should fallback to getOsInfo when both userAgentData and platform are falsy', function() {
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: undefined });
        Object.defineProperty(navigator, 'platform', { configurable: true, value: '' });
        const bidRequests = makeBidRequest();
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
        expect(payload.device.os).to.be.a('string');
      });

      it('should use ortb2.device.sua.platform.brand when available', function() {
        const bidRequests = makeBidRequest();
        spec.isBidRequestValid(bidRequests[0]);
        const payload = JSON.parse(spec.buildRequests(bidRequests, {
          ...baseBidderRequest,
          ortb2: { device: { sua: { platform: { brand: 'Chrome OS' } } } }
        }).data);
        expect(payload.device.os).to.equal('Chrome OS');
      });
    });
  });

  it('mediago:validate_response_params', function () {
    let adm =
      '<link rel="stylesheet" href="https://cdn.mediago.io/js/style/style_banner_300*250.css"><div id="mgcontainer-99afea272c2b0e8626489674ddb7a0bb" class="mediago-placement imgTopTitleBottom" style="position:relative;width:298px;height:248px;overflow:hidden"><a href="https://trace.mediago.io/api/bidder/track?tn=39934c2bda4debbe4c680be1dd02f5d3&price=djUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk&evt=102&rid=6e28cfaf115a354ea1ad8e1304d6d7b8&campaignid=1339145&impid=44-300x250-1&offerid=24054386&test=0&time=1660789795&cp=jZDh1xu6_QqJLlKVtCkiHIP_TER6gL9jeTrlHCBoxOM&clickid=44_6e28cfaf115a354ea1ad8e1304d6d7b8_44-300x250-1&acid=599&trackingid=99afea272c2b0e8626489674ddb7a0bb&uid=a865b9ae-fa9e-4c09-8204-2db99ac7c8f7&jt=2&url=oxZA2i2aUVY76Xy2t3HffaK_ZtBDsgFwFc_Nbnw-bz3yCxmoUyZvATKnFc9ZkUfT1eQizhtczCwDzjHwwwDgTehUnp1EwdY4g1LRcuOwlRpXnVTt3zPQdaVx5nVDw25by7lQ0q469LCv2eEFDTAv_FOuVT32WiOx_ArOIlxCnDGpjPLUNyxm3cTZFGOJn4B7&bm=2&la=en&cn=us&cid=3998296&info=Si3oM-qfCbw2iZRYs01BkUWyH6c5CQWHrA8CQLE0VHcXAcf4ljY9dyLzQ4vAlTWd6-j_ou4ySor3e70Ll7wlKiiauQKaUkZqNoTizHm73C4FK8DYJSTP3VkhJV8RzrYk&sid=128__110__1__12__28__38__163__96__58__24__47__99&sp=djUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk&scp=zK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg&acu=USD&scu=USD&sgcp=zK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg&gprice=djUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk&gcp=zK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg&ah=&pb=&de=wjh.popin.cc&cat=&iv=0" target="_blank" class="mediago-placement-track" style="display: inline-block;"><img alt="Ranger\'s spot giant lion - vet is shocked when looking at the ultrasound" src="https://d2cli4kgl5uxre.cloudfront.net/ML/ff32b6f9b3bbc45c00b78b6674a2952e__scv1__300x175.png" style="height:70%;width:100%;border-width:0;border:none;"><h3 class="title" style="font-size:16px;">Ranger\'s spot giant lion - vet is shocked when looking at the ultrasound</h3></a><span class="source"><a class="sourcename" href="//www.mediago.io" target="_blank"><span>Ad</span> </a><a class="mgmgsrcnameadslabelurl" href="//www.mediago.io/privacy" target="_blank"><span>soo-healthy</span></a></span></div>';
    let temp = '%3Cscr';
    temp += 'ipt%3E';
    temp +=
      '!function()%7B%22use%20strict%22%3Bfunction%20f(t)%7Breturn(f%3D%22function%22%3D%3Dtypeof%20Symbol%26%26%22symbol%22%3D%3Dtypeof%20Symbol.iterator%3Ffunction(t)%7Breturn%20typeof%20t%7D%3Afunction(t)%7Breturn%20t%26%26%22function%22%3D%3Dtypeof%20Symbol%26%26t.constructor%3D%3D%3DSymbol%26%26t!%3D%3DSymbol.prototype%3F%22symbol%22%3Atypeof%20t%7D)(t)%7Dfunction%20l(t)%7Bvar%20e%3D0%3Carguments.length%26%26void%200!%3D%3Dt%3Ft%3A%7B%7D%3Btry%7Be.random_t%3D(new%20Date).getTime()%2Cg(function(t)%7Bvar%20e%3D1%3Carguments.length%26%26void%200!%3D%3Darguments%5B1%5D%3Farguments%5B1%5D%3A%22%22%3Bif(%22object%22!%3D%3Df(t))return%20e%3Bvar%20n%3Dfunction(t)%7Bfor(var%20e%2Cn%3D%5B%5D%2Co%3D0%2Ci%3DObject.keys(t)%3Bo%3Ci.length%3Bo%2B%2B)e%3Di%5Bo%5D%2Cn.push(%22%22.concat(e%2C%22%3D%22).concat(t%5Be%5D))%3Breturn%20n%7D(t).join(%22%26%22)%2Co%3De.indexOf(%22%23%22)%2Ci%3De%2Ct%3D%22%22%3Breturn-1!%3D%3Do%26%26(i%3De.slice(0%2Co)%2Ct%3De.slice(o))%2Cn%26%26(i%26%26-1!%3D%3Di.indexOf(%22%3F%22)%3Fi%2B%3D%22%26%22%2Bn%3Ai%2B%3D%22%3F%22%2Bn)%2Ci%2Bt%7D(e%2C%22https%3A%2F%2Ftrace.mediago.io%2Fapi%2Flog%2Ftrack%22))%7Dcatch(t)%7B%7D%7Dfunction%20g(t%2Ce%2Cn)%7B(t%3Dt%3Ft.split(%22%3B%3B%3B%22)%3A%5B%5D).map(function(t)%7Btry%7B0%3C%3Dt.indexOf(%22%2Fapi%2Fbidder%2Ftrack%22)%26%26n%26%26(t%2B%3D%22%26inIframe%3D%22.concat(!(!self.frameElement%7C%7C%22IFRAME%22!%3Dself.frameElement.tagName)%7C%7Cwindow.frames.length!%3Dparent.frames.length%7C%7Cself!%3Dtop)%2Ct%2B%3D%22%26pos_x%3D%22.concat(n.left%2C%22%26pos_y%3D%22).concat(n.top%2C%22%26page_w%3D%22).concat(n.page_width%2C%22%26page_h%3D%22).concat(n.page_height))%7Dcatch(t)%7Bl(%7Btn%3As%2Cwinloss%3A1%2Cfe%3A2%2Cpos_err_c%3A1002%2Cpos_err_m%3At.toString()%7D)%7Dvar%20e%3Dnew%20Image%3Be.src%3Dt%2Ce.style.display%3D%22none%22%2Ce.style.visibility%3D%22hidden%22%2Ce.width%3D0%2Ce.height%3D0%2Cdocument.body.appendChild(e)%7D)%7Dvar%20d%3D%5B%22https%3A%2F%2Ftrace.mediago.io%2Fapi%2Fbidder%2Ftrack%3Ftn%3D39934c2bda4debbe4c680be1dd02f5d3%26price%3DdjUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk%26evt%3D101%26rid%3D6e28cfaf115a354ea1ad8e1304d6d7b8%26campaignid%3D1339145%26impid%3D44-300x250-1%26offerid%3D24054386%26test%3D0%26time%3D1660789795%26cp%3DjZDh1xu6_QqJLlKVtCkiHIP_TER6gL9jeTrlHCBoxOM%26acid%3D599%26trackingid%3D99afea272c2b0e8626489674ddb7a0bb%26uid%3Da865b9ae-fa9e-4c09-8204-2db99ac7c8f7%26bm%3D2%26la%3Den%26cn%3Dus%26cid%3D3998296%26info%3DSi3oM-qfCbw2iZRYs01BkUWyH6c5CQWHrA8CQLE0VHcXAcf4ljY9dyLzQ4vAlTWd6-j_ou4ySor3e70Ll7wlKiiauQKaUkZqNoTizHm73C4FK8DYJSTP3VkhJV8RzrYk%26sid%3D128__110__1__12__28__38__163__96__58__24__47__99%26sp%3DdjUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk%26scp%3DzK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg%26acu%3DUSD%26scu%3DUSD%26sgcp%3DzK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg%26gprice%3DdjUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk%26gcp%3DzK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg%26ah%3D%26de%3Dwjh.popin.cc%26iv%3D0%22%2C%22%24%7BITRACKER2%7D%22%2C%22%24%7BITRACKER3%7D%22%2C%22%24%7BITRACKER4%7D%22%2C%22%24%7BITRACKER5%7D%22%2C%22%24%7BITRACKER6%7D%22%5D%2Cp%3D%5B%22https%3A%2F%2Ftrace.mediago.io%2Fapi%2Fbidder%2Ftrack%3Ftn%3D39934c2bda4debbe4c680be1dd02f5d3%26price%3DdjUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk%26evt%3D104%26rid%3D6e28cfaf115a354ea1ad8e1304d6d7b8%26campaignid%3D1339145%26impid%3D44-300x250-1%26offerid%3D24054386%26test%3D0%26time%3D1660789795%26cp%3DjZDh1xu6_QqJLlKVtCkiHIP_TER6gL9jeTrlHCBoxOM%26acid%3D599%26trackingid%3D99afea272c2b0e8626489674ddb7a0bb%26uid%3Da865b9ae-fa9e-4c09-8204-2db99ac7c8f7%26sid%3D128__110__1__12__28__38__163__96__58__24__47__99%26format%3D%26crid%3Dff32b6f9b3bbc45c00b78b6674a2952e%26bm%3D2%26la%3Den%26cn%3Dus%26cid%3D3998296%26info%3DSi3oM-qfCbw2iZRYs01BkUWyH6c5CQWHrA8CQLE0VHcXAcf4ljY9dyLzQ4vAlTWd6-j_ou4ySor3e70Ll7wlKiiauQKaUkZqNoTizHm73C4FK8DYJSTP3VkhJV8RzrYk%26sp%3DdjUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk%26scp%3DzK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg%26acu%3DUSD%26scu%3DUSD%26sgcp%3DzK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg%26gprice%3DdjUJcggeuWWfbm28q4WXHdgMFkO28DrGw49FnubQ0Bk%26gcp%3DzK0DRYY1UV-syqSpmcMYBpOebtoQJV9ZEJT0JFqbTQg%26ah%3D%26de%3Dwjh.popin.cc%26iv%3D0%22%2C%22%24%7BVTRACKER2%7D%22%2C%22%24%7BVTRACKER3%7D%22%2C%22%24%7BVTRACKER4%7D%22%2C%22%24%7BVTRACKER5%7D%22%2C%22%24%7BVTRACKER6%7D%22%5D%2Cs%3D%22f9f2b1ef23fe2759c2cad0953029a94b%22%2Cn%3Ddocument.getElementById(%22mgcontainer-99afea272c2b0e8626489674ddb7a0bb%22)%3Bn%26%26function()%7Bvar%20a%3Dn.getElementsByClassName(%22mediago-placement-track%22)%3Bif(a%26%26a.length)%7Bvar%20t%2Ce%3Dfunction(t)%7Bvar%20e%2Cn%2Co%2Ci%2Cc%2Cr%3B%22object%22%3D%3D%3Df(r%3Da%5Bt%5D)%26%26(e%3Dfunction(t)%7Btry%7Bvar%20e%3Dt.getBoundingClientRect()%2Cn%3De%26%26e.top%7C%7C-1%2Co%3De%26%26e.left%7C%7C-1%2Ci%3Ddocument.body.scrollWidth%7C%7C-1%2Ce%3Ddocument.body.scrollHeight%7C%7C-1%3Breturn%7Btop%3An.toFixed(0)%2Cleft%3Ao.toFixed(0)%2Cpage_width%3Ai%2Cpage_height%3Ae%7D%7Dcatch(o)%7Breturn%20l(%7Btn%3As%2Cwinloss%3A1%2Cfe%3A2%2Cpos_err_c%3A1001%2Cpos_err_m%3Ao.toString()%7D)%2C%7Btop%3A%22-1%22%2Cleft%3A%22-1%22%2Cpage_width%3A%22-1%22%2Cpage_height%3A%22-1%22%7D%7D%7D(r)%2C(n%3Dd%5Bt%5D)%26%26g(n%2C0%2Ce)%2Co%3Dp%5Bt%5D%2Ci%3D!1%2C(c%3Dfunction()%7BsetTimeout(function()%7Bvar%20t%2Ce%3B!i%26%26(t%3Dr%2Ce%3Dwindow.innerHeight%7C%7Cdocument.documentElement.clientHeight%7C%7Cdocument.body.clientHeight%2C(t.getBoundingClientRect()%26%26t.getBoundingClientRect().top)%3C%3De-.75*(t.offsetHeight%7C%7Ct.clientHeight))%3F(i%3D!0%2Co%26%26g(o))%3Ac()%7D%2C500)%7D)())%7D%3Bfor(t%20in%20a)e(t)%7D%7D()%7D()';
    temp += '%3B%3C%2Fscri';
    temp += 'pt%3E';
    adm += decodeURIComponent(temp);
    const serverResponse = {
      body: {
        id: 'mgprebidjs_0b6572fc-ceba-418f-b6fd-33b41ad0ac8a',
        seatbid: [
          {
            bid: [
              {
                id: '6e28cfaf115a354ea1ad8e1304d6d7b8',
                impid: '54d73f19c9d47a',
                price: 0.087581,
                adm: adm,
                cid: '1339145',
                crid: 'ff32b6f9b3bbc45c00b78b6674a2952e',
                w: 300,
                h: 250
              }
            ]
          }
        ],
        cur: 'USD'
      }
    };

    const bids = spec.interpretResponse(serverResponse);
    expect(bids).to.have.lengthOf(1);

    const bid = bids[0];
    expect(bid.creativeId).to.equal('ff32b6f9b3bbc45c00b78b6674a2952e');
    expect(bid.width).to.equal(300);
    expect(bid.height).to.equal(250);
    expect(bid.currency).to.equal('USD');
  });
});

describe('mediago: interpretResponse edge cases', function() {
  it('should return empty array for empty server response', function () {
    expect(spec.interpretResponse({}, {})).to.deep.equal([]);
  });

  it('should return empty array when body is missing', function () {
    expect(spec.interpretResponse({ body: null }, {})).to.deep.equal([]);
  });

  it('should return empty array when seatbid is empty', function () {
    expect(spec.interpretResponse({ body: { seatbid: [] } }, {})).to.deep.equal([]);
  });

  it('should skip bids that have no impid', function () {
    const response = {
      body: {
        seatbid: [{
          bid: [
            { id: 'bid-no-impid', price: 1.0, adm: '<div>ad</div>', crid: 'crid1', w: 300, h: 250 },
            { id: 'bid-with-impid', impid: 'imp-1', price: 2.0, adm: '<div>ad2</div>', crid: 'crid2', w: 728, h: 90 }
          ]
        }],
        cur: 'USD'
      }
    };
    const bids = spec.interpretResponse(response, {});
    expect(bids).to.have.lengthOf(1);
    expect(bids[0].requestId).to.equal('imp-1');
  });

  it('reads bids and deal IDs from every valid seat', function () {
    const response = {
      body: {
        cur: 'USD',
        seatbid: [
          { bid: [{ impid: 'banner-1', price: 1, adm: '<div/>', crid: 'c1', w: 300, h: 250, dealid: 'deal-1' }] },
          null,
          { bid: 'invalid' },
          { bid: [{ impid: 'native-1', price: 2, adm: JSON.stringify({ assets: [] }), crid: 'c2', dealid: 'deal-2' }] },
          { bid: [{ impid: 'banner-2', price: 3, adm: '<div/>', crid: 'c3', w: 300, h: 250 }] }
        ]
      }
    };
    const bids = spec.interpretResponse(response, { _mediaTypeMap: { 'native-1': 'native' } });
    expect(bids.map(bid => bid.requestId)).to.deep.equal(['banner-1', 'native-1', 'banner-2']);
    expect(bids.map(bid => bid.dealId)).to.deep.equal(['deal-1', 'deal-2', '']);
    expect(bids[1].mediaType).to.equal('native');
    expect(spec.interpretResponse({ body: { seatbid: {} } })).to.deep.equal([]);
  });

  it('should default dealId to empty string', function () {
    const response = {
      body: {
        seatbid: [{ bid: [{ id: 'b1', impid: 'imp-1', price: 1.0, adm: '<div/>', crid: 'c1', w: 300, h: 250 }] }],
        cur: 'USD'
      }
    };
    const bids = spec.interpretResponse(response, {});
    expect(bids[0].dealId).to.equal('');
  });

  it('should default adomain to empty array when missing', function () {
    const response = {
      body: {
        seatbid: [{ bid: [{ id: 'b1', impid: 'imp-1', price: 1.0, adm: '<div/>', crid: 'c1', w: 300, h: 250 }] }],
        cur: 'USD'
      }
    };
    const bids = spec.interpretResponse(response, {});
    expect(bids[0].meta.advertiserDomains).to.deep.equal([]);
  });

  it('should set netRevenue to true and ttl to expected value', function () {
    const response = {
      body: {
        seatbid: [{ bid: [{ id: 'b1', impid: 'imp-1', price: 0.5, adm: '<div/>', crid: 'c1', w: 300, h: 250 }] }],
        cur: 'USD'
      }
    };
    const bids = spec.interpretResponse(response, {});
    expect(bids[0].netRevenue).to.be.true;
    expect(bids[0].ttl).to.equal(500);
  });

  it('should include nurl in bid response', function () {
    const response = {
      body: {
        seatbid: [{ bid: [{ id: 'b1', impid: 'imp-1', price: 0.5, adm: '<div/>', crid: 'c1', w: 300, h: 250, nurl: 'https://example.com/win' }] }],
        cur: 'USD'
      }
    };
    const bids = spec.interpretResponse(response, {});
    expect(bids[0].nurl).to.equal('https://example.com/win');
  });
});

describe('mediago: getUserSyncs', function() {
  const COOKY_SYNC_IFRAME_URL = 'https://cdn.mediago.io/js/cookieSync.html';
  const IFRAME_ENABLED = { iframeEnabled: true, pixelEnabled: false };
  const IFRAME_DISABLED = { iframeEnabled: false, pixelEnabled: false };
  const GDPR_CONSENT = { consentString: 'gdprConsentString', gdprApplies: true };
  const USP_CONSENT = { consentString: 'uspConsentString' };

  let syncParamUrl = `dm=${encodeURIComponent(location.origin || `https://${location.host}`)}`;
  syncParamUrl += '&gdpr=1&gdpr_consent=gdprConsentString&ccpa_consent=uspConsentString';
  const expectedIframeSyncs = [{ type: 'iframe', url: `${COOKY_SYNC_IFRAME_URL}?${syncParamUrl}` }];

  it('should return nothing if iframe is disabled', () => {
    const userSyncs = spec.getUserSyncs(IFRAME_DISABLED, undefined, GDPR_CONSENT, USP_CONSENT, undefined);
    expect(userSyncs).to.be.undefined;
  });

  it('should do userSyncs if iframe is enabled', () => {
    const userSyncs = spec.getUserSyncs(IFRAME_ENABLED, undefined, GDPR_CONSENT, USP_CONSENT, undefined);
    expect(userSyncs).to.deep.equal(expectedIframeSyncs);
  });
});

describe('mediago Bid Adapter Tests', function () {
  describe('buildRequests', () => {
    describe('getPageTitle function', function() {
      let sandbox, originalTitle;
      beforeEach(() => { sandbox = sinon.createSandbox(); originalTitle = document.title; });
      afterEach(() => { document.title = originalTitle; sandbox.restore(); });

      it('should return the top document title if available', function() {
        const fakeTopWindow = { document: { title: 'Top Document Title', head: { querySelector: () => ({ content: 'og' }) } } };
        expect(getPageTitle(pageDetailParams(), { top: fakeTopWindow })).to.equal('Top Document Title');
      });

      it('should return og:title from top if title is empty', function() {
        const fakeTopWindow = {
          document: { title: '', head: { querySelector: sandbox.stub().withArgs('meta[property="og:title"]').returns({ content: 'Top OG Title' }) } }
        };
        expect(getPageTitle(pageDetailParams(), { top: fakeTopWindow })).to.equal('Top OG Title');
      });

      it('should fallback to current document title', function() {
        document.title = 'Test Page Title';
        sandbox.stub(document.head, 'querySelector').withArgs('meta[property="og:title"]').returns(null);
        expect(getPageTitle(pageDetailParams(), { top: undefined })).to.equal('Test Page Title');
      });

      it('should fallback to current og:title if document.title is empty', function() {
        document.title = '';
        sandbox.stub(document.head, 'querySelector').withArgs('meta[property="og:title"]').returns({ content: 'OG Title' });
        expect(getPageTitle(pageDetailParams(), { top: undefined })).to.equal('OG Title');
      });

      it('should return empty string if nothing is found', function() {
        document.title = '';
        sandbox.stub(document.head, 'querySelector').withArgs('meta[property="og:title"]').returns(null);
        expect(getPageTitle(pageDetailParams(), { top: undefined })).to.equal('');
      });

      it('should handle top access exceptions and fallback to current document', function() {
        document.title = 'Current Document Title';
        sandbox.stub(document.head, 'querySelector').withArgs('meta[property="og:title"]').returns(null);
        const fakeWindow = { top: { get document() { throw new Error('Access denied'); } } };
        expect(getPageTitle(pageDetailParams(), fakeWindow)).to.equal('Current Document Title');
      });
    });

    describe('getPageDescription function', function() {
      let sandbox;
      beforeEach(() => { sandbox = sinon.createSandbox(); });
      afterEach(() => { sandbox.restore(); });

      it('should return top document description if available', function() {
        const fakeTopWindow = { document: { head: { querySelector: sandbox.stub().withArgs('meta[name="description"]').returns({ content: 'Top Desc' }) } } };
        expect(getPageDescription(pageDetailParams(), { top: fakeTopWindow })).to.equal('Top Desc');
      });

      it('should return top og:description if description is not present', function() {
        const fakeTopWindow = { document: { head: { querySelector: sandbox.stub().withArgs('meta[property="og:description"]').returns({ content: 'Top OG Desc' }) } } };
        expect(getPageDescription(pageDetailParams(), { top: fakeTopWindow })).to.equal('Top OG Desc');
      });

      it('should return an empty description, not og:description, when the description tag is present but empty', function() {
        const querySelector = sandbox.stub();
        querySelector.withArgs('meta[name="description"]').returns({ content: '' });
        querySelector.withArgs('meta[property="og:description"]').returns({ content: 'Top OG Desc' });
        expect(getPageDescription(pageDetailParams(), { top: { document: { head: { querySelector } } } })).to.equal('');
      });

      it('should fallback to current document on top access exception', function() {
        sandbox.stub(document.head, 'querySelector').withArgs('meta[name="description"]').returns({ content: 'Current Desc' });
        const fakeWindow = { top: { get document() { throw new Error('Access denied'); } } };
        expect(getPageDescription(pageDetailParams(), fakeWindow)).to.equal('Current Desc');
      });

      it('should fallback to current og:description if description is absent and top is inaccessible', function() {
        sandbox.stub(document.head, 'querySelector').withArgs('meta[property="og:description"]').returns({ content: 'Current OG Desc' });
        const fakeWindow = { top: { get document() { throw new Error('Access denied'); } } };
        expect(getPageDescription(pageDetailParams(), fakeWindow)).to.equal('Current OG Desc');
      });
    });

    describe('getPageKeywords function', function() {
      let sandbox;
      beforeEach(() => { sandbox = sinon.createSandbox(); });
      afterEach(() => { sandbox.restore(); });

      it('should return top document keywords if available', function() {
        const fakeTopWindow = { document: { head: { querySelector: sandbox.stub().withArgs('meta[name="keywords"]').returns({ content: 'k1, k2' }) } } };
        expect(getPageKeywords(pageDetailParams(), { top: fakeTopWindow })).to.equal('k1, k2');
      });

      it('should fallback to current document keywords on top access exception', function() {
        sandbox.stub(document.head, 'querySelector').withArgs('meta[name="keywords"]').returns({ content: 'k3, k4' });
        const fakeWindow = { top: { get document() { throw new Error('Access denied'); } } };
        expect(getPageKeywords(pageDetailParams(), fakeWindow)).to.equal('k3, k4');
      });

      it('should return empty string if no keywords meta tag', function() {
        sandbox.stub(document.head, 'querySelector').withArgs('meta[name="keywords"]').returns(null);
        expect(getPageKeywords(pageDetailParams())).to.equal('');
      });
    });

    describe('getConnectionDownLink function', function() {
      it('should return downlink as string if available', function() {
        expect(getConnectionDownLink({ navigator: { connection: { downlink: 2.5 } } })).to.equal('2.5');
      });

      it('should return undefined if downlink/connection/navigator is missing', function() {
        expect(getConnectionDownLink({ navigator: { connection: {} } })).to.be.undefined;
        expect(getConnectionDownLink({ navigator: {} })).to.be.undefined;
        expect(getConnectionDownLink({})).to.be.undefined;
      });
    });

    describe('getUserSyncs with message event listener', function() {
      let sandbox, messageHandler;
      beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(storage, 'setCookie');
        sandbox.stub(storageManager, 'getStorageManager').returns(storage);
        sandbox.stub(window, 'removeEventListener');
        sandbox.stub(window, 'addEventListener').callsFake((type, handler) => {
          if (type === 'message') messageHandler = handler;
        });
        spec.getUserSyncs({ iframeEnabled: true }, [], undefined, undefined);
      });
      afterEach(() => { sandbox.restore(); });

      it('should set a cookie when a valid message is received', () => {
        const fakeEvent = {
          data: { optout: '', mguid: '12345' },
          origin: THIRD_PARTY_COOKIE_ORIGIN,
          stopImmediatePropagation: sinon.spy()
        };
        expect(messageHandler).to.be.a('function');
        expect(window.addEventListener.calledWith('message', messageHandler, true)).to.be.true;
        messageHandler.call(window, fakeEvent);
        expect(fakeEvent.stopImmediatePropagation.calledOnce).to.be.true;
        expect(window.removeEventListener.calledWith('message', messageHandler, true)).to.be.true;
        expect(storage.setCookie.calledWith(COOKIE_KEY_MGUID, '12345', sinon.match.string)).to.be.true;
      });

      [
        { data: null, origin: THIRD_PARTY_COOKIE_ORIGIN },
        { data: { mguid: '12345' }, origin: 'https://invalid-origin.com' }
      ].forEach(({ data, origin }) => {
        it(`ignores messages with ${data ? 'the wrong origin' : 'no data'}`, () => {
          const fakeEvent = { data, origin, stopImmediatePropagation: sinon.spy() };
          messageHandler.call(window, fakeEvent);
          expect(fakeEvent.stopImmediatePropagation.notCalled).to.be.true;
          expect(window.removeEventListener.notCalled).to.be.true;
          expect(storage.setCookie.notCalled).to.be.true;
        });
      });

      it('does not set a cookie for an opt-out message', () => {
        const event = { data: { optout: true, mguid: '12345' }, origin: THIRD_PARTY_COOKIE_ORIGIN, stopImmediatePropagation: sinon.spy() };
        messageHandler.call(window, event);
        expect(event.stopImmediatePropagation.calledOnce).to.be.true;
        expect(window.removeEventListener.calledWith('message', messageHandler, true)).to.be.true;
        expect(storage.setCookie.notCalled).to.be.true;
      });

      it('does not set a cookie when the message has no ID', () => {
        const event = { data: {}, origin: THIRD_PARTY_COOKIE_ORIGIN, stopImmediatePropagation: sinon.spy() };
        messageHandler.call(window, event);
        expect(event.stopImmediatePropagation.calledOnce).to.be.true;
        expect(window.removeEventListener.calledWith('message', messageHandler, true)).to.be.true;
        expect(storage.setCookie.notCalled).to.be.true;
      });
    });
  });
});

describe('mediago: getCurrentTimeToUTCString', function() {
  it('should return a UTC date string approximately 1 year in the future', function () {
    const now = Date.now();
    const result = getCurrentTimeToUTCString();
    const date = new Date(result);
    expect(isNaN(date.getTime())).to.be.false;
    const oneYearMs = 365 * 24 * 60 * 60 * 1000;
    expect(date.getTime()).to.be.closeTo(now + oneYearMs, 2000);
  });

  it('should return a string in valid UTC format', function () {
    const result = getCurrentTimeToUTCString();
    expect(result).to.be.a('string');
    expect(result).to.include('GMT');
  });
});

describe('mediago: buildRequests additional edge cases', function() {
  let sandbox;

  const baseBidderRequest = {
    bidderRequestId: 'req-edge-1',
    refererInfo: { domain: 'example.com', page: 'https://example.com' },
    timeout: 2000,
    ortb2: {},
  };

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(storage, 'getCookie').returns(null);
    sandbox.stub(storage, 'setCookie');
    sandbox.stub(storage, 'cookiesAreEnabled').returns(true);
  });

  afterEach(() => {
    sandbox.restore();
  });

  it('should include tmax from bidderRequest timeout', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-tmax',
      adUnitCode: 'ad-tmax',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, { ...baseBidderRequest, timeout: 3000 }).data);
    expect(payload.tmax).to.equal(3000);
  });

  it('should include site info from refererInfo', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-site',
      adUnitCode: 'ad-site',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, {
      ...baseBidderRequest,
      refererInfo: { domain: 'test.com', page: 'https://test.com/page', ref: 'https://google.com' }
    }).data);
    expect(payload.site.domain).to.equal('test.com');
    expect(payload.site.page).to.equal('https://test.com/page');
    expect(payload.site.ref).to.equal('https://google.com');
  });

  it('should handle bidfloor from getFloor function', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-floor',
      adUnitCode: 'ad-floor',
      userIdAsEids: [],
      getFloor: () => ({ currency: 'USD', floor: 1.5 }),
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
    expect(payload.imp[0].bidfloor).to.equal(1.5);
  });

  it('should include gpid from ortb2Imp.ext.gpid', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-gpid',
      adUnitCode: 'ad-gpid',
      userIdAsEids: [],
      ortb2Imp: { ext: { gpid: '/1234/homepage-top' } },
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
    expect(payload.imp[0].ext.gpid).to.equal('/1234/homepage-top');
  });

  it('should fallback gpid to params.placementId when ortb2Imp.ext.gpid is absent', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token', placementId: 'placement-abc' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-placement',
      adUnitCode: 'ad-placement',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
    expect(payload.imp[0].ext.gpid).to.equal('placement-abc');
  });

  it('should set gdpr fields in imp ext when gdprConsent is present', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-gdpr',
      adUnitCode: 'ad-gdpr',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, {
      ...baseBidderRequest,
      gdprConsent: { consentString: 'CONSENT_STRING', gdprApplies: false }
    }).data);
    expect(payload.imp[0].ext.consent).to.equal('CONSENT_STRING');
    expect(payload.imp[0].ext.gdpr).to.equal(0);
  });

  it('should handle multiple sizes and pick the first matching standard size', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token' },
      mediaTypes: { banner: { sizes: [[320, 50], [300, 250]] } },
      sizes: [[320, 50], [300, 250]],
      bidId: 'bid-multi-size',
      adUnitCode: 'ad-multi-size',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
    const banner = payload.imp[0].banner;
    expect(banner.format).to.have.lengthOf(2);
    expect(banner.w).to.be.a('number');
    expect(banner.h).to.be.a('number');
  });

  it('should set request method to POST and url to contain token', function () {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'my-token-123' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-url',
      adUnitCode: 'ad-url',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const request = spec.buildRequests(bidRequests, baseBidderRequest);
    expect(request.method).to.equal('POST');
    expect(request.url).to.include('my-token-123');
  });
});

describe('mediago: transformSizesOrtb', function() {
  it('should transform sizes correctly', function() {
    expect(transformSizesOrtb([300, 250])).to.deep.equal([{ w: 300, h: 250 }]);
    expect(transformSizesOrtb([[300, 250], [728, 90]])).to.deep.equal([{ w: 300, h: 250 }, { w: 728, h: 90 }]);
    expect(transformSizesOrtb([])).to.deep.equal([]);
  });
});

describe('mediago: buildRequests with non-standard size', function() {
  it('should use fallback size when no standard size matches', function() {
    const bidRequestData = {
      bidderCode: 'mediago',
      auctionId: '7fae02a9-0195-472f-ba94-708d3bc2c0d9',
      bidderRequestId: '4fec04e87ad785',
      bids: [{
        bidder: 'mediago',
        params: { token: '85a6b01e41ac36d49744fad726e3655d', publisher: '52' },
        mediaTypes: { banner: { sizes: [[999, 888]] } },
        adUnitCode: 'test_ad_unit',
        sizes: [[999, 888]],
        bidId: 'bid123',
        bidderRequestId: '4fec04e87ad785',
        auctionId: '7fae02a9-0195-472f-ba94-708d3bc2c0d9',
        userIdAsEids: [],
      }],
    };

    spec.isBidRequestValid(bidRequestData.bids[0]);
    const request = spec.buildRequests(bidRequestData.bids, bidRequestData);
    const reqData = JSON.parse(request.data);
    expect(reqData.imp[0].banner.w).to.equal(999);
    expect(reqData.imp[0].banner.h).to.equal(888);
    expect(reqData.imp[0].banner.format).to.deep.equal([{ w: 999, h: 888 }]);
  });
});

describe('mediago: getDeviceOs branch coverage', function() {
  let sandbox;
  let originalUAD;

  const makeBidRequest = () => [{
    bidder: 'mediago',
    params: { token: 'test-token' },
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    sizes: [[300, 250]],
    bidId: 'bid-os-test',
    adUnitCode: 'ad-os-test',
    userIdAsEids: [],
  }];

  const baseBidderRequest = {
    bidderCode: 'mediago',
    bidderRequestId: 'req-os-1',
    refererInfo: { domain: 'example.com', page: 'https://example.com' },
    timeout: 2000,
    ortb2: {},
  };

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(storage, 'getCookie').returns(null);
    sandbox.stub(storage, 'setCookie');
    sandbox.stub(storage, 'cookiesAreEnabled').returns(true);
    originalUAD = navigator.userAgentData;
  });

  afterEach(() => {
    sandbox.restore();
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: originalUAD });
    try { delete navigator.platform; } catch (e) {}
  });

  it('should use navigator.platform when userAgentData is unavailable', function() {
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: undefined });
    const bidRequests = makeBidRequest();
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
    expect(payload.device.os).to.be.a('string');
    expect(payload.device.os.length).to.be.above(0);
  });

  it('should fallback to getOsInfo when both userAgentData and platform are falsy', function() {
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: '' });
    const bidRequests = makeBidRequest();
    spec.isBidRequestValid(bidRequests[0]);
    const payload = JSON.parse(spec.buildRequests(bidRequests, baseBidderRequest).data);
    expect(payload.device.os).to.be.a('string');
  });
});

describe('mediago: Native Ad Support', function() {
  const nativeOrtbRequest = {
    ver: '1.2',
    assets: [
      { id: 1, required: 1, img: { type: 3, wmin: 275, hmin: 144 } },
      { id: 2, required: 1, title: { len: 100 } },
      { id: 3, required: 1, data: { type: 1 } }
    ],
    eventtrackers: [{ event: 1, methods: [1, 2] }],
    plcmttype: 1,
    privacy: 1
  };

  const nativeBidRequests = [{
    bidder: 'mediago',
    params: { token: '85a6b01e41ac36d49744fad726e3655d', publisher: '52' },
    mediaTypes: { native: {} },
    nativeOrtbRequest: nativeOrtbRequest,
    adUnitCode: 'native-ad-1',
    transactionId: 'native-txn-001',
    bidId: 'native-bid-1',
    bidderRequestId: 'native-req-1',
    auctionId: 'native-auction-1',
    userIdAsEids: [],
  }];

  const bidderRequest = {
    bidderCode: 'mediago',
    bidderRequestId: 'native-req-1',
    refererInfo: { domain: 'example.com', page: 'https://example.com/article' },
    timeout: 2000,
    ortb2: {},
  };

  describe('buildRequests with native mediaType', function() {
    beforeEach(() => { spec.isBidRequestValid(nativeBidRequests[0]); });

    it('should build native imp with correct structure', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      const payload = JSON.parse(request.data);
      const imp = payload.imp[0];

      expect(imp.banner).to.be.undefined;
      expect(imp.native).to.exist;
      expect(imp.native.ver).to.equal('1.2');
      expect(imp.id).to.equal('native-bid-1');
    });

    it('should serialize nativeOrtbRequest correctly in native.request', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      const payload = JSON.parse(request.data);
      const parsed = JSON.parse(payload.imp[0].native.request);

      expect(parsed.ver).to.equal('1.2');
      expect(parsed.assets).to.have.lengthOf(3);
    });

    it('should set _mediaTypeMap correctly for native', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      expect(request._mediaTypeMap['native-bid-1']).to.equal('native');
    });

    it('maps a generated impression ID to its media type', function() {
      const request = spec.buildRequests([{ ...nativeBidRequests[0], bidId: undefined }], bidderRequest);
      const impId = JSON.parse(request.data).imp[0].id;
      expect(impId).to.be.a('string').and.not.empty;
      expect(request._mediaTypeMap).to.deep.equal({ [impId]: 'native' });
    });

    it('does not send a request when nativeOrtbRequest is missing', function() {
      const reqsNoOrtb = [{ ...nativeBidRequests[0], nativeOrtbRequest: undefined }];
      spec.isBidRequestValid(reqsNoOrtb[0]);
      expect(spec.buildRequests(reqsNoOrtb, bidderRequest)).to.deep.equal([]);
    });

    it('drops an invalid native impression while retaining valid banner and native impressions', function() {
      const invalid = { ...nativeBidRequests[0], params: { token: 'invalid-token' }, bidId: 'invalid', nativeOrtbRequest: undefined };
      const banner = { ...nativeBidRequests[0], bidId: 'banner', mediaTypes: { banner: { sizes: [[300, 250]] } } };
      const request = spec.buildRequests([invalid, banner, nativeBidRequests[0]], bidderRequest);
      const payload = JSON.parse(request.data);
      expect(payload.imp.map(imp => imp.id)).to.deep.equal(['banner', 'native-bid-1']);
      expect(request._mediaTypeMap).to.deep.equal({ banner: 'banner', 'native-bid-1': 'native' });
    });

    it('should handle mixed banner and native ad units', function() {
      const mixedBidRequests = [
        {
          bidder: 'mediago',
          params: { token: '85a6b01e41ac36d49744fad726e3655d', publisher: '52' },
          mediaTypes: { banner: { sizes: [[300, 250]] } },
          sizes: [[300, 250]],
          adUnitCode: 'banner-ad-1',
          bidId: 'banner-bid-1',
          bidderRequestId: 'mixed-req-1',
          auctionId: 'mixed-auction-1',
          userIdAsEids: [],
        },
        nativeBidRequests[0]
      ];

      const request = spec.buildRequests(mixedBidRequests, bidderRequest);
      const payload = JSON.parse(request.data);

      expect(payload.imp).to.have.lengthOf(2);
      expect(payload.imp[0].banner).to.exist;
      expect(payload.imp[0].native).to.be.undefined;
      expect(payload.imp[1].native).to.exist;
      expect(payload.imp[1].banner).to.be.undefined;
      expect(request._mediaTypeMap['banner-bid-1']).to.equal('banner');
      expect(request._mediaTypeMap['native-bid-1']).to.equal('native');
    });

    it('should default mediaTypeMap to banner when mediaTypes is absent', function() {
      const noMediaTypeReqs = [{
        bidder: 'mediago',
        params: { token: '85a6b01e41ac36d49744fad726e3655d' },
        sizes: [[300, 250]],
        adUnitCode: 'ad-1',
        bidId: 'bid-no-mt',
        bidderRequestId: 'req-1',
        auctionId: 'auc-1',
        userIdAsEids: [],
      }];
      spec.isBidRequestValid(noMediaTypeReqs[0]);
      const request = spec.buildRequests(noMediaTypeReqs, bidderRequest);
      expect(request._mediaTypeMap['bid-no-mt']).to.equal('banner');
      expect(JSON.parse(request.data).imp[0].banner).to.include({ w: 300, h: 250 });
    });
  });

  describe('interpretResponse with native bids', function() {
    const nativeAdm = JSON.stringify({
      assets: [
        { id: 1, img: { type: 3, url: 'https://images.example.com/img/300x157.png', w: 300, h: 157 } },
        { id: 2, title: { text: 'Test Native Ad Title', len: 20 } },
        { id: 3, data: { type: 1, value: 'TestSponsor' } }
      ],
      link: { url: 'https://example.com/click' },
      eventtrackers: [{ event: 1, method: 1, url: 'https://example.com/imp' }],
    });

    const nativeServerResponse = {
      body: {
        id: 'mgprebidjs_native-req-1',
        seatbid: [{
          bid: [{
            id: 'bid-response-1',
            impid: 'native-bid-1',
            price: 0.15,
            adm: nativeAdm,
            adomain: ['advertiser.com'],
            crid: 'creative-native-001',
            nurl: 'https://example.com/win'
          }]
        }],
        cur: 'USD'
      }
    };

    const bidRequest = { _mediaTypeMap: { 'native-bid-1': 'native' } };

    it('should return correct native bid response', function() {
      const bids = spec.interpretResponse(nativeServerResponse, bidRequest);
      expect(bids).to.have.lengthOf(1);

      const bid = bids[0];
      expect(bid.mediaType).to.equal('native');
      expect(bid.width).to.equal(1);
      expect(bid.height).to.equal(1);
      expect(bid.cpm).to.equal(0.15);
      expect(bid.creativeId).to.equal('creative-native-001');
      expect(bid.native.ortb.assets).to.have.lengthOf(3);
      expect(bid.meta.advertiserDomains).to.deep.equal(['advertiser.com']);
    });

    it('should handle adm wrapped with native key', function() {
      const wrappedAdm = JSON.stringify({
        native: {
          assets: [{ id: 1, img: { type: 3, url: 'https://example.com/wrapped.png', w: 300, h: 157 } }],
          link: { url: 'https://example.com/click-wrapped' }
        }
      });
      const wrappedResponse = {
        body: { id: 'mgprebidjs_wrapped', seatbid: [{ bid: [{ id: 'bid-w', impid: 'native-bid-1', price: 0.2, adm: wrappedAdm, crid: 'crid-w' }] }], cur: 'USD' }
      };
      const bids = spec.interpretResponse(wrappedResponse, bidRequest);
      expect(bids).to.have.lengthOf(1);
      expect(bids[0].native.ortb.assets[0].img.url).to.equal('https://example.com/wrapped.png');
    });

    it('should skip bid when adm is invalid JSON for native', function() {
      const invalidResponse = {
        body: { id: 'mgprebidjs_invalid', seatbid: [{ bid: [{ id: 'bid-inv', impid: 'native-bid-1', price: 0.1, adm: 'not-valid-json{{{', crid: 'crid-inv' }] }], cur: 'USD' }
      };
      expect(spec.interpretResponse(invalidResponse, bidRequest)).to.have.lengthOf(0);
    });

    it('should default to banner when _mediaTypeMap is not provided', function() {
      const bids = spec.interpretResponse(nativeServerResponse, {});
      expect(bids).to.have.lengthOf(1);
      expect(bids[0].mediaType).to.equal('banner');
    });
  });
});

describe('mediago: buildRequests endpoint routing', function() {
  it('should use mgtechnology endpoint when bidderCode is mgtechnology', function() {
    const bidRequests = [{
      bidder: 'mgtechnology',
      params: { token: 'test-token-mgt' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-mgt',
      adUnitCode: 'ad-mgt',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const request = spec.buildRequests(bidRequests, {
      bidderCode: 'mgtechnology',
      bidderRequestId: 'req-mgt',
      refererInfo: { domain: 'example.com', page: 'https://example.com' },
      timeout: 2000,
      ortb2: {},
    });
    expect(request.url).to.include('gbid.mediagotechnology.com');
  });

  it('should use mediago endpoint when bidderCode is mediago', function() {
    const bidRequests = [{
      bidder: 'mediago',
      params: { token: 'test-token-mg' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      sizes: [[300, 250]],
      bidId: 'bid-mg',
      adUnitCode: 'ad-mg',
      userIdAsEids: [],
    }];
    spec.isBidRequestValid(bidRequests[0]);
    const request = spec.buildRequests(bidRequests, {
      bidderCode: 'mediago',
      bidderRequestId: 'req-mg',
      refererInfo: { domain: 'example.com', page: 'https://example.com' },
      timeout: 2000,
      ortb2: {},
    });
    expect(request.url).to.include('gbid.mediago.io');
  });
});

describe('mediago: onBidWon', function() {
  let sandbox;
  beforeEach(() => { sandbox = sinon.createSandbox(); sandbox.stub(pixels, 'sendPolitePixel'); });
  afterEach(() => { sandbox.restore(); });

  it('should call triggerPixel when nurl exists', function() {
    spec.onBidWon({ bidder: 'mediago', nurl: 'https://trace.mediago.io/win?id=123' });
    expect(pixels.sendPolitePixel.calledOnce).to.be.true;
    expect(pixels.sendPolitePixel.calledWith('https://trace.mediago.io/win?id=123')).to.be.true;
  });

  it('should not call triggerPixel when nurl is empty', function() {
    spec.onBidWon({});
    expect(pixels.sendPolitePixel.called).to.be.false;
  });
});

it('mediago: applies the transmitPageDetail rules of the running bidder code to win pixels', () => {
  expectWinPixelsFollowBidderRules(['mediago', 'mgtechnology'], { nurl: 'https://example.com/win' });
});

describe('mediago: Native Ad Support', function() {
  const nativeOrtbRequest = {
    ver: '1.2',
    assets: [
      { id: 1, required: 1, img: { type: 3, wmin: 275, hmin: 144 } },
      { id: 2, required: 1, title: { len: 100 } },
      { id: 3, required: 1, data: { type: 1 } }
    ],
    eventtrackers: [
      { event: 1, methods: [1, 2] },
      { event: 2, methods: [1] }
    ],
    plcmttype: 1,
    plcmtcnt: 1,
    privacy: 1
  };

  const nativeBidRequests = [{
    bidder: 'mediago',
    params: { token: '85a6b01e41ac36d49744fad726e3655d', publisher: '52' },
    mediaTypes: { native: {} },
    nativeOrtbRequest: nativeOrtbRequest,
    adUnitCode: 'native-ad-1',
    transactionId: 'native-txn-001',
    bidId: 'native-bid-1',
    bidderRequestId: 'native-req-1',
    auctionId: 'native-auction-1',
    userIdAsEids: [],
  }];

  const bidderRequest = {
    bidderRequestId: 'native-req-1',
    refererInfo: { domain: 'example.com', page: 'https://example.com/article' },
    timeout: 2000,
    ortb2: {},
  };

  describe('buildRequests with native mediaType', function() {
    beforeEach(() => { spec.isBidRequestValid(nativeBidRequests[0]); });

    it('should build native imp with correct structure', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      const payload = JSON.parse(request.data);
      const imp = payload.imp[0];

      expect(payload.imp).to.have.lengthOf(1);
      expect(imp.banner).to.be.undefined;
      expect(imp.native).to.exist;
      expect(imp.native.ver).to.equal('1.2');
      expect(imp.id).to.equal('native-bid-1');
      expect(imp.bidfloor).to.be.a('number');
      expect(imp.bidfloorcur).to.be.undefined;
      expect(imp.secure).to.be.undefined;
      expect(imp.instl).to.be.undefined;
    });

    it('should serialize nativeOrtbRequest correctly in native.request', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      const payload = JSON.parse(request.data);
      const parsed = JSON.parse(payload.imp[0].native.request);

      expect(parsed.ver).to.equal('1.2');
      expect(parsed.assets).to.have.lengthOf(3);
      expect(parsed.assets[0].img.type).to.equal(3);
      expect(parsed.assets[1].title.len).to.equal(100);
      expect(parsed.assets[2].data.type).to.equal(1);
      expect(parsed.eventtrackers).to.have.lengthOf(2);
      expect(parsed.eventtrackers[0].methods).to.deep.equal([1, 2]);
    });

    it('should include correct ext fields on native imp', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      const ext = JSON.parse(request.data).imp[0].ext;

      expect(ext.adUnitCode).to.equal('native-ad-1');
      expect(ext.publisher).to.equal('52');
    });

    it('should set _mediaTypeMap correctly', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      expect(request._mediaTypeMap).to.exist;
      expect(request._mediaTypeMap['native-bid-1']).to.equal('native');
    });

    it('should handle mixed banner and native ad units', function() {
      const mixedBidRequests = [
        {
          bidder: 'mediago',
          params: { token: '85a6b01e41ac36d49744fad726e3655d', publisher: '52' },
          mediaTypes: { banner: { sizes: [[300, 250]] } },
          sizes: [[300, 250]],
          adUnitCode: 'banner-ad-1',
          bidId: 'banner-bid-1',
          bidderRequestId: 'mixed-req-1',
          auctionId: 'mixed-auction-1',
          userIdAsEids: [],
        },
        {
          bidder: 'mediago',
          params: { token: '85a6b01e41ac36d49744fad726e3655d', publisher: '52' },
          mediaTypes: { native: {} },
          nativeOrtbRequest: nativeOrtbRequest,
          adUnitCode: 'native-ad-1',
          bidId: 'native-bid-1',
          bidderRequestId: 'mixed-req-1',
          auctionId: 'mixed-auction-1',
          userIdAsEids: [],
        }
      ];

      const request = spec.buildRequests(mixedBidRequests, bidderRequest);
      const payload = JSON.parse(request.data);

      expect(payload.imp).to.have.lengthOf(2);
      expect(payload.imp[0].banner).to.exist;
      expect(payload.imp[0].native).to.be.undefined;
      expect(payload.imp[1].native).to.exist;
      expect(payload.imp[1].banner).to.be.undefined;
      expect(request._mediaTypeMap['banner-bid-1']).to.equal('banner');
      expect(request._mediaTypeMap['native-bid-1']).to.equal('native');
    });

    it('should pass tagid and transactionId from params/ortb2Imp', function() {
      const reqsWithExtras = [{
        ...nativeBidRequests[0],
        params: { token: '85a6b01e41ac36d49744fad726e3655d', publisher: '52', tagid: 'tag-123' },
        ortb2Imp: { ext: { tid: 'ortb2-tid-value' } }
      }];
      spec.isBidRequestValid(reqsWithExtras[0]);
      const payload = JSON.parse(spec.buildRequests(reqsWithExtras, bidderRequest).data);

      expect(payload.imp[0].tagid).to.equal('tag-123');
      expect(payload.imp[0].ext.transactionId).to.equal('ortb2-tid-value');
    });

    it('does not send a request when nativeOrtbRequest is missing', function() {
      const reqsNoOrtb = [{ ...nativeBidRequests[0], nativeOrtbRequest: undefined }];
      spec.isBidRequestValid(reqsNoOrtb[0]);
      expect(spec.buildRequests(reqsNoOrtb, bidderRequest)).to.deep.equal([]);
    });

    it('should not have hardcoded ip in device and set test field correctly', function() {
      const request = spec.buildRequests(nativeBidRequests, bidderRequest);
      const payload = JSON.parse(request.data);
      expect(payload.device.ip).to.be.undefined;
      expect(payload.test).to.equal(0);

      const reqsWithTest = [{ ...nativeBidRequests[0], params: { ...nativeBidRequests[0].params, test: 1 } }];
      spec.isBidRequestValid(reqsWithTest[0]);
      const payload2 = JSON.parse(spec.buildRequests(reqsWithTest, bidderRequest).data);
      expect(payload2.test).to.equal(1);
    });

    it('should include GDPR consent in native imp ext when present', function() {
      const gdprBidderRequest = {
        ...bidderRequest,
        gdprConsent: { consentString: 'BOJ8RZsOJ8RZsABAB8AAAAAZ+A==', gdprApplies: true }
      };
      const payload = JSON.parse(spec.buildRequests(nativeBidRequests, gdprBidderRequest).data);
      expect(payload.imp[0].ext.consent).to.equal('BOJ8RZsOJ8RZsABAB8AAAAAZ+A==');
      expect(payload.imp[0].ext.gdpr).to.equal(1);
    });
  });

  describe('interpretResponse with native bids', function() {
    const nativeAdm = JSON.stringify({
      assets: [
        { id: 1, img: { type: 3, url: 'https://images.mediago.io/img/300x157.png', w: 300, h: 157 } },
        { id: 2, title: { text: 'Test Native Ad Title', len: 20 } },
        { id: 3, data: { type: 1, value: 'TestSponsor' } }
      ],
      link: { url: 'https://trace.mediago.io/ju/ic?tn=test&ap={AUCTION_PRICE}' },
      eventtrackers: [
        { event: 1, method: 1, url: 'https://trace.mediago.io/ju/imp?tn=test' },
        { event: 2, method: 1, url: 'https://trace.mediago.io/ju/view?tn=test' }
      ],
      privacy: 'https://cdn.mediago.io/js/officialWebsite/privacy.html'
    });

    const nativeServerResponse = {
      body: {
        id: 'mgprebidjs_native-req-1',
        seatbid: [{
          seat: 'MediaGo',
          bid: [{
            id: 'bid-response-1',
            impid: 'native-bid-1',
            price: 0.15,
            adm: nativeAdm,
            adomain: ['advertiser.com'],
            crid: 'creative-native-001',
            nurl: 'https://trace.mediago.io/ju/win?tn=test&ap=${AUCTION_PRICE}'
          }]
        }],
        cur: 'USD'
      }
    };

    const bidRequest = { _mediaTypeMap: { 'native-bid-1': 'native' } };

    it('should return correct native bid response with all fields', function() {
      const bids = spec.interpretResponse(nativeServerResponse, bidRequest);

      expect(bids).to.have.lengthOf(1);
      const bid = bids[0];
      expect(bid.mediaType).to.equal('native');
      expect(bid.width).to.equal(1);
      expect(bid.height).to.equal(1);
      expect(bid.cpm).to.equal(0.15);
      expect(bid.creativeId).to.equal('creative-native-001');
      expect(bid.currency).to.equal('USD');
      expect(bid.netRevenue).to.be.true;
      expect(bid.ttl).to.be.above(0);
      expect(bid.nurl).to.equal('https://trace.mediago.io/ju/win?tn=test&ap=${AUCTION_PRICE}');
      expect(bid.meta.advertiserDomains).to.deep.equal(['advertiser.com']);
    });

    it('should parse native ortb object correctly', function() {
      const bids = spec.interpretResponse(nativeServerResponse, bidRequest);
      const ortb = bids[0].native.ortb;

      expect(ortb.assets).to.have.lengthOf(3);
      expect(ortb.assets[0].img.url).to.equal('https://images.mediago.io/img/300x157.png');
      expect(ortb.assets[1].title.text).to.equal('Test Native Ad Title');
      expect(ortb.assets[2].data.value).to.equal('TestSponsor');
      expect(ortb.link.url).to.include('trace.mediago.io');
      expect(ortb.eventtrackers).to.have.lengthOf(2);
      expect(ortb.eventtrackers[0].event).to.equal(1);
      expect(ortb.privacy).to.equal('https://cdn.mediago.io/js/officialWebsite/privacy.html');
    });

    it('should handle adm wrapped with native key', function() {
      const wrappedAdm = JSON.stringify({
        native: {
          assets: [{ id: 1, img: { type: 3, url: 'https://images.mediago.io/img/wrapped.png', w: 300, h: 157 } }],
          link: { url: 'https://trace.mediago.io/ju/ic?wrapped=1' }
        }
      });
      const wrappedResponse = {
        body: { id: 'mgprebidjs_wrapped', seatbid: [{ bid: [{ id: 'bid-wrapped', impid: 'native-bid-1', price: 0.2, adm: wrappedAdm, crid: 'crid-w' }] }], cur: 'USD' }
      };
      const bids = spec.interpretResponse(wrappedResponse, bidRequest);

      expect(bids).to.have.lengthOf(1);
      expect(bids[0].native.ortb.assets[0].img.url).to.equal('https://images.mediago.io/img/wrapped.png');
      expect(bids[0].native.ortb.link.url).to.include('wrapped=1');
    });

    it('should skip bid when adm is invalid JSON', function() {
      const invalidResponse = {
        body: { id: 'mgprebidjs_invalid', seatbid: [{ bid: [{ id: 'bid-inv', impid: 'native-bid-1', price: 0.1, adm: 'not-valid-json{{{', crid: 'crid-inv' }] }], cur: 'USD' }
      };
      expect(spec.interpretResponse(invalidResponse, bidRequest)).to.have.lengthOf(0);
    });

    it('should default to banner when _mediaTypeMap is not provided', function() {
      const bids = spec.interpretResponse(nativeServerResponse, {});
      expect(bids).to.have.lengthOf(1);
      expect(bids[0].mediaType).to.equal('banner');
      expect(bids[0].ad).to.be.a('string');
      expect(bids[0].native).to.be.undefined;
    });

    it('should handle mixed banner and native responses', function() {
      const mixedResponse = {
        body: {
          id: 'mgprebidjs_mixed',
          seatbid: [{
            bid: [
              { id: 'bid-banner', impid: 'banner-bid-1', price: 0.5, adm: '<div>banner</div>', crid: 'crid-b', w: 300, h: 250 },
              { id: 'bid-native', impid: 'native-bid-1', price: 0.15, adm: nativeAdm, crid: 'crid-n' }
            ]
          }],
          cur: 'USD'
        }
      };
      const mixedBidRequest = { _mediaTypeMap: { 'banner-bid-1': 'banner', 'native-bid-1': 'native' } };
      const bids = spec.interpretResponse(mixedResponse, mixedBidRequest);

      expect(bids).to.have.lengthOf(2);
      const bannerBid = bids.find(b => b.requestId === 'banner-bid-1');
      expect(bannerBid.mediaType).to.equal('banner');
      expect(bannerBid.width).to.equal(300);
      expect(bannerBid.height).to.equal(250);

      const nativeBid = bids.find(b => b.requestId === 'native-bid-1');
      expect(nativeBid.mediaType).to.equal('native');
      expect(nativeBid.width).to.equal(1);
      expect(nativeBid.native.ortb.assets).to.have.lengthOf(3);
    });
  });
});

describe('mediago: OpenRTB standard dual-write fields', function () {
  let sandbox;
  let originalUA;

  const makeBid = (overrides = {}) => ({
    bidder: 'mediago',
    params: { token: 'test-token', publisher: 'pub-1' },
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    sizes: [[300, 250]],
    bidId: 'bid-ortb-1',
    adUnitCode: 'ad-ortb-1',
    userIdAsEids: [],
    ...overrides
  });

  const baseBidderRequest = {
    bidderCode: 'mediago',
    bidderRequestId: 'req-ortb-1',
    refererInfo: { domain: 'example.com', page: 'https://example.com/article' },
    timeout: 2000,
    ortb2: {},
  };

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    sandbox.stub(storage, 'getCookie').returns(null);
    sandbox.stub(storage, 'setCookie');
    sandbox.stub(storage, 'cookiesAreEnabled').returns(true);
    originalUA = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  });

  afterEach(function () {
    sandbox.restore();
    if (originalUA) {
      Object.defineProperty(navigator, 'userAgent', originalUA);
    } else {
      try { delete navigator.userAgent; } catch (e) {}
    }
  });

  it('should dual-write GDPR consent to ORTB 2.6, ORTB 2.5 and legacy imp[0].ext fields', function () {
    const bid = makeBid();
    spec.isBidRequestValid(bid);
    const payload = JSON.parse(spec.buildRequests([bid], {
      ...baseBidderRequest,
      ortb2: { regs: { coppa: 0 } },
      gdprConsent: { gdprApplies: true, consentString: 'CP_TEST_CONSENT' }
    }).data);

    // Standard OpenRTB 2.6 & 2.5 top-level fields
    expect(payload.regs.coppa).to.equal(0);
    expect(payload.regs.gdpr).to.equal(1);
    expect(payload.regs.ext.gdpr).to.equal(1);
    expect(payload.user.consent).to.equal('CP_TEST_CONSENT');
    expect(payload.user.ext.consent).to.equal('CP_TEST_CONSENT');
    // Legacy imp[0].ext fields preserved
    expect(payload.imp[0].ext.gdpr).to.equal(1);
    expect(payload.imp[0].ext.consent).to.equal('CP_TEST_CONSENT');
  });

  it('sets GDPR to zero only when applicability is explicitly false', function () {
    const payload = JSON.parse(spec.buildRequests([makeBid()], {
      ...baseBidderRequest,
      gdprConsent: { gdprApplies: false, consentString: 'CONSENT' }
    }).data);
    expect(payload.regs.gdpr).to.equal(0);
    expect(payload.regs.ext.gdpr).to.equal(0);
    expect(payload.imp[0].ext.gdpr).to.equal(0);
    expect(payload.imp[0].ext.consent).to.equal('CONSENT');
  });

  [undefined, null, 'false', 0].forEach(gdprApplies => {
    it(`does not invent GDPR applicability when it is ${String(gdprApplies)}`, function () {
      const payload = JSON.parse(spec.buildRequests([makeBid()], {
        ...baseBidderRequest,
        gdprConsent: { gdprApplies, consentString: 'CONSENT' }
      }).data);
      expect(payload.regs).to.be.undefined;
      expect(payload.imp[0].ext).not.to.have.property('gdpr');
      expect(payload.imp[0].ext.consent).to.equal('CONSENT');
      expect(payload.user.consent).to.equal('CONSENT');
    });
  });

  it('preserves publisher-provided GDPR regulations without mutating them', function () {
    const regs = { gdpr: 0, ext: { gdpr: 1 }, coppa: 1 };
    const payload = JSON.parse(spec.buildRequests([makeBid()], {
      ...baseBidderRequest,
      ortb2: { regs },
      gdprConsent: { gdprApplies: true, consentString: 'CONSENT' }
    }).data);
    expect(payload.regs).to.deep.equal({ gdpr: 0, ext: { gdpr: 1 }, coppa: 1 });
    expect(regs).to.deep.equal({ gdpr: 0, ext: { gdpr: 1 }, coppa: 1 });
    expect(payload.imp[0].ext.gdpr).to.equal(1);
  });

  it('retains supplied GDPR regulations when applicability is unknown', function () {
    const regs = { gdpr: 1, ext: { gdpr: 0 } };
    const payload = JSON.parse(spec.buildRequests([makeBid()], {
      ...baseBidderRequest,
      ortb2: { regs },
      gdprConsent: { consentString: 'CONSENT' }
    }).data);
    expect(payload.regs).to.deep.equal(regs);
    expect(payload.imp[0].ext).not.to.have.property('gdpr');
    expect(payload.user.consent).to.equal('CONSENT');
  });

  it('should fallback to ortb2.user.consent when gdprConsent is absent', function () {
    const bid = makeBid();
    spec.isBidRequestValid(bid);
    const payload = JSON.parse(spec.buildRequests([bid], {
      ...baseBidderRequest,
      ortb2: {
        regs: { gdpr: 1 },
        user: { consent: 'ORTB2_CONSENT' }
      }
    }).data);

    expect(payload.regs.gdpr).to.equal(1);
    expect(payload.user.consent).to.equal('ORTB2_CONSENT');
    expect(payload.user.ext.consent).to.equal('ORTB2_CONSENT');
  });

  it('should dual-write eids to user.ext.eids and legacy locations, with ortb2 fallback', function () {
    const eids = [{ source: 'pubcid.org', uids: [{ id: 'pubcid-123' }] }];
    const bid = makeBid({ userIdAsEids: eids });
    spec.isBidRequestValid(bid);
    const payload = JSON.parse(spec.buildRequests([bid], baseBidderRequest).data);

    expect(payload.user.ext.eids).to.deep.equal(eids);
    expect(payload.user.id).to.equal('pubcid-123');
    expect(payload.ext.eids).to.deep.equal(eids);
    expect(payload.ext.bidsUserIdAsEids).to.deep.equal(eids);
    expect(payload.eids).to.deep.equal(eids);

    // Fallback to ortb2.user.ext.eids when userIdAsEids is empty
    const bidNoEids = makeBid({ userIdAsEids: [] });
    const ortb2Eids = [{ source: 'sharedid.org', uids: [{ id: 'shared-456' }] }];
    const fallbackPayload = JSON.parse(spec.buildRequests([bidNoEids], {
      ...baseBidderRequest,
      ortb2: { user: { ext: { eids: ortb2Eids } } }
    }).data);

    expect(fallbackPayload.user.ext.eids).to.deep.equal(ortb2Eids);
    expect(fallbackPayload.user.id).to.equal('shared-456');
  });

  it('should dual-write site.cat from ortb2.site.cat alongside ext.cat', function () {
    const bid = makeBid();
    spec.isBidRequestValid(bid);
    const payload = JSON.parse(spec.buildRequests([bid], {
      ...baseBidderRequest,
      ortb2: { site: { cat: ['IAB1', 'IAB2'] } }
    }).data);

    expect(payload.site.cat).to.deep.equal(['IAB1', 'IAB2']);
    expect(payload.ext.cat).to.deep.equal(['IAB1', 'IAB2']);

    const emptyPayload = JSON.parse(spec.buildRequests([bid], baseBidderRequest).data);
    expect(emptyPayload.site.cat).to.deep.equal([]);
  });

  it('should pass through ortb2.device fields and derive device.os from sua.platform.brand', function () {
    const bid = makeBid();
    spec.isBidRequestValid(bid);
    const sua = {
      browsers: [{ brand: 'Chromium', version: ['120'] }],
      platform: { brand: 'macOS', version: ['14'] },
      mobile: 0
    };
    const payload = JSON.parse(spec.buildRequests([bid], {
      ...baseBidderRequest,
      ortb2: {
        device: {
          w: 1920,
          h: 1080,
          ua: 'Mozilla/5.0 TestUA',
          language: 'en-US',
          devicetype: 2,
          sua
        }
      }
    }).data);

    expect(payload.device.w).to.equal(1920);
    expect(payload.device.h).to.equal(1080);
    expect(payload.device.ua).to.equal('Mozilla/5.0 TestUA');
    expect(payload.device.language).to.equal('en-US');
    expect(payload.device.devicetype).to.equal(2);
    expect(payload.device.sua).to.deep.equal(sua);
    expect(payload.device.os).to.equal('macOS');

    // Fallback when ortb2.device is absent
    const fallbackPayload = JSON.parse(spec.buildRequests([bid], baseBidderRequest).data);
    expect(fallbackPayload.device.devicetype).to.be.a('number');
    expect(fallbackPayload.device.sua).to.be.undefined;
  });

  it('should detect Chrome OS from UA before Linux when ortb2.device.os and sua are absent', function () {
    const bid = makeBid();
    spec.isBidRequestValid(bid);
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    });

    const payload = JSON.parse(spec.buildRequests([bid], baseBidderRequest).data);
    expect(payload.device.os).to.equal('Chrome OS');
  });

  it('should preserve full 320x50 and 320x100 format array from mediaTypes.banner.sizes', function () {
    const bid = makeBid({
      mediaTypes: { banner: { sizes: [[320, 50], [320, 100]] } },
      sizes: undefined
    });
    spec.isBidRequestValid(bid);
    const payload = JSON.parse(spec.buildRequests([bid], baseBidderRequest).data);

    expect(payload.imp[0].banner.w).to.equal(320);
    expect(payload.imp[0].banner.h).to.equal(50);
    expect(payload.imp[0].banner.format).to.deep.equal([
      { w: 320, h: 50 },
      { w: 320, h: 100 }
    ]);
  });
});
