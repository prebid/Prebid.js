import adxpremiumAnalyticsAdapter, { testSend } from 'modules/adxpremiumAnalyticsAdapter.js';

import { expect } from 'chai';
import adapterManager from 'src/adapterManager.js';
import { server } from 'test/mocks/xhr.js';
import { EVENTS } from 'src/constants.js';
import { config } from 'src/config.js';
import * as refererDetection from 'src/refererDetection.js';

const events = require('src/events');

describe('AdxPremium analytics adapter', function () {
  beforeEach(function () {
    sinon.stub(events, 'getEvents').returns([]);
  });

  afterEach(function () {
    events.getEvents.restore();
  });

  describe('track', function () {
    const initOptions = {
      pubId: 123,
      sid: 's2'
    };

    const auctionInit = {
      'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
      'timestamp': 1589707613899,
      'auctionStatus': 'inProgress',
      'adUnits': [
        {
          'code': 'div-gpt-ad-1533155193780-2',
          'mediaTypes': {
            'banner': {
              'sizes': [
                [
                  300,
                  250
                ]
              ]
            }
          },
          'bids': [
            {
              'bidder': 'luponmedia',
              'params': {
                'siteId': 303522,
                'keyId': '4o2c4'
              },
              'crumbs': {
                'pubcid': 'aebbdfa9-3e0f-49b6-ad87-437aaa88db2d'
              }
            }
          ],
          'sizes': [
            [
              300,
              250
            ]
          ],
          'transactionId': 'f68c54c2-0814-4ae5-95f5-09f6dd9dc1ef'
        }
      ],
      'adUnitCodes': [
        'div-gpt-ad-1533155193780-2'
      ],
      'labels': [
        'BA'
      ],
      'bidderRequests': [
        {
          'bidderCode': 'luponmedia',
          'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
          'bidderRequestId': '18c49b05a23645',
          'bids': [
            {
              'bidder': 'luponmedia',
              'params': {
                'siteId': 303522,
                'keyId': '4o2c4'
              },
              'crumbs': {
                'pubcid': 'aebbdfa9-3e0f-49b6-ad87-437aaa88db2d'
              },
              'mediaTypes': {
                'banner': {
                  'sizes': [
                    [
                      300,
                      250
                    ]
                  ]
                }
              },
              'adUnitCode': 'div-gpt-ad-1533155193780-2',
              'transactionId': 'f68c54c2-0814-4ae5-95f5-09f6dd9dc1ef',
              'sizes': [
                [
                  300,
                  250
                ]
              ],
              'bidId': '284f8e1469246a',
              'bidderRequestId': '18c49b05a23645',
              'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
              'src': 'client',
              'bidRequestsCount': 1,
              'bidderRequestsCount': 1,
              'bidderWinsCount': 0,
              'schain': {
                'ver': '1.0',
                'complete': 1,
                'nodes': [
                  {
                    'asi': 'novi.ba',
                    'sid': '199424',
                    'hp': 1
                  }
                ]
              }
            }
          ],
          'auctionStart': 1589707613899,
          'timeout': 2000,
          'refererInfo': {
            'page': 'https://test.com/article/176067',
            'reachedTop': true,
            'numIframes': 0,
            'stack': [
              'https://test.com/article/176067'
            ]
          },
          'gdprConsent': {}
        }
      ],
      'noBids': [],
      'bidsReceived': [],
      'winningBids': [],
      'timeout': 2000,
      'config': {
        'pubId': 4444,
        'sid': 's2'
      }
    };

    // requests & responses
    const bidRequest = {
      'bidderCode': 'luponmedia',
      'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
      'bidderRequestId': '18c49b05a23645',
      'bids': [
        {
          'bidder': 'luponmedia',
          'params': {
            'siteId': 303522,
            'keyId': '4o2c4'
          },
          'crumbs': {
            'pubcid': 'aebbdfa9-3e0f-49b6-ad87-437aaa88db2d'
          },
          'mediaTypes': {
            'banner': {
              'sizes': [
                [
                  300,
                  250
                ]
              ]
            }
          },
          'adUnitCode': 'div-gpt-ad-1533155193780-2',
          'transactionId': 'f68c54c2-0814-4ae5-95f5-09f6dd9dc1ef',
          'sizes': [
            [
              300,
              250
            ]
          ],
          'bidId': '284f8e1469246a',
          'bidderRequestId': '18c49b05a23645',
          'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
          'src': 'client',
          'bidRequestsCount': 1,
          'bidderRequestsCount': 1,
          'bidderWinsCount': 0,
        },
        {
          'bidder': 'luponmedia',
          'params': {
            'siteId': 303522,
            'keyId': '4o2c5'
          },
          'crumbs': {
            'pubcid': 'aebbdfa9-3e0f-49b6-ad87-437aaa88db2d'
          },
          'mediaTypes': {
            'banner': {
              'sizes': [
                [
                  300,
                  250
                ]
              ]
            }
          },
          'adUnitCode': 'div-gpt-ad-1533155193780-3',
          'transactionId': 'f68c54c2-0814-4ae5-95f5-09f6dd9dc1ef',
          'sizes': [
            [
              300,
              250
            ]
          ],
          'bidId': '284f8e1469246b',
          'bidderRequestId': '18c49b05a23645',
          'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
          'src': 'client',
          'bidRequestsCount': 1,
          'bidderRequestsCount': 1,
          'bidderWinsCount': 0,
        }
      ],
      'auctionStart': 1589707613899,
      'timeout': 2000,
      'refererInfo': {
        'page': 'https://test.com/article/176067',
        'reachedTop': true,
        'numIframes': 0,
        'stack': [
          'https://test.com/article/176067'
        ]
      },
      'start': 1589707613908
    };

    const bidResponse = {
      'bidderCode': 'luponmedia',
      'width': 300,
      'height': 250,
      'adId': '3b40e0da8968f5',
      'requestId': '284f8e1469246a',
      'mediaType': 'banner',
      'source': 'client',
      'cpm': 0.43,
      'creativeId': '443801010',
      'currency': 'USD',
      'netRevenue': false,
      'ttl': 300,
      'referrer': '',
      'ad': "<a href='https://novi.ba' target='_blank' style='position:absolute; width:300px; height:250px; z-index:5;'> </a><iframe src='https://lupon.media/vijestiba/300x250new/index.html' height='250' width='300' scrolling='no' frameborder='0'></iframe>",
      'originalCpm': '0.43',
      'originalCurrency': 'USD',
      'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
      'responseTimestamp': 1589707615188,
      'requestTimestamp': 1589707613908,
      'bidder': 'luponmedia',
      'adUnitCode': 'div-gpt-ad-1533155193780-2',
      'timeToRespond': 1280,
      'pbLg': '0.00',
      'pbMg': '0.40',
      'pbHg': '0.43',
      'pbAg': '0.40',
      'pbDg': '0.43',
      'pbCg': '0.43',
      'size': '300x250',
      'adserverTargeting': {
        'hb_bidder': 'luponmedia',
        'hb_adid': '3b40e0da8968f5',
        'hb_pb': '0.43',
        'hb_size': '300x250',
        'hb_source': 'client',
        'hb_format': 'banner'
      }
    };

    // Expected payloads depend on the browser under test (desktop Safari versus real iOS Safari).
    const userAgent = navigator.userAgent;
    const tablet = /ipad|android 3\.0|xoom|sch-i800|playbook|tablet|kindle/i.test(userAgent);
    const mobile = /iphone|ipod|android|blackberry|opera|mini|windows\sce|palm|smartphone|iemobile/i.test(userAgent);
    const expectedDeviceType = tablet ? 'tablet' : mobile ? 'mobile' : 'desktop';

    // what we expect after general auction

    let expectedAfterBidData = JSON.parse(atob('eyJwdWJsaXNoZXJfaWQiOjEyMywiYXVjdGlvbl9pZCI6ImM0ZjBjY2UwLTI2NGMtNDgzYS1iMmY0LThhYzIyNDhhODk2YiIsInJlZmVyZXIiOiJodHRwczovL3Rlc3QuY29tL2FydGljbGUvMTc2MDY3Iiwic2NyZWVuX3Jlc29sdXRpb24iOiIxNDQweDkwMCIsImRldmljZV90eXBlIjoiZGVza3RvcCIsImdlbyI6bnVsbCwiZXZlbnRzIjpbeyJ0eXBlIjoiVElNRU9VVCIsImJpZGRlcl9jb2RlIjoibHVwb25tZWRpYSIsImV2ZW50X3RpbWVzdGFtcCI6MTU4OTcwNzYxMzkwOCwiYmlkX2dwdF9jb2RlcyI6eyJkaXYtZ3B0LWFkLTE1MzMxNTUxOTM3ODAtMiI6W1szMDAsMjUwXV0sImRpdi1ncHQtYWQtMTUzMzE1NTE5Mzc4MC0zIjpbWzMwMCwyNTBdXX19XX0='));
    expectedAfterBidData['screen_resolution'] = window.screen.width + 'x' + window.screen.height;
    expectedAfterBidData['device_type'] = expectedDeviceType;
    expectedAfterBidData = btoa(JSON.stringify(expectedAfterBidData));

    const expectedAfterBid = {
      'query': 'mutation {createEvent(input: {event: {eventData: "' + expectedAfterBidData + '"}}) {event {createTime } } }'
    };

    // what we expect after timeout

    let expectedAfterTimeoutData = JSON.parse(atob('eyJwdWJsaXNoZXJfaWQiOjEyMywiYXVjdGlvbl9pZCI6ImM0ZjBjY2UwLTI2NGMtNDgzYS1iMmY0LThhYzIyNDhhODk2YiIsInJlZmVyZXIiOiJodHRwczovL3Rlc3QuY29tL2FydGljbGUvMTc2MDY3Iiwic2NyZWVuX3Jlc29sdXRpb24iOiIxNDQweDkwMCIsImRldmljZV90eXBlIjoiZGVza3RvcCIsImdlbyI6bnVsbCwiZXZlbnRzIjpbeyJ0eXBlIjoiVElNRU9VVCIsImJpZGRlcl9jb2RlIjoibHVwb25tZWRpYSIsImV2ZW50X3RpbWVzdGFtcCI6MTU4OTcwNzYxMzkwOCwiYmlkX2dwdF9jb2RlcyI6eyJkaXYtZ3B0LWFkLTE1MzMxNTUxOTM3ODAtMiI6W1szMDAsMjUwXV0sImRpdi1ncHQtYWQtMTUzMzE1NTE5Mzc4MC0zIjpbWzMwMCwyNTBdXX19XX0='));
    expectedAfterTimeoutData['screen_resolution'] = window.screen.width + 'x' + window.screen.height;
    expectedAfterTimeoutData['device_type'] = expectedDeviceType;
    expectedAfterTimeoutData = btoa(JSON.stringify(expectedAfterTimeoutData));

    const expectedAfterTimeout = {
      'query': 'mutation {createEvent(input: {event: {eventData: "' + expectedAfterTimeoutData + '"}}) {event {createTime } } }'
    };

    // lets simulate that some bidders timeout
    const bidTimeoutArgsV1 = [
      {
        'bidId': '284f8e1469246b',
        'bidder': 'luponmedia',
        'adUnitCode': 'div-gpt-ad-1533155193780-3',
        'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b'
      }
    ];

    // now simulate some WIN and RENDERING
    const wonRequest = {
      'bidderCode': 'luponmedia',
      'width': 300,
      'height': 250,
      'adId': '3b40e0da8968f5',
      'requestId': '284f8e1469246a',
      'mediaType': 'banner',
      'source': 'client',
      'cpm': 0.43,
      'creativeId': '443801010',
      'currency': 'USD',
      'netRevenue': false,
      'ttl': 300,
      'referrer': '',
      'ad': "<a href='https://novi.ba' target='_blank' style='position:absolute; width:300px; height:250px; z-index:5;'> </a><iframe src='https://lupon.media/vijestiba/300x250new/index.html' height='250' width='300' scrolling='no' frameborder='0'></iframe>",
      'originalCpm': '0.43',
      'originalCurrency': 'USD',
      'auctionId': 'c4f0cce0-264c-483a-b2f4-8ac2248a896b',
      'responseTimestamp': 1589707615188,
      'requestTimestamp': 1589707613908,
      'bidder': 'luponmedia',
      'adUnitCode': 'div-gpt-ad-1533155193780-2',
      'timeToRespond': 1280,
      'pbLg': '0.00',
      'pbMg': '0.40',
      'pbHg': '0.43',
      'pbAg': '0.40',
      'pbDg': '0.43',
      'pbCg': '0.43',
      'size': '300x250',
      'adserverTargeting': {
        'hb_bidder': 'luponmedia',
        'hb_adid': '3b40e0da8968f5',
        'hb_pb': '0.43',
        'hb_size': '300x250',
        'hb_source': 'client',
        'hb_format': 'banner'
      },
      'status': 'rendered',
      'params': [
        {
          'siteId': 303522,
          'keyId': '4o2c4'
        }
      ]
    };

    let wonExpectData = JSON.parse(atob('eyJwdWJsaXNoZXJfaWQiOjEyMywiYXVjdGlvbl9pZCI6ImM0ZjBjY2UwLTI2NGMtNDgzYS1iMmY0LThhYzIyNDhhODk2YiIsInJlZmVyZXIiOiJodHRwczovL3Rlc3QuY29tL2FydGljbGUvMTc2MDY3Iiwic2NyZWVuX3Jlc29sdXRpb24iOiIxNDQweDkwMCIsImRldmljZV90eXBlIjoiZGVza3RvcCIsImdlbyI6bnVsbCwiZXZlbnRzIjpbeyJ0eXBlIjoiVElNRU9VVCIsImJpZGRlcl9jb2RlIjoibHVwb25tZWRpYSIsImV2ZW50X3RpbWVzdGFtcCI6MTU4OTcwNzYxMzkwOCwiYmlkX2dwdF9jb2RlcyI6eyJkaXYtZ3B0LWFkLTE1MzMxNTUxOTM3ODAtMiI6W1szMDAsMjUwXV0sImRpdi1ncHQtYWQtMTUzMzE1NTE5Mzc4MC0zIjpbWzMwMCwyNTBdXX19LHsidHlwZSI6IlJFU1BPTlNFIiwiYmlkZGVyX2NvZGUiOiJsdXBvbm1lZGlhIiwiZXZlbnRfdGltZXN0YW1wIjoxNTg5NzA3NjE1MTg4LCJzaXplIjoiMzAweDI1MCIsImdwdF9jb2RlIjoiZGl2LWdwdC1hZC0xNTMzMTU1MTkzNzgwLTIiLCJjdXJyZW5jeSI6IlVTRCIsImNyZWF0aXZlX2lkIjoiNDQzODAxMDEwIiwidGltZV90b19yZXNwb25kIjoxMjgwLCJjcG0iOjAuNDMsImlzX3dpbm5pbmciOmZhbHNlfV19'));
    wonExpectData['screen_resolution'] = window.screen.width + 'x' + window.screen.height;
    wonExpectData['device_type'] = expectedDeviceType;
    wonExpectData = btoa(JSON.stringify(wonExpectData));

    const wonExpect = {
      'query': 'mutation {createEvent(input: {event: {eventData: "' + wonExpectData + '"}}) {event {createTime } } }'
    };

    adapterManager.registerAnalyticsAdapter({
      code: 'adxpremium',
      adapter: adxpremiumAnalyticsAdapter
    });

    beforeEach(function () {
      adapterManager.enableAnalytics({
        provider: 'adxpremium',
        options: initOptions
      });
    });

    afterEach(function () {
      adxpremiumAnalyticsAdapter.disableAnalytics();
    });

    it('builds and sends auction data', function () {
      // Step 1: Send auction init event
      sinon.stub(refererDetection, 'getRefererInfo').returns({ page: 'https://test.com/article/176067' });
      try {
        events.emit(EVENTS.AUCTION_INIT, auctionInit);
      } finally {
        refererDetection.getRefererInfo.restore();
      }

      // Step 2: Send bid requested event
      events.emit(EVENTS.BID_REQUESTED, bidRequest);

      // Step 3: Send bid response event
      events.emit(EVENTS.BID_RESPONSE, bidResponse);

      // Step 4: Send bid time out event
      events.emit(EVENTS.BID_TIMEOUT, bidTimeoutArgsV1);

      // Step 5: Send auction end event
      events.emit(EVENTS.AUCTION_END, {});

      testSend();

      expect(server.requests.length).to.equal(2);

      const realAfterBid = JSON.parse(server.requests[0].requestBody);

      expect(realAfterBid).to.deep.equal(expectedAfterBid);

      // expect after timeout
      expect(realAfterBid).to.deep.equal(expectedAfterTimeout);

      // Step 6: Send auction bid won event
      events.emit(EVENTS.BID_WON, wonRequest);

      expect(server.requests.length).to.equal(3);
      const winEventData = JSON.parse(server.requests[1].requestBody);

      expect(winEventData).to.deep.equal(wonExpect);
    });

    describe('referer', function () {
      function sentReferer() {
        const { query } = JSON.parse(server.requests[0].requestBody);
        return JSON.parse(atob(query.match(/eventData: "([^"]+)"/)[1])).referer;
      }

      beforeEach(function () {
        server.requests.length = 0;
      });

      afterEach(function () {
        config.resetConfig();
      });

      it('sends its own page, not the one from the bidder requests', function () {
        sinon.stub(refererDetection, 'getRefererInfo').returns({ page: 'https://own.example/article?id=1' });
        try {
          events.emit(EVENTS.AUCTION_INIT, auctionInit);
        } finally {
          refererDetection.getRefererInfo.restore();
        }
        events.emit(EVENTS.AUCTION_END, {});
        testSend();
        expect(sentReferer()).to.equal('https://own.example/article');
      });

      it('sends only the home page when page detail is denied', function () {
        config.setConfig({ pageDetail: { reduce: true } });
        events.emit(EVENTS.AUCTION_INIT, auctionInit);
        events.emit(EVENTS.AUCTION_END, {});
        testSend();
        expect(sentReferer()).to.equal(`${new URL(refererDetection.getUnredactedRefererInfo().page).origin}/`);
      });
    });
  });
});
