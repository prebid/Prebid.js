import { expect } from 'chai';
import { createRequestData, getTopWindowLocation, parsePageUrl } from 'libraries/advangUtils/index.js';
import { parseUrl } from 'src/utils.js';

describe('advangUtils', function () {
  describe('parsePageUrl', function () {
    [
      'https://publisher-page.example/a.html?x=1#y',
      'https%3A%2F%2Fpublisher-page.example%2Fencoded.html',
    ].forEach(page => {
      it(`gives the same result as parseUrl when refererInfo.page is ${JSON.stringify(page)}`, function () {
        [{}, { decodeSearchAsString: true }].forEach(options => {
          expect(parsePageUrl({ page }, options)).to.eql(parseUrl(page, options));
        });
      });
    });

    it('falls back to topmostLocation when there is no page', function () {
      [null, undefined, ''].forEach(page => {
        expect(parsePageUrl({ page, topmostLocation: 'https://top.example/a.html' }).href).to.equal('https://top.example/a.html');
      });
    });

    it('parses a topmostLocation with a literal % without throwing', function () {
      const parsed = parsePageUrl({ page: null, topmostLocation: 'https://frame.example/ad?label=100%' }, { decodeSearchAsString: true });
      expect(parsed.hostname).to.equal('frame.example');
      expect(parsed.search).to.equal('?label=100%');
    });

    it('does not resolve a missing URL against the document', function () {
      [{ page: null }, { page: '', topmostLocation: null }, {}, undefined].forEach(refererInfo => {
        [{}, { decodeSearchAsString: true }].forEach(options => {
          const empty = parsePageUrl(refererInfo, options);
          expect(empty.href).to.equal('');
          expect(empty.host).to.equal('');
          expect(empty.pathname).to.equal('/');
          // the protocol is unknown: assume https so that requests still require secure creatives
          expect(empty.protocol).to.equal('https');
          expect(empty.search).to.eql(options.decodeSearchAsString ? '' : {});
        });
      });
    });

    it('parses a home page URL', function () {
      const parsed = parsePageUrl({ page: 'https://home.example/', topmostLocation: 'https://home.example/' });
      expect(parsed.href).to.equal('https://home.example/');
      expect(parsed.search).to.eql({});
    });
  });

  describe('getTopWindowLocation', function () {
    it('parses refererInfo.page with the search as a string', function () {
      const loc = getTopWindowLocation({ refererInfo: { page: 'https://publisher-page.example/articles/video.html?a=1' } });
      expect(loc.href).to.equal('https://publisher-page.example/articles/video.html?a=1');
      expect(loc.hostname).to.equal('publisher-page.example');
      expect(loc.search).to.equal('?a=1');
      expect(loc.protocol).to.equal('https');
    });
  });

  describe('createRequestData', function () {
    const bid = { bidId: 'b1', params: {}, mediaTypes: { banner: { sizes: [[300, 250]] } }, sizes: [[300, 250]] };
    const build = (refererInfo) => createRequestData(
      bid, { refererInfo, timeout: 1000 }, false,
      () => undefined, () => [{ w: 300, h: 250 }], () => 0.5, 'test', '1.0'
    );

    it('does not send the page title', function () {
      expect(build({ page: 'https://publisher-page.example/' }).site).to.not.have.property('name');
    });

    it('still requires secure creatives when the page URL is unavailable', function () {
      const data = build({ page: null, topmostLocation: null });
      expect(data.imp.map(imp => imp.secure)).to.eql([1]);
    });
  });
});
