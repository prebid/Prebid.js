import { expect } from 'chai';
import { spec } from 'modules/gammaBidAdapter.js';
import sinon from 'sinon';

describe('gammaBidAdapter', function() {
  const bid = {
    'bidder': 'gamma',
    'params': {
      siteId: '1398219351',
      zoneId: '1398219417',
      region: 'SGP'
    },
    'adUnitCode': 'adunit-code',
    'sizes': [
      [300, 250]
    ],
    'bidId': '23beaa6af6cdde',
    'bidderRequestId': '19c0c1efdf37e7',
    'auctionId': '61466567-d482-4a16-96f0-fe5f25ffbdf1',
  };
  const bidArray = [bid];

  describe('isBidRequestValid', () => {
    it('should return true when required params found', () => {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return false when require params are not passed', () => {
      const invalidBid = Object.assign({}, bid);
      invalidBid.params = {};
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });

    it('should return false when params not passed correctly', () => {
      bid.params.siteId = '';
      bid.params.zoneId = '';
      expect(spec.isBidRequestValid(bid)).to.equal(false);
    });
  });

  describe('buildRequests', () => {
    it('should attempt to send bid requests to the endpoint via GET', () => {
      const requests = spec.buildRequests(bidArray);
      requests.forEach(function(requestItem) {
        expect(requestItem.method).to.equal('GET');
        expect(requestItem.url).to.match(new RegExp(`hb.gammaplatform.com`));
      });
    });
  });

  describe('buildRequests endpoint selection', () => {
    const HOSTS = {
      SGP: 'https://hb.gammaplatform.com',
      JPN: 'https://hb-jp.gammaplatform.com',
      US_WEST: 'https://hb-us.gammaplatform.com',
      US_EAST: 'https://hb-us-east.gammaplatform.com',
      EU: 'https://hb-eu.gammaplatform.com'
    };
    let stub;

    const makeBid = (region) => ({
      bidder: 'gamma',
      params: Object.assign({ siteId: '1398219351', zoneId: '1398219417' }, region ? { region } : {}),
      adUnitCode: 'adunit-code',
      sizes: [[300, 250]],
      bidId: '23beaa6af6cdde',
      bidderRequestId: '19c0c1efdf37e7',
      auctionId: '61466567-d482-4a16-96f0-fe5f25ffbdf1'
    });
    const urlFor = (region) => spec.buildRequests([makeBid(region)])[0].url;
    const stubTimeZone = (timeZone) => {
      stub = sinon.stub(Intl, 'DateTimeFormat').returns({
        resolvedOptions: () => ({ timeZone })
      });
    };

    afterEach(() => {
      if (stub) {
        stub.restore();
        stub = null;
      }
    });

    Object.keys(HOSTS).forEach((region) => {
      it(`should use ${region} endpoint when region param is set`, () => {
        stubTimeZone('Europe/Warsaw');
        expect(urlFor(region)).to.match(new RegExp('^' + HOSTS[region].replace(/\./g, '\\.') + '/adx/request'));
      });
    });

    ['America/New_York', 'America/Toronto', 'America/Detroit', 'America/Indiana/Indianapolis'].forEach((tz) => {
      it(`should use US_EAST endpoint for Eastern timezone ${tz}`, () => {
        stubTimeZone(tz);
        expect(urlFor()).to.have.string(HOSTS.US_EAST + '/adx/request');
      });
    });

    ['America/Los_Angeles', 'America/Chicago', 'America/Denver', 'America/Sao_Paulo'].forEach((tz) => {
      it(`should use US_WEST endpoint for other American timezone ${tz}`, () => {
        stubTimeZone(tz);
        expect(urlFor()).to.have.string(HOSTS.US_WEST + '/adx/request');
      });
    });

    it('should use EU endpoint for Europe timezones', () => {
      stubTimeZone('Europe/Berlin');
      expect(urlFor()).to.have.string(HOSTS.EU + '/adx/request');
    });

    it('should use JPN endpoint for Australia timezones', () => {
      stubTimeZone('Australia/Sydney');
      expect(urlFor()).to.have.string(HOSTS.JPN + '/adx/request');
    });

    it('should use SGP endpoint for Asia timezones', () => {
      stubTimeZone('Asia/Singapore');
      expect(urlFor()).to.have.string(HOSTS.SGP + '/adx/request');
    });

    it('should fall back to SGP endpoint for unknown timezones', () => {
      stubTimeZone('Africa/Cairo');
      expect(urlFor()).to.have.string(HOSTS.SGP + '/adx/request');
    });

    it('should fall back to SGP endpoint when timezone cannot be resolved', () => {
      stub = sinon.stub(Intl, 'DateTimeFormat').throws(new Error('Timezone error'));
      expect(urlFor()).to.have.string(HOSTS.SGP + '/adx/request');
    });

    it('should ignore an unknown region param and select by timezone', () => {
      stubTimeZone('America/New_York');
      expect(urlFor('BOGUS')).to.have.string(HOSTS.US_EAST + '/adx/request');
    });
  });

  describe('interpretResponse', () => {
    let serverResponse;

    beforeEach(() => {
      serverResponse = {
        body: {
          'id': '23beaa6af6cdde',
          'bid': '5611802021800040585',
          'type': 'banner',
          'cur': 'USD',
          'seatbid': [{
            'seat': '5611802021800040585',
            'bid': [{
              'id': '1515999070',
              'impid': '1',
              'price': 0.45,
              'adm': '<!-- Creative -->',
              'adid': '1515999070',
              'dealid': 'gax-paj2qarjf2g',
              'h': 250,
              'w': 300,
              'adomain': ['testdomain.com']
            }]
          }]
        }
      };
    });

    it('should get the correct bid response', () => {
      const expectedResponse = [{
        'requestId': '23beaa6af6cdde',
        'cpm': 0.45,
        'width': 300,
        'height': 250,
        'creativeId': '1515999070',
        'dealId': 'gax-lvpjgs5b9k4n',
        'currency': 'USD',
        'netRevenue': true,
        'ttl': 300,
        'ad': '<!-- adtag -->',
        'meta': { 'advertiserDomains': ['testdomain.com'] }
      }];
      const result = spec.interpretResponse(serverResponse);
      expect(Object.keys(result)).to.deep.equal(Object.keys(expectedResponse));
    });

    it('handles empty bid response', () => {
      const response = {
        body: {}
      };
      const result = spec.interpretResponse(response);
      expect(result.length).to.equal(0);
    });
  });
});
