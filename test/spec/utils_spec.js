import { getAdServerTargeting } from 'test/fixtures/fixtures.js';
import { assert, expect } from 'chai';
import { TARGETING_KEYS } from 'src/constants.js';
import * as utils from 'src/utils.js';
import {
  binarySearch,
  deepEqual,
  encodeMacroURI,
  getWinDimensions,
  memoize,
  sizesToSizeTuples,
  waitForElementToLoad
} from 'src/utils.js';
import { convertCamelToUnderscore } from '../../libraries/appnexusUtils/anUtils.js';
import * as winDimensions from '../../src/utils/winDimensions.js';
import * as layoutEpoch from '../../src/utils/layoutEpoch.js';
import { compressDataWithGZip, isGzipCompressionSupported } from '../../src/utils/gzip.js';

/**
 * Collect the images created with `new Image()` until `restore()` is called on the returned array.
 */
function captureImages() {
  const OriginalImage = window.Image;
  const images = [];
  window.Image = function () {
    const img = new OriginalImage();
    images.push(img);
    return img;
  };
  images.restore = () => { window.Image = OriginalImage; };
  return images;
}

describe('Utils', function () {
  var obj_string = 's';
  var obj_number = 1;
  var obj_object = {};
  var obj_array = [];
  var obj_function = function () {};

  describe('canAccessWindowTop', function () {
    let sandbox;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
    });

    afterEach(function () {
      sandbox.restore();
    });
    it('should return true if window.top is accessible', function () {
      assert.equal(utils.canAccessWindowTop(), true);
    });

    it('should return false if window.top is not accessible', function () {
      sandbox.stub(utils, 'getWindowTop').returns(false);
      assert.equal(utils.canAccessWindowTop(), false);
    });
  });

  describe('frame helpers', function () {
    let sandbox, root;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      root = { parent: {}, frameElement: {} };
      sandbox.stub(utils, 'getWindowTop').returns(root);
    });

    afterEach(function () {
      sandbox.restore();
    });

    it('getParentWindow returns the parent of a frame', function () {
      expect(utils.getParentWindow({ parent: root })).to.equal(root);
    });

    it('getParentWindow returns the top window for the top window', function () {
      expect(utils.getParentWindow(root)).to.equal(root);
    });

    it('getFrameElement returns the element embedding a frame', function () {
      const frameElement = {};
      expect(utils.getFrameElement({ frameElement })).to.equal(frameElement);
    });

    it('getFrameElement returns null for the top window', function () {
      expect(utils.getFrameElement(root)).to.equal(null);
    });
  });

  describe('frame helpers in a spec', function () {
    let iframe;

    beforeEach(function () {
      iframe = document.createElement('iframe');
      document.body.appendChild(iframe);
    });

    afterEach(function () {
      iframe.remove();
    });

    it('treat the spec window as the top of its frame tree', function () {
      const child = iframe.contentWindow;
      expect(utils.getWindowTop()).to.equal(window);
      expect(utils.getWindowTop(child)).to.equal(window);
      expect(utils.getParentWindow(child)).to.equal(window);
      expect(utils.getParentWindow(window)).to.equal(window);
      expect(utils.getFrameElement(window)).to.equal(null);
    });

    it('return the top of a window outside the real frame tree', function () {
      const top = {};
      expect(utils.getWindowTop({ top })).to.equal(top);
    });

    it('do not climb out of the spec window when getWindowTop is stubbed', function () {
      const stub = sinon.stub(utils, 'getWindowTop').returns({});
      try {
        expect(utils.getParentWindow(window)).to.equal(window);
        expect(utils.getFrameElement(window)).to.equal(null);
      } finally {
        stub.restore();
      }
    });
  });

  describe('isSafeFrameWindow', function () {
    // SafeFrames implementation
    // https://iabtechlab.com/wp-content/uploads/2016/03/SafeFrames_v1.1_final.pdf
    const $sf = {
      ext: {
        geom: function() {}
      }
    };

    let sandbox;

    beforeEach(function() {
      sandbox = sinon.createSandbox();
      sandbox.stub(utils, 'getWindowTop').returns({});
    });

    afterEach(function() {
      delete window.$sf;
      sandbox.restore();
    });

    it('should return true if window.$sf is accessible', function () {
      window.$sf = $sf;
      assert.equal(utils.isSafeFrameWindow(), true);
    });

    it('should return false if window.$sf is missimplemented', function () {
      window.$sf = {};
      assert.equal(utils.isSafeFrameWindow(), false);
    });

    it('should return false if window.$sf is missing', function () {
      assert.equal(utils.isSafeFrameWindow(), false);
    });
  });

  describe('generateUUID', function () {
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

    if (window.isSecureContext) {
      it('should use crypto.randomUUID when available', function () {
        const randomUUID = sinon.spy(window.crypto, 'randomUUID');
        try {
          const uuid = utils.generateUUID();
          expect(uuid).to.match(UUID_REGEX);
          sinon.assert.calledOnce(randomUUID);
          expect(randomUUID.returnValues[0]).to.equal(uuid);
          expect(utils.generateUUID()).to.not.equal(uuid);
        } finally {
          randomUUID.restore();
        }
      });
    }

    it('should return the value of crypto.randomUUID', function () {
      const randomUUID = sinon.stub().returns('11111111-2222-4333-8444-555555555555');
      Object.defineProperty(window.crypto, 'randomUUID', { value: randomUUID, configurable: true });
      try {
        expect(utils.generateUUID()).to.equal('11111111-2222-4333-8444-555555555555');
        sinon.assert.calledOnce(randomUUID);
      } finally {
        delete window.crypto.randomUUID;
      }
    });

    it('should fall back to getRandomValues when crypto.randomUUID is not available', function () {
      const original = window.crypto.randomUUID;
      Object.defineProperty(window.crypto, 'randomUUID', { value: undefined, configurable: true });
      const getRandomValues = sinon.spy(window.crypto, 'getRandomValues');
      try {
        const uuid = utils.generateUUID();
        expect(uuid).to.match(UUID_REGEX);
        sinon.assert.callCount(getRandomValues, 31);
        expect(utils.generateUUID()).to.not.equal(uuid);
      } finally {
        getRandomValues.restore();
        delete window.crypto.randomUUID;
      }
      expect(window.crypto.randomUUID).to.equal(original);
    });
  });

  describe('getBidIdParameter', function () {
    it('should return value of the key in input object', function () {
      var obj = {
        a: 'valueA',
        b: 'valueB'
      };
      var output = utils.getBidIdParameter('a', obj);
      assert.equal(output, 'valueA');
    });

    it('should return empty string, if the key is not existsed in the object', function () {
      var obj = {
        a: 'valueA',
        b: 'valueB'
      };
      var output = utils.getBidIdParameter('c', obj);
      assert.equal(output, '');
    });
  });

  describe('parseQueryStringParameters', function () {
    it('should append query string to existing using the input obj', function () {
      var obj = {
        a: 'http://example.com/?foo=bar&bar=foo',
        b: 'abc["def"]'
      };

      var output = utils.parseQueryStringParameters(obj);
      var expectedResult = 'a=' + encodeURIComponent('http://example.com/?foo=bar&bar=foo') + '&b=' + encodeURIComponent('abc["def"]');
      assert.equal(output, expectedResult);
    });

    it('should return an empty string, if input obj is empty', function () {
      var obj = {};
      var output = utils.parseQueryStringParameters(obj);
      assert.equal(output, '');
    });
  });

  describe('transformAdServerTargetingObj', function () {
    it('should append query string to existing using the input obj', function () {
      var obj = getAdServerTargeting();

      var output = utils.transformAdServerTargetingObj(obj[Object.keys(obj)[0]]);
      var expected = 'foobar=300x250%2C300x600%2C0x0&' + TARGETING_KEYS.SIZE + '=300x250&' + TARGETING_KEYS.PRICE_BUCKET + '=10.00&' + TARGETING_KEYS.AD_ID + '=233bcbee889d46d&' + TARGETING_KEYS.BIDDER + '=appnexus&' + TARGETING_KEYS.SIZE + '_triplelift=0x0&' + TARGETING_KEYS.PRICE_BUCKET + '_triplelift=10.00&' + TARGETING_KEYS.AD_ID + '_triplelift=222bb26f9e8bd&' + TARGETING_KEYS.BIDDER + '_triplelift=triplelift&' + TARGETING_KEYS.SIZE + '_appnexus=300x250&' + TARGETING_KEYS.PRICE_BUCKET + '_appnexus=10.00&' + TARGETING_KEYS.AD_ID + '_appnexus=233bcbee889d46d&' + TARGETING_KEYS.BIDDER + '_appnexus=appnexus&' + TARGETING_KEYS.SIZE + '_pagescience=300x250&' + TARGETING_KEYS.PRICE_BUCKET + '_pagescience=10.00&' + TARGETING_KEYS.AD_ID + '_pagescience=25bedd4813632d7&' + TARGETING_KEYS.BIDDER + '_pagescienc=pagescience&' + TARGETING_KEYS.SIZE + '_brightcom=300x250&' + TARGETING_KEYS.PRICE_BUCKET + '_brightcom=10.00&' + TARGETING_KEYS.AD_ID + '_brightcom=26e0795ab963896&' + TARGETING_KEYS.BIDDER + '_brightcom=brightcom&' + TARGETING_KEYS.SIZE + '_brealtime=300x250&' + TARGETING_KEYS.PRICE_BUCKET + '_brealtime=10.00&' + TARGETING_KEYS.AD_ID + '_brealtime=275bd666f5a5a5d&' + TARGETING_KEYS.BIDDER + '_brealtime=brealtime&' + TARGETING_KEYS.SIZE + '_pubmatic=300x250&' + TARGETING_KEYS.PRICE_BUCKET + '_pubmatic=10.00&' + TARGETING_KEYS.AD_ID + '_pubmatic=28f4039c636b6a7&' + TARGETING_KEYS.BIDDER + '_pubmatic=pubmatic&' + TARGETING_KEYS.SIZE + '_rubicon=300x600&' + TARGETING_KEYS.PRICE_BUCKET + '_rubicon=10.00&' + TARGETING_KEYS.AD_ID + '_rubicon=29019e2ab586a5a&' + TARGETING_KEYS.BIDDER + '_rubicon=rubicon';
      assert.equal(output, expected);
    });

    it('should return an empty string, if input obj is empty', function () {
      var obj = {};
      var output = utils.transformAdServerTargetingObj(obj);
      assert.equal(output, '');
    });
  });

  describe('extend', function () {
    it('should merge two input object', function () {
      var target = {
        a: '1',
        b: '2'
      };

      var source = {
        c: '3'
      };

      var expectedResult = {
        a: '1',
        b: '2',
        c: '3'
      };

      var output = Object.assign(target, source);
      assert.deepEqual(output, expectedResult);
    });

    it('should merge two input object even though target object is empty', function () {
      var target = {};
      var source = {
        c: '3'
      };

      var output = Object.assign(target, source);
      assert.deepEqual(output, source);
    });

    it('just return target object, if the source object is empty', function () {
      var target = {
        a: '1',
        b: '2'
      };
      var source = {};

      var output = Object.assign(target, source);
      assert.deepEqual(output, target);
    });
  });

  describe('sizesToSizeTuples', () => {
    Object.entries({
      'single size, numerical': {
        in: [1, 2],
        out: [[1, 2]]
      },
      'single size, numerical, nested': {
        in: [[1, 2]],
        out: [[1, 2]]
      },
      'multiple sizes, numerical': {
        in: [[1, 2], [3, 4]],
        out: [[1, 2], [3, 4]]
      },
      'single size, string': {
        in: '1x2',
        out: [[1, 2]]
      },
      'multiple sizes, string': {
        in: '1x2, 4x3',
        out: [[1, 2], [4, 3]]
      },
      'incorrect size, numerical': {
        in: [1],
        out: []
      },
      'incorrect size, string': {
        in: '1x',
        out: []
      }
    }).forEach(([t, { in: input, out }]) => {
      it(`can parse ${t}`, () => {
        expect(sizesToSizeTuples(input)).to.eql(out);
      });
    });
  });

  describe('isArrayOfNums', () => {
    it('rejects sparse arrays', () => {
      // eslint-disable-next-line no-sparse-arrays
      expect(utils.isArrayOfNums([, 250], 2)).to.be.false;
    });
  });

  describe('validateSizes', () => {
    Object.entries({
      'single size': [[300, 250], [[300, 250]]],
      'array of sizes': [[[300, 250], [728, 90]], [[300, 250], [728, 90]]],
      'array with an invalid size': [[[300, 250], [728, '90']], []],
      // eslint-disable-next-line no-sparse-arrays
      'sparse array of sizes': [[[300, 250], , [728, 90]], []],
      'all-holes array': [new Array(2), []],
      'empty array': [[], []],
      'non-array': ['300x250', []],
    }).forEach(([t, [input, expected]]) => {
      it(`handles ${t}`, () => {
        expect(utils.validateSizes(input)).to.eql(expected);
      });
    });

    it('rejects arrays not matching targLength', () => {
      expect(utils.validateSizes([[300, 250], [728, 90]], 1)).to.eql([]);
    });
  });

  describe('parseSizesInput', function () {
    it('should return query string using multi size array', function () {
      var sizes = [[728, 90], [970, 90]];
      var output = utils.parseSizesInput(sizes);
      assert.deepEqual(output, ['728x90', '970x90']);
    });

    it('should return query string using single size array', function () {
      var sizes = [728, 90];
      var output = utils.parseSizesInput(sizes);
      assert.deepEqual(output, ['728x90']);
    });

    it('should return query string using string input', function () {
      var sizes = '300x250,970x90';
      var output = utils.parseSizesInput(sizes);
      assert.deepEqual(output, ['300x250', '970x90']);
    });

    it('return undefined if input array is empty', function () {
      var sizes = [];
      var output = utils.parseSizesInput(sizes);
      assert.deepEqual(output, []);
    });
  });

  describe('parseGPTSingleSizeArray', function () {
    it('should return size string with input single size array', function () {
      var size = [300, 250];
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, '300x250');
    });

    it('should return size string with input single size array', function () {
      var size = ['300', '250'];
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, '300x250');
    });

    it('return undefined using string input', function () {
      var size = '1';
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, undefined);
    });

    it('return undefined using number input', function () {
      var size = 1;
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, undefined);
    });

    it('return undefined using one length single array', function () {
      var size = [300];
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, undefined);
    });

    it('return undefined if the input is empty', function () {
      var size = '';
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, undefined);
    });

    it('return undefined if the input is not a number', function () {
      var size = ['foo', 'bar'];
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, undefined);
    });

    it('return undefined if the input is not a number 2', function () {
      var size = ['foo', 300];
      var output = utils.parseGPTSingleSizeArray(size);
      assert.equal(output, undefined);
    });
  });

  describe('parseGPTSingleSizeArrayToRtbSize', function () {
    it('should return size string with input single size array', function () {
      var size = [300, 250];
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.deepEqual(output, { w: 300, h: 250 });
    });

    it('should return size string with input single size array', function () {
      var size = ['300', '250'];
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.deepEqual(output, { w: '300', h: '250' });
    });

    it('return undefined using string input', function () {
      var size = '1';
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.equal(output, undefined);
    });

    it('return undefined using number input', function () {
      var size = 1;
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.equal(output, undefined);
    });

    it('return undefined using one length single array', function () {
      var size = [300];
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.equal(output, undefined);
    });

    it('return undefined if the input is empty', function () {
      var size = '';
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.equal(output, undefined);
    });

    it('return undefined if the input is not a number', function () {
      var size = ['foo', 'bar'];
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.equal(output, undefined);
    });

    it('return undefined if the input is not a number 2', function () {
      var size = [300, 'foo'];
      var output = utils.parseGPTSingleSizeArrayToRtbSize(size);
      assert.equal(output, undefined);
    });
  });

  describe('isFn', function () {
    Object.entries({
      'vanilla function': () => null,
      'async function': async () => null,
      'generator function': function * () {},
      'async generator function': async function * () {}
    }).forEach(([t, fn]) => {
      it(`should return true with input ${t}`, function () {
        var output = utils.isFn(fn);
        assert.deepEqual(output, true);
      });
    });

    it('should return false with input string', function () {
      var output = utils.isFn(obj_string);
      assert.deepEqual(output, false);
    });

    it('should return false with input number', function () {
      var output = utils.isFn(obj_number);
      assert.deepEqual(output, false);
    });

    it('should return false with input Array', function () {
      var output = utils.isFn(obj_array);
      assert.deepEqual(output, false);
    });

    it('should return false with input object', function () {
      var output = utils.isFn(obj_object);
      assert.deepEqual(output, false);
    });
  });

  describe('isStr', function () {
    it('should return true with input string', function () {
      var output = utils.isStr(obj_string);
      assert.deepEqual(output, true);
    });

    it('should return false with input number', function () {
      var output = utils.isStr(obj_number);
      assert.deepEqual(output, false);
    });

    it('should return false with input object', function () {
      var output = utils.isStr(obj_object);
      assert.deepEqual(output, false);
    });

    it('should return false with input array', function () {
      var output = utils.isStr(obj_array);
      assert.deepEqual(output, false);
    });

    it('should return false with input function', function () {
      var output = utils.isStr(obj_function);
      assert.deepEqual(output, false);
    });
  });

  describe('isArray', function () {
    it('should return false with input string', function () {
      var output = utils.isArray(obj_string);
      assert.deepEqual(output, false);
    });

    it('should return false with input number', function () {
      var output = utils.isArray(obj_number);
      assert.deepEqual(output, false);
    });

    it('should return false with input object', function () {
      var output = utils.isArray(obj_object);
      assert.deepEqual(output, false);
    });

    it('should return true with input array', function () {
      var output = utils.isArray(obj_array);
      assert.deepEqual(output, true);
    });

    it('should return false with input function', function () {
      var output = utils.isArray(obj_function);
      assert.deepEqual(output, false);
    });
  });

  describe('isPlainObject', function () {
    it('should return false with input string', function () {
      var output = utils.isPlainObject(obj_string);
      assert.deepEqual(output, false);
    });

    it('should return false with input number', function () {
      var output = utils.isPlainObject(obj_number);
      assert.deepEqual(output, false);
    });

    it('should return true with input object', function () {
      var output = utils.isPlainObject(obj_object);
      assert.deepEqual(output, true);
    });

    it('should return false with input array', function () {
      var output = utils.isPlainObject(obj_array);
      assert.deepEqual(output, false);
    });

    it('should return false with input function', function () {
      var output = utils.isPlainObject(obj_function);
      assert.deepEqual(output, false);
    });
  });

  describe('isEmpty', function () {
    it('should return true with empty object', function () {
      var output = utils.isEmpty(obj_object);
      assert.deepEqual(output, true);
    });

    it('should return false with non-empty object', function () {
      var obj = { a: 'b' };
      var output = utils.isEmpty(obj);
      assert.deepEqual(output, false);
    });

    it('should return false with null', function () {
      var obj = null;
      var output = utils.isEmpty(obj);
      assert.deepEqual(output, true);
    });
  });

  describe('contains', function () {
    it('should return true if the input string contains in the input obj', function () {
      var output = utils.contains('123', '1');
      assert.deepEqual(output, true);
    });

    it('should return false if the input string do not contain in the input obj', function () {
      var output = utils.contains('234', '1');
      assert.deepEqual(output, false);
    });

    it('should return false if the input string is empty', function () {
      var output = utils.contains();
      assert.ok(!output, 'an empty string returns false');
    });
  });

  describe('_map', function () {
    it('return empty array when input object is empty', function () {
      var input = {};
      var callback = function () {};

      var output = utils._map(input, callback);
      assert.deepEqual(output, []);
    });

    it('return value array with vaild input object', function () {
      var input = { a: 'A', b: 'B' };
      var callback = function (v) { return v; };

      var output = utils._map(input, callback);
      assert.deepEqual(output, ['A', 'B']);
    });

    it('return value array with vaild input object_callback func changed 1', function () {
      var input = { a: 'A', b: 'B' };
      var callback = function (v, k) { return v + k; };

      var output = utils._map(input, callback);
      assert.deepEqual(output, ['Aa', 'Bb']);
    });

    it('return value array with vaild input object_callback func changed 2', function () {
      var input = { a: 'A', b: 'B' };
      var callback = function (v, k, o) { return o; };

      var output = utils._map(input, callback);
      assert.deepEqual(output, [input, input]);
    });
  });

  describe('triggerPixel', () => {
    let images;
    beforeEach(() => {
      images = captureImages();
    });
    afterEach(() => {
      images.restore();
    });

    it('does not set a referrer policy by default', () => {
      utils.triggerPixel('about:blank');
      expect(images.length).to.equal(1);
      expect(images[0].referrerPolicy).to.eql('');
      expect(images[0].src).to.eql('about:blank');
    });
  });

  describe('createInvisibleIframe', function () {
    var output = utils.createInvisibleIframe();

    it('return iframe - id', function () {
      assert.ok(output.id);
    });

    it('return iframe - height', function () {
      assert.equal(output.height, '0');
    });

    it('return iframe - width', function () {
      assert.equal(output.width, '0');
    });

    it('return iframe - hspace', function () {
      assert.deepEqual(output.hspace, '0');
    });

    it('return iframe - vspace', function () {
      assert.deepEqual(output.vspace, '0');
    });

    it('return iframe - marginWidth', function () {
      assert.deepEqual(output.marginWidth, '0');
    });

    it('return iframe - marginHeight', function () {
      assert.deepEqual(output.marginHeight, '0');
    });

    it('return iframe - scrolling', function () {
      assert.deepEqual(output.scrolling, 'no');
    });

    it('return iframe - frameBorder', function () {
      assert.deepEqual(output.frameBorder, '0');
    });

    it('return iframe - src', function () {
      assert.deepEqual(output.src, 'about:blank');
    });

    it('return iframe - style', function () {
      assert.ok(output.style);
    });

    it('lets attrs and style override the invisible defaults', function () {
      const frame = utils.createInvisibleIframe(document, { src: 'https://example.com/', sandbox: 'allow-scripts' }, { width: '1px' });
      assert.equal(frame.src, 'https://example.com/');
      assert.equal(frame.getAttribute('sandbox'), 'allow-scripts');
      assert.equal(frame.style.width, '1px');
      assert.equal(frame.style.display, 'none');
      assert.equal(frame.height, '0');
    });
  });

  describe('polyfill test', function () {
    it('should not add polyfill to array', function() {
      var arr = ['hello', 'world'];
      var count = 0;
      for (var key in arr) {
        void key;
        count++;
      }
      assert.equal(arr.length, count, 'Polyfill test fails');
    });
  });

  describe('delayExecution', function () {
    it('should execute the core function after the correct number of calls', function () {
      const callback = sinon.spy();
      const delayed = utils.delayExecution(callback, 5);
      for (let i = 0; i < 4; i++) {
        delayed();
      }
      assert(callback.notCalled);
      delayed(3);
      assert(callback.called);
      assert.equal(callback.firstCall.args[0], 3);
    });
  });

  describe('deepAccess', function() {
    var obj = {
      1: 2,
      test: {
        first: 11
      }
    };

    it('should allow deep access of object properties', function() {
      var value1 = utils.deepAccess(obj, 'test');
      assert.deepEqual(value1, obj.test);

      var value2 = utils.deepAccess(obj, 'test.first');
      assert.equal(value2, 11);

      var value3 = utils.deepAccess(obj, '1');
      assert.equal(value3, 2);
    });

    it('should allow safe access (returning undefined for missing properties and not throwing exceptions)', function() {
      var value;

      assert.doesNotThrow(function() {
        value = utils.deepAccess(obj, 'test.second.third');
      });

      assert.equal(value, undefined);
    });
  });

  describe('deepSetValue', function() {
    it('should set existing properties at various depths', function() {
      const testObj = {
        prop: 'value',
        nestedObj: {
          nestedProp: 'nestedValue'
        }
      };
      utils.deepSetValue(testObj, 'prop', 'newValue');
      assert.equal(testObj.prop, 'newValue');
      utils.deepSetValue(testObj, 'nestedObj.nestedProp', 'newNestedValue');
      assert.equal(testObj.nestedObj.nestedProp, 'newNestedValue');
    });

    it('should create object levels between top and bottom of given path if they do not exist', function() {
      const testObj = {};
      utils.deepSetValue(testObj, 'level1.level2', 'value');
      assert.notEqual(testObj.level1, undefined);
      assert.notEqual(testObj.level1.level2, undefined);
      assert.equal(testObj.level1.level2, 'value');
    });
  });

  describe('getDefinedParams', function () {
    it('builds an object consisting of defined params', function () {
      const adUnit = {
        mediaType: 'video',
        comeWithMe: 'ifuwant2live',
        notNeeded: 'do not include',
      };

      const builtObject = utils.getDefinedParams(adUnit, [
        'mediaType', 'comeWithMe'
      ]);

      assert.deepEqual(builtObject, {
        mediaType: 'video',
        comeWithMe: 'ifuwant2live',
      });
    });

    it('preserves falsy values, but omits null and undefined', function () {
      const params = {
        enabled: false,
        count: 0,
        label: '',
        optional: null,
        unset: undefined
      };

      const actual = utils.getDefinedParams(params, [
        'enabled', 'count', 'label', 'optional', 'unset', 'missing'
      ]);

      assert.deepEqual(actual, {
        enabled: false,
        count: 0,
        label: ''
      });
    });
  });

  describe('deepClone', function () {
    it('deep copies objects', function () {
      const adUnit = [{
        code: 'swan',
        mediaTypes: { video: { context: 'outstream' } },
        renderer: {
          render: bid => player.render(bid),
          url: '/video/renderer.js'
        },
        bids: [{
          bidder: 'dharmaInitiative',
          params: { placementId: '481516', }
        }],
      }];

      const adUnitCopy = utils.deepClone(adUnit);
      expect(adUnitCopy[0].renderer.url).to.be.a('string');
      expect(adUnitCopy[0].renderer.render).to.be.a('function');
    });
  });

  describe('getUserConfiguredParams', function () {
    const adUnits = [{
      code: 'adUnit1',
      bids: [{
        bidder: 'bidder1',
        params: {
          key1: 'value1'
        }
      }, {
        bidder: 'bidder2'
      }]
    }];

    it('should return params configured', function () {
      const output = utils.getUserConfiguredParams(adUnits, 'adUnit1', 'bidder1');
      const expected = [{
        key1: 'value1'
      }];
      assert.deepEqual(output, expected);
    });

    it('should return array containting empty object, if bidder present and no params are configured', function () {
      const output = utils.getUserConfiguredParams(adUnits, 'adUnit1', 'bidder2');
      const expected = [{}];
      assert.deepEqual(output, expected);
    });

    it('should return empty array, if bidder is not present', function () {
      const output = utils.getUserConfiguredParams(adUnits, 'adUnit1', 'bidder3');
      const expected = [];
      assert.deepEqual(output, expected);
    });

    it('should return empty array, if adUnit is not present', function () {
      const output = utils.getUserConfiguredParams(adUnits, 'adUnit2', 'bidder3');
      const expected = [];
      assert.deepEqual(output, expected);
    });
  });

  describe('convertCamelToUnderscore', function () {
    it('returns converted string value using underscore syntax instead of camelCase', function () {
      const var1 = 'placementIdTest';
      const test1 = convertCamelToUnderscore(var1);
      expect(test1).to.equal('placement_id_test');

      const var2 = 'my_test_value';
      const test2 = convertCamelToUnderscore(var2);
      expect(test2).to.equal(var2);
    });
  });

  describe('URL helpers', function () {
    describe('parseUrl()', function () {
      let parsed;

      beforeEach(function () {
        parsed = utils.parseUrl('http://example.com:3000/pathname/?search=test&foo=bar&bar=foo%26foo%3Dxxx#hash');
      });

      it('extracts the protocol', function () {
        expect(parsed).to.have.property('protocol', 'http');
      });

      it('extracts the hostname', function () {
        expect(parsed).to.have.property('hostname', 'example.com');
      });

      it('extracts the port', function () {
        expect(parsed).to.have.property('port', 3000);
      });

      it('extracts the pathname', function () {
        expect(parsed).to.have.property('pathname', '/pathname/');
      });

      it('extracts the search query', function () {
        expect(parsed).to.have.property('search');
        expect(parsed.search).to.eql({
          foo: 'xxx',
          search: 'test',
          bar: 'foo',
        });
      });

      it('extracts the hash', function () {
        expect(parsed).to.have.property('hash', 'hash');
      });

      it('extracts the host', function () {
        expect(parsed).to.have.property('host', 'example.com:3000');
      });
    });

    describe('parseUrl(url, {noDecodeWholeURL: true})', function () {
      let parsed;

      beforeEach(function () {
        parsed = utils.parseUrl('http://example.com:3000/pathname/?search=test&foo=bar&bar=foo%26foo%3Dxxx#hash', { noDecodeWholeURL: true });
      });

      it('extracts the search query', function () {
        expect(parsed).to.have.property('search');
        expect(parsed.search).to.eql({
          foo: 'bar',
          search: 'test',
          bar: 'foo%26foo%3Dxxx',
        });
      });
    });

    describe('buildUrl()', function () {
      it('formats an object in to a URL', function () {
        expect(utils.buildUrl({
          protocol: 'http',
          hostname: 'example.com',
          port: 3000,
          pathname: '/pathname/',
          search: { foo: 'bar', search: 'test', bar: 'foo%26foo%3Dxxx' },
          hash: 'hash'
        })).to.equal('http://example.com:3000/pathname/?foo=bar&search=test&bar=foo%26foo%3Dxxx#hash');
      });

      it('will use defaults for missing properties', function () {
        expect(utils.buildUrl({
          hostname: 'example.com'
        })).to.equal('http://example.com');
      });
    });

    describe('parseUrl(url, {decodeSearchAsString: true})', function () {
      let parsed;

      beforeEach(function () {
        parsed = utils.parseUrl('http://example.com:3000/pathname/?search=test&foo=bar&bar=foo%26foo%3Dxxx#hash', { decodeSearchAsString: true });
      });

      it('extracts the search query', function () {
        expect(parsed).to.have.property('search');
        expect(parsed.search).to.equal('?search=test&foo=bar&bar=foo&foo=xxx');
      });
    });

    describe('encodeMacroURI', () => {
      [
        ['https://www.example.com', 'https://www.example.com'],
        ['https://www.example/${MACRO}', 'https://www.example/${MACRO}'],
        ['http://www.example/è', `http://www.example/${encodeURIComponent('è')}`],
        ['https://www.${MACRO_1}/${MACRO_1}/${MACRO_2}è', 'https://www.${MACRO_1}/${MACRO_1}/${MACRO_2}' + encodeURIComponent('è')],
        ['http://${MACRO}${MACRO}/${MACRO}', 'http://${MACRO}${MACRO}/${MACRO}'],
        ['{MACRO}${MACRO}', `${encodeURIComponent('{MACRO}')}\${MACRO}`],
        ['https://www.example.com?p=${AUCTION_PRICE}', 'https://www.example.com?p=${AUCTION_PRICE}']
      ].forEach(([input, expected]) => {
        it(`can encode ${input} -> ${expected}`, () => {
          expect(encodeMacroURI(input)).to.eql(expected);
        });
      });

      // Characters that may not survive unescaped anywhere in the URL, since createTrackPixelHtml
      // emits it into `<img src="...">`. The escape is asserted exactly rather than by absence of
      // the character: dropping the character, or emitting a truncated escape, would also make it
      // absent. A tab escaped as '%9' rather than '%09' reads the character that follows it as part
      // of the escape, so `${A<tab>B}` would become the single byte 0x9B.
      const HTML_UNSAFE = [
        ['a double quote', '"', '%22'],
        ['a less-than sign', '<', '%3C'],
        ['a greater-than sign', '>', '%3E'],
        ['a space', ' ', '%20'],
        ['a tab', '\t', '%09'],
        ['a line feed', '\n', '%0A'],
        ['a carriage return', '\r', '%0D'],
        ['a form feed', '\f', '%0C'],
        ['a vertical tab', '\v', '%0B'],
        ['a backtick', '`', '%60']
      ];

      HTML_UNSAFE.forEach(([label, char, escape]) => {
        it(`escapes ${label} inside a macro`, () => {
          expect(encodeMacroURI(`https://www.example.com/?p=\${A${char}B}`))
            .to.eql(`https://www.example.com/?p=\${A${escape}B}`);
        });

        it(`escapes ${label} outside a macro`, () => {
          expect(encodeMacroURI(`https://www.example.com/?p=A${char}B`))
            .to.eql(`https://www.example.com/?p=A${escape}B`);
        });
      });

      // A brace expression whose name holds one of the characters encodeURI and encodeURIComponent
      // escape differently is not recognised as a macro, so its braces stay encoded along with the
      // rest of the URL. This is the set that keeps such expressions encoded exactly as they were
      // before macro names were escaped at all.
      ['#', '$', '&', '+', ',', '/', ':', ';', '=', '?', '@'].forEach((char) => {
        it(`does not read \${A${char}B} as a macro`, () => {
          expect(encodeMacroURI(`https://www.example.com/?p=\${A${char}B}`))
            .to.eql(`https://www.example.com/?p=$%7BA${char}B%7D`);
        });
      });

      // Non-ASCII whitespace cannot break out of an attribute value, so it is not escaped inside a
      // macro name. Escaping it per code unit rather than per UTF-8 byte would be worse than leaving
      // it alone: U+2000 would become '%2000', which decodes to a space followed by a literal '00',
      // and U+00A0 would become '%A0', which does not decode at all.
      const NON_ASCII_WHITESPACE = [
        ['a no-break space', 0x00a0],
        ['an en quad', 0x2000],
        ['a line separator', 0x2028],
        ['a narrow no-break space', 0x202f],
        ['an ideographic space', 0x3000],
        ['a zero width no-break space', 0xfeff]
      ];

      NON_ASCII_WHITESPACE.forEach(([label, codePoint]) => {
        const char = String.fromCharCode(codePoint);

        it(`passes ${label} through unchanged inside a macro`, () => {
          expect(encodeMacroURI(`https://www.example.com/?p=\${A${char}B}`))
            .to.eql(`https://www.example.com/?p=\${A${char}B}`);
        });
      });

      // The macro pattern is shared between calls, so matching it in a way that advances its
      // lastIndex would leave the offset behind when a call cannot finish - encodeURI throws on the
      // lone surrogate below - and the next call would then start scanning mid-URL and miss its
      // macro. The surrogate is placed before the macro so that the throw happens after the match.
      it('does not leak match state between calls when a call throws', () => {
        expect(() => encodeMacroURI('https://www.example.com/\uD800?p=${A}')).to.throw();
        expect(encodeMacroURI('https://www.example.com/?p=${AUCTION_PRICE}'))
          .to.eql('https://www.example.com/?p=${AUCTION_PRICE}');
      });
    });

    describe('createTrackPixelHtml', () => {
      it('keeps an encoded quote inside the src attribute', () => {
        const url = 'https://www.example.com/?x=&quot;onerror=alert(1)//';
        const container = document.createElement('div');

        // This browser-level assertion, added by a bot, documents that character references do not create attributes.
        container.innerHTML = utils.createTrackPixelHtml(url);
        const pixel = container.querySelector('img');
        expect(pixel.getAttribute('src')).to.equal('https://www.example.com/?x="onerror=alert(1)//');
        expect(pixel.hasAttribute('onerror')).to.be.false;
      });

      it('escapes encoded quotes in the url', () => {
        const url = 'https://www.example.com/?x="test"';

        expect(utils.createTrackPixelHtml(url)).to.contain('src="https://www.example.com/?x=%22test%22"');
      });

      it('lets the browser decode character references in tracker URLs', () => {
        const cases = [
          ['&', '&'],
          ['&amp;', '&'],
          ['&#38;', '&'],
          ['&#038;', '&'],
          ['&#x26;', '&'],
          ['&#x026;', '&'],
          ['&quot;', '"'],
          ['&#34;', '"']
        ];

        cases.forEach(([entity, expected]) => {
          const container = document.createElement('div');
          container.innerHTML = utils.createTrackPixelHtml(`https://www.example.com/?x=${entity}`);
          expect(container.querySelector('img').getAttribute('src')).to.equal(`https://www.example.com/?x=${expected}`);
        });
      });

      // encodeMacroURI is the encoder used for ORTB banner responses, where the pixel markup
      // is prepended to the creative (libraries/ortbConverter/processors/banner.js).
      describe('when called with encodeMacroURI', () => {
        function render(url) {
          const container = document.createElement('div');
          container.innerHTML = utils.createTrackPixelHtml(url, encodeMacroURI);
          return container;
        }

        it('emits only the wrapper and the pixel when a macro contains a tag', () => {
          const container = render('https://www.example.com/px?p=${x"><script>0<!--}');
          expect(Array.from(container.querySelectorAll('*')).map((el) => el.tagName)).to.eql(['DIV', 'IMG']);
        });

        it('does not let a macro add attributes to the pixel', () => {
          const container = render('https://www.example.com/px?p=${x" hidden}');
          expect(container.querySelector('img').getAttributeNames()).to.eql(['src']);
        });

        it('keeps the entire url inside the src attribute', () => {
          const url = 'https://www.example.com/px?p=${x"><b>}';
          const src = render(url).querySelector('img').getAttribute('src');
          expect(decodeURIComponent(src)).to.equal(url);
        });

        it('leaves a standard macro substitutable in the emitted markup', () => {
          const markup = utils.createTrackPixelHtml('https://www.example.com/px?p=${AUCTION_PRICE}', encodeMacroURI);
          expect(markup).to.contain('src="https://www.example.com/px?p=${AUCTION_PRICE}"');
        });
      });
    });
  });

  describe('insertElement', function () {
    let doc;

    beforeEach(function () {
      doc = document.implementation.createHTMLDocument('insertElementTest');
    });

    it('returns a node at the top of the target by default', function () {
      const toInsert = doc.createElement('div');
      const target = doc.getElementsByTagName('body')[0];
      const inserted = utils.insertElement(toInsert, doc, 'body');
      expect(inserted).to.equal(target.firstChild);
    });

    it('returns a node at bottom of target if 4th argument is true', function () {
      const toInsert = doc.createElement('div');
      const target = doc.getElementsByTagName('html')[0];
      const inserted = utils.insertElement(toInsert, doc, 'html', true);
      expect(inserted).to.equal(target.lastChild);
    });

    it('returns a node at top of the head if no target is given', function () {
      const toInsert = doc.createElement('div');
      const target = doc.getElementsByTagName('head')[0];
      const inserted = utils.insertElement(toInsert, doc);
      expect(inserted).to.equal(target.firstChild);
    });
  });

  describe('isSafariBrowser', function () {
    let userAgentStub;
    let userAgent;

    before(function () {
      userAgentStub = sinon.stub(navigator, 'userAgent').get(function () {
        return userAgent;
      });
    });

    after(function () {
      userAgentStub.restore();
    });

    it('properly detects safari', function () {
      userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_7_5) AppleWebKit/536.25 (KHTML, like Gecko) Version/6.0 Safari/536.25';
      expect(utils.isSafariBrowser()).to.equal(true);
    });
    it('does not flag Chrome on MacOS', function () {
      userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_3) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/80.0.3987.163 Safari/537.36';
      expect(utils.isSafariBrowser()).to.equal(false);
    });
    it('does not flag Chromium', function () {
      userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/124.0.0.0 Safari/537.36';
      expect(utils.isSafariBrowser()).to.equal(false);
    });
    it('does not flag Chrome iOS', function () {
      userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/80.0.3987.95 Mobile/15E148 Safari/604.1';
      expect(utils.isSafariBrowser()).to.equal(false);
    });
    it('does not flag Firefox iOS', function () {
      userAgent = 'Mozilla/5.0 (iPhone; CPU OS 13_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/23.0  Mobile/15E148 Safari/605.1.15';
      expect(utils.isSafariBrowser()).to.equal(false);
    });
    it('does not flag Windows Edge', function () {
      userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.74 Safari/537.36 Edg/79.0.309.43';
      expect(utils.isSafariBrowser()).to.equal(false);
    });
  });

  describe('isFirefoxBrowser', function () {
    let userAgentStub;
    let userAgent;

    before(function () {
      userAgentStub = sinon.stub(navigator, 'userAgent').get(function () {
        return userAgent;
      });
    });

    after(function () {
      userAgentStub.restore();
    });

    it('properly detects Firefox on desktop', function () {
      userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:125.0) Gecko/20100101 Firefox/125.0';
      expect(utils.isFirefoxBrowser()).to.equal(true);
    });

    it('properly detects Firefox on iOS', function () {
      userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/125.0 Mobile/15E148 Safari/605.1.15';
      expect(utils.isFirefoxBrowser()).to.equal(true);
    });

    it('does not flag Safari', function () {
      userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_7_5) AppleWebKit/536.25 (KHTML, like Gecko) Version/6.0 Safari/536.25';
      expect(utils.isFirefoxBrowser()).to.equal(false);
    });
  });

  describe('isChromeIOSBrowser', function () {
    let userAgentStub;
    let userAgent;

    before(function () {
      userAgentStub = sinon.stub(navigator, 'userAgent').get(function () {
        return userAgent;
      });
    });

    after(function () {
      userAgentStub.restore();
    });

    it('properly detects Chrome on iOS', function () {
      userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/80.0.3987.95 Mobile/15E148 Safari/604.1';
      expect(utils.isChromeIOSBrowser()).to.equal(true);
    });

    it('does not flag Chrome on desktop', function () {
      userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';
      expect(utils.isChromeIOSBrowser()).to.equal(false);
    });

    it('does not flag Opera on desktop', function () {
      userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36 OPR/130.0.0.0';
      expect(utils.isChromeIOSBrowser()).to.equal(false);
    });
  });

  describe('mergeDeep', function() {
    it('properly merge objects that share same property names', function() {
      const object1 = {
        propA: {
          subPropA: 'abc'
        }
      };
      const object2 = {
        propA: {
          subPropB: 'def'
        }
      };

      const resultWithoutMergeDeep = Object.assign({}, object1, object2);
      expect(resultWithoutMergeDeep).to.deep.equal({
        propA: {
          subPropB: 'def'
        }
      });

      const resultWithMergeDeep = utils.mergeDeep({}, object1, object2);
      expect(resultWithMergeDeep).to.deep.equal({
        propA: {
          subPropA: 'abc',
          subPropB: 'def'
        }
      });
    });

    it('properly merge objects that have different depths', function() {
      const object1 = {
        depth0_A: {
          depth1_A: {
            depth2_A: 123
          }
        }
      };
      const object2 = {
        depth0_A: {
          depth1_A: {
            depth2_B: {
              depth3_A: {
                depth4_A: 'def'
              }
            }
          },
          depth1_B: 'abc'
        }
      };
      const object3 = {
        depth0_B: 456
      };

      const result = utils.mergeDeep({}, object1, object2, object3);
      expect(result).to.deep.equal({
        depth0_A: {
          depth1_A: {
            depth2_A: 123,
            depth2_B: {
              depth3_A: {
                depth4_A: 'def'
              }
            }
          },
          depth1_B: 'abc'
        },
        depth0_B: 456
      });
    });

    it('properly merge objects with various property types', function() {
      const object1 = {
        depth0_A: {
          depth1_A: ['a', 'b', 'c'],
          depth1_B: 'abc',
          depth1_C: 123
        }
      };
      const object2 = {
        depth0_A: {
          depth1_A: ['d', 'e', 'f'],
          depth1_D: true,
        }
      };

      const result = utils.mergeDeep({}, object1, object2);
      expect(result).to.deep.equal({
        depth0_A: {
          depth1_A: ['a', 'b', 'c', 'd', 'e', 'f'],
          depth1_B: 'abc',
          depth1_C: 123,
          depth1_D: true,
        }
      });
    });
  });

  describe('deepEqual', function() {
    it('should return "true" if comparing the same object', function() {
      const obj1 = {
        banner: {
          sizeConfig: [
            { minViewPort: [0, 0], sizes: [] },
            { minViewPort: [1000, 0], sizes: [[1000, 300], [1000, 90], [970, 250], [970, 90], [728, 90]] },
          ],
        },
      };
      const obj2 = obj1;
      expect(utils.deepEqual(obj1, obj2)).to.equal(true);
    });
    it('should return "true" if two deeply nested objects are equal', function() {
      const obj1 = {
        banner: {
          sizeConfig: [
            { minViewPort: [0, 0], sizes: [] },
            { minViewPort: [1000, 0], sizes: [[1000, 300], [1000, 90], [970, 250], [970, 90], [728, 90]] },
          ],
        },
      };
      const obj2 = {
        banner: {
          sizeConfig: [
            { minViewPort: [0, 0], sizes: [] },
            { minViewPort: [1000, 0], sizes: [[1000, 300], [1000, 90], [970, 250], [970, 90], [728, 90]] },
          ],
        },
      };
      expect(utils.deepEqual(obj1, obj2)).to.equal(true);
    });
    it('should return "true" if comparting the same primitive values', function() {
      const primitive1 = 'Prebid.js';
      const primitive2 = 'Prebid.js';
      expect(utils.deepEqual(primitive1, primitive2)).to.equal(true);
    });
    it('should return "false" if comparing two different primitive values', function() {
      const primitive1 = 12;
      const primitive2 = 123;
      expect(utils.deepEqual(primitive1, primitive2)).to.equal(false);
    });
    it('should return "false" if comparing two different deeply nested objects', function() {
      const obj1 = {
        banner: {
          sizeConfig: [
            { minViewPort: [0, 0], sizes: [] },
            { minViewPort: [1000, 0], sizes: [[1000, 300], [1000, 90], [970, 250], [970, 90], [728, 90]] },
          ],
        },
      };
      const obj2 = {
        banner: {
          sizeConfig: [
            { minViewPort: [0, 0], sizes: [] },
            { minViewPort: [1000, 0], sizes: [[1000, 300], [728, 90]] },
          ],
        },
      };
      expect(utils.deepEqual(obj1, obj2)).to.equal(false);
    });
    it('should check types if {matchTypes: true}', () => {
      function Typed(obj) {
        Object.assign(this, obj);
      }
      const obj = { key: 'value' };
      expect(deepEqual({ outer: obj }, { outer: new Typed(obj) }, { checkTypes: true })).to.be.false;
    });
    it('should work when adding properties to the prototype of Array', () => {
      // eslint-disable-next-line no-extend-native
      Array.prototype.unitTestTempProp = 'testing';
      try {
        expect(deepEqual([], [])).to.be.true;
      } finally {
        delete Array.prototype.unitTestTempProp;
      }
    });

    describe('cyrb53Hash', function() {
      it('should return the same hash for the same string', function() {
        const stringOne = 'string1';
        expect(utils.cyrb53Hash(stringOne)).to.equal(utils.cyrb53Hash(stringOne));
      });
      it('should return a different hash for the same string with different seeds', function() {
        const stringOne = 'string1';
        expect(utils.cyrb53Hash(stringOne, 1)).to.not.equal(utils.cyrb53Hash(stringOne, 2));
      });
      it('should return a different hash for different strings with the same seed', function() {
        const stringOne = 'string1';
        const stringTwo = 'string2';
        expect(utils.cyrb53Hash(stringOne)).to.not.equal(utils.cyrb53Hash(stringTwo));
      });
      it('should return a string value, not a number', function() {
        const stringOne = 'string1';
        expect(typeof utils.cyrb53Hash(stringOne)).to.equal('string');
      });
    });
  });

  describe('waitForElementToLoad', () => {
    let element;
    let callbacks;

    function callback() {
      callbacks++;
    }

    function delay(delay = 0) {
      return new Promise((resolve) => {
        window.setTimeout(resolve, delay);
      });
    }

    beforeEach(() => {
      callbacks = 0;
      element = window.document.createElement('div');
    });

    it('should respect timeout if set', () => {
      waitForElementToLoad(element, 50).then(callback);
      return delay(60).then(() => {
        expect(callbacks).to.equal(1);
      });
    });

    ['load', 'error'].forEach((event) => {
      it(`should complete on '${event} event'`, () => {
        waitForElementToLoad(element).then(callback);
        element.dispatchEvent(new Event(event));
        return delay().then(() => {
          expect(callbacks).to.equal(1);
        });
      });
    });
  });

  describe('getUnixTimestampFromNow', () => {
    let nowStub;
    afterEach(() => {
      nowStub?.restore();
    });

    it('correctly obtains unix timestamp', () => {
      const nowValue = new Date('2024-01-01').valueOf();
      nowStub = sinon.stub(Date, 'now').returns(nowValue);
      let val = utils.getUnixTimestampFromNow();
      expect(val).equal(nowValue);

      val = utils.getUnixTimestampFromNow(1);
      expect(val).equal(nowValue + (1000 * 60 * 60 * 24));

      val = utils.getUnixTimestampFromNow(1, 'd');
      expect(val).equal(nowValue + (1000 * 60 * 60 * 24));

      val = utils.getUnixTimestampFromNow(1, 'm');
      expect(val).equal(nowValue + (1000 * 60 * 60 * 24 / 1440));

      val = utils.getUnixTimestampFromNow(2, 'm');
      expect(val).equal(nowValue + (1000 * 60 * 60 * 24 * 2 / 1440));

      // any value that isn't 'm' or 'd' gets treated as Date.now();
      val = utils.getUnixTimestampFromNow(10, 'o');
      expect(val).equal(nowValue);
    });
  });

  describe('convertObjectToArray', () => {
    it('correctly converts object to array', () => {
      const obj = { key: 1, anotherKey: 'fred', third: ['fred'], fourth: { sub: { obj: 'test' } } };
      const array = utils.convertObjectToArray(obj);

      expect(JSON.stringify(array[0])).equal(JSON.stringify({ 'key': 1 }));
      expect(JSON.stringify(array[1])).equal(JSON.stringify({ 'anotherKey': 'fred' }));
      expect(JSON.stringify(array[2])).equal(JSON.stringify({ 'third': ['fred'] }));
      expect(JSON.stringify(array[3])).equal(JSON.stringify({ 'fourth': { sub: { obj: 'test' } } }));
      expect(array.length).to.equal(4);
    });
  });

  describe('setScriptAttributes', () => {
    it('correctly adds attributes from an object', () => {
      const script = document.createElement('script');
      const attrs = {
        'data-first_prop': '1',
        'data-second_prop': 'b',
        'id': 'newId'
      };
      script.id = 'oldId';
      utils.setScriptAttributes(script, attrs);
      expect(script.dataset['first_prop']).to.equal('1');
      expect(script.dataset.second_prop).to.equal('b');
      expect(script.id).to.equal('newId');
    });
  });

  describe('safeJSONParse', () => {
    it('correctly encodes valid input', () => {
      const jsonObj = {
        key1: 'val1',
        key2: {
          key3: 100,
          key4: true
        }
      };
      const result = utils.safeJSONEncode(jsonObj);
      expect(result).to.equal(`{"key1":"val1","key2":{"key3":100,"key4":true}}`);
    });
    it('return empty string for stringify errors', () => {
      const jsonObj = { k: 2n };
      const result = utils.safeJSONEncode(jsonObj);
      expect(result).to.equal('');
    });
  });

  describe('isGzipCompressionSupported', () => {
    it('keeps returning the same promise after the probe settles', async () => {
      const first = isGzipCompressionSupported();
      expect(isGzipCompressionSupported()).to.equal(first);
      await first;
      expect(isGzipCompressionSupported()).to.equal(first);
    });

    // The probe starts at module evaluation. Each fixture needs a separate module instance.
    describe('round trip', () => {
      let originals;
      beforeEach(() => {
        originals = { CompressionStream: window.CompressionStream, DecompressionStream: window.DecompressionStream };
        window.CompressionStream = sinon.stub().callsFake(() => new TransformStream());
        window.DecompressionStream = sinon.stub().callsFake(() => new TransformStream());
      });

      afterEach(() => {
        Object.entries(originals).forEach(([name, value]) => {
          if (value === undefined) delete window[name];
          else window[name] = value;
        });
      });

      async function checkProbe({ isGzipCompressionSupported: supported }, expected) {
        const first = supported();
        expect(await first).to.equal(expected);
        expect(supported()).to.equal(first);
        sinon.assert.calledOnceWithExactly(window.CompressionStream, 'gzip');
      }

      it('caches a positive result when the probe text survives both streams', async () => {
        await checkProbe(await import('../../src/utils/gzip.js?round-trip'), true);
        sinon.assert.calledOnceWithExactly(window.DecompressionStream, 'gzip');
      });

      it('caches a negative result when decompression returns different text', async () => {
        window.DecompressionStream.callsFake(() => new TransformStream({ transform() {} }));
        await checkProbe(await import('../../src/utils/gzip.js?mismatch'), false);
        sinon.assert.calledOnceWithExactly(window.DecompressionStream, 'gzip');
      });

      it('caches a negative result when the compression constructor throws', async () => {
        window.CompressionStream.throws(new Error('Compression failed'));
        await checkProbe(await import('../../src/utils/gzip.js?unsupported'), false);
        sinon.assert.notCalled(window.DecompressionStream);
      });
    });
  });

  describe('compressDataWithGZip', () => {
    let originalCompressionStream;

    beforeEach(() => {
      originalCompressionStream = global.CompressionStream;
      global.CompressionStream = class {
        constructor(type) {
          if (type !== 'gzip') {
            throw new Error('Unsupported compression type');
          }
          this.readable = new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3, 4]));
              controller.close();
            }
          });
          this.writable = new WritableStream();
        }
      };
    });

    afterEach(() => {
      if (originalCompressionStream) {
        global.CompressionStream = originalCompressionStream;
      } else {
        delete global.CompressionStream;
      }
    });

    it('should compress data correctly when CompressionStream is available', async () => {
      const data = JSON.stringify({ test: 'data' });
      const compressedData = await compressDataWithGZip(data);

      expect(compressedData).to.be.instanceOf(Uint8Array);
      expect(compressedData.length).to.be.greaterThan(0);
      expect(compressedData).to.deep.equal(new Uint8Array([1, 2, 3, 4]));
    });

    it('should handle non-string input by stringifying it', async () => {
      const nonStringData = { test: 'data' };
      const compressedData = await compressDataWithGZip(nonStringData);

      expect(compressedData).to.be.instanceOf(Uint8Array);
      expect(compressedData.length).to.be.greaterThan(0);
      expect(compressedData).to.deep.equal(new Uint8Array([1, 2, 3, 4]));
    });
  });
});

