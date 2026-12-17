import * as refererDetection from 'src/refererDetection.js';
import { config } from 'src/config.js';
import { growthCodeRtdProvider, storage } from '../../../modules/growthCodeRtdProvider.js';
import sinon from 'sinon';
import * as ajaxLib from 'src/ajax.js';

const sampleConfig = {
  name: 'growthCodeRtd',
  waitForIt: true,
  params: {
    pid: 'TEST01',
  }
};

describe('growthCodeRtdProvider', function() {
  beforeEach(function() {
    config.resetConfig();
  });

  afterEach(function () {
  });

  describe('growthCodeRtdSubmodule', function() {
    it('test bad config instantiates', function () {
      const ajaxStub = sinon.stub(ajaxLib, 'ajaxBuilder').callsFake(() => {
        return (url, cbObj) => {
          cbObj.success('{"status":"ok","version":"1.0.0","results":1,"items":[{"bidder":"client_a","attachment_point":"data","parameters":"{\\"client_a\\":{\\"user\\":{\\"ext\\":{\\"data\\":{\\"eids\\":[{\\"source\\":\\"\\",\\"uids\\":[{\\"id\\":\\"4254074976bb6a6d970f5f693bd8a75c\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemmd5\\"}},{\\"id\\":\\"d0ee291572ffcfba0bf7edb2b1c90ca7c32d255e5040b8b50907f5963abb1898\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemsha256\\"}}]}]}}}}}"}],"expires_at":1685029931}');
        };
      });
      expect(growthCodeRtdProvider.init(null, null)).to.equal(false);
      ajaxStub.restore();
    });
    it('successfully instantiates', function () {
      const ajaxStub = sinon.stub(ajaxLib, 'ajaxBuilder').callsFake(() => {
        return (url, cbObj) => {
          cbObj.success('{"status":"ok","version":"1.0.0","results":1,"items":[{"bidder":"client_a","attachment_point":"data","parameters":"{\\"client_a\\":{\\"user\\":{\\"ext\\":{\\"data\\":{\\"eids\\":[{\\"source\\":\\"\\",\\"uids\\":[{\\"id\\":\\"4254074976bb6a6d970f5f693bd8a75c\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemmd5\\"}},{\\"id\\":\\"d0ee291572ffcfba0bf7edb2b1c90ca7c32d255e5040b8b50907f5963abb1898\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemsha256\\"}}]}]}}}}}"}],"expires_at":1685029931}');
        };
      });
      expect(growthCodeRtdProvider.init(sampleConfig, null)).to.equal(true);
      ajaxStub.restore();
    });
    it('successfully instantiates (cached)', function () {
      const ajaxStub = sinon.stub(ajaxLib, 'ajaxBuilder').callsFake(() => {
        return (url, cbObj) => {
          cbObj.success('{"status":"ok","version":"1.0.0","results":1,"items":[{"bidder":"client_a","attachment_point":"data","parameters":"{\\"client_a\\":{\\"user\\":{\\"ext\\":{\\"data\\":{\\"eids\\":[{\\"source\\":\\"\\",\\"uids\\":[{\\"id\\":\\"4254074976bb6a6d970f5f693bd8a75c\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemmd5\\"}},{\\"id\\":\\"d0ee291572ffcfba0bf7edb2b1c90ca7c32d255e5040b8b50907f5963abb1898\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemsha256\\"}}]}]}}}}}"}],"expires_at":1685029931}');
        };
      });
      const localStoreItem = '[{"bidder":"client_a","attachment_point":"data","parameters":"{\\"client_a\\":{\\"user\\":{\\"ext\\":{\\"data\\":{\\"eids\\":[{\\"source\\":\\"\\",\\"uids\\":[{\\"id\\":\\"4254074976bb6a6d970f5f693bd8a75c\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemmd5\\"}},{\\"id\\":\\"d0ee291572ffcfba0bf7edb2b1c90ca7c32d255e5040b8b50907f5963abb1898\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemsha256\\"}}]}]}}}}}"}]';
      expect(growthCodeRtdProvider.callServer(sampleConfig, localStoreItem, '1965949885', null)).to.equal(true);
      ajaxStub.restore();
    });
    it('successfully instantiates (cached,expire)', function () {
      const ajaxStub = sinon.stub(ajaxLib, 'ajaxBuilder').callsFake(() => {
        return (url, cbObj) => {
          cbObj.success('{"status":"ok","version":"1.0.0","results":1,"items":[{"bidder":"client_a","attachment_point":"data","parameters":"{\\"client_a\\":{\\"user\\":{\\"ext\\":{\\"data\\":{\\"eids\\":[{\\"source\\":\\"\\",\\"uids\\":[{\\"id\\":\\"4254074976bb6a6d970f5f693bd8a75c\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemmd5\\"}},{\\"id\\":\\"d0ee291572ffcfba0bf7edb2b1c90ca7c32d255e5040b8b50907f5963abb1898\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemsha256\\"}}]}]}}}}}"}],"expires_at":1685029931}');
        };
      });
      const localStoreItem = '[{"bidder":"client_a","attachment_point":"data","parameters":"{\\"client_a\\":{\\"user\\":{\\"ext\\":{\\"data\\":{\\"eids\\":[{\\"source\\":\\"\\",\\"uids\\":[{\\"id\\":\\"4254074976bb6a6d970f5f693bd8a75c\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemmd5\\"}},{\\"id\\":\\"d0ee291572ffcfba0bf7edb2b1c90ca7c32d255e5040b8b50907f5963abb1898\\",\\"atype\\":3,\\"ext\\":{\\"stype\\":\\"hemsha256\\"}}]}]}}}}}"}]';
      expect(growthCodeRtdProvider.callServer(sampleConfig, localStoreItem, '1679188732', null)).to.equal(true);
      ajaxStub.restore();
    });

    it('test no items response', function () {
      const ajaxStub = sinon.stub(ajaxLib, 'ajaxBuilder').callsFake(() => {
        return (url, cbObj) => {
          cbObj.success('{}');
        };
      });
      expect(growthCodeRtdProvider.callServer(sampleConfig, null, '1679188732', null)).to.equal(true);
      ajaxStub.restore();
    });

    it('ajax error response', function () {
      const ajaxStub = sinon.stub(ajaxLib, 'ajaxBuilder').callsFake(() => {
        return (url, cbObj) => {
          cbObj.error();
        };
      });
      expect(growthCodeRtdProvider.callServer(sampleConfig, null, '1679188732', null)).to.equal(true);
      ajaxStub.restore();
    });

    it('test alterBid data merge into ortb2 data (bidder)', function() {
      const gcData =
        {
          'client_a':
            {
              'user':
                {
                  'ext':
                    {
                      'data':
                        {
                          'eids': [
                            {
                              'source': 'test.com',
                              'uids': [
                                {
                                  'id': '4254074976bb6a6d970f5f693bd8a75c',
                                  'atype': 3,
                                  'ext': { 'stype': 'hemmd5' }
                                }, {
                                  'id': 'd0ee291572ffcfba0bf7edb2b1c90ca7c32d255e5040b8b50907f5963abb1898',
                                  'atype': 3,
                                  'ext': {
                                    'stype': 'hemsha256'
                                  }
                                }
                              ]
                            }
                          ]
                        }
                    }
                }
            }
        };

      const payload = [
        {
          'bidder': 'client_a',
          'attachment_point': 'data',
          'parameters': JSON.stringify(gcData)
        }];

      const bidConfig = { ortb2Fragments: { bidder: {} } };
      growthCodeRtdProvider.addData(bidConfig, payload);

      expect(bidConfig.ortb2Fragments.bidder).to.deep.equal(gcData);
    });
  });
});

