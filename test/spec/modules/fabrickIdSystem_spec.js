import * as utils from '../../../src/utils.js';
import { server } from '../../mocks/xhr.js';
import * as refererDetection from '../../../src/refererDetection.js';
import { config } from '../../../src/config.js';

import { fabrickIdSubmodule, appendUrl } from 'modules/fabrickIdSystem.js';

const defaultConfigParams = {
  apiKey: '123',
  e: 'abc',
  p: ['def', 'hij'],
  url: 'http://localhost:9999/test/mocks/fabrickId.json?'
};
const responseHeader = { 'Content-Type': 'application/json' };

describe('Fabrick ID System', function() {
  let logErrorStub;
  let sandbox;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    logErrorStub = sandbox.stub(utils, 'logError');
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('should log an error if no configParams were passed into getId', function () {
    fabrickIdSubmodule.getId();
    expect(logErrorStub.calledOnce).to.be.true;
  });

  it('should error on json parsing', function() {
    const submoduleCallback = fabrickIdSubmodule.getId({
      name: 'fabrickId',
      params: defaultConfigParams
    }).callback;
    const callBackSpy = sinon.spy();
    submoduleCallback(callBackSpy);
    const request = server.requests[0];
    request.respond(
      200,
      responseHeader,
      '] this is not json {'
    );
    expect(callBackSpy.calledOnce).to.be.true;
    expect(logErrorStub.calledOnce).to.be.true;
  });

  it('should truncate the params', function() {
    let r = '';
    for (let i = 0; i < 1500; i++) {
      r += 'r';
    }
    const configParams = Object.assign({}, defaultConfigParams, {
      refererInfo: {
        topmostLocation: r,
        stack: ['s-0'],
        canonicalUrl: 'cu-0'
      }
    });
    const submoduleCallback = fabrickIdSubmodule.getId({
      name: 'fabrickId',
      params: configParams
    }).callback;
    const callBackSpy = sinon.spy();
    submoduleCallback(callBackSpy);
    const request = server.requests[0];
    r = '';
    for (let i = 0; i < 1000 - 3; i++) {
      r += 'r';
    }
    expect(request.url).to.match(new RegExp(`r=${r}&r=`));
    request.respond(
      200,
      responseHeader,
      JSON.stringify({})
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  [[true, 'lmt=1'], [false, 'lmt=0'], ['1', 'lmt=1'], [0, 'lmt=0']].forEach(([lmt, expected]) => {
    it(`should send lmt ${JSON.stringify(lmt)} as ${expected}`, function() {
      fabrickIdSubmodule.getId({
        name: 'fabrickId',
        params: Object.assign({}, defaultConfigParams, { lmt })
      }).callback(sinon.spy());
      expect(server.requests[0].url).to.match(new RegExp(`[?&]${expected}(&|$)`));
    });
  });

  it('should URL-encode a config value with reserved characters as one parameter', function() {
    const value = 'a&b=c#d e+f';
    fabrickIdSubmodule.getId({
      name: 'fabrickId',
      params: Object.assign({}, defaultConfigParams, { '1pd': value })
    }).callback(sinon.spy());
    const params = new URL(server.requests[0].url).searchParams;
    expect(params.getAll('1pd')).to.deep.equal([value]);
    expect(params.has('b')).to.be.false;
    expect(params.get('apiKey')).to.equal('123');
    expect(params.get('e')).to.equal('abc');
  });

  it('should URL-encode each element of an array config value', function() {
    fabrickIdSubmodule.getId({
      name: 'fabrickId',
      params: Object.assign({}, defaultConfigParams, { p: ['x&y', 'z#1', 7] })
    }).callback(sinon.spy());
    const params = new URL(server.requests[0].url).searchParams;
    expect(params.getAll('p')).to.deep.equal(['x&y', 'z#1', '7']);
    expect(params.has('y')).to.be.false;
    expect(params.getAll('r').length).to.be.above(0);
  });

  it('should complete successfully', function() {
    const configParams = Object.assign({}, defaultConfigParams, {
      refererInfo: {
        topmostLocation: 'r-0',
        stack: ['s-0'],
        canonicalUrl: 'cu-0'
      }
    });
    const submoduleCallback = fabrickIdSubmodule.getId({
      name: 'fabrickId',
      params: configParams
    }).callback;
    const callBackSpy = sinon.spy();
    submoduleCallback(callBackSpy);
    const request = server.requests[0];
    expect(request.url).to.match(/r=r-0&r=s-0&r=cu-0&r=http/);
    request.respond(
      200,
      responseHeader,
      JSON.stringify({})
    );
    expect(callBackSpy.calledOnce).to.be.true;
  });

  it('should send refererInfo.frameLocation as the last referrer', function() {
    const getRefererInfo = refererDetection.getRefererInfo;
    sandbox.stub(refererDetection, 'getRefererInfo').callsFake((params) => ({ ...getRefererInfo(params), frameLocation: 'https://frame.example/f' }));
    const configParams = Object.assign({}, defaultConfigParams, {
      refererInfo: {
        topmostLocation: 'r-0',
        stack: ['s-0'],
        canonicalUrl: 'cu-0'
      }
    });
    fabrickIdSubmodule.getId({
      name: 'fabrickId',
      params: configParams
    }).callback(sinon.spy());
    expect(server.requests[0].url).to.match(new RegExp(`r=r-0&r=s-0&r=cu-0&r=${encodeURIComponent('https://frame.example/f')}$`));
  });

  it('should send only the origin of the frame location when transmitPageDetail is denied', function() {
    config.setConfig({ pageDetail: { reduce: true } });
    try {
      fabrickIdSubmodule.getId({
        name: 'fabrickId',
        params: defaultConfigParams
      }).callback(sinon.spy());
      const refs = new URL(server.requests[0].url).searchParams.getAll('r');
      expect(refs).to.not.include(window.location.href);
      expect(refs).to.include(`${window.location.origin}/`);
    } finally {
      config.setConfig({ pageDetail: { reduce: false } });
    }
  });

  it('should truncate 2', function() {
    const configParams = {
      maxUrlLen: 10,
      maxRefLen: 5,
      maxSpaceAvailable: 2
    };

    let url = appendUrl('', 'r', '123', configParams);
    expect(url).to.equal('&r=12');

    url = appendUrl('12345', 'r', '678', configParams);
    expect(url).to.equal('12345&r=67');

    url = appendUrl('12345678', 'r', '9', configParams);
    expect(url).to.equal('12345678');

    configParams.maxRefLen = 8;
    url = appendUrl('', 'r', '1234&', configParams);
    expect(url).to.equal('&r=1234');

    url = appendUrl('', 'r', '123&', configParams);
    expect(url).to.equal('&r=123');

    url = appendUrl('', 'r', '12&', configParams);
    expect(url).to.equal('&r=12%26');

    url = appendUrl('', 'r', '1&&', configParams);
    expect(url).to.equal('&r=1%26');
  });
});