describe('memoize', () => {
  let fn;

  beforeEach(() => {
    fn = sinon.stub().callsFake(function() {
      return Array.from(arguments);
    });
  });

  it('delegates to fn', () => {
    expect(memoize(fn)('one', 'two')).to.eql(['one', 'two']);
  });

  it('caches result after first call, if first argument is the same', () => {
    const mem = memoize(fn);
    mem('one', 'two');
    expect(mem('one', 'three')).to.eql(['one', 'two']);
    expect(fn.callCount).to.equal(1);
  });

  it('delegates again when the first argument changes', () => {
    const mem = memoize(fn);
    mem('one', 'two');
    expect(mem('two', 'one')).to.eql(['two', 'one']);
    expect(fn.callCount).to.eql(2);
  });

  it('can clear cache with .clear', () => {
    const mem = memoize(fn);
    mem('arg');
    mem.clear();
    expect(mem('arg')).to.eql(['arg']);
    expect(fn.callCount).to.equal(2);
  });

  it('can invalidate specific items with invalidate', () => {
    const mem = memoize(fn, (a, b) => `${a}:${b}`);
    mem('arg1', 'arg2');
    mem.invalidate('arg1', 'arg2');
    mem('arg1', 'arg2');
    expect(fn.callCount).to.equal(2);
  });

  it('allows setting cache keys', () => {
    const mem = memoize(fn, (...args) => args.join(','));
    mem('one', 'two');
    mem('one', 'three');
    expect(mem('one', 'three')).to.eql(['one', 'three']);
    expect(fn.callCount).to.eql(2);
  });

  describe('binarySearch', () => {
    [
      {
        arr: [],
        tests: [
          ['any', 0]
        ]
      },
      {
        arr: [10],
        tests: [
          [5, 0],
          [10, 0],
          [20, 1],
        ],
      },
      {
        arr: [10, 20, 30, 30, 40],
        tests: [
          [5, 0],
          [15, 1],
          [10, 0],
          [30, 2],
          [35, 4],
          [40, 4],
          [100, 5]
        ]
      }
    ].forEach(({ arr, tests }) => {
      describe(`on ${arr}`, () => {
        tests.forEach(([el, pos]) => {
          it(`finds index for ${el} => ${pos}`, () => {
            expect(binarySearch(arr, el)).to.equal(pos);
          });
        });
      });
    });
  });
});

