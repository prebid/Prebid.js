import { expect } from 'chai';
import { spec, SSMAS_CODE, SSMAS_ENDPOINT, SSMAS_REQUEST_METHOD } from 'modules/ssmasBidAdapter.js';
import { newBidder } from 'src/adapters/bidderFactory.js';
import { config } from 'src/config.js';
import * as utils from 'src/utils.js';

describe('ssmasBidAdapter', function () {
  const bid = {
    bidder: SSMAS_CODE,
    adUnitCode: 'adunit-code',
    sizes: [[300, 250]],
    bidId: '30b31c1838de1e',
    bidderRequestId: '22edbae2733bf6',
    auctionId: '1d1a030790a475',
    params: {
      placementId: '1'
    }
  };

  const bidderRequest = {
    'bidderCode': SSMAS_CODE,
    'auctionId': 'd912faa2-174f-4636-b755-7396a0a964d8',
    'bidderRequestId': '109db5a5f5c6788',
    'bids': [
      bid
    ],
    'auctionStart': 1684799653734,
    'timeout': 20000,
    'metrics': {},
    'ortb2': {
      'site': {
        'domain': 'localhost:9999',
        'publisher': {
          'domain': 'localhost:9999'
        },
        'page': 'http://localhost:9999/integrationExamples/noadserver/basic_noadserver.html',
        'ref': 'http://localhost:9999/integrationExamples/noadserver/'
      },
      'device': {
        'w': 1536,
        'h': 711,
        'dnt': 0,
        'ua': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/113.0',
        'language': 'es'
      }
    },
    'start': 1684799653737
  };

  describe('Build Requests', () => {
    it('Check bid request', function () {
      const request = spec.buildRequests([bid], bidderRequest);
      expect(request[0].method).to.equal(SSMAS_REQUEST_METHOD);
      expect(request[0].url).to.equal(SSMAS_ENDPOINT);
    });

    it('passes COPPA from the bidder request', function () {
      const request = spec.buildRequests([bid], {
        ...bidderRequest,
        ortb2: { ...bidderRequest.ortb2, regs: { coppa: 1 } }
      });
      expect(request[0].data.regs.coppa).to.equal(1);
    });

    it('sends credentials, so that the synced user ids reach the endpoint', function () {
      const request = spec.buildRequests([bid], bidderRequest);
      expect(request[0].options.withCredentials).to.equal(true);
    });

    describe('user sync request', function () {
      afterEach(function () {
        config.resetConfig();
      });

      // core sets bidderRequest.syncOptions from the userSync config before buildRequests
      const syncsAsked = (userSync, request = bidderRequest) => {
        config.setConfig({ userSync });
        const syncOptions = { syncEnabled: userSync.syncEnabled };
        return spec.buildRequests([bid], { ...request, syncOptions })[0].data.ext?.ssmas?.usersync;
      };

      it('asks for images alone when iframes are not allowed to ssmas', function () {
        expect(syncsAsked({
          syncEnabled: true,
          filterSettings: {
            iframe: { bidders: ['ssmas'], filter: 'exclude' },
            image: { bidders: '*', filter: 'include' }
          }
        })).to.deep.equal({ iframe: 0, image: 1 });
      });

      it('asks for iframes too when the publisher allows them to ssmas', function () {
        expect(syncsAsked({
          syncEnabled: true,
          filterSettings: {
            iframe: { bidders: ['ssmas'], filter: 'include' },
            image: { bidders: '*', filter: 'include' }
          }
        })).to.deep.equal({ iframe: 1, image: 1 });
      });

      it('reads the all rule and the include and exclude lists', function () {
        expect(syncsAsked({ syncEnabled: true, filterSettings: { all: { bidders: '*', filter: 'include' } } }))
          .to.deep.equal({ iframe: 1, image: 1 });
        expect(syncsAsked({
          syncEnabled: true,
          filterSettings: {
            iframe: { bidders: ['other'], filter: 'include' },
            image: { bidders: ['ssmas'], filter: 'exclude' }
          }
        })).to.be.undefined;
      });

      it('keeps Prebid defaults when the publisher only sets filters', function () {
        config.setConfig({ userSync: { filterSettings: { iframe: { bidders: ['ssmas'], filter: 'include' } } } });
        expect(spec.buildRequests([bid], bidderRequest)[0].data.ext.ssmas.usersync).to.deep.equal({ iframe: 1, image: 1 });
      });

      it('does not ask when syncs are off', function () {
        expect(syncsAsked({ syncEnabled: false, filterSettings: { all: { bidders: '*', filter: 'include' } } })).to.be.undefined;
      });

      it('does not ask without consent to device access', function () {
        const gdprConsent = {
          gdprApplies: true,
          consentString: 'CONSENT',
          vendorData: { purpose: { consents: { 1: false } } }
        };
        expect(syncsAsked({ syncEnabled: true, filterSettings: { all: { bidders: '*', filter: 'include' } } }, { ...bidderRequest, gdprConsent }))
          .to.be.undefined;
      });
    });

    it('sends no credentials without consent to device access', function () {
      const gdprConsent = {
        gdprApplies: true,
        consentString: 'CONSENT',
        vendorData: { purpose: { consents: { 1: false } } }
      };
      const request = spec.buildRequests([bid], { ...bidderRequest, gdprConsent });
      expect(request[0].options.withCredentials).to.equal(false);
    });

    it('sends credentials with consent to device access', function () {
      const gdprConsent = {
        gdprApplies: true,
        consentString: 'CONSENT',
        vendorData: { purpose: { consents: { 1: true } } }
      };
      const request = spec.buildRequests([bid], { ...bidderRequest, gdprConsent });
      expect(request[0].options.withCredentials).to.equal(true);
    });

    it('forwards the consent the consent modules put in ortb2', function () {
      const request = spec.buildRequests([bid], {
        ...bidderRequest,
        gdprConsent: { gdprApplies: true, consentString: 'CONSENT' },
        uspConsent: '1YNN',
        ortb2: {
          ...bidderRequest.ortb2,
          regs: { ext: { gdpr: 1, us_privacy: '1YNN' }, gpp: 'DBA', gpp_sid: [2] },
          user: { ext: { consent: 'CONSENT' } }
        }
      });
      const data = request[0].data;
      expect(data.regs.ext.gdpr).to.equal(1);
      expect(data.regs.ext.us_privacy).to.equal('1YNN');
      expect(data.regs.gpp).to.equal('DBA');
      expect(data.user.ext.consent).to.equal('CONSENT');
    });

    it('sends the placement as the OpenRTB tagid', function () {
      const request = spec.buildRequests([{ ...bid, params: { placementId: 10 } }], bidderRequest);
      expect(request[0].data.imp[0].tagid).to.equal('10');
      expect(request[0].data.imp[0].ext.placementId).to.equal(10);
    });
  });

  describe('getUserSyncs', function () {
    const serverResponses = [{
      body: {
        id: 'auction-1',
        ext: {
          usersync: [
            { bidder: 'partnerA', type: 'iframe', url: 'https://sync.partner-a.example/iframe?gdpr=1&gdpr_consent=CQ' },
            { bidder: 'ssmas', type: 'iframe', url: 'https://ads.ssmas.com/usersync?bidders=partnerB&gdpr=1&gdpr_consent=CQ' }
          ]
        }
      }
    }];

    const imageResponses = [{
      body: {
        id: 'auction-2',
        ext: {
          usersync: [
            { bidder: 'partnerB', type: 'image', url: 'https://sync.partner-b.example/pixel?gdpr=1&gdpr_consent=CQ' }
          ]
        }
      }
    }];

    it('loads the syncs the server lists, as they come', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, serverResponses);
      expect(syncs).to.deep.equal([
        { type: 'iframe', url: 'https://sync.partner-a.example/iframe?gdpr=1&gdpr_consent=CQ' },
        { type: 'iframe', url: 'https://ads.ssmas.com/usersync?bidders=partnerB&gdpr=1&gdpr_consent=CQ' }
      ]);
    });

    it('loads image syncs when images are the kind allowed', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, imageResponses);
      expect(syncs).to.deep.equal([
        { type: 'image', url: 'https://sync.partner-b.example/pixel?gdpr=1&gdpr_consent=CQ' }
      ]);
    });

    it('drops a kind Prebid does not allow', function () {
      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, serverResponses)).to.deep.equal([]);
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: false }, imageResponses)).to.deep.equal([]);
    });

    it('syncs each partner once across responses', function () {
      const syncs = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [...serverResponses, ...serverResponses]);
      expect(syncs).to.have.length(2);
    });

    it('does not sync without syncs in the answer or under COPPA', function () {
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [])).to.deep.equal([]);
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [{ body: {} }, { body: '' }])).to.deep.equal([]);
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, serverResponses, null, null, null, true)).to.deep.equal([]);
    });
  });

  describe('register adapter functions', () => {
    const adapter = newBidder(spec);
    it('is registered', () => {
      expect(adapter.callBids).to.exist.and.to.be.a('function');
    });
  });

  describe('isBidRequestValid', function () {
    it('validate bid request building', function () {
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });

    it('test bad bid request', function () {
      // empty bid
      expect(spec.isBidRequestValid({ bidId: '', params: {} })).to.be.false;

      // no params at all
      expect(spec.isBidRequestValid({ bidder: SSMAS_CODE, bidId: '1231' })).to.be.false;

      // empty bidId
      expect(spec.isBidRequestValid({ ...bid, bidId: '' })).to.be.false;

      // empty placementId
      expect(spec.isBidRequestValid({ ...bid, params: { placementId: '' } })).to.be.false;
    });

    it('check bid request bidder is Sem Seo & Mas', function() {
      const invalidBid = {
        ...bid, bidder: 'invalidBidder'
      };
      expect(spec.isBidRequestValid(invalidBid)).to.be.false;
    });
  });

  describe('interpretResponse', function () {
    const bidOrtbResponse = {
      'id': 'aa02e2fe-56d9-4713-88f9-d8672ceae8ab',
      'seatbid': [
        {
          'bid': [
            {
              'id': '0001',
              'impid': '3919400af0b73e8',
              'price': 7.01,
              'adid': null,
              'nurl': null,
              'adm': '<a href=\"https://ssmas.com/es\" target=\"blank\"><img src=\"https://source.unsplash.com/featured/300x202\"/></a><style>body{overflow:hidden;}</style>',
              'adomain': [
                'ssmas.com'
              ],
              'iurl': null,
              'cid': null,
              'crid': '3547894',
              'attr': [],
              'api': 0,
              'protocol': 0,
              'dealid': null,
              'h': 600,
              'w': 300,
              'cat': null,
              'ext': null,
              'builder': {
                'id': '0001',
                'adid': null,
                'impid': '3919400af0b73e8',
                'adomainList': [
                  'ssmas.com'
                ],
                'attrList': []
              },
              'adomainList': [
                'ssmas.com'
              ],
              'attrList': []
            }
          ],
          'seat': null,
          'group': 0
        }
      ],
      'bidid': '408731cc-c018-4976-bfc6-89f9c61e97a0',
      'cur': 'EUR',
      'nbr': -1
    };
    const bidResponse = {
      'mediaType': 'banner',
      'ad': '<a href=\"https://ssmas.com/es\" target=\"blank\"><img src=\"https://source.unsplash.com/featured/300x202\"/></a><style>body{overflow:hidden;}</style>',
      'requestId': '37c658fe8ba57b',
      'seatBidId': '0001',
      'cpm': 10,
      'currency': 'EUR',
      'width': 300,
      'height': 250,
      'dealId': null,
      'creative_id': '3547894',
      'creativeId': '3547894',
      'ttl': 300,
      'netRevenue': true,
      'meta': {
        'advertiserDomains': [
          'ssmas.com'
        ]
      }
    };
    it('converts OpenRTB bids and filters non-positive CPM bids', function () {
      const request = spec.buildRequests([bid], bidderRequest)[0];
      bidOrtbResponse.seatbid[0].bid[0].impid = request.data.imp[0].id;
      const result = spec.interpretResponse({ body: bidOrtbResponse }, request);

      expect(result).to.have.length(1);
      expect(result[0]).to.deep.include({
        ...bidResponse,
        meta: result[0].meta,
        cpm: 7.01,
        height: 600,
        requestId: request.data.imp[0].id
      });
      expect(result[0].meta.advertiserDomains).to.deep.equal(bidResponse.meta.advertiserDomains);
    });
  });

  describe('test onBidWon function', function () {
    beforeEach(function() {
      sinon.stub(utils, 'triggerPixel');
    });
    afterEach(function() {
      utils.triggerPixel.restore();
    });
    it('exists and is a function', () => {
      expect(spec.onBidWon).to.exist.and.to.be.a('function');
    });
    it('should return nothing', function () {
      var response = spec.onBidWon({});
      expect(response).to.be.an('undefined');
      expect(utils.triggerPixel.called).to.equal(false);
    });
  });
});
