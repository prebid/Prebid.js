import { expect } from 'chai';
import {
  getHomePage,
  isVideoOnly,
  reduceBidRtd,
  reduceContent,
  reduceOrtb2,
  reduceOrtb2Imp,
  reduceRefererInfo
} from '../../../../src/videoPageUrl.js';

describe('videoPageUrl', () => {
  describe('getHomePage', () => {
    it('returns the origin with a trailing slash', () => {
      expect(getHomePage('https://www.example.com:8080/a/b?c=d#e')).to.equal('https://www.example.com:8080/');
    });

    [null, undefined, 'not a url', 'about:blank'].forEach(url => {
      it(`returns null for ${url}`, () => {
        expect(getHomePage(url)).to.be.null;
      });
    });
  });

  describe('isVideoOnly', () => {
    Object.entries({
      'video only': [{ video: {} }, true],
      'video and banner': [{ video: {}, banner: {} }, false],
      'video and an undefined banner': [{ video: {}, banner: undefined }, true],
      'banner only': [{ banner: {} }, false],
      'no media types': [{}, false],
      'undefined': [undefined, false],
    }).forEach(([t, [mediaTypes, expected]]) => {
      it(`returns ${expected} for ${t}`, () => {
        expect(isVideoOnly(mediaTypes)).to.equal(expected);
      });
    });
  });

  describe('reduceRefererInfo', () => {
    const refererInfo = {
      reachedTop: true,
      isAmp: false,
      numIframes: 2,
      stack: ['https://example.com/story', null, 'https://frame.example/ad'],
      topmostLocation: 'https://example.com/story',
      location: 'https://example.com/story',
      canonicalUrl: 'https://example.com/canonical-story',
      page: 'https://example.com/canonical-story?id=1',
      domain: 'example.com',
      ref: 'https://search.example/?q=story',
      frameLocation: 'https://frame.example/ad?slot=1',
      frameRef: 'https://example.com/story',
      frameBaseUrl: 'https://frame.example/base/',
      topmostFrameRef: 'https://search.example/?q=story',
      topReadable: true,
      ampContextLocation: null,
      frameTitle: 'Frame title',
      topTitle: 'Story title',
      pageUrlReduced: false,
      legacy: {
        reachedTop: true,
        isAmp: false,
        numIframes: 2,
        stack: ['https://example.com/story', null, 'https://frame.example/ad'],
        referer: 'https://example.com/story',
        canonicalUrl: 'https://example.com/canonical-story'
      }
    };

    it('replaces every URL with the home page and removes the referrer', () => {
      const original = JSON.parse(JSON.stringify(refererInfo));
      const home = 'https://example.com/';
      expect(reduceRefererInfo(refererInfo)).to.eql({
        reachedTop: true,
        isAmp: false,
        numIframes: 2,
        stack: [home, null, home],
        topmostLocation: home,
        location: home,
        canonicalUrl: home,
        page: home,
        domain: 'example.com',
        ref: null,
        frameLocation: home,
        frameRef: null,
        frameBaseUrl: home,
        topmostFrameRef: null,
        topReadable: true,
        ampContextLocation: null,
        frameTitle: null,
        topTitle: null,
        pageUrlReduced: true,
        legacy: {
          reachedTop: true,
          isAmp: false,
          numIframes: 2,
          stack: [home, null, home],
          referer: home,
          canonicalUrl: home
        }
      });
      expect(refererInfo).to.eql(original);
    });

    it('keeps unavailable URLs as null', () => {
      const reduced = reduceRefererInfo({ ...refererInfo, location: null, canonicalUrl: null });
      expect(reduced.location).to.be.null;
      expect(reduced.canonicalUrl).to.be.null;
    });
  });

  describe('reduceOrtb2', () => {
    it('returns FPD without site as is', () => {
      const ortb2 = { device: { w: 1 } };
      expect(reduceOrtb2(ortb2)).to.equal(ortb2);
      expect(reduceOrtb2(undefined)).to.be.undefined;
    });

    it('reduces site without modifying the original', () => {
      const ortb2 = Object.freeze({
        user: { id: 'u' },
        site: Object.freeze({
          page: 'https://example.com/story',
          ref: 'https://search.example',
          search: 'video=abc123',
          domain: 'example.com',
          keywords: 'k',
          kwarray: ['k'],
          content: Object.freeze({ url: 'https://example.com/v', title: 'T', keywords: 'k', kwarray: ['k'], id: 'c1' })
        })
      });
      expect(reduceOrtb2(ortb2)).to.eql({
        user: { id: 'u' },
        site: {
          page: 'https://example.com/',
          domain: 'example.com',
          content: {}
        }
      });
      expect(ortb2.site.search).to.equal('video=abc123');
    });

    it('uses the fallback for a page that is not a URL', () => {
      expect(reduceOrtb2({ site: { page: 'story' } }, 'https://example.com/')).to.eql({ site: { page: 'https://example.com/' } });
      expect(reduceOrtb2({ site: { page: 'story' } })).to.eql({ site: {} });
    });

    it('reduces site.content with reduceContent', () => {
      expect(reduceOrtb2({ site: { content: { id: 'c1', len: 30 } } })).to.eql({ site: { content: { len: 30 } } });
    });

    it('removes the jwplayer RTD media id from site.ext', () => {
      const ortb2 = { site: { ext: { data: { jwTargeting: { mediaID: 'abc', playerID: 'p' }, other: 1 } } } };
      expect(reduceOrtb2(ortb2)).to.eql({ site: { ext: { data: { jwTargeting: { playerID: 'p' }, other: 1 } } } });
      expect(ortb2.site.ext.data.jwTargeting.mediaID).to.equal('abc');
    });
  });

  describe('reduceOrtb2Imp', () => {
    it('removes the jwplayer RTD media id without modifying the original', () => {
      const imp = { ext: { gpid: 'g', data: { jwTargeting: { mediaID: 'abc', playerDivId: 'p' } } } };
      expect(reduceOrtb2Imp(imp)).to.eql({ ext: { gpid: 'g', data: { jwTargeting: { playerDivId: 'p' } } } });
      expect(imp.ext.data.jwTargeting.mediaID).to.equal('abc');
    });

    it('returns ortb2Imp without a media id as is', () => {
      const imp = { ext: { gpid: 'g' } };
      expect(reduceOrtb2Imp(imp)).to.equal(imp);
    });
  });

  describe('reduceBidRtd', () => {
    it('removes jwplayer targeting without modifying the original', () => {
      const rtd = Object.freeze({ jwplayer: Object.freeze({ targeting: { content: { id: 'jw_abc' } }, other: 1 }), x: { y: 1 } });
      expect(reduceBidRtd(rtd)).to.eql({ jwplayer: { other: 1 }, x: { y: 1 } });
      expect(rtd.jwplayer.targeting).to.exist;
    });

    it('returns rtd without jwplayer targeting as is', () => {
      const rtd = { x: { y: 1 } };
      expect(reduceBidRtd(rtd)).to.equal(rtd);
    });
  });

  describe('reduceContent', () => {
    const KEPT = {
      len: 120,
      livestream: 0,
      context: 1,
      genre: 'News',
      cat: ['IAB12'],
      cattax: 1,
      prodq: 1,
      language: 'en',
      embeddable: 1,
      contentrating: 'PG',
      producer: { name: 'Producer' },
      channel: { name: 'Channel' },
      network: { name: 'Network' },
    };

    it('removes the fields that identify or describe the content item, and keeps the others', () => {
      const content = Object.freeze({
        ...KEPT,
        id: 'jw_abc',
        url: 'https://cdn.example.com/v.mp4',
        title: 'Title',
        description: 'Description',
        keywords: 'k',
        kwarray: ['k'],
        series: 'Series',
        season: 'S1',
        episode: 3,
        artist: 'Artist',
        album: 'Album',
        isrc: 'USXXX0000000',
        ext: Object.freeze({ description: 'Description', other: 'kept' })
      });
      expect(reduceContent(content)).to.eql({ ...KEPT, ext: { other: 'kept' } });
      expect(content.id).to.equal('jw_abc');
    });

    it('removes content ids from data, and drops entries left without segments', () => {
      const data = Object.freeze([
        Object.freeze({ name: 'jwplayer.com', cids: ['abc'], segment: [{ id: 's1' }], ext: Object.freeze({ cids: ['abc'], segtax: 502 }) }),
        { name: 'ids.example', cids: ['abc'], ext: { cids: ['abc'] } },
        { name: 'empty.example', segment: [] },
        null,
      ]);
      expect(reduceContent({ data })).to.eql({
        data: [{ name: 'jwplayer.com', segment: [{ id: 's1' }], ext: { segtax: 502 } }]
      });
      expect(data[0].cids).to.eql(['abc']);
    });

    it('removes data when no entry is left', () => {
      expect(reduceContent({ len: 1, data: [{ name: 'jwplayer.com', cids: ['abc'], ext: { cids: ['abc'] } }] })).to.eql({ len: 1 });
    });
  });
});
