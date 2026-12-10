import { ortb2FragmentsGuardFactory, ortb2GuardFactory } from '../../../libraries/objectGuard/ortbGuard.js';
import { ACTIVITY_PARAM_COMPONENT_NAME, ACTIVITY_PARAM_COMPONENT_TYPE } from '../../../src/activities/params.js';
import {
  ACTIVITY_ENRICH_EIDS, ACTIVITY_ENRICH_UFPD,
  ACTIVITY_TRANSMIT_EIDS,
  ACTIVITY_TRANSMIT_PAGE_DETAIL,
  ACTIVITY_TRANSMIT_UFPD
} from '../../../src/activities/activities.js';
import { activityParams } from '../../../src/activities/activityParams.js';
import { deepAccess, deepClone, deepSetValue, mergeDeep } from '../../../src/utils.js';
import { addRedactedPaths, ORTB_EIDS_PATHS, ORTB_UFPD_PATHS } from '../../../src/activities/redactor.js';
import { objectGuard, writeProtectRule } from '../../../libraries/objectGuard/objectGuard.js';

describe('ortb2Guard', () => {
  const MOD_TYPE = 'test';
  const MOD_NAME = 'mock';
  let isAllowed, ortb2Guard;
  beforeEach(() => {
    isAllowed = sinon.stub();
    ortb2Guard = ortb2GuardFactory(function (activity, params) {
      if (params[ACTIVITY_PARAM_COMPONENT_TYPE] === MOD_TYPE && params[ACTIVITY_PARAM_COMPONENT_NAME] === MOD_NAME) {
        return isAllowed(activity);
      } else {
        throw new Error('wrong component');
      }
    });
  });

  describe('when transmitPageDetail is denied', () => {
    beforeEach(() => {
      isAllowed.callsFake((activity) => activity !== ACTIVITY_TRANSMIT_PAGE_DETAIL);
    });

    it('hides the page URL and content identifiers from reads', () => {
      const ortb2 = { site: { page: 'https://example.com/story', ref: 'https://ref.example/', content: { title: 'Story', language: 'en' } } };
      const guard = ortb2Guard(ortb2, activityParams(MOD_TYPE, MOD_NAME));
      expect(guard.site.page).to.equal('https://example.com/');
      expect(guard.site.ref).to.not.exist;
      expect(guard.site.content.title).to.not.exist;
      expect(guard.site.content.language).to.equal('en');
      expect(ortb2.site.page).to.equal('https://example.com/story');
    });

    it('hides paths that modules add with addRedactedPaths, even after the guard was created', () => {
      const ortb2 = { site: { ext: { data: { ortbGuardSpec: { id: 'video-1', player: 'p' } } } } };
      ortb2Guard(ortb2, activityParams(MOD_TYPE, MOD_NAME));
      addRedactedPaths(ACTIVITY_TRANSMIT_PAGE_DETAIL, { ortb2: ['site.ext.data.ortbGuardSpec.id'] });
      const guard = ortb2Guard(ortb2, activityParams(MOD_TYPE, MOD_NAME));
      expect(guard.site.ext.data.ortbGuardSpec.id).to.not.exist;
      expect(guard.site.ext.data.ortbGuardSpec.player).to.equal('p');
      expect(ortb2.site.ext.data.ortbGuardSpec.id).to.equal('video-1');
    });

    it('lets modules add to site.content.data', () => {
      const ortb2 = { site: { content: { data: [{ name: 'a', cids: ['id'], segment: [{ id: '1' }] }] } } };
      const guard = ortb2Guard(ortb2, activityParams(MOD_TYPE, MOD_NAME));
      guard.site.content.data.push({ name: 'b', segment: [{ id: '2' }] });
      expect(ortb2.site.content.data.map(d => d.name)).to.eql(['a', 'b']);
    });
  });

  function testAllowDeny(transmitActivity, enrichActivity, fn) {
    Object.entries({
      allowed: true,
      denied: false
    }).forEach(([t, allowed]) => {
      describe(`when '${enrichActivity}' is ${t}`, () => {
        beforeEach(() => {
          isAllowed.callsFake((activity) => {
            if (activity === transmitActivity) return true;
            if (activity === enrichActivity) return allowed;
            throw new Error('wrong activity');
          });
        });
        fn(allowed);
      });
    });
  }

  function testPropertiesAreProtected(properties, allowed) {
    properties.forEach(prop => {
      it(`should ${allowed ? 'keep' : 'prevent'} additions to ${prop}`, () => {
        const orig = [{ n: 'orig' }];
        const ortb2 = {};
        deepSetValue(ortb2, prop, deepClone(orig));
        const guard = ortb2Guard(ortb2, activityParams(MOD_TYPE, MOD_NAME));
        const mod = {};
        const insert = [{ n: 'new' }];
        deepSetValue(mod, prop, insert);
        mergeDeep(guard, mod);
        const actual = deepAccess(ortb2, prop);
        if (allowed) {
          expect(actual).to.eql(orig.concat(insert));
        } else {
          expect(actual).to.eql(orig);
        }
      });

      it(`should ${allowed ? 'keep' : 'prevent'} modifications to ${prop}`, () => {
        const orig = [{ n: 'orig' }];
        const ortb2 = {};
        deepSetValue(ortb2, prop, orig);
        const guard = ortb2Guard(ortb2, activityParams(MOD_TYPE, MOD_NAME));
        deepSetValue(guard, `${prop}.0.n`, 'new');
        const actual = deepAccess(ortb2, prop);
        if (allowed) {
          expect(actual).to.eql([{ n: 'new' }]);
        } else {
          expect(actual).to.eql([{ n: 'orig' }]);
        }
      });
    });
  }

  testAllowDeny(ACTIVITY_TRANSMIT_EIDS, ACTIVITY_ENRICH_EIDS, (allowed) => {
    testPropertiesAreProtected(ORTB_EIDS_PATHS, allowed);
  });

  testAllowDeny(ACTIVITY_TRANSMIT_UFPD, ACTIVITY_ENRICH_UFPD, (allowed) => {
    testPropertiesAreProtected(ORTB_UFPD_PATHS, allowed);
  });
});

describe('ortb2FragmentsGuard', () => {
  let guardFragments;
  beforeEach(() => {
    const testGuard = objectGuard([
      writeProtectRule({
        paths: ['foo'],
        applies: () => true,
        name: 'testRule'
      })
    ]);
    guardFragments = ortb2FragmentsGuardFactory(testGuard);
  });

  it('should prevent changes to global FPD', () => {
    const fragments = {
      global: {
        foo: { inner: 'val' }
      }
    };
    const guard = guardFragments(fragments);
    guard.global.foo = 'other';
    expect(fragments.global.foo).to.eql({ inner: 'val' });
  });

  it('should prevent changes to bidder FPD', () => {
    const fragments = {
      bidder: {
        A: {
          foo: 'val'
        }
      }
    };
    const guard = guardFragments(fragments);
    guard.bidder.A.foo = 'denied';
    expect(fragments.bidder.A).to.eql({ foo: 'val' });
  });

  it('should prevent changes to bidder FPD that was not initially there', () => {
    const fragments = {
      bidder: {}
    };
    const guard = guardFragments(fragments);
    guard.bidder.A = { foo: 'denied', other: 'allowed' };
    expect(fragments.bidder.A).to.eql({ other: 'allowed' });
  });
});
