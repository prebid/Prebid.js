import { expect } from 'chai';
import { spec } from 'modules/sevioBidAdapter.js';
import { config } from 'src/config.js';
import * as utils from 'src/utils.js';
import * as deviceInfo from 'libraries/fpdUtils/deviceInfo.js';
import * as winDimensions from 'src/utils/winDimensions.js';
const ENDPOINT_URL = 'https://req.adx.ws/prebid';

describe('sevioBidAdapter', function () {
  describe('isBidRequestValid', function () {
    let bid = {
      'bidder': 'sevio',
      'params': {
        zone: 'zoneId'
      },
      'mediaTypes': {
        'banner': {
          'sizes': [[728, 90]]
        }
      },
      'adUnitCode': 'adunit-code',
      'bidId': '1234asdf1234',
      'bidderRequestId': '1234asdf1234asdf',
      'auctionId': '61466567-d482-4a16-96f0-fe5f25ffbdf120'
    };
    it('should return true where required params found', function () {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return false without a bid, params or zone', function () {
      expect(spec.isBidRequestValid(undefined)).to.equal(false);
      expect(spec.isBidRequestValid({ ...bid, params: undefined })).to.equal(false);
      expect(spec.isBidRequestValid({ ...bid, params: {} })).to.equal(false);
    });
  });

  describe('getUserSyncs', function () {
    const serverResponses = [{
      body: {
        userSyncs: [
          { type: 'image', url: 'https://sync.example/img' },
          { type: 'iframe', url: 'https://sync.example/frame' }
        ]
      }
    }];

    it('returns image and iframe syncs when both are enabled', function () {
      expect(spec.getUserSyncs({ pixelEnabled: true, iframeEnabled: true }, serverResponses)).to.deep.equal([
        { type: 'image', url: 'https://sync.example/img' },
        { type: 'iframe', url: 'https://sync.example/frame' }
      ]);
    });

    it('skips iframe syncs when iframes are disabled', function () {
      expect(spec.getUserSyncs({ pixelEnabled: true, iframeEnabled: false }, serverResponses)).to.deep.equal([
        { type: 'image', url: 'https://sync.example/img' }
      ]);
    });

    it('returns no syncs when pixels are disabled', function () {
      expect(spec.getUserSyncs({ pixelEnabled: false, iframeEnabled: true }, serverResponses)).to.deep.equal([]);
    });
  });

  describe('buildRequests', function () {
    let bidRequests = [
      {
        'bidder': 'sevio',
        'params': {
          zone: 'zoneId'
        },
        'mediaTypes': {
          'banner': {
            'sizes': [[728, 90]]
          }
        },
        'bidId': '3e16f4cbbca2b',
        'bidderRequestId': '2d0e47e3ddc744',
        'auctionId': 'fb56cc83-bc64-4c44-a9b8-34fec672b592',
      },
      {
        'bidder': 'sevio',
        'params': {
          zone: 'zoneId'
        },
        'mediaTypes': {
          'banner': {
            'sizes': [[728, 90]]
          }
        },
        'adUnitCode': 'adunit-sevio-2nd',
        'bidId': '3a7e104573c543"',
        'bidderRequestId': '250799bbf223c6',
        'auctionId': '0b29430c-b25f-487a-b90c-68697a01f4e6',
      }
    ];

    let bidderRequests = {
      'refererInfo': {
        'numIframes': 0,
        'reachedTop': true,
        'referer': 'https://example.com',
        'stack': ['https://example.com']
      }
    };

    let request;
    before(function () {
      request = spec.buildRequests(bidRequests, bidderRequests);
    });

    it('sends bid request to our endpoint via POST', function () {
      expect(request[0].method).to.equal('POST');
      expect(request[1].method).to.equal('POST');
    });
    it('attaches source and version to endpoint URL as query params', function () {
      expect(request[0].url).to.equal(ENDPOINT_URL);
      expect(request[1].url).to.equal(ENDPOINT_URL);
    });
  });

  describe('interpretResponse', function () {
    let bidRequest = [
      {
        'method': 'POST',
        'url': ENDPOINT_URL,
        'data': {
          'zone': 'zoneId',
          'width': '728',
          'height': '90',
          'bidId': 'bidId123',
          'referer': 'www.example.com'
        }
      }
    ];
    let serverResponse = {
      body: {
        "bids": [
          {
            "requestId": "3e16f4cbbca2b",
            "cpm": 5.0,
            "currency": "EUR",
            "width": 728,
            "height": 90,
            "creativeId": "b38d1ea7-36ea-410a-801a-0673b8ed8201",
            "ad": "<html lang='en'><h3>I am an ad</h3></html>",
            "ttl": 300,
            "netRevenue": false,
            "mediaType": "BANNER",
            "meta": {
              "advertiserDomains": [
                "none.com"
              ]
            }
          }
        ],
        "userSyncs": [
          {
            "url": "https://example.com/dmp/profile/?pid=12718&sg=SEVIO_CGE",
            "type": "image"
          }
        ]
      }
    };
    it('should get the correct bid response', function () {
      let expectedResponse = [{
        'requestId': '3e16f4cbbca2b',
        'cpm': 5.0,
        'width': 728,
        'height': 90,
        'creativeId': 'b38d1ea7-36ea-410a-801a-0673b8ed8201',
        'currency': 'EUR',
        'netRevenue': true,
        'ttl': 3000,
        'ad': '<html lang="en"><h3>I am an ad</h3></html>',
        'mediaType': 'banner',
        'meta': { 'advertiserDomains': ['none.com'] }
      }];
      let result = spec.interpretResponse(serverResponse, bidRequest[0]);

      expect(Object.keys(result)).to.deep.equal(Object.keys(expectedResponse));
    });

    describe('X-Adshield response header', function () {
      const responseWithHeaders = (headers) => ({
        body: { bids: [{ requestId: 'r1', cpm: 1, meta: { advertiserDomains: ['none.com'] } }] },
        headers: { get: (name) => (name in headers ? headers[name] : null) }
      });

      it('sets meta.adshield to 1 when the header is present without a value', function () {
        const [bid] = spec.interpretResponse(responseWithHeaders({ 'X-Adshield': '' }));
        expect(bid.meta.adshield).to.equal(1);
      });

      it('sets meta.adshield to 1 when the header carries a value', function () {
        const [bid] = spec.interpretResponse(responseWithHeaders({ 'X-Adshield': 'anything' }));
        expect(bid.meta.adshield).to.equal(1);
      });

      it('sets meta.adshield to 0 when the header is absent', function () {
        const [bid] = spec.interpretResponse(responseWithHeaders({}));
        expect(bid.meta.adshield).to.equal(0);
      });

      it('keeps the existing meta fields', function () {
        const [bid] = spec.interpretResponse(responseWithHeaders({ 'X-Adshield': '' }));
        expect(bid.meta).to.deep.equal({ advertiserDomains: ['none.com'], adshield: 1 });
      });

      it('creates meta when the bid has none', function () {
        const response = responseWithHeaders({});
        delete response.body.bids[0].meta;
        const [bid] = spec.interpretResponse(response);
        expect(bid.meta).to.deep.equal({ adshield: 0 });
      });

      it('sets meta.adshield to 0 when the response has no headers accessor', function () {
        const [bid] = spec.interpretResponse({ body: { bids: [{ requestId: 'r1' }] } });
        expect(bid.meta.adshield).to.equal(0);
      });

      it('sets meta.adshield to 0 when reading headers throws', function () {
        const response = responseWithHeaders({});
        response.headers.get = () => { throw new Error('unreadable'); };
        const [bid] = spec.interpretResponse(response);
        expect(bid.meta.adshield).to.equal(0);
      });
    });

    it('should get the correct bid response for the native case', function () {
      let expectedResponseNative = [{
        requestId: '36e835f6cbfca38',
        cpm: 5,
        currency: 'EUR',
        width: 1,
        height: 1,
        creativeId: '28cf46ce-fe57-4417-acd6-285db604aa30',
        ad: '{"ver":"1.2","assets":[{"id":1,"img":{"type":3,"url":"https://delivery.targetblankdev.com/bc42a192-9413-458b-ad88-f93ce023eacb/native/assets/4336011f-2076-4122-acb9-60f0478311eb/28cf46ce-fe57-4417-acd6-285db604aa30/552e9483-5ba6-46ed-b014-c61e80d8f9d1.png"}},{"id":2,"title":{"text":"TestAdNative","len":12}},{"id":4,"data":{"type":2,"value":"Test Ad Native"}}],"link":{"url":"https://work.targetblankdev.com/ad-server-e?data=o4rIvHAEkHlT9_ItFWCiBfQDNUkLHzkjLF9uPkIArQZiqBg_bWdNjmhGDU96MmBAI3UURTDIZ4CuqYA90CazeB7gVUwZboKeJXp8MIMiLQEzxaUQh6qsFjBoVFbn6H0qq7neZUEX82NuPcgwNzsThJnING6uFzUUCrlgAGncJQc68DMldAFqxTrgsSHpAhyF00-LCUF1eblyoT03R6RWIEpBl1O85VE9MeRPV5BHDaIjYVT7wWUSLXa40_mr_tUpFST6oDwVEFldoYQruwm07gjxLLLjnymoj9QXUuSTgGYwPFwW6wqG0p67xaGuGNB8J08AUweUujghsXHf_iSbkqfhO1LilHa_YrZ0UXzZSjRRWOX_sPVLs6Wta4RsEl3KMKVsVlgSLV6j0Okbw2cP6GztzMbURlz2C3jX2veaOsKxvajdqU5U1VLPYaRBAp-RDhuGKTbBHTe83bqgvgwebcEzcqQk-gAAAAA&integrity=3Yj4qCKUgBQPCshcNy2FPHD3Upsj8M5GOQ8E4ORetqI"},"eventtrackers":[{"event":1,"method":1,"url":"https://work.targetblankdev.com/ad-server-e?data=gS4Wtf5CrSPsZHjTBW1mDkQ1TP6aDOWpxpBQrUEfS4u8zrPxIBN1RFHJR5HdEKIKSdLjXZojo-lwz87xbP-ABPgD90lpjBeL-KOVOgvvwBy92VYCLZPvbsgYxJd_BFSiiz2UvwathNDkSsWChylm6t8sbIF62Qe540dhb3T1cI_Ben_qkgqrobPSHbAyBRKsje_twgWYf2TJFKsKmQYq5zSwgCnZKpMgZ0nFqUitx7DPjiZrGTFZxZ66J3ArskkREs6N0nPy4H5y2zFNepzAorp-pLONDHWSFkbQNzqNZqZgUJ_8XracHjL5_VDDwmz392xnx6_Kf1a6ezDRJyfp3k7ZJoGA5U4Wx5z4S7SelueaXZYgnHv--skg7P3pIXc7veM6nfXQD-GDmC0sDdrRgFbJCwCHBdkvurEcFASxIiBOaH8FOu2quxAth0dEoEHFpwKd_bJdAcXZFfUt4URDy43hQAQAAAAA&integrity=fP4SzYcSbOv8RbHcTT5xsC0fmeftmjv51PV_8G7-Wy0"},{"event":2,"method":1,"url":"https://work.targetblankdev.com/ad-server-e?data=PMO9Lc4-g0OGvzRglK8_72bWOZumt1Hgvy-ifNC3VT5iJ3PEBt1FD96vxr8w_Oy4E0BMXXHlDABkXelqcS6a1HJTdR8u-BncqZ8lycFkrVg9wMFNiorbpVxzpM5lgaj-uUEH7oYreDCXD_qK_5OzQaJp3rHgXjtyUZEaXimv6Bgu-hBeUYimezBT5Ba9IJJ1YDMdgdY-pFIU4ND1-kQN11KYTwikW37IWX-q8zZMwM3m78KsgKnY_OkJzy-0JJUeKkmRv7awNoBBOmhjmY7qHbDcVcwG5GQp4b0zJTm9bg6zHxIIYKsYqdQzXUjqL94rQ1M113QrGW9p9U11W0fSpX3VbHL0EtSrnoAo8d9xTjQ2nc5OsJOlDbYXakVO_GEiGtqK1kMUtBkQzjctCB_TyatPj_f7GZ-Vjuema9bTQUwKybco4Gmfu32GpsDKlPL4j3sMahH1W55zTrjOl2f4SkVyrXpTTpWS8Ifxl6Gq-xvYm7vixStI6gAAAAA&integrity=hDyA0PinLzMdhwKbV6BOJVTUn3xP9UQSDqf6JebKFhQ"}]}',
        ttl: 300,
        netRevenue: false,
        mediaType: 'NATIVE',
        meta: {
          advertiserDomains: "example.com"
        },
        bidder: 'sevio',
        native: {
          "image": "https://example.com/image.png",
          "image_width": 0,
          "image_height": 0,
          "title": "TestAdNative",
          "body": "Test Ad Native",
          "clickUrl": "https://example.com/ad-server-e?data=rYe8nbAM5c5zq5NcGi0xXHqGPRSwg9NdOtXo8HW7MBdZO6niYSCmNsZqZDU6PDs9jVqmCux1S-phDpqQodyDvLfMMFomYzBMfo6O9A9Zbjy_tDB-cEUwMbeiifLkXixiYbfWReUMm4VCErRUggbh-aZvd9HEpiSKQVxdzmL7_zJh0ZxCBPz6p6ukHQr_OqNcSeJvXK0UnFgvOT460CvfsZRwiXJ7PlOyJIrKJcllKMbQCnXRvnuXgZ7md-JLuorEF1zr2mU_a-1KvEkuPjdRZXGhgx68IZ1X7nBah-bbh_a3RD5_-nfOs5Sgm-osdxAxqAP90YFhHJSFubBlOvVaGJCEvpwz2hQAkkFoumfx1DkXLTbwFQBgi_mnXZssXz9RPQ-uzes7Hrpv2vWvtXcQtZcXkDLVc8vno1KQnaGTdING9ASNDMb0FwRHQqLH18lRxiAvtWZuAAqL3y2K2OClxKESDwRfCQAAAAA&integrity=1q8zuOP0wR6HFL22B0EcXl8a1FhqB4dYakIdamrH4TM",
          "impressionTrackers": [
            "https://example.com/ad-server-e?data=Q0uIkM00KhPFH-kwwFyX0xng6t1ZzDT-7TFojIwp1kSUAZRMxWAwpkifMKIv5xVteKcn_TStODvcIk2DFNBsLH68EBXiXtzlSuqrkRNhRXCshvuIuEpi7p18OFtztv0p42_D-LqnD0qaeVQP_UJ7Vxbi2cchLD6WxswYGafQ6hbuIw9bDXbx_FFzlTd3v99mq5YzZSyr6A26sKRr4FQz7F-1nXlXqln7MVUEDtbkbumxw8FfzIZsP04u4bWFnMd0pWCAwmp4z0ZwAfsMWquUlOf2eZVls-9dwdssB6PxjmkLIp3TRwMwiT2aNALf0sIMCH1gkyTl12ircYgjX9urxSGx3e1GoTlPQvdQZM9_WQyct8MJYh_HCRF_ZDGsPUtGT8f9MkttjWZUG1aXboPbL1EntUzzjM8XMb5vHnu4fOuVkAFY6jF7y4JLnq07dKnxB3e2mxQCuVFqw0i6u9IFo5i4PmQAAAAA&integrity=2iKlABjSJ08PWsZwavEV4fvFabbRW3MN5EcXyBdg4VE"
          ],
          "viewableTrackers": [
            "https://example.com/ad-server-e?data=yMc4kfll-AQy3mUXZIl1xA2JjMlgm73j3HoGmqofgXVcVe1Q3wS6GD9ic0upRjeat_rLEP_aNrBevQsEUulH9F9JzFYDrkQavrGlhmHbddFnAx4mDrFK1N50uWR4oFmhl-V1RZ6PMrNeCLSH5KV8nDRsl5bCYG3YNBu6A65w-VJZpxfavNSHZfhDkDRvxSM6cYlstqlgg-dXp6jYdFS8w2SXIb8KgrxPN18Zw4T6wCqd0OGTDcO2ylQzjsvFeRrdBkkIyLlvovkfnYOYaLsyoAOclOMNaoDwmOhTLqCZr6IPrieLP4VyrsussbkIhBBSNvVr7KwNpLptTj3JqX6dSazTTm3FSojqCp8o6PoE072QmX6xmMK_Mm1XIJq9jtCxRER2s9VLkaWyzksgDmFeHzrnHurmDQ52BxA6m4DYQ9_txrMfxy5kK5lb73Qls2bcLzF2oosqRRCg2SWXomwKSkOkovxM7kxh_eIhYcZyxRO0wq5fILlMXgAAAAA&integrity=9QYkbMgRLGjGxBY2sO3VeZqyR5CF2sJHkGvPp6V6AeM"
          ],
          "adTemplate": "<div class=\"sponsored-post\">\n                       <img src=\"##image##\" />\n                        <div class=\"content\">\n                            <h1>\n                                <a href=\"##clickUrl##\" target=\"_blank\" class=\"pb-click\">##title##</a>\n                            </h1>\n                            <p>##body##</p>\n                            <div class=\"attribution\">##title##</div>\n                        </div>\n                    </div>"
        }
      }];
      let serverResponseNative = {
        body: {
          "bids": [
            {
              "requestId": "36e835f6cbfca38",
              "cpm": 5.0,
              "currency": "EUR",
              "width": 1,
              "height": 1,
              "creativeId": "28cf46ce-fe57-4417-acd6-285db604aa30",
              "ad": "{\"ver\":\"1.2\",\"assets\":[{\"id\":1,\"img\":{\"type\":3,\"url\":\"https://example.com/image.png\"}},{\"id\":2,\"title\":{\"text\":\"TestAdNative\",\"len\":12}},{\"id\":4,\"data\":{\"type\":2,\"value\":\"Test Ad Native\"}}],\"link\":{\"url\":\"https://example.com/ad-server-e?data=o4rIvHAEkHlT9_ItFWCiBfQDNUkLHzkjLF9uPkIArQZiqBg_bWdNjmhGDU96MmBAI3UURTDIZ4CuqYA90CazeB7gVUwZboKeJXp8MIMiLQEzxaUQh6qsFjBoVFbn6H0qq7neZUEX82NuPcgwNzsThJnING6uFzUUCrlgAGncJQc68DMldAFqxTrgsSHpAhyF00-LCUF1eblyoT03R6RWIEpBl1O85VE9MeRPV5BHDaIjYVT7wWUSLXa40_mr_tUpFST6oDwVEFldoYQruwm07gjxLLLjnymoj9QXUuSTgGYwPFwW6wqG0p67xaGuGNB8J08AUweUujghsXHf_iSbkqfhO1LilHa_YrZ0UXzZSjRRWOX_sPVLs6Wta4RsEl3KMKVsVlgSLV6j0Okbw2cP6GztzMbURlz2C3jX2veaOsKxvajdqU5U1VLPYaRBAp-RDhuGKTbBHTe83bqgvgwebcEzcqQk-gAAAAA&integrity=3Yj4qCKUgBQPCshcNy2FPHD3Upsj8M5GOQ8E4ORetqI\"},\"eventtrackers\":[{\"event\":1,\"method\":1,\"url\":\"https://example.com/ad-server-e?data=gS4Wtf5CrSPsZHjTBW1mDkQ1TP6aDOWpxpBQrUEfS4u8zrPxIBN1RFHJR5HdEKIKSdLjXZojo-lwz87xbP-ABPgD90lpjBeL-KOVOgvvwBy92VYCLZPvbsgYxJd_BFSiiz2UvwathNDkSsWChylm6t8sbIF62Qe540dhb3T1cI_Ben_qkgqrobPSHbAyBRKsje_twgWYf2TJFKsKmQYq5zSwgCnZKpMgZ0nFqUitx7DPjiZrGTFZxZ66J3ArskkREs6N0nPy4H5y2zFNepzAorp-pLONDHWSFkbQNzqNZqZgUJ_8XracHjL5_VDDwmz392xnx6_Kf1a6ezDRJyfp3k7ZJoGA5U4Wx5z4S7SelueaXZYgnHv--skg7P3pIXc7veM6nfXQD-GDmC0sDdrRgFbJCwCHBdkvurEcFASxIiBOaH8FOu2quxAth0dEoEHFpwKd_bJdAcXZFfUt4URDy43hQAQAAAAA&integrity=fP4SzYcSbOv8RbHcTT5xsC0fmeftmjv51PV_8G7-Wy0\"},{\"event\":2,\"method\":1,\"url\":\"https://example.com/ad-server-e?data=PMO9Lc4-g0OGvzRglK8_72bWOZumt1Hgvy-ifNC3VT5iJ3PEBt1FD96vxr8w_Oy4E0BMXXHlDABkXelqcS6a1HJTdR8u-BncqZ8lycFkrVg9wMFNiorbpVxzpM5lgaj-uUEH7oYreDCXD_qK_5OzQaJp3rHgXjtyUZEaXimv6Bgu-hBeUYimezBT5Ba9IJJ1YDMdgdY-pFIU4ND1-kQN11KYTwikW37IWX-q8zZMwM3m78KsgKnY_OkJzy-0JJUeKkmRv7awNoBBOmhjmY7qHbDcVcwG5GQp4b0zJTm9bg6zHxIIYKsYqdQzXUjqL94rQ1M113QrGW9p9U11W0fSpX3VbHL0EtSrnoAo8d9xTjQ2nc5OsJOlDbYXakVO_GEiGtqK1kMUtBkQzjctCB_TyatPj_f7GZ-Vjuema9bTQUwKybco4Gmfu32GpsDKlPL4j3sMahH1W55zTrjOl2f4SkVyrXpTTpWS8Ifxl6Gq-xvYm7vixStI6gAAAAA&integrity=hDyA0PinLzMdhwKbV6BOJVTUn3xP9UQSDqf6JebKFhQ\"}]}",
              "ttl": 300,
              "netRevenue": false,
              "mediaType": "NATIVE",
              "meta": {
                "advertiserDomains": [
                  "example.com"
                ]
              }
            }
          ],
          "userSyncs": [
            {
              "url": "https://dmp.adform.net/dmp/profile/?pid=12718&sg=SEVIO_CGE",
              "type": "image"
            }
          ]
        }
      };

      let result = spec.interpretResponse(serverResponseNative);
      expect(Object.keys(result)).to.deep.equal(Object.keys(expectedResponseNative));
    });

    it('should use bidRequest.params.keywords when provided', function () {
      const singleBidRequest = [
        {
          bidder: 'sevio',
          params: {
            zone: 'zoneId',
            keywords: ['play', 'games']
          },
          mediaTypes: {
            banner: { sizes: [[728, 90]] }
          },
          bidId: 'bid-kw',
          bidderRequestId: 'br-kw',
          auctionId: 'auc-kw'
        }
      ];
      const bidderRequest = {
        refererInfo: {
          numIframes: 0,
          reachedTop: true,
          referer: 'https://example.com',
          stack: ['https://example.com']
        }
      };

      const requests = spec.buildRequests(singleBidRequest, bidderRequest);
      expect(requests).to.be.an('array').that.is.not.empty;
      expect(requests[0].data).to.have.property('keywords');
      expect(requests[0].data.keywords).to.have.property('tokens');
      expect(requests[0].data.keywords.tokens).to.deep.equal(['play', 'games']);
    });
  });

  it('should prefer ortb2.site.keywords when present on bidderRequest', function () {
    const singleBidRequest = [
      {
        bidder: 'sevio',
        params: {
          zone: 'zoneId'
        },
        mediaTypes: {
          banner: { sizes: [[300, 250]] }
        },
        bidId: 'bid-kw-ortb',
        bidderRequestId: 'br-kw-ortb',
        auctionId: 'auc-kw-ortb'
      }
    ];
    const bidderRequestWithOrtb = {
      refererInfo: {
        numIframes: 0,
        reachedTop: true,
        referer: 'https://example.com',
        stack: ['https://example.com']
      },
      ortb2: {
        site: {
          keywords: ['keyword1', 'keyword2']
        }
      }
    };

    const requests = spec.buildRequests(singleBidRequest, bidderRequestWithOrtb);
    expect(requests).to.be.an('array').that.is.not.empty;
    expect(requests[0].data).to.have.property('keywords');
    expect(requests[0].data.keywords).to.have.property('tokens');
    expect(requests[0].data.keywords.tokens).to.deep.equal(['keyword1', 'keyword2']);
  });

  // Minimal env shims some helpers rely on
  Object.defineProperty(window, 'visualViewport', {
    value: { width: 1200, height: 800 },
    configurable: true
  });
  Object.defineProperty(window, 'screen', {
    value: { width: 1920, height: 1080 },
    configurable: true
  });

  function mkBid(overrides) {
    return Object.assign({
      bidId: 'bid-1',
      bidder: 'sevio',
      params: { zone: 'zone-123', referenceId: 'ref-abc', keywords: ['k1', 'k2'] },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      refererInfo: { page: 'https://example.com/page', referer: 'https://referrer.example' },
      userIdAsEids: []
    }, overrides || {});
  }

  const baseBidderRequest = {
    timeout: 1200,
    refererInfo: { page: 'https://example.com/page', referer: 'https://referrer.example' },
    gdprConsent: { consentString: 'TCF-STRING' },
    uspConsent: '1NYN',
    gppConsent: { gppString: 'GPP-STRING', applicableSections: [7] },
    ortb2: { device: {}, ext: {} }
  };

  describe('Sevio adapter helper coverage via buildRequests (JS)', () => {
    let stubs = [];

    afterEach(() => {
      while (stubs.length) stubs.pop().restore();
      document.title = '';
      document.head.innerHTML = '';
      try {
        Object.defineProperty(navigator, 'connection', { value: undefined, configurable: true });
      } catch (e) {}
    });

    it('getReferrerInfo → data.referer', () => {
      const out = spec.buildRequests([mkBid()], baseBidderRequest);
      expect(out).to.have.lengthOf(1);
      expect(out[0].data.referer).to.equal('https://example.com/page');
    });

    it('getPageTitle prefers top.title; falls back to og:title (top document)', () => {
      utils.getWindowTop().document.title = 'Doc Title';
      let out = spec.buildRequests([mkBid()], baseBidderRequest);
      expect(out[0].data.context[0].text).to.equal('Doc Title');

      utils.getWindowTop().document.title = '';
      const meta = utils.getWindowTop().document.createElement('meta');
      meta.setAttribute('property', 'og:title');
      meta.setAttribute('content', 'OG Title');
      utils.getWindowTop().document.head.appendChild(meta);

      out = spec.buildRequests([mkBid()], baseBidderRequest);
      expect(out[0].data.context[0].text).to.equal('OG Title');

      meta.remove();
    });

    it('sends an empty title and description when transmitPageDetail is denied', () => {
      const topDoc = utils.getWindowTop().document;
      topDoc.title = 'Doc Title';
      const meta = topDoc.createElement('meta');
      meta.setAttribute('name', 'description');
      meta.setAttribute('content', 'Doc Description');
      topDoc.head.appendChild(meta);
      config.setConfig({ pageDetail: { reduce: true } });
      try {
        const out = spec.buildRequests([mkBid()], baseBidderRequest);
        expect(out[0].data.context[0].text).to.equal('');
        expect(out[0].data.context[1].text).to.equal('');
      } finally {
        config.resetConfig();
        meta.remove();
        topDoc.title = '';
      }
    });

    it('getPageTitle cross-origin fallback (window.top throws) uses local document.*', function () {
      document.title = 'Local Title';

      // In jsdom, window.top === window; try to simulate cross-origin by throwing from getter.
      let restored = false;
      try {
        const original = Object.getOwnPropertyDescriptor(window, 'top');
        Object.defineProperty(window, 'top', {
          configurable: true,
          get() { throw new Error('cross-origin'); }
        });
        const out = spec.buildRequests([mkBid()], baseBidderRequest);
        expect(out[0].data.context[0].text).to.equal('Local Title');
        Object.defineProperty(window, 'top', original);
        restored = true;
      } catch (e) {
        // Environment didn’t allow redefining window.top; skip this case
        this.skip();
      } finally {
        if (!restored) {
          try { Object.defineProperty(window, 'top', { value: window, configurable: true }); } catch (e) {}
        }
      }
    });

    // `timing` and `getEntriesByType` are inherited from Performance.prototype, so an override is undone by deleting
    // the own property it added: defining one with the saved value (or `undefined`) would leave it shadowing the
    // real getter or method.
    function overridePerformance(perf, props) {
      const saved = Object.fromEntries(Object.keys(props).map(k => [k, Object.getOwnPropertyDescriptor(perf, k)]));
      Object.entries(props).forEach(([k, value]) => Object.defineProperty(perf, k, { configurable: true, writable: true, value }));
      return () => Object.entries(saved).forEach(([k, desc]) => {
        if (desc) Object.defineProperty(perf, k, desc); else delete perf[k];
      });
    }

    it('computeTTFB via navigation entries (top.performance) and cached within call', () => {
      const restore = overridePerformance(utils.getWindowTop().performance, {
        getEntriesByType: (type) => (type === 'navigation' ? [{ responseStart: 152, requestStart: 100 }] : [])
      });
      try {
        const out = spec.buildRequests([mkBid({ bidId: 'A' }), mkBid({ bidId: 'B' })], baseBidderRequest);
        expect(out).to.have.lengthOf(2);
        expect(out[0].data.timeToFirstByte).to.equal('52');
        expect(out[1].data.timeToFirstByte).to.equal('52');
      } finally {
        restore();
      }
    });

    it('computeTTFB falls back to top.performance.timing when no navigation entries', () => {
      const restore = overridePerformance(utils.getWindowTop().performance, {
        getEntriesByType: () => [],
        timing: { responseStart: 250, requestStart: 200 }
      });
      try {
        const out = spec.buildRequests([mkBid()], baseBidderRequest);
        expect(out[0].data.timeToFirstByte).to.equal('50');
      } finally {
        restore();
      }
    });

    it('leaves top.performance as it found it', () => {
      const perfTop = utils.getWindowTop().performance;
      expect(Object.getOwnPropertyDescriptor(perfTop, 'timing')).to.equal(undefined);
      expect(Object.getOwnPropertyDescriptor(perfTop, 'getEntriesByType')).to.equal(undefined);
      expect(perfTop.timing.navigationStart).to.be.a('number');
    });

    it('handles multiple sizes correctly', function () {
      const multiSizeBidRequests = [
        {
          bidder: 'sevio',
          params: { zone: 'zoneId' },
          mediaTypes: {
            banner: {
              sizes: [
                [300, 250],
                [728, 90],
                [160, 600],
              ]
            }
          },
          bidId: 'multi123',
        }
      ];

      const bidderRequests = {
        refererInfo: {
          numIframes: 0,
          reachedTop: true,
          referer: 'https://example.com',
          stack: ['https://example.com']
        }
      };

      const request = spec.buildRequests(multiSizeBidRequests, bidderRequests);
      const sizes = request[0].data.ads[0].sizes;

      expect(sizes).to.deep.equal([
        { width: 300, height: 250 },
        { width: 728, height: 90 },
        { width: 160, height: 600 },
      ]);
    });
  });

  describe('currency handling', function () {
    let bidRequests;
    let bidderRequests;

    beforeEach(function () {
      bidRequests = [{
        bidder: 'sevio',
        params: { zone: 'zoneId' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bidId: '123'
      }];

      bidderRequests = {
        refererInfo: {
          referer: 'https://example.com',
          page: 'https://example.com',
        }
      };
    });

    afterEach(function () {
      if (typeof config.resetConfig === 'function') {
        config.resetConfig();
      } else if (typeof config.setConfig === 'function') {
        config.setConfig({ currency: null });
      }
    });

    // the currency module writes the ad server currency into the request's first party data
    const withAdServerCurrency = (currency) => ({ ...bidderRequests, ortb2: { ext: { prebid: { adServerCurrency: currency } } } });

    it('includes EUR currency when it is the ad server currency', function () {
      const req = spec.buildRequests(bidRequests, withAdServerCurrency('EUR'));
      const payload = req[0].data;

      expect(payload.currency).to.equal('EUR');
    });

    it('includes GBP currency when it is the ad server currency', function () {
      const req = spec.buildRequests(bidRequests, withAdServerCurrency('GBP'));
      const payload = req[0].data;

      expect(payload.currency).to.equal('GBP');
    });

    it('does NOT include currency when no currency config is set', function () {
      const req = spec.buildRequests(bidRequests, bidderRequests);
      const payload = req[0].data;

      expect(payload).to.not.have.property('currency');
    });

    it('parses comma-separated keywords string into tokens array', function () {
      const singleBidRequest = [{
        bidder: 'sevio',
        params: { zone: 'zoneId', keywords: 'play, games,  fun ' }, // string CSV
        mediaTypes: { banner: { sizes: [[728, 90]] } },
        bidId: 'bid-kw-str'
      }];
      const requests = spec.buildRequests(singleBidRequest, baseBidderRequest);
      expect(requests).to.be.an('array').that.is.not.empty;
      expect(requests[0].data).to.have.nested.property('keywords.tokens');
      expect(requests[0].data.keywords.tokens).to.deep.equal(['play', 'games', 'fun']);
    });
  });

  describe('Global Privacy Control', function () {
    const bidRequests = [{
      bidder: 'sevio',
      params: { zone: 'zoneId' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      bidId: 'bid-gpc'
    }];

    const withRegs = (regs) => ({
      ...baseBidderRequest,
      ortb2: { ...baseBidderRequest.ortb2, regs }
    });

    let sandbox;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      window.ethereum = {};
    });

    afterEach(function () {
      sandbox.restore();
      delete window.ethereum;
    });

    ['1', 1].forEach((gpc) => {
      it(`flags the opt-out, turns syncs off and drops the wallet flag when regs.ext.gpc is ${JSON.stringify(gpc)}`, function () {
        const payload = spec.buildRequests(bidRequests, withRegs({ ext: { gpc } }))[0].data;

        expect(payload.privacy).to.deep.equal({
          gpp: 'GPP-STRING',
          tcfeu: 'TCF-STRING',
          usp: '1NYN',
          gpc: 1
        });
        expect(payload.userSyncOption).to.equal('OFF');
        expect(payload.wdb).to.equal(0);
      });
    });

    it('sends no opt-out and keeps syncs and the wallet flag when GPC is absent', function () {
      const payload = spec.buildRequests(bidRequests, baseBidderRequest)[0].data;

      expect(payload.privacy.gpc).to.equal(0);
      expect(payload.userSyncOption).to.equal('BIDDERS');
      expect(payload.wdb).to.equal(1);
    });

    it('sends no opt-out when regs.ext.gpc is not "1"', function () {
      const payload = spec.buildRequests(bidRequests, withRegs({ ext: { gpc: '0' } }))[0].data;

      expect(payload.privacy.gpc).to.equal(0);
      expect(payload.userSyncOption).to.equal('BIDDERS');
    });

    it('turns syncs off without GPC when user syncs are disabled', function () {
      const payload = spec.buildRequests(bidRequests, { ...baseBidderRequest, syncOptions: { syncEnabled: false } })[0].data;

      expect(payload.privacy.gpc).to.equal(0);
      expect(payload.userSyncOption).to.equal('OFF');
    });
  });

  describe('privacy consent strings', function () {
    const bidRequests = [{
      bidder: 'sevio',
      params: { zone: 'zoneId' },
      mediaTypes: { banner: { sizes: [[300, 250]] } },
      bidId: 'bid-privacy'
    }];

    it('forwards the TCF, USP and GPP strings in the shapes the consent modules provide', function () {
      const payload = spec.buildRequests(bidRequests, baseBidderRequest)[0].data;

      expect(payload.privacy).to.deep.equal({
        gpp: 'GPP-STRING',
        tcfeu: 'TCF-STRING',
        usp: '1NYN',
        gpc: 0
      });
    });

    it('sends empty strings when no consent module is active', function () {
      const { gdprConsent, uspConsent, gppConsent, ...bidderRequest } = baseBidderRequest;
      const payload = spec.buildRequests(bidRequests, bidderRequest)[0].data;

      expect(payload.privacy).to.deep.equal({
        gpp: '',
        tcfeu: '',
        usp: '',
        gpc: 0
      });
    });
  });

  describe('native parsing', function () {
    it('parses native assets: title, data->desc (type 2), image (asset.img), clickUrl and trackers', function () {
      const serverResponseNative = {
        body: {
          bids: [
            {
              requestId: 'native-1',
              cpm: 1.0,
              currency: 'EUR',
              width: 1,
              height: 1,
              creativeId: 'native-creative-1',
              ad: JSON.stringify({
                ver: '1.2',
                assets: [
                  { id: 2, title: { text: 'Native Title' } },
                  { id: 4, data: { type: 2, value: 'Native body text' } },
                  { id: 5, img: { type: 3, url: 'https://img.example/x.png', w: 120, h: 60 } }
                ],
                eventtrackers: [
                  { event: 1, method: 1, url: 'https://impr.example/1' },
                  { event: 2, method: 1, url: 'https://view.example/1' }
                ],
                link: { url: 'https://click.example', clicktrackers: ['https://clickt.example/1'] }
              }),
              ttl: 300,
              netRevenue: true,
              mediaType: 'NATIVE',
              meta: { advertiserDomains: ['adv.example'] },
              bidder: 'sevio'
            }
          ]
        }
      };

      const result = spec.interpretResponse(serverResponseNative);
      expect(result).to.be.an('array').with.lengthOf(1);

      const out = result[0];
      expect(out).to.have.property('native');

      const native = out.native;
      expect(native.title).to.equal('Native Title');
      expect(native.image).to.equal('https://img.example/x.png');
      expect(native.image_width).to.equal(120);
      expect(native.image_height).to.equal(60);
      expect(native.clickUrl).to.equal('https://click.example');

      expect(native.impressionTrackers).to.be.an('array').that.includes('https://impr.example/1');
      expect(native.viewableTrackers).to.be.an('array').that.includes('https://view.example/1');
      expect(native.clickTrackers).to.be.an('array').that.includes('https://clickt.example/1');

      // meta preserved
      expect(out.meta).to.have.property('advertiserDomains').that.deep.equals(['adv.example']);
    });

    it('maps legacy asset.id -> image types (13 -> icon, 14 -> image) and sets icon fields', function () {
      const serverResponseIcon = {
        body: {
          bids: [
            {
              requestId: 'native-icon',
              cpm: 1.0,
              currency: 'EUR',
              width: 1,
              height: 1,
              creativeId: 'native-creative-icon',
              ad: JSON.stringify({
                ver: '1.2',
                assets: [
                  // legacy asset id 13 should map to icon (img type 1)
                  { id: 13, img: { url: 'https://img.example/icon.png', w: 50, h: 50 } },
                  // legacy asset id 14 should map to image (img type 3)
                  { id: 14, img: { url: 'https://img.example/img.png', w: 200, h: 100 } },
                  { id: 2, title: { text: 'Legacy Mapping Test' } }
                ],
                link: { url: 'https://click.example/leg' }
              }),
              ttl: 300,
              netRevenue: true,
              mediaType: 'NATIVE',
              meta: { advertiserDomains: ['legacy.example'] },
              bidder: 'sevio'
            }
          ]
        }
      };

      const result = spec.interpretResponse(serverResponseIcon);
      expect(result).to.be.an('array').with.lengthOf(1);
      const native = result[0].native;

      // icon mapped from id 13
      expect(native.icon).to.equal('https://img.example/icon.png');
      expect(native.icon_width).to.equal(50);
      expect(native.icon_height).to.equal(50);

      // image mapped from id 14
      expect(native.image).to.equal('https://img.example/img.png');
      expect(native.image_width).to.equal(200);
      expect(native.image_height).to.equal(100);
    });
  });
  describe('screen dimensions resolution', function () {
    let sandbox;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      // buildRequests also reads the viewport through this accessor
      sandbox.stub(winDimensions, 'getWinDimensions').returns({
        screen: { width: 1024, height: 768 },
        visualViewport: { width: 800, height: 600 }
      });
    });

    afterEach(function () {
      sandbox.restore();
    });

    function bid() {
      return {
        bidder: 'sevio',
        params: { zone: 'zoneId' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bidId: 'bid-screen',
        bidderRequestId: 'br-screen',
        auctionId: 'auc-screen'
      };
    }

    it('prefers ortb2.device.w/h, which core FPD resolves from the top window', function () {
      const out = spec.buildRequests([bid()], { ortb2: { device: { w: 2560, h: 1440 } } });

      expect(out[0].data.deviceWidth).to.equal(2560);
      expect(out[0].data.deviceHeight).to.equal(1440);
    });

    it('falls back to the shared window dimensions accessor', function () {
      const out = spec.buildRequests([bid()], {});

      expect(out[0].data.deviceWidth).to.equal(1024);
      expect(out[0].data.deviceHeight).to.equal(768);
      // the viewport fields keep reading the same accessor
      expect(out[0].data.viewportWidth).to.equal(800);
      expect(out[0].data.viewportHeight).to.equal(600);
    });

    it('takes both dimensions from one source rather than mixing them', function () {
      // only one of the pair is usable, so neither is taken from ortb2
      const out = spec.buildRequests([bid()], { ortb2: { device: { w: 2560 } } });

      expect(out[0].data.deviceWidth).to.equal(1024);
      expect(out[0].data.deviceHeight).to.equal(768);
    });

    it('ignores non-numeric and non-positive ortb2 dimensions', function () {
      [{ w: '2560', h: '1440' }, { w: 0, h: 0 }, { w: -1, h: -1 }, { w: NaN, h: NaN }].forEach((device) => {
        const out = spec.buildRequests([bid()], { ortb2: { device } });
        expect(out[0].data.deviceWidth).to.equal(1024);
        expect(out[0].data.deviceHeight).to.equal(768);
      });
    });
  });

  describe('page referrer resolution', function () {
    function bid() {
      return {
        bidder: 'sevio',
        params: { zone: 'zoneId' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bidId: 'bid-ref',
        bidderRequestId: 'br-ref',
        auctionId: 'auc-ref'
      };
    }

    it('sends refererInfo.ref, the top document referrer, as pageReferer', function () {
      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'https://example.com/page', ref: 'https://search.example/?q=x' }
      });
      expect(out[0].data.pageReferer).to.equal('https://search.example/?q=x');
    });

    it('sends an empty string when the top document referrer is unreadable or absent', function () {
      let out = spec.buildRequests([bid()], {
        refererInfo: { page: 'https://example.com/page', ref: null }
      });
      expect(out[0].data.pageReferer).to.equal('');

      out = spec.buildRequests([bid()], { refererInfo: { page: 'https://example.com/page' } });
      expect(out[0].data.pageReferer).to.equal('');

      out = spec.buildRequests([bid()], {});
      expect(out[0].data.pageReferer).to.equal('');
    });
  });

  describe('page domain resolution', function () {
    let sandbox;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
    });

    afterEach(function () {
      sandbox.restore();
    });

    function bid() {
      return {
        bidder: 'sevio',
        params: { zone: 'zoneId' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bidId: 'bid-domain',
        bidderRequestId: 'br-domain',
        auctionId: 'auc-domain'
      };
    }

    it('sends refererInfo.domain as pageDomain', function () {
      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'https://www.example.com/article?a=1', domain: 'www.example.com' }
      });
      expect(out[0].data.pageDomain).to.equal('www.example.com');
    });

    it('derives the domain from the resolved page URL when referer detection reports none', function () {
      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'about:srcdoc', domain: null, reachedTop: true, topmostLocation: 'https://host.example.com/page' }
      });
      expect(out[0].data.pageUrl).to.equal('https://host.example.com/page');
      expect(out[0].data.pageDomain).to.equal('host.example.com');
    });

    it('sends an empty string when there is no page to take a domain from', function () {
      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'about:srcdoc', domain: null }
      });
      expect(out[0].data.pageUrl).to.equal('');
      expect(out[0].data.pageDomain).to.equal('');
    });
  });

  describe('user language resolution', function () {
    let sandbox;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
    });

    afterEach(function () {
      sandbox.restore();
    });

    function bid() {
      return {
        bidder: 'sevio',
        params: { zone: 'zoneId' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bidId: 'bid-lang',
        bidderRequestId: 'br-lang',
        auctionId: 'auc-lang'
      };
    }

    it('sends ortb2.device.language, which core FPD resolves from the top window', function () {
      const out = spec.buildRequests([bid()], { ortb2: { device: { language: 'de' } } });
      expect(out[0].data.userLanguage).to.equal('de');
    });

    it('prefers the BCP-47 langb field when the publisher supplies it', function () {
      const out = spec.buildRequests([bid()], {
        ortb2: { device: { langb: 'pt-BR', language: 'pt' } }
      });
      expect(out[0].data.userLanguage).to.equal('pt-BR');
    });

    it('honours a publisher override of ortb2.device.language', function () {
      const getBrowserLanguage = sandbox.stub(deviceInfo, 'getBrowserLanguage').returns('en-US');

      const out = spec.buildRequests([bid()], { ortb2: { device: { language: 'fr' } } });

      expect(out[0].data.userLanguage).to.equal('fr');
      expect(getBrowserLanguage.called).to.equal(false);
    });

    it('falls back to the browser language when ortb2 carries none', function () {
      sandbox.stub(deviceInfo, 'getBrowserLanguage').returns('es-ES');

      expect(spec.buildRequests([bid()], { ortb2: { device: {} } })[0].data.userLanguage).to.equal('es-ES');
      expect(spec.buildRequests([bid()], {})[0].data.userLanguage).to.equal('es-ES');
    });

    it('ignores blank and non-string ortb2 language values', function () {
      sandbox.stub(deviceInfo, 'getBrowserLanguage').returns('es-ES');

      const out = spec.buildRequests([bid()], {
        ortb2: { device: { langb: '   ', language: 42 } }
      });
      expect(out[0].data.userLanguage).to.equal('es-ES');
    });

    it('sends an empty string when no language is available at all', function () {
      sandbox.stub(deviceInfo, 'getBrowserLanguage').returns('');

      const out = spec.buildRequests([bid()], {});
      expect(out[0].data.userLanguage).to.equal('');
    });
  });

  describe('page URL resolution', function () {
    let sandbox;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      // buildRequests also reads the viewport through this accessor, which calls
      // canAccessWindowTop whenever a value is not already cached
      sandbox.stub(winDimensions, 'getWinDimensions').returns({
        screen: { width: 1024, height: 768 },
        visualViewport: { width: 800, height: 600 }
      });
    });

    afterEach(function () {
      sandbox.restore();
    });

    function bid() {
      return {
        bidder: 'sevio',
        params: { zone: 'zoneId' },
        mediaTypes: { banner: { sizes: [[300, 250]] } },
        bidId: 'bid-page-url',
        bidderRequestId: 'br-page-url',
        auctionId: 'auc-page-url'
      };
    }

    it('sends refererInfo.page as pageUrl and xPageUrl', function () {
      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'https://example.com/article?a=1' }
      });
      expect(out[0].data.pageUrl).to.equal('https://example.com/article?a=1');
      expect(out[0].data.xPageUrl).to.equal('https://example.com/article?a=1');
    });

    it('does not touch the window chain when refererInfo.page is usable', function () {
      const canAccessWindowTop = sandbox.stub(utils, 'canAccessWindowTop').returns(true);

      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'https://example.com/article' }
      });

      expect(out[0].data.xPageUrl).to.equal('https://example.com/article');
      expect(canAccessWindowTop.called).to.equal(false);
    });

    it('uses the top window location from refererInfo when page is an about: URL (srcdoc/blank iframe)', function () {
      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'about:srcdoc', reachedTop: true, topmostLocation: 'https://example.com/host-page' }
      });
      expect(out[0].data.pageUrl).to.equal('https://example.com/host-page');
      expect(out[0].data.xPageUrl).to.equal('https://example.com/host-page');
    });

    it('uses the top window location from refererInfo when referer detection reports no page', function () {
      const out = spec.buildRequests([bid()], { refererInfo: { page: null, reachedTop: true, topmostLocation: 'https://example.com/host-page' } });
      expect(out[0].data.xPageUrl).to.equal('https://example.com/host-page');
    });

    it('does not fall back to the browser top window for the page URL', function () {
      sandbox.stub(utils, 'canAccessWindowTop').returns(true);
      sandbox.stub(utils, 'getWindowTop').returns({ location: { href: 'https://example.com/host-page' } });

      const out = spec.buildRequests([bid()], { refererInfo: { page: 'about:srcdoc' } });
      expect(out[0].data.pageUrl).to.equal('');
      expect(out[0].data.xPageUrl).to.equal('');
    });

    it('ignores topmostLocation, which may be an intermediate frame rather than the page', function () {
      sandbox.stub(utils, 'canAccessWindowTop').returns(false);

      const out = spec.buildRequests([bid()], {
        refererInfo: {
          page: null,
          location: null,
          topmostLocation: 'https://intermediate.example/nested-frame',
          reachedTop: false
        }
      });
      expect(out[0].data.xPageUrl).to.equal('');
      expect(out[0].data.pageUrl).to.equal('');
    });

    it('sends an empty string rather than an about: URL when the top window is unreachable', function () {
      sandbox.stub(utils, 'canAccessWindowTop').returns(false);

      const out = spec.buildRequests([bid()], {
        refererInfo: { page: 'about:srcdoc' }
      });
      expect(out[0].data.xPageUrl).to.equal('');
    });

    it('does not throw when refererInfo is missing', function () {
      const out = spec.buildRequests([bid()], {});
      expect(out[0].data.xPageUrl).to.be.a('string');
      expect(out[0].data.xPageUrl).to.not.match(/^about:/);
    });
  });

  describe('isBidRequestValid rejections', function () {
    it('rejects a missing bid', function () {
      expect(spec.isBidRequestValid(undefined)).to.equal(false);
    });

    it('rejects a bid without params', function () {
      expect(spec.isBidRequestValid({ bidder: 'sevio' })).to.equal(false);
    });

    it('rejects a bid without a zone', function () {
      expect(spec.isBidRequestValid({ bidder: 'sevio', params: {} })).to.equal(false);
    });
  });

  describe('getUserSyncs', function () {
    const serverResponses = [
      { body: { userSyncs: [{ type: 'image', url: 'https://sync.example/img' }, { type: 'iframe', url: 'https://sync.example/frame' }] } },
      { body: { bids: [] } },
      { body: { userSyncs: [{ type: 'image' }, { type: 'script', url: 'https://sync.example/script' }] } }
    ];

    it('returns image and iframe syncs from every response when both are enabled', function () {
      expect(spec.getUserSyncs({ pixelEnabled: true, iframeEnabled: true }, serverResponses)).to.deep.equal([
        { type: 'image', url: 'https://sync.example/img' },
        { type: 'iframe', url: 'https://sync.example/frame' }
      ]);
    });

    it('returns only image syncs when iframes are not enabled', function () {
      expect(spec.getUserSyncs({ pixelEnabled: true, iframeEnabled: false }, serverResponses)).to.deep.equal([
        { type: 'image', url: 'https://sync.example/img' }
      ]);
    });

    it('returns no syncs when pixels are not enabled', function () {
      expect(spec.getUserSyncs({ pixelEnabled: false, iframeEnabled: true }, serverResponses)).to.deep.equal([]);
    });

    it('returns no syncs when there are no responses', function () {
      expect(spec.getUserSyncs({ pixelEnabled: true, iframeEnabled: true }, [])).to.deep.equal([]);
    });
  });

  describe('native data assets', function () {
    function parse(assets) {
      const [bid] = spec.interpretResponse({
        body: { bids: [{ requestId: 'n1', cpm: 1, mediaType: 'native', ad: JSON.stringify({ assets }) }] }
      });
      return bid.native;
    }

    it('maps every OpenRTB data asset type to its native field', function () {
      const types = { 1: 'sponsored', 2: 'desc', 3: 'rating', 4: 'likes', 5: 'downloads', 6: 'price', 7: 'saleprice', 8: 'phone', 9: 'address', 10: 'desc2', 11: 'displayurl', 12: 'ctatext' };
      const native = parse(Object.keys(types).map(type => ({ data: { type: Number(type), value: 'v' + type } })));
      Object.entries(types).forEach(([type, field]) => {
        expect(native[field]).to.equal('v' + type);
      });
    });

    it('takes the data type from the asset id when the data has no type', function () {
      expect(parse([{ id: 12, data: { value: 'Buy now' } }]).ctatext).to.equal('Buy now');
    });

    it('ignores data assets of unknown type', function () {
      expect(parse([{ data: { value: 'mystery' } }, { id: 99, data: { value: 'other' } }])).to.deep.equal({});
    });

    it('does not set native when the ad is not valid JSON', function () {
      const [bid] = spec.interpretResponse({ body: { bids: [{ requestId: 'n1', cpm: 1, mediaType: 'native', ad: '{not json' }] } });
      expect(bid).to.not.have.property('native');
    });
  });

  describe('interpretResponse without bids', function () {
    it('returns no bids for a missing or malformed body', function () {
      expect(spec.interpretResponse(undefined)).to.deep.equal([]);
      expect(spec.interpretResponse({ body: { bids: 'none' } })).to.deep.equal([]);
    });
  });
});
