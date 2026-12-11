import { getFrameLocationPart, getPagePath, tryAppendQueryString } from '../../../libraries/urlUtils/urlUtils.js';
import assert from 'assert';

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

describe('getPagePath', function () {
  it('only extracts paths from absolute HTTP URLs', function () {
    assert.equal(getPagePath('https://publisher.example/article%2Fone?private=1#section'), '/article%2Fone');
    assert.equal(getPagePath('https://publisher.example/'), '/');
    [null, '', '/private', 'not-a-url', 'file:///private'].forEach(page => {
      assert.equal(getPagePath(page), undefined);
    });
  });
});