describe('getWinDimensions', () => {
  let clock;

  beforeEach(() => {
    clock = sinon.useFakeTimers({ now: new Date() });
  });

  afterEach(() => {
    clock.restore();
  });

  it('should cache values for the rest of the task, however long it takes, and clear them once it ends', async () => {
    layoutEpoch.endLayoutEpoch();
    const resetWinDimensionsSpy = sinon.spy(winDimensions.internal.winDimensions, 'reset');
    try {
      expect(getWinDimensions().innerHeight).to.exist;
      clock.tick(100);
      expect(getWinDimensions().innerHeight).to.exist;
      sinon.assert.notCalled(resetWinDimensionsSpy);
      await Promise.resolve();
      sinon.assert.calledOnce(resetWinDimensionsSpy);
    } finally {
      resetWinDimensionsSpy.restore();
    }
  });
});

describe('polite sync helpers', () => {
  let originalScheduler;
  let originalRequestIdleCallback;
  let originalFetch;
  let originalRequest;

  beforeEach(() => {
    originalScheduler = window.scheduler;
    originalRequestIdleCallback = window.requestIdleCallback;
    originalFetch = window.fetch;
    originalRequest = window.Request;
    window.scheduler = undefined;
    window.requestIdleCallback = undefined;
    window.fetch = sinon.stub().returns(Promise.resolve());
    window.Request = function (url, opts) {
      this.url = url;
      this.opts = opts;
    };
  });

  afterEach(() => {
    window.scheduler = originalScheduler;
    window.requestIdleCallback = originalRequestIdleCallback;
    window.fetch = originalFetch;
    window.Request = originalRequest;
  });

  it('uses keepalive fetch for politeTriggerPixel', () => {
    utils.politeTriggerPixel('http://example.com/pixel');
    expect(window.fetch.calledOnce).to.equal(true);
    expect(window.fetch.getCall(0).args[0].opts).to.include({
      method: 'GET',
      mode: 'no-cors',
      credentials: 'include',
      keepalive: true
    });
  });

  it('omits credentials when requested for politeTriggerPixel', () => {
    utils.politeTriggerPixel('http://example.com/pixel', 'omit');
    expect(window.fetch.calledOnce).to.equal(true);
    expect(window.fetch.getCall(0).args[0].opts).to.include({
      method: 'GET',
      mode: 'no-cors',
      credentials: 'omit',
      keepalive: true
    });
  });

  it('skips the image fallback for an omit beacon when the keepalive fetch fails', async () => {
    window.fetch = sinon.stub().callsFake(() => Promise.reject(new Error('network')));
    const imageSpy = sinon.spy(window, 'Image');
    utils.politeTriggerPixel('http://example.com/pixel', 'omit');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const fellBack = imageSpy.called;
    imageSpy.restore();
    expect(fellBack).to.equal(false); // no <img> => the cookieless guarantee holds even on fetch failure
  });

  it('falls back to an image pixel for the default include beacon when the keepalive fetch fails', async () => {
    window.fetch = sinon.stub().callsFake(() => Promise.reject(new Error('network')));
    const imageSpy = sinon.spy(window, 'Image');
    utils.politeTriggerPixel('http://example.com/pixel');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const fellBack = imageSpy.called;
    imageSpy.restore();
    expect(fellBack).to.equal(true); // default behavior preserved byte-for-byte
  });

  it('skips the image fallback for an omit beacon when Request is unavailable', () => {
    window.Request = undefined;
    const imageSpy = sinon.spy(window, 'Image');
    utils.politeTriggerPixel('http://example.com/pixel', 'omit');
    const fellBack = imageSpy.called;
    imageSpy.restore();
    expect(fellBack).to.equal(false);
  });

  it('does not set a referrer policy on the politeTriggerPixel request by default', () => {
    utils.politeTriggerPixel('http://example.com/pixel');
    expect(window.fetch.getCall(0).args[0].opts).to.not.have.property('referrerPolicy');
  });

  it('does not attempt fetch when Request is unavailable', () => {
    window.Request = undefined;
    utils.politeTriggerPixel('http://example.com/pixel');
    expect(window.fetch.called).to.equal(false);
  });
});
