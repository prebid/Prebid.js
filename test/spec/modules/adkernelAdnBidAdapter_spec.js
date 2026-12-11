import { expect } from 'chai';
import { spec } from 'modules/adkernelAdnBidAdapter';
import { BANNER, NATIVE, VIDEO } from 'src/mediaTypes';

describe('AdkernelAdn adapter', function () {
  const bid1 = {
    bidder: 'adkernelAdn',
    transactionId: 'transaction-1',
    bidderRequestId: 'request-1',
    auctionId: 'auction-1',
    bidId: 'banner-bid',
    params: { pubId: 1, host: 'tag.adkernel.com' },
    mediaTypes: { banner: { sizes: [[300, 250], [300, 200]] } },
    adUnitCode: 'banner-ad-unit'
  };
  const videoBid = {
    bidder: 'adkernelAdn',
    transactionId: 'transaction-1',
    bidderRequestId: 'request-1',
    auctionId: 'auction-1',
    bidId: 'video-bid',
    params: { pubId: 7 },
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [640, 360],
        mimes: ['video/mp4'],
        api: [2],
        protocols: [2, 3]
      }
    },
    adUnitCode: 'video-ad-unit'
  };
  const nativeBid = {
    bidder: 'adkernelAdn',
    transactionId: 'transaction-1',
    bidderRequestId: 'request-1',
    auctionId: 'auction-1',
    bidId: 'native-bid',
    params: { pubId: 7 },
    mediaTypes: { native: { title: { required: true } } },
    nativeOrtbRequest: {
      ver: '1.2',
      assets: [{ id: 1, required: 1, title: { len: 80 } }]
    },
    adUnitCode: 'native-ad-unit'
  };
  const multiformatBid = {
    ...bid1,
    bidId: 'multiformat-bid',
    mediaTypes: {
      banner: { sizes: [[300, 250]] },
      video: { context: 'instream', playerSize: [640, 360], mimes: ['video/mp4'] },
      native: { title: { required: true } }
    },
    nativeOrtbRequest: nativeBid.nativeOrtbRequest
  };

  function makeBidderRequest(bids, augments = {}) {
    return {
      bidderCode: 'adkernelAdn',
      bidderRequestId: 'request-1',
      auctionId: 'auction-1',
      timeout: 3000,
      bids,
      refererInfo: {
        page: 'https://example.com/page',
        topmostLocation: 'https://example.com/page',
        numIframes: 0
      },
      ortb2: {
        site: { domain: 'example.com', page: 'https://example.com/page' },
        source: { tid: 'transaction-1' }
      },
      ...augments
    };
  }

  function buildRequests(bids, augments) {
    return spec.buildRequests(bids, makeBidderRequest(bids, augments));
  }

  describe('input parameters validation', () => {
    it('requires an integer publisher ID and a supported media type', () => {
      expect(spec.isBidRequestValid({ bidder: 'adkernelAdn' })).to.equal(false);
      [{}, { pubId: '1' }, { pubId: 1.5 }, { pubId: null }].forEach(params => {
        expect(spec.isBidRequestValid({ params, mediaTypes: bid1.mediaTypes })).to.equal(false);
      });
      expect(spec.isBidRequestValid({ params: { pubId: 1 }, mediaTypes: { audio: {} } })).to.equal(false);
      expect(spec.isBidRequestValid(bid1)).to.equal(true);
      expect(spec.isBidRequestValid(nativeBid)).to.equal(true);
    });

    it('uses pubId with the default host', () => {
      const publisherBid = { ...bid1, params: { pubId: 42 } };
      const [request] = buildRequests([publisherBid]);

      expect(spec.isBidRequestValid(publisherBid)).to.equal(true);
      expect(request.url).to.equal('https://tag.adkernel.com/pb?account=42');
      expect(request.data.imp).to.have.length(1);
    });
  });

  describe('OpenRTB request building', () => {
    it('uses the /pb endpoint and standard OpenRTB banner fields', () => {
      const request = buildRequests([bid1])[0];

      expect(request.method).to.equal('POST');
      expect(request.url).to.equal('https://tag.adkernel.com/pb?account=1');
      expect(request.data).to.include({ test: 0, tmax: 3000 });
      expect(request.data.site).to.deep.include({ domain: 'example.com', page: 'https://example.com/page' });
      expect(request.data.source).to.include({ tid: 'transaction-1' });
      expect(request.data.imp).to.have.length(1);
      expect(request.data.imp[0]).to.include({ id: 'banner-bid-banner', tagid: 'banner-ad-unit', secure: 1 });
      expect(request.data.imp[0].banner.format).to.deep.equal([{ w: 300, h: 250 }, { w: 300, h: 200 }]);
    });

    it('passes standard OpenRTB privacy and GPP fields through FPD', () => {
      const [request] = buildRequests([bid1], {
        ortb2: {
          regs: { ext: { gdpr: 1, us_privacy: '1YNN' }, gpp: 'DBABMA~CPXxRfA', gpp_sid: [7, 8] },
          user: { ext: { consent: 'consent-string' } }
        }
      });

      expect(request.data.regs).to.deep.include({ gpp: 'DBABMA~CPXxRfA', gpp_sid: [7, 8] });
      expect(request.data.regs.ext).to.deep.include({ gdpr: 1, us_privacy: '1YNN' });
      expect(request.data.user.ext).to.include({ consent: 'consent-string' });
    });

    if (FEATURES.NATIVE) {
      it('creates native OpenRTB impressions', () => {
        const [request] = buildRequests([nativeBid]);
        const imp = request.data.imp[0];

        expect(imp).to.include({ id: 'native-bid-native', tagid: 'native-ad-unit' });
        expect(imp).to.not.have.any.keys('banner', 'video');
        expect(JSON.parse(imp.native.request)).to.deep.equal(nativeBid.nativeOrtbRequest);
        expect(imp.native.ver).to.equal('1.2');
      });
    }

    if (FEATURES.NATIVE && FEATURES.VIDEO) {
      it('splits multiformat bids into separate impressions in one request', () => {
        const original = structuredClone(multiformatBid);
        const requests = buildRequests([multiformatBid, bid1]);

        expect(requests).to.have.length(1);
        const imps = requests[0].data.imp;
        expect(imps.map(imp => imp.id)).to.deep.equal([
          'multiformat-bid-banner', 'multiformat-bid-video', 'multiformat-bid-native', 'banner-bid-banner'
        ]);
        [BANNER, VIDEO, NATIVE].forEach((mediaType, index) => {
          expect(imps[index]).to.have.all.keys('id', 'tagid', 'secure', mediaType);
          expect(imps[index].tagid).to.equal(multiformatBid.adUnitCode);
        });
        expect(imps[0].banner.format).to.deep.equal([{ w: 300, h: 250 }]);
        expect(imps[1].video).to.include({ w: 640, h: 360 });
        expect(imps[1].video.mimes).to.deep.equal(['video/mp4']);
        expect(JSON.parse(imps[2].native.request)).to.deep.equal(nativeBid.nativeOrtbRequest);
        expect(multiformatBid).to.deep.equal(original);
      });
    }

    it('keeps only the selected format while preserving impression FPD', () => {
      const bid = {
        ...multiformatBid,
        ortb2Imp: {
          banner: { pos: 1 },
          video: { pos: 2 },
          native: { ver: '1.2' },
          audio: { mimes: ['audio/mp4'] },
          ext: { gpid: 'test-slot' },
          bidfloor: 1.25
        }
      };
      const original = structuredClone(bid);
      const [request] = buildRequests([bid]);

      [BANNER, VIDEO, NATIVE].forEach((mediaType, index) => {
        const imp = request.data.imp[index];
        expect(imp).to.have.all.keys('id', 'tagid', 'secure', mediaType, 'ext', 'bidfloor');
        expect(imp.ext.gpid).to.equal('test-slot');
        expect(imp.bidfloor).to.equal(1.25);
      });
      expect(request.data.imp[0].banner.pos).to.equal(1);
      expect(request.data.imp[1].video.pos).to.equal(2);
      expect(bid).to.deep.equal(original);
    });

    it('groups requests by host and publisher', () => {
      const requests = buildRequests([bid1, videoBid]);

      expect(requests).to.have.length(2);
      expect(requests[0].url).to.equal('https://tag.adkernel.com/pb?account=1');
      expect(requests[1].url).to.equal('https://tag.adkernel.com/pb?account=7');
    });

    it('separates requests for the same publisher by host', () => {
      const otherHostBid = { ...bid1, bidId: 'other-host-bid', params: { pubId: 1, host: 'dsp.adkernel.com' } };
      const requests = buildRequests([bid1, otherHostBid]);

      expect(requests).to.have.length(2);
      expect(requests[0].url).to.equal('https://tag.adkernel.com/pb?account=1');
      expect(requests[1].url).to.equal('https://dsp.adkernel.com/pb?account=1');
      expect(requests[0].data.imp[0].id).to.equal('banner-bid-banner');
      expect(requests[1].data.imp[0].id).to.equal('other-host-bid-banner');
    });
  });

  describe('OpenRTB response processing', () => {
    function responseFor(request, bid) {
      return spec.interpretResponse({ body: { cur: 'USD', seatbid: [{ bid: [bid] }] } }, request);
    }

    it('converts a banner response using mtype', () => {
      const [request] = buildRequests([bid1]);
      const [bid] = responseFor(request, {
        id: 'banner-creative',
        impid: request.data.imp[0].id,
        mtype: 1,
        price: 1.5,
        crid: 'creative-1',
        w: 300,
        h: 250,
        adm: '<div>banner</div>',
        adomain: ['advertiser.example'],
        cat: ['IAB1', 'IAB1-1'],
        ext: { advertiser_id: 42, advertiser_name: 'Advertiser', agency_name: 'Agency' }
      });

      expect(bid).to.include({ requestId: 'banner-bid', mediaType: BANNER, cpm: 1.5, creativeId: 'creative-1', width: 300, height: 250 });
      expect(bid.ad).to.equal('<div>banner</div>');
      expect(bid.meta).to.include({ advertiserId: 42, advertiserName: 'Advertiser', agencyName: 'Agency', primaryCatId: 'IAB1' });
      expect(bid.meta.advertiserDomains).to.deep.equal(['advertiser.example']);
      expect(bid.meta.secondaryCatIds).to.deep.equal(['IAB1-1']);
    });

    if (FEATURES.VIDEO) {
      it('converts a video response using mtype', () => {
        const [request] = buildRequests([videoBid]);
        const [bid] = responseFor(request, {
          id: 'video-creative', impid: request.data.imp[0].id, mtype: 2, price: 2, crid: 'creative-2', adm: '<VAST version="3.0" />'
        });

        expect(bid).to.include({ requestId: 'video-bid', mediaType: VIDEO, cpm: 2, playerWidth: 640, playerHeight: 360 });
        expect(bid.vastXml).to.equal('<VAST version="3.0" />');
      });
    }

    if (FEATURES.NATIVE) {
      it('unwraps a serialized native response using mtype without modifying the server bid', () => {
        const [request] = buildRequests([nativeBid]);
        const nativeResponse = {
          ver: '1.2',
          assets: [
            { id: 1, title: { text: 'Native title \u2764\uFE0F' } },
            { id: 2, img: { url: 'https://advertiser.example/image.jpg', w: 300, h: 250 } },
            { id: 3, data: { value: 'Advertiser' } }
          ],
          link: { url: 'https://advertiser.example/click' },
          imptrackers: ['https://advertiser.example/impression']
        };
        const serverBid = {
          id: 'native-creative',
          impid: request.data.imp[0].id,
          mtype: 4,
          price: 3,
          crid: 'creative-3',
          adm: JSON.stringify({ native: nativeResponse }),
          adomain: ['advertiser.example'],
          ext: { advertiser_id: 42, agency_name: 'Agency' }
        };
        const original = structuredClone(serverBid);

        const [bid] = responseFor(request, serverBid);

        expect(bid).to.include({ requestId: 'native-bid', mediaType: NATIVE, cpm: 3 });
        expect(bid.native.ortb).to.deep.equal(nativeResponse);
        expect(bid.meta).to.include({ advertiserId: 42, agencyName: 'Agency' });
        expect(bid.meta.advertiserDomains).to.deep.equal(['advertiser.example']);
        expect(serverBid).to.deep.equal(original);
      });

      it('skips invalid native responses while preserving other bids', () => {
        const [request] = buildRequests([multiformatBid]);
        const invalidNativeBids = [
          '{invalid JSON',
          JSON.stringify({ native: { link: { url: 'https://advertiser.example/click' } } })
        ].map(adm => ({ impid: 'multiformat-bid-native', mtype: 4, price: 3, crid: 'native', adm }));

        const bids = spec.interpretResponse({
          body: {
            cur: 'USD',
            seatbid: [{
              bid: [
                ...invalidNativeBids,
                { impid: 'multiformat-bid-banner', mtype: 1, price: 1, crid: 'banner', adm: '<div>banner</div>', w: 300, h: 250 }
              ]
            }]
          }
        }, request);

        expect(bids).to.have.length(1);
        expect(bids[0]).to.include({ requestId: 'multiformat-bid', mediaType: BANNER, cpm: 1, ad: '<div>banner</div>' });
      });
    }

    it('maps split impressions back to the original bids without requiring mtype', () => {
      const [request] = buildRequests([multiformatBid, bid1]);
      const nativeResponse = { ver: '1.2', assets: [{ id: 1, title: { text: 'Native title' } }] };
      const bids = spec.interpretResponse({
        body: {
          cur: 'USD',
          seatbid: [{
            bid: [
              { impid: 'multiformat-bid-native', price: 3, crid: 'native', adm: JSON.stringify(nativeResponse) },
              { impid: 'banner-bid-banner', price: 4, crid: 'other-banner', adm: '<div>other</div>', w: 300, h: 250 },
              { impid: 'multiformat-bid-video', price: 2, crid: 'video', adm: '<VAST version="3.0" />' },
              { impid: 'multiformat-bid-banner', price: 1, crid: 'banner', adm: '<div>banner</div>', w: 300, h: 250 }
            ]
          }]
        }
      }, request);

      expect(bids).to.have.length(4);
      expect(bids[0]).to.include({ requestId: 'multiformat-bid', mediaType: NATIVE, cpm: 3 });
      if (FEATURES.NATIVE) {
        expect(bids[0].native.ortb).to.deep.equal(nativeResponse);
      }
      expect(bids[1]).to.include({ requestId: 'banner-bid', mediaType: BANNER, cpm: 4, ad: '<div>other</div>' });
      expect(bids[2]).to.include({ requestId: 'multiformat-bid', mediaType: VIDEO, cpm: 2 });
      if (FEATURES.VIDEO) {
        expect(bids[2].vastXml).to.equal('<VAST version="3.0" />');
      }
      expect(bids[3]).to.include({ requestId: 'multiformat-bid', mediaType: BANNER, cpm: 1, ad: '<div>banner</div>' });
    });

    it('returns no bids for an empty response', () => {
      const [request] = buildRequests([bid1]);
      expect(spec.interpretResponse({ body: null }, request)).to.deep.equal([]);
    });

    it('reads user syncs from the OpenRTB response extension', () => {
      const response = {
        body: {
          ext: {
            sync: {
              image: ['https://dsp.adkernel.com/image-sync'],
              iframe: ['https://dsp.adkernel.com/iframe-sync']
            }
          }
        }
      };

      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: true }, [response])).to.deep.equal([
        { type: 'image', url: 'https://dsp.adkernel.com/image-sync' },
        { type: 'iframe', url: 'https://dsp.adkernel.com/iframe-sync' }
      ]);
      expect(spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: false }, [response])).to.deep.equal([
        { type: 'iframe', url: 'https://dsp.adkernel.com/iframe-sync' }
      ]);

      expect(spec.getUserSyncs({ iframeEnabled: false, pixelEnabled: true }, [response])).to.deep.equal([
        { type: 'image', url: 'https://dsp.adkernel.com/image-sync' }
      ]);
    });
  });
});
