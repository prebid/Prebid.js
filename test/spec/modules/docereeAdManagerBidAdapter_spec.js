import { expect } from 'chai';
import { spec, getPayload, getPageUrl } from '../../../modules/docereeAdManagerBidAdapter.js';
import { config } from '../../../src/config.js';

describe('docereeadmanager', function () {
  config.setConfig({
    docereeadmanager: {
      user: {
        data: {
          userId: '',
          email: '',
          firstname: '',
          lastname: '',
          specialization: '',
          hcpid: '',
          gender: '',
          city: '',
          state: '',
          zipcode: '',
          hashedhcpid: '',
          hashedemail: '',
          hashedmobile: '',
          country: '',
          organization: '',
          dob: '',
          platformUid: '',
          mobile: '',
        },
      },
    },
  });
  let bid = {
    bidId: 'testing',
    bidder: 'docereeadmanager',
    params: {
      placementId: 'DOC-19-1',
      publisherUrl: 'xxxxxx.com/xxxx',
      gdpr: '1',
      gdprconsent:
        'CPQfU1jPQfU1jG0AAAENAwCAAAAAAAAAAAAAAAAAAAAA.IGLtV_T9fb2vj-_Z99_tkeYwf95y3p-wzhheMs-8NyZeH_B4Wv2MyvBX4JiQKGRgksjLBAQdtHGlcTQgBwIlViTLMYk2MjzNKJrJEilsbO2dYGD9Pn8HT3ZCY70-vv__7v3ff_3g',
    },
  };

  describe('isBidRequestValid', function () {
    it('Should return true if placementId is present', function () {
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });
    it('Should return false if placementId is not present', function () {
      delete bid.params.placementId;
      expect(spec.isBidRequestValid(bid)).to.be.false;
    });
  });

  describe('isGdprConsentPresent', function () {
    it('Should return true if gdpr consent is present', function () {
      expect(spec.isGdprConsentPresent(bid)).to.be.true;
    });
  });

  describe('buildRequests', function () {
    let serverRequest = spec.buildRequests([bid]);
    serverRequest = serverRequest[0];
    it('Creates a ServerRequest object with method, URL and data', function () {
      expect(serverRequest).to.exist;
      expect(serverRequest.method).to.exist;
      expect(serverRequest.url).to.exist;
      expect(serverRequest.data).to.exist;
    });
    it('Returns POST method', function () {
      expect(serverRequest.method).to.equal('POST');
    });
    it('Returns valid URL', function () {
      expect(serverRequest.url).to.equal('https://dai.doceree.com/drs/quest');
    });
    it('does not set a contentType, so no CORS preflight is triggered', function () {
      expect(serverRequest.options?.contentType).to.be.undefined;
      expect(serverRequest.options.withCredentials).to.equal(true);
    });
  });
  describe('interpretResponse', function () {
    it('Should interpret banner response', function () {
      const banner = {
        body: {
          cpm: 3.576,
          currency: 'USD',
          width: 250,
          height: 300,
          ad: '<html><h3>I am an ad</h3></html>',
          ttl: 30,
          creativeId: 'div-1',
          netRevenue: false,
          bidderCode: '123',
          dealId: 232,
          requestId: '123',
          meta: {
            brandId: null,
            advertiserDomains: ['https://dai.doceree.com/drs/quest'],
          },
        },
      };
      const bannerResponses = spec.interpretResponse(banner);
      expect(bannerResponses).to.be.an('array').that.is.not.empty;
      const dataItem = bannerResponses[0];
      expect(dataItem).to.have.all.keys(
        'requestId',
        'cpm',
        'width',
        'height',
        'ad',
        'ttl',
        'netRevenue',
        'currency',
        'mediaType',
        'creativeId',
        'meta'
      );
      expect(dataItem.requestId).to.equal('123');
      expect(dataItem.cpm).to.equal(3.576);
      expect(dataItem.width).to.equal(250);
      expect(dataItem.height).to.equal(300);
      expect(dataItem.ad).to.equal('<html><h3>I am an ad</h3></html>');
      expect(dataItem.ttl).to.equal(30);
      expect(dataItem.netRevenue).to.be.true;
      expect(dataItem.currency).to.equal('USD');
      expect(dataItem.creativeId).to.equal('div-1');
      expect(dataItem.meta.advertiserDomains).to.be.an('array').that.is.not
        .empty;
    });

    it('should return no bids for a no-bid response (cpm 0)', function () {
      const noBid = {
        body: {
          requestId: '5f67c326-b056-4f32-9498-8a760dcba439',
          cpm: 0.0,
          width: 0,
          height: 0,
          ttl: 30,
          netRevenue: false,
          meta: {},
          isDisplay: 0,
        },
      };
      expect(spec.interpretResponse(noBid)).to.be.an('array').that.is.empty;
    });

    it('should return no bids when the creative is missing, even with a price', function () {
      const noCreative = {
        body: {
          requestId: '123',
          cpm: 2.5,
          currency: 'USD',
          width: 300,
          height: 250,
          ttl: 30,
          creativeId: 'c-1',
          meta: {},
        },
      };
      expect(spec.interpretResponse(noCreative)).to.be.an('array').that.is.empty;
    });

    it('should return no bids for an empty response body', function () {
      expect(spec.interpretResponse({ body: '' })).to.be.an('array').that.is.empty;
      expect(spec.interpretResponse({})).to.be.an('array').that.is.empty;
    });

    it('should not throw when meta is missing on a valid bid', function () {
      const bid = {
        body: {
          cpm: 1.5,
          currency: 'USD',
          width: 300,
          height: 250,
          ad: '<div>ad</div>',
          creativeId: 'c-1',
          requestId: '123',
        },
      };
      const responses = spec.interpretResponse(bid);
      expect(responses).to.have.lengthOf(1);
      expect(responses[0].meta.advertiserDomains).to.deep.equal([]);
    });
  });

  describe('getPageUrl', function () {
    it('should return refererInfo.page', function () {
      const result = getPageUrl({ refererInfo: { page: 'https://publisher.example/article', topmostLocation: 'https://publisher.example/top' } });
      expect(result).to.equal('https://publisher.example/article');
    });

    it('should fall back to refererInfo.topmostLocation', function () {
      expect(getPageUrl({ refererInfo: { page: null, topmostLocation: 'https://publisher.example/top' } })).to.equal('https://publisher.example/top');
    });

    it('should not fall back to the browser location', function () {
      expect(getPageUrl({ refererInfo: { page: null, topmostLocation: null } })).to.equal('');
      expect(getPageUrl()).to.equal('');
    });
  });

  describe('payload', function () {
    it('should return payload with the correct data', function () {
      const data = {
        userId: 'xxxxx',
        email: 'xxxx@mail.com',
        firstname: 'Xxxxx',
        lastname: 'Xxxxxx',
        specialization: 'Xxxxxxxxx',
        hcpid: 'xxxxxxx',
        gender: 'Xxxx',
        city: 'Xxxxx',
        state: 'Xxxxxx',
        zipcode: 'XXXXXX',
        hashedhcpid: 'xxxxxxx',
        hashedemail: 'xxxxxxx',
        hashedmobile: 'xxxxxxx',
        country: 'Xxxxxx',
        organization: 'Xxxxxx',
        dob: 'xx-xx-xxxx',
        platformUid: 'Xx.xxx.xxxxxx',
        mobile: 'XXXXXXXXXX',
        userconsent: 1
      };
      bid = { ...bid, params: { ...bid.params, placementId: 'DOC-19-1' } };
      const buildRequests = {
        gdprConsent: {
          consentString: 'COwK6gaOwK6gaFmAAAENAPCAAAAAAAAAAAAAAAAAAAAA.IFoEUQQgAIQwgIwQABAEAAAAOIAACAIAAAAQAIAgEAACEAAAAAgAQBAAAAAAAGBAAgAAAAAAAFAAECAAAgAAQARAEQAAAAAJAAIAAgAAAYQEAAAQmAgBC3ZAYzUw',
          gdprApplies: false
        }
      };
      const payload = getPayload(bid, data, buildRequests);
      expect(getPayload(bid, data, { ...buildRequests, refererInfo: { page: 'https://publisher.example/article' } }).data.pageurl).to.equal('https://publisher.example/article');

      const payloadData = payload.data;
      expect(payloadData).to.have.all.keys(
        'userid',
        'email',
        'firstname',
        'lastname',
        'specialization',
        'hcpid',
        'gender',
        'city',
        'state',
        'zipcode',
        'pb',
        'adunit',
        'requestId',
        'hashedhcpid',
        'hashedemail',
        'hashedmobile',
        'country',
        'organization',
        'dob',
        'upref',
        'mobile',
        'pageurl',
        'consent'
      );
      expect(payloadData.userid).to.equal('Xx.xxx.xxxxxx');
      expect(payloadData.email).to.equal('xxxx@mail.com');
      expect(payloadData.firstname).to.equal('Xxxxx');
      expect(payloadData.lastname).to.equal('Xxxxxx');
      expect(payloadData.specialization).to.equal('Xxxxxxxxx');
      expect(payloadData.hcpid).to.equal('xxxxxxx');
      expect(payloadData.gender).to.equal('Xxxx');
      expect(payloadData.city).to.equal('Xxxxx');
      expect(payloadData.state).to.equal('Xxxxxx');
      expect(payloadData.zipcode).to.equal('XXXXXX');
      expect(payloadData.pb).to.equal(1);
      expect(payloadData.upref).to.equal(1);
      expect(payloadData.dob).to.equal('xx-xx-xxxx');
      expect(payloadData.organization).to.equal('Xxxxxx');
      expect(payloadData.country).to.equal('Xxxxxx');
      expect(payloadData.hashedmobile).to.equal('xxxxxxx');
      expect(payloadData.hashedemail).to.equal('xxxxxxx');
      expect(payloadData.hashedhcpid).to.equal('xxxxxxx');
      expect(payloadData.requestId).to.equal('testing');
      expect(payloadData.mobile).to.equal('XXXXXXXXXX');
      expect(payloadData.adunit).to.equal('DOC-19-1');
      expect(payloadData.pageurl).to.equal('xxxxxx.com/xxxx');
      expect(payloadData.consent.gdprstr).to.equal('COwK6gaOwK6gaFmAAAENAPCAAAAAAAAAAAAAAAAAAAAA.IFoEUQQgAIQwgIwQABAEAAAAOIAACAIAAAAQAIAgEAACEAAAAAgAQBAAAAAAAGBAAgAAAAAAAFAAECAAAgAAQARAEQAAAAAJAAIAAgAAAYQEAAAQmAgBC3ZAYzUw');
      expect(payloadData.consent.gdpr).to.equal(0);
    });
  });
});
