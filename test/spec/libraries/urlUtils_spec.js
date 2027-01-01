import { getFrameLocationPart, getTopmostLocationPart, toOrigin, tryAppendQueryString } from '../../../libraries/urlUtils/urlUtils.js';
import { assert } from 'chai';

describe('tryAppendQueryString', function () {
  it('should append query string to existing url', function () {
    var url = 'www.a.com?';
    var key = 'b';
    var value = 'c';

    var output = tryAppendQueryString(url, key, value);

    var expectedResult = url + key + '=' + encodeURIComponent(value) + '&';
    assert.equal(output, expectedResult);
  });

  it('should return existing url, if the value is empty', function () {
    var url = 'www.a.com?';
    var key = 'b';
    var value = '';

    var output = tryAppendQueryString(url, key, value);
    assert.equal(output, url);
  });
});

describe('getFrameLocationPart', function () {
  it('should return the hostname and host of refererInfo.frameLocation', function () {
    const refererInfo = { frameLocation: 'https://frame.example:8080/ad?slot=1' };
    assert.equal(getFrameLocationPart(refererInfo, 'hostname'), 'frame.example');
    assert.equal(getFrameLocationPart(refererInfo, 'host'), 'frame.example:8080');
  });

  it('should match window.location', function () {
    const refererInfo = { frameLocation: window.location.href };
    assert.equal(getFrameLocationPart(refererInfo, 'hostname'), window.location.hostname);
    assert.equal(getFrameLocationPart(refererInfo, 'host'), window.location.host);
  });

  it('should return undefined without a frame location', function () {
    assert.equal(getFrameLocationPart({ frameLocation: null }, 'hostname'), undefined);
    assert.equal(getFrameLocationPart({}, 'host'), undefined);
    assert.equal(getFrameLocationPart(undefined, 'host'), undefined);
  });
});

describe('getTopmostLocationPart', function () {
  it('should return the host, hostname and pathname of refererInfo.topmostLocation', function () {
    const refererInfo = { topmostLocation: 'https://top.example:8443/article%2Fone?private=1#section', frameLocation: 'https://frame.example/ad' };
    assert.equal(getTopmostLocationPart(refererInfo, 'host'), 'top.example:8443');
    assert.equal(getTopmostLocationPart(refererInfo, 'hostname'), 'top.example');
    assert.equal(getTopmostLocationPart(refererInfo, 'pathname'), '/article%2Fone');
  });

  it('should return undefined without a usable topmost location', function () {
    [null, '', '/private', 'not-a-url'].forEach(topmostLocation => {
      assert.equal(getTopmostLocationPart({ topmostLocation }, 'pathname'), undefined);
    });
    assert.equal(getTopmostLocationPart(undefined, 'host'), undefined);
  });
});

describe('toOrigin', function () {
  it('should reduce URLs to origins', function () {
    assert.equal(toOrigin('https://www.example.com:8443/path?q=1#frag'), 'https://www.example.com:8443');
    assert.equal(toOrigin('https://www.example.com:443/path'), 'https://www.example.com');
    assert.equal(toOrigin('http://example.com'), 'http://example.com');
  });

  it('should return null for opaque, invalid or missing URLs', function () {
    assert.strictEqual(toOrigin('about:blank'), null);
    assert.strictEqual(toOrigin('data:text/html,secret'), null);
    assert.strictEqual(toOrigin('not a url'), null);
    assert.strictEqual(toOrigin(''), null);
    assert.strictEqual(toOrigin(null), null);
    assert.strictEqual(toOrigin(undefined), null);
    assert.strictEqual(toOrigin(123), null);
  });
});
