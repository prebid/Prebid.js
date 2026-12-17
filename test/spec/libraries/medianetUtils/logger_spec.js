import { expect } from 'chai';
import { errorLogger, firePostLog } from 'libraries/medianetUtils/logger.js';
import { registerActivityControl } from 'src/activities/rules.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from 'src/activities/activities.js';
import { getGlobal } from 'src/prebidGlobal.js';
import { server } from '../../../mocks/xhr.js';

const LOG_URL = 'https://log.example/log';

describe('medianet logger', () => {
  let denied, unregister, beaconStub, medianetGlobals;

  beforeEach(() => {
    denied = null;
    medianetGlobals = getGlobal().medianetGlobals;
    getGlobal().medianetGlobals = { analyticsEnabled: false };
    unregister = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => {
      if (component === denied) return { allow: false };
    });
    beaconStub = sinon.stub(navigator, 'sendBeacon').returns(true);
  });

  afterEach(() => {
    getGlobal().medianetGlobals = medianetGlobals;
    unregister();
    beaconStub.restore();
  });

  function lastPolicy() {
    return server.requests[server.requests.length - 1].fetch.request.referrerPolicy;
  }

  ['medianet', 'trustedstack'].forEach((bidder) => {
    it(`restricts the referrer of ${bidder} logs only when ${bidder} is denied transmitPageDetail`, () => {
      const send = () => errorLogger('event', {}, false, LOG_URL, bidder).send();
      denied = bidder === 'medianet' ? 'bidder.trustedstack' : 'bidder.medianet';
      send();
      expect(lastPolicy()).to.equal('');
      denied = `bidder.${bidder}`;
      send();
      expect(lastPolicy()).to.equal('no-referrer');
    });
  });

  it('attributes bidder logs to medianet by default', () => {
    denied = 'bidder.medianet';
    errorLogger('event', {}, false, LOG_URL).send();
    expect(lastPolicy()).to.equal('no-referrer');
  });

  it('sends analytics logs with navigator.sendBeacon when transmitPageDetail is allowed', () => {
    firePostLog(LOG_URL, 'payload');
    sinon.assert.calledWith(beaconStub, LOG_URL, 'payload');
    expect(server.requests.length).to.equal(0);
  });

  it('restricts the referrer of analytics logs when transmitPageDetail is denied', () => {
    denied = 'analytics.medianetAnalytics';
    firePostLog(LOG_URL, 'payload');
    sinon.assert.notCalled(beaconStub);
    expect(lastPolicy()).to.equal('no-referrer');
    server.requests[0].respond(204);
  });

  it('falls back to ajax, with the same caller, when the beacon is not sent', () => {
    beaconStub.returns(false);
    firePostLog(LOG_URL, 'payload');
    expect(server.requests.length).to.equal(1);
    expect(server.requests[0].requestBody).to.equal('payload');
    expect(lastPolicy()).to.equal('');
  });
});
