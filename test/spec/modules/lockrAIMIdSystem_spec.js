import { expect } from 'chai';
import { lockrAIMCodeVersion, lockrAIMSubmodule, resetRefresher, storage } from 'modules/lockrAIMIdSystem.js';
import { hook } from 'src/hook.js';
import { server } from 'test/mocks/xhr.js';

const config = {
  params: {
    appID: 'publisher-app',
    email: 'example@test.com'
  }
};
const tokenEndpoint = 'https://identity.loc.kr/publisher/app/v1/identityLockr/generate-tokens';

describe('lockr AIM ID System', function () {
  let sandbox;
  let clock;
  let localStorage;

  before(() => hook.ready());

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    localStorage = {};
    sandbox.stub(storage, 'getDataFromLocalStorage').callsFake(key => localStorage[key] ?? null);
    sandbox.stub(storage, 'setDataInLocalStorage').callsFake((key, value) => {
      localStorage[key] = value;
    });
    sandbox.stub(storage, 'setCookie');
  });

  afterEach(() => {
    resetRefresher();
    sandbox.restore();
  });

  function respond(data = [], lockrMappingToken = 'mapping-token') {
    server.requests[server.requests.length - 1].respond(200, { 'Content-Type': 'application/json' }, JSON.stringify({ lockrMappingToken, data }));
  }

  function token(key, settings, expiry = Date.now() + 60000) {
    return {
      key_name: key,
      advertising_token: `${key}-token`,
      identity_expires: expiry,
      ...(settings ? { settings } : {})
    };
  }

  it('identifies and initializes the submodule without starting a request', function () {
    expect(lockrAIMSubmodule.name).to.equal('lockrAIMId');
    expect(lockrAIMCodeVersion).to.equal('1.0');
    lockrAIMSubmodule.init();
    expect(server.requests).to.be.empty;
  });

  it('does not request tokens without both publisher credentials', function () {
    [undefined, {}, { params: {} }, { params: { appID: 'publisher' } }, { params: { email: 'user@example.com' } }].forEach(invalidConfig => {
      expect(lockrAIMSubmodule.getId(invalidConfig)).to.be.undefined;
    });
    expect(server.requests).to.be.empty;
    expect(storage.getDataFromLocalStorage.called).to.be.false;
    expect(clock.countTimers()).to.equal(0);
  });

  it('does not access identity storage or start a request when GDPR applies', function () {
    expect(lockrAIMSubmodule.getId(config, { gdpr: { gdprApplies: true } })).to.be.undefined;
    expect(server.requests).to.be.empty;
    expect(storage.getDataFromLocalStorage.called).to.be.false;
  });

  it('posts the publisher credentials and GPP consent to the identity endpoint', function () {
    const result = lockrAIMSubmodule.getId(config, { gdpr: { gdprApplies: false }, gpp: { gppString: 'gpp-consent' } });
    expect(result).to.have.property('callback').that.is.a('function');
    expect(result).not.to.have.property('id');
    expect(server.requests).to.have.lengthOf(1);
    expect(server.requests[0].url).to.equal(tokenEndpoint);
    expect(JSON.parse(server.requests[0].requestBody)).to.deep.equal({
      appID: 'publisher-app',
      data: { type: 'email', value: 'example@test.com', gppString: 'gpp-consent' }
    });
    expect(server.requests[0].method).to.equal('POST');
    expect(server.requests[0].requestHeaders['content-type']).to.equal('application/json;charset=UTF-8');
  });

  it('uses an empty GPP string when no consent data is supplied', function () {
    lockrAIMSubmodule.getId(config);
    expect(JSON.parse(server.requests[0].requestBody).data.gppString).to.equal('');
  });

  it('stores the mapping token, partner tokens, and their expiry timestamps', function () {
    lockrAIMSubmodule.getId(config);
    const entries = [token('_uid2_advertising_token'), token('id5id'), token('_lr_env')];
    respond(entries);

    expect(localStorage.ilui).to.equal('mapping-token');
    entries.forEach(entry => {
      expect(localStorage[entry.key_name]).to.equal(entry.advertising_token);
      expect(localStorage[`${entry.key_name}_expiry`]).to.equal(entry.identity_expires);
      expect(storage.setCookie.calledWithExactly(entry.key_name, entry.advertising_token, new Date(entry.identity_expires).toUTCString())).to.be.true;
    });
    expect(JSON.parse(localStorage.lockr_expiry_keys)).to.deep.equal(entries.map(entry => `${entry.key_name}_expiry`));
    expect(storage.setCookie.callCount).to.equal(3);
  });

  it('respects each partner token storage setting while retaining expiry metadata', function () {
    lockrAIMSubmodule.getId(config);
    const localOnly = token('local', { dropCookie: true });
    const cookieOnly = token('cookie', { dropLocalStorage: true });
    const neither = token('neither', { dropCookie: true, dropLocalStorage: true });
    respond([localOnly, cookieOnly, neither]);

    expect(localStorage.local).to.equal('local-token');
    expect(localStorage).not.to.have.property('cookie');
    expect(localStorage).not.to.have.property('neither');
    expect(storage.setCookie.calledOnceWithExactly('cookie', 'cookie-token', new Date(cookieOnly.identity_expires).toUTCString())).to.be.true;
    expect(JSON.parse(localStorage.lockr_expiry_keys)).to.deep.equal(['local_expiry', 'cookie_expiry', 'neither_expiry']);
  });

  it('retains existing expiry keys without duplicating a returned partner', function () {
    localStorage.lockr_expiry_keys = JSON.stringify(['existing_expiry', 'uid_expiry']);
    lockrAIMSubmodule.getId(config);
    respond([token('uid'), token('new')]);
    expect(JSON.parse(localStorage.lockr_expiry_keys)).to.deep.equal(['existing_expiry', 'uid_expiry', 'new_expiry']);
  });

  it('refreshes expired partner tokens using the stored mapping token', function () {
    lockrAIMSubmodule.getId(config, { gpp: { gppString: 'gpp-consent' } });
    respond([token('uid', undefined, Date.now() - 1)]);
    expect(server.requests).to.have.lengthOf(1);
    clock.tick(999);
    expect(server.requests).to.have.lengthOf(1);
    clock.tick(1);

    expect(server.requests).to.have.lengthOf(2);
    expect(server.requests[1].url).to.equal(tokenEndpoint);
    expect(JSON.parse(server.requests[1].requestBody)).to.deep.equal({
      appID: 'publisher-app',
      data: { type: 'refresh', value: 'mapping-token', gppString: 'gpp-consent' }
    });
  });

  it('does not refresh partner tokens before their expiry', function () {
    lockrAIMSubmodule.getId(config);
    respond([token('uid')]);
    clock.tick(5000);
    expect(server.requests).to.have.lengthOf(1);
  });

  it('does not refresh without an expiry timestamp or a mapping token', function () {
    localStorage.lockr_expiry_keys = JSON.stringify(['missing_expiry', 'expired_expiry']);
    localStorage.expired_expiry = Date.now() - 1;
    lockrAIMSubmodule.getId(config);
    respond([], '');
    clock.tick(1000);
    expect(server.requests).to.have.lengthOf(1);
  });

  function runCallback(result) {
    return new Promise(resolve => result.callback(resolve));
  }

  it('starts the token request in getId and invokes the callback once the tokens are written', async function () {
    const result = lockrAIMSubmodule.getId(config);
    expect(server.requests).to.have.lengthOf(1);
    const done = sinon.spy();
    const finished = new Promise(resolve => result.callback((...args) => { done(...args); resolve(); }));
    await Promise.resolve();
    expect(done.called).to.be.false;
    respond([token('uid')]);
    await finished;
    expect(done.calledOnceWithExactly()).to.be.true;
    expect(localStorage.uid).to.equal('uid-token');
  });

  it('writes a session cookie when the expiry is missing, invalid or in the past', function () {
    lockrAIMSubmodule.getId(config);
    respond([token('missing', undefined, null), token('invalid', undefined, 'soon'), token('past', undefined, Date.now() - 1)]);
    ['missing', 'invalid', 'past'].forEach(key => {
      expect(storage.setCookie.calledWithExactly(key, `${key}-token`)).to.be.true;
    });
  });

  it('invokes the callback without rejecting on a malformed token response', async function () {
    const result = lockrAIMSubmodule.getId(config);
    const callbackDone = runCallback(result);
    server.requests[0].respond(200, { 'Content-Type': 'application/json' }, 'invalid-json');

    await callbackDone;
    expect(storage.setDataInLocalStorage.called).to.be.false;
  });

  it('invokes the callback when the token request fails', async function () {
    const result = lockrAIMSubmodule.getId(config);
    const callbackDone = runCallback(result);
    server.requests[0].respond(500, {}, 'server error');

    await callbackDone;
    expect(storage.setDataInLocalStorage.called).to.be.false;
    expect(storage.setCookie.called).to.be.false;
  });

  it('invokes the callback without writing partner cookies when the token cannot be stored', async function () {
    storage.setDataInLocalStorage.throws(new Error('Storage quota exceeded'));
    const result = lockrAIMSubmodule.getId(config);
    const callbackDone = runCallback(result);
    respond([token('uid')]);

    await callbackDone;
    expect(storage.setCookie.called).to.be.false;
  });

  it('runs a single refresher no matter how many times getId is called', function () {
    lockrAIMSubmodule.getId(config);
    respond([token('uid', undefined, Date.now() - 1)]);
    expect(clock.countTimers()).to.equal(1);
    lockrAIMSubmodule.getId(config, { gpp: { gppString: 'later-consent' } });
    expect(clock.countTimers()).to.equal(1);
    respond([token('uid', undefined, Date.now() - 1)]);
    expect(server.requests).to.have.lengthOf(2);

    clock.tick(1000);
    expect(server.requests).to.have.lengthOf(3);
    expect(JSON.parse(server.requests[2].requestBody).data).to.deep.equal({ type: 'refresh', value: 'mapping-token', gppString: 'later-consent' });
  });
});
