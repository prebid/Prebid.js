import { expect } from 'chai';
import {
  getHomePage,
  isVideoOnly,
  reduceOrtb2,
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
          content: { id: 'c1' }
        }
      });
    });

    it('uses the fallback for a page that is not a URL', () => {
      expect(reduceOrtb2({ site: { page: 'story' } }, 'https://example.com/')).to.eql({ site: { page: 'https://example.com/' } });
      expect(reduceOrtb2({ site: { page: 'story' } })).to.eql({ site: {} });
    });
  });
});