describe('growthCodeRtdProvider page URL', function () {
  let sandbox;
  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });
  afterEach(function () {
    sandbox.restore();
    config.resetConfig();
  });
  function stubFrameLocation() {
    sandbox.stub(refererDetection, 'getRefererInfo').returns({ frameLocation: 'https://frame.example/article?id=1', page: 'https://page.example/', ref: 'https://ref.example/' });
  }

  function sentUrl() {
    let sent;
    sandbox.stub(ajaxLib, 'qualifiedAjaxBuilder').returns((url) => { sent = url; });
    growthCodeRtdProvider.callServer({ pid: 'TEST01' }, null, NaN, null);
    return new URL(sent).searchParams.get('u');
  }

  it('sends refererInfo.frameLocation', function () {
    stubFrameLocation();
    expect(sentUrl()).to.equal('https://frame.example/article?id=1');
  });

  it('sends only the origin when transmitPageDetail is denied', function () {
    config.setConfig({ pageDetail: { reduce: true } });
    expect(sentUrl()).to.equal(window.location.origin + '/');
  });
});

describe('growthCodeRtdProvider server responses and cache', function () {
  const ITEMS = [{ bidder: 'client_a', attachment_point: 'data', parameters: JSON.stringify({ client_a: { user: { ext: { data: { seg: 1 } } } } }) }];
  let sandbox, stored, request;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    stored = {};
    sandbox.stub(storage, 'getDataFromLocalStorage').callsFake((key) => key in stored ? stored[key] : null);
    sandbox.stub(storage, 'setDataInLocalStorage').callsFake((key, value) => { stored[key] = value; });
    sandbox.stub(storage, 'removeDataFromLocalStorage').callsFake((key) => { delete stored[key]; });
    request = undefined;
    sandbox.stub(ajaxLib, 'qualifiedAjaxBuilder').returns((url, callbacks) => { request = { url, callbacks }; });
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('caches the items and expiry from a response with results', function () {
    growthCodeRtdProvider.callServer({ pid: 'TEST01' }, null, NaN, null);
    request.callbacks.success(JSON.stringify({ results: 1, items: ITEMS, expires_at: 2000000000 }));
    expect(JSON.parse(stored.gc_rtd_items)).to.deep.equal(ITEMS);
    expect(stored.gc_rtd_expires_at).to.equal(2000000000);
  });

  it('caches only the expiry when the response has no results', function () {
    growthCodeRtdProvider.callServer({ pid: 'TEST01' }, null, NaN, null);
    request.callbacks.success(JSON.stringify({ results: 0, expires_at: 2000000000 }));
    expect(stored).to.not.have.property('gc_rtd_items');
    expect(stored.gc_rtd_expires_at).to.equal(2000000000);
  });

  it('does not cache anything when the request fails', function () {
    growthCodeRtdProvider.callServer({ pid: 'TEST01' }, null, NaN, null);
    request.callbacks.error('network error');
    expect(stored).to.deep.equal({});
  });

  it('sends the gcid, the TCF consent string and a custom endpoint', function () {
    stored.gcid = 'gc-123';
    growthCodeRtdProvider.callServer({ pid: 'TEST01', url: 'https://gc.example/rtd?' }, null, NaN, { gdpr: { consentString: 'CONSENT' } });
    const url = new URL(request.url);
    expect(url.origin + url.pathname).to.equal('https://gc.example/rtd');
    expect(url.searchParams.get('pid')).to.equal('TEST01');
    expect(url.searchParams.get('gcid')).to.equal('gc-123');
    expect(url.searchParams.get('tcf')).to.equal('CONSENT');
  });

  it('drops an expired cache and requests fresh data', function () {
    stored.gc_rtd_items = JSON.stringify(ITEMS);
    stored.gc_rtd_expires_at = '1';
    growthCodeRtdProvider.callServer({ pid: 'TEST01' }, null, 1, null);
    expect(stored).to.not.have.property('gc_rtd_items');
    expect(stored).to.not.have.property('gc_rtd_expires_at');
    expect(request).to.exist;
  });

  it('does not request data while the cache is valid', function () {
    growthCodeRtdProvider.callServer({ pid: 'TEST01' }, ITEMS, 2000000000, null);
    expect(request).to.be.undefined;
  });

  it('init succeeds without a request when no pid is configured', function () {
    expect(growthCodeRtdProvider.init({ params: {} }, null)).to.equal(true);
    expect(request).to.be.undefined;
  });

  it('init ignores a cache that is not valid JSON and requests data', function () {
    stored.gc_rtd_items = '{not json';
    expect(growthCodeRtdProvider.init({ params: { pid: 'TEST01' } }, null)).to.equal(true);
    expect(request).to.exist;
  });

  it('getBidRequestData merges the cached items into the bidder ortb2 and calls back', function () {
    stored.gc_rtd_items = JSON.stringify(ITEMS);
    stored.gc_rtd_expires_at = '2000000000';
    growthCodeRtdProvider.init({ params: { pid: 'TEST01' } }, null);
    const reqBidsConfigObj = { ortb2Fragments: { bidder: {} } };
    const callback = sinon.spy();
    growthCodeRtdProvider.getBidRequestData(reqBidsConfigObj, callback, {}, {});
    expect(reqBidsConfigObj.ortb2Fragments.bidder).to.deep.equal({ client_a: { user: { ext: { data: { seg: 1 } } } } });
    expect(callback.calledOnce).to.equal(true);
  });
});
