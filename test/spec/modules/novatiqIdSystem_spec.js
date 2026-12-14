import { novatiqIdSubmodule } from 'modules/novatiqIdSystem.js';
import 'src/utils.js';
import * as refererDetection from 'src/refererDetection.js';
import { config } from 'src/config.js';
import { server } from 'test/mocks/xhr.js';

describe('novatiqIdSystem', function () {
  const urlParams = {
    novatiqId: 'snowflake',
    useStandardUuid: false,
    useSspId: true,
    useSspHost: true
  };

  describe('getSrcId', function() {
    it('getSrcId should set srcId value to 000 due to undefined parameter in config section', function() {
      const config = { params: { } };
      const configParams = config.params || {};
      const response = novatiqIdSubmodule.getSrcId(configParams, urlParams);
      expect(response).to.eq('000');
    });

    it('getSrcId should set srcId value to 000 due to missing value in config section', function() {
      const config = { params: { sourceid: '' } };
      const configParams = config.params || {};
      const response = novatiqIdSubmodule.getSrcId(configParams, urlParams);
      expect(response).to.eq('000');
    });

    it('getSrcId should set value to 000 due to null value in config section', function() {
      const config = { params: { sourceid: null } };
      const configParams = config.params || {};
      const response = novatiqIdSubmodule.getSrcId(configParams, urlParams);
      expect(response).to.eq('000');
    });

    it('getSrcId should set value to 001 due to wrong length in config section max 3 chars', function() {
      const config = { params: { sourceid: '1234' } };
      const configParams = config.params || {};
      const response = novatiqIdSubmodule.getSrcId(configParams, urlParams);
      expect(response).to.eq('001');
    });
  });

  describe('getId', function() {
    it('should log message if novatiqId has wrong format', function() {
      const config = { params: { sourceid: '123' } };
      const response = novatiqIdSubmodule.getId(config);
      expect(response.id).to.have.length(40);
    });

    it('should log message if novatiqId not provided', function() {
      const config = { params: { sourceid: '123' } };
      const response = novatiqIdSubmodule.getId(config);
      expect(response.id).should.be.not.empty;
    });

    it('should set sharedStatus if sharedID is configured but returned null', function() {
      const config = { params: { sourceid: '123', useSharedId: true } };
      const stub = sinon.stub(novatiqIdSubmodule, 'getSharedId').returns(null);
      const response = novatiqIdSubmodule.getId(config);
      stub.restore();
      expect(response.sharedStatus).to.equal('Not Found');
    });

    it('should set sharedStatus if sharedID is configured and is valid', function() {
      const config = { params: { sourceid: '123', useSharedId: true } };

      const stub = sinon.stub(novatiqIdSubmodule, 'getSharedId').returns('fakeId');

      const response = novatiqIdSubmodule.getId(config);

      stub.restore();

      expect(response.sharedStatus).to.equal('Found');
    });

    it('should set sharedStatus if sharedID is configured and is valid when making an async call', function() {
      const config = { params: { sourceid: '123', useSharedId: true, useCallbacks: true } };

      const stub = sinon.stub(novatiqIdSubmodule, 'getSharedId').returns('fakeId');

      const response = novatiqIdSubmodule.getId(config);

      stub.restore();

      expect(response.sharedStatus).to.equal('Found');
    });
  });

  describe('getUrlParams', function() {
    it('should return default url parameters when none set', function() {
      const defaultUrlParams = {
        novatiqId: 'snowflake',
        useStandardUuid: false,
        useSspId: true,
        useSspHost: true
      };

      const config = { params: { sourceid: '123' } };
      const response = novatiqIdSubmodule.getUrlParams(config);

      expect(response).to.deep.equal(defaultUrlParams);
    });

    it('should return custom url parameters when set', function() {
      const customUrlParams = {
        novatiqId: 'hyperid',
        useStandardUuid: true,
        useSspId: false,
        useSspHost: false
      };

      const config = {
        sourceid: '123',
        urlParams: {
          novatiqId: 'hyperid',
          useStandardUuid: true,
          useSspId: false,
          useSspHost: false
        }
      };
      const response = novatiqIdSubmodule.getUrlParams(config);

      expect(response).to.deep.equal(customUrlParams);
    });
  });

  describe('sendAsyncSyncRequest', function() {
    it('should return an async function when called asynchronously', function() {
      const defaultUrlParams = {
        novatiqId: 'snowflake',
        useStandardUuid: false,
        useSspId: true,
        useSspHost: true
      };

      const url = novatiqIdSubmodule.getSyncUrl(false, '', defaultUrlParams);
      const response = novatiqIdSubmodule.sendAsyncSyncRequest('testuuid', url);
      expect(response.callback).should.not.be.empty;
    });
  });

  describe('getSyncUrl ssphost', function() {
    it('should take ssphost from the hostname of refererInfo.frameLocation', function() {
      const getRefererInfo = refererDetection.getRefererInfo;
      const refererStub = sinon.stub(refererDetection, 'getRefererInfo').callsFake((params) => ({ ...getRefererInfo(params), frameLocation: 'https://frame.example/path?q=1' }));
      try {
        const { url } = novatiqIdSubmodule.getSyncUrl(undefined, '123', urlParams);
        expect(new URL(url).searchParams.get('ssphost')).to.equal('frame.example');
      } finally {
        refererStub.restore();
      }
    });

    it('should send only the hostname when transmitPageDetail is denied', function() {
      config.setConfig({ pageDetail: { reduce: true } });
      try {
        const { url } = novatiqIdSubmodule.getSyncUrl(undefined, '123', urlParams);
        expect(new URL(url).searchParams.get('ssphost')).to.equal(window.location.hostname);
      } finally {
        config.setConfig({ pageDetail: { reduce: false } });
      }
    });

    it('should send an empty ssphost when refererInfo.frameLocation is null', function() {
      const getRefererInfo = refererDetection.getRefererInfo;
      const refererStub = sinon.stub(refererDetection, 'getRefererInfo').callsFake((params) => ({ ...getRefererInfo(params), frameLocation: null }));
      try {
        const { url } = novatiqIdSubmodule.getSyncUrl(undefined, '123', urlParams);
        expect(url).to.contain('&ssphost=');
        expect(new URL(url).searchParams.get('ssphost')).to.equal('');
      } finally {
        refererStub.restore();
      }
    });
  });

  describe('getSyncUrl encoding', function() {
    it('should URL-encode a shared ID with reserved characters as one parameter', function() {
      const sharedId = 'a&b=c#d e+f';
      const { url, novatiqId } = novatiqIdSubmodule.getSyncUrl(sharedId, '123', urlParams);
      const params = new URL(url).searchParams;
      expect(params.getAll('sharedId')).to.deep.equal([sharedId]);
      expect(params.has('b')).to.be.false;
      expect(params.get('snowflake')).to.equal(novatiqId);
      expect(params.get('sspid')).to.equal('123');
    });

    it('should URL-encode the sspid', function() {
      const { url } = novatiqIdSubmodule.getSyncUrl('shared', 'a&b', urlParams);
      const params = new URL(url).searchParams;
      expect(params.get('sspid')).to.equal('a&b');
      expect(params.has('b')).to.be.false;
      expect(params.get('sharedId')).to.equal('shared');
    });
  });

  describe('decode', function() {
    it('should return the same novatiqId as passed in if not async', function() {
      const novatiqId = '81b001ec-8914-488c-a96e-8c220d4ee08895ef';
      const response = novatiqIdSubmodule.decode(novatiqId);
      expect(response.novatiq.snowflake).to.have.length(40);
    });

    it('should change the result format if async', function() {
      const novatiqId = {};
      novatiqId.id = '81b001ec-8914-488c-a96e-8c220d4ee08895ef';
      novatiqId.syncResponse = 2;
      const response = novatiqIdSubmodule.decode(novatiqId);
      expect(response.novatiq.ext.syncResponse).should.be.not.empty;
      expect(response.novatiq.snowflake.id).should.be.not.empty;
      expect(response.novatiq.snowflake.syncResponse).should.be.not.empty;
    });

    it('should remove syncResponse if removeAdditionalInfo true', function() {
      const novatiqId = {};
      novatiqId.id = '81b001ec-8914-488c-a96e-8c220d4ee08895ef';
      novatiqId.syncResponse = 2;
      var config = { params: { removeAdditionalInfo: true } };
      const response = novatiqIdSubmodule.decode(novatiqId, config);
      expect(response.novatiq.ext.syncResponse).should.be.not.empty;
      expect(response.novatiq.snowflake.id).should.be.not.empty;
      should.equal(response.novatiq.snowflake.syncResponse, undefined);
    });
  });

  describe('async sync request', function() {
    function sync(status) {
      const { callback } = novatiqIdSubmodule.sendAsyncSyncRequest('test-uuid', 'https://spadsync.com/sync?snowflake=test-uuid');
      const result = sinon.spy();
      callback(result);
      const request = server.requests[server.requests.length - 1];
      expect(request.url).to.equal('https://spadsync.com/sync?snowflake=test-uuid');
      expect(request.withCredentials).to.equal(false);
      request.respond(status, {}, status === 204 ? null : '');
      return result;
    }

    it('reports a successful sync (200) with the id', function() {
      expect(sync(200).firstCall.args[0]).to.deep.equal({ id: 'test-uuid', syncResponse: 1 });
    });

    it('reports a sync with no content (204) with the id', function() {
      expect(sync(204).firstCall.args[0]).to.deep.equal({ id: 'test-uuid', syncResponse: 2 });
    });

    it('reports other statuses without an id', function() {
      expect(sync(202).firstCall.args[0]).to.deep.equal({ syncResponse: 0 });
    });
  });

  describe('getSharedId', function() {
    afterEach(function() {
      window.localStorage.removeItem('_pubcid');
      window.localStorage.removeItem('customShared');
      document.cookie = '_pubcid=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });

    it('returns null when useSharedId is not enabled', function() {
      window.localStorage.setItem('_pubcid', 'from-storage');
      expect(novatiqIdSubmodule.getSharedId({})).to.equal(null);
    });

    it('reads the shared ID from local storage', function() {
      window.localStorage.setItem('_pubcid', 'from-storage');
      expect(novatiqIdSubmodule.getSharedId({ useSharedId: true })).to.equal('from-storage');
    });

    it('falls back to the cookie when local storage has no shared ID', function() {
      document.cookie = '_pubcid=from-cookie; path=/';
      expect(novatiqIdSubmodule.getSharedId({ useSharedId: true })).to.equal('from-cookie');
    });

    it('decodes a shared ID that the User ID module URL-encoded into local storage', function() {
      window.localStorage.setItem('_pubcid', encodeURIComponent('a&b c'));
      expect(novatiqIdSubmodule.getSharedId({ useSharedId: true })).to.equal('a&b c');
    });

    it('keeps a local storage value that is not valid URI encoding', function() {
      window.localStorage.setItem('_pubcid', '100%');
      expect(novatiqIdSubmodule.getSharedId({ useSharedId: true })).to.equal('100%');
    });

    it('sends a shared ID read from local storage encoded once', function() {
      window.localStorage.setItem('_pubcid', encodeURIComponent('a&b'));
      const { url } = novatiqIdSubmodule.getSyncUrl(novatiqIdSubmodule.getSharedId({ useSharedId: true }), '123', urlParams);
      expect(new URL(url).searchParams.get('sharedId')).to.equal('a&b');
    });

    it('reads the shared ID under a configured name', function() {
      window.localStorage.setItem('customShared', 'custom-id');
      expect(novatiqIdSubmodule.getSharedId({ useSharedId: true, sharedIdName: 'customShared' })).to.equal('custom-id');
    });
  });

  describe('getSrcId without sspid', function() {
    it('returns an empty source id when useSspId is false', function() {
      expect(novatiqIdSubmodule.getSrcId({ sourceid: '123' }, { ...urlParams, useSspId: false })).to.equal('');
    });
  });

  describe('eids', function() {
    const { getValue, source } = novatiqIdSubmodule.eids.novatiq;

    it('uses the novatiq.com source', function() {
      expect(source).to.equal('novatiq.com');
    });

    it('returns the snowflake string from a simple sync', function() {
      expect(getValue({ snowflake: 'abc' })).to.equal('abc');
    });

    it('returns the id from an async sync result', function() {
      expect(getValue({ snowflake: { id: 'abc', syncResponse: 1 } })).to.equal('abc');
    });
  });
});
