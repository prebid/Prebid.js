import {
  objectTransformer,
  ORTB_EIDS_PATHS, ORTB_GEO_PATHS,
  ORTB_IPV4_PATHS,
  ORTB_IPV6_PATHS,
  ORTB_UFPD_PATHS,
  ORTB_PAGE_DETAIL_PATHS,
  REFERER_INFO_URL_PATHS,
  addRedactedPaths,
  getHomePage,
  redactorFactory, redactRule
} from '../../../src/activities/redactor.js';
import { isActivityAllowed } from '../../../src/activities/rules.js';
import { config } from '../../../src/config.js';
import { ACTIVITY_PARAM_COMPONENT_NAME, ACTIVITY_PARAM_COMPONENT_TYPE } from '../../../src/activities/params.js';
import {
  ACTIVITY_TRANSMIT_EIDS,
  ACTIVITY_TRANSMIT_PRECISE_GEO, ACTIVITY_TRANSMIT_TID,
  ACTIVITY_TRANSMIT_UFPD,
  ACTIVITY_TRANSMIT_PAGE_DETAIL
} from '../../../src/activities/activities.js';
import { deepAccess, deepSetValue } from '../../../src/utils.js';
import { activityParams } from '../../../src/activities/activityParams.js';

describe('objectTransformer', () => {
  describe('using dummy rules', () => {
    let rule, applies, run;
    beforeEach(() => {
      run = sinon.stub();
      applies = sinon.stub().callsFake(() => true);
      rule = {
        name: 'mockRule',
        paths: ['foo', 'bar.baz'],
        applies,
        run,
      };
    });

    it('runs rule for each path', () => {
      const obj = { foo: 'val' };
      objectTransformer([rule])({}, obj);
      sinon.assert.calledWith(run, obj, null, obj, 'foo');
      sinon.assert.calledWith(run, obj, 'bar', undefined, 'baz');
    });

    it('does not run rule once it is known that it does not apply', () => {
      applies.resetHistory();
      applies.resetBehavior();
      applies.callsFake(() => false);
      run.callsFake((_1, _2, _3, _4, applies) => applies());
      objectTransformer([rule])({}, {});
      expect(applies.callCount).to.equal(1);
      expect(run.callCount).to.equal(1);
    });

    it('does not call apply more than once', () => {
      run.callsFake((_1, _2, _3, _4, applies) => {
        applies();
        applies();
      });
      objectTransformer([rule])({}, {});
      expect(applies.callCount).to.equal(1);
    });

    it('does not call apply if session already contains a result for the rule', () => {
      objectTransformer([rule])({ [rule.name]: false }, {});
      expect(applies.callCount).to.equal(0);
      expect(run.callCount).to.equal(0);
    });

    it('passes arguments to applies', () => {
      run.callsFake((_1, _2, _3, _4, applies) => applies());
      const arg1 = { n: 0 };
      const arg2 = { n: 1 };
      objectTransformer([rule])({}, {}, arg1, arg2);
      sinon.assert.calledWith(applies, arg1, arg2);
    });

    it('collects rule results', () => {
      let i = 0;
      run.callsFake(() => i++);
      const result = objectTransformer([rule])({}, {});
      expect(result).to.eql([0, 1]);
    });
  });

  describe('using redact rules', () => {
    Object.entries({
      replacement: {
        get(path, val) {
          return `repl${val}`;
        },
        expectation(parent, prop, val) {
          sinon.assert.match(parent, {
            [prop]: val
          });
        }
      },
      removal: {
        get(path, val) {},
        expectation(parent, prop, val) {
          expect(Object.keys(parent)).to.not.include.members([prop]);
        }
      }
    }).forEach(([t, { get, expectation }]) => {
      describe(`property ${t}`, () => {
        it('should work on top level properties', () => {
          const obj = { foo: 1, bar: 2 };
          objectTransformer([
            redactRule({
              name: 'test',
              get,
              paths: ['foo'],
              applies() { return true; }
            })
          ])({}, obj);
          sinon.assert.match(obj, {
            bar: 2
          });
          expectation(obj, 'foo', get(1));
        });
        it('should work on nested properties', () => {
          const obj = { outer: { inner: { foo: 'bar' }, baz: 0 } };
          objectTransformer([
            redactRule({
              name: 'test',
              get,
              paths: ['outer.inner.foo'],
              applies() { return true; }
            })
          ])({}, obj);
          sinon.assert.match(obj, {
            outer: {
              baz: 0
            }
          });
          expectation(obj.outer.inner, 'foo', get('bar'));
        });
      });
    });
    describe('should not run rule if property is', () => {
      Object.entries({
        'missing': {},
        'empty array': { foo: [] },
        'empty object': { foo: {} },
        'null': { foo: null },
        'undefined': { foo: undefined }
      }).forEach(([t, obj]) => {
        it(t, () => {
          const get = sinon.stub();
          const applies = sinon.stub();
          objectTransformer([redactRule({
            name: 'test',
            paths: ['foo'],
            applies,
            get,
          })])({}, obj);
          expect(get.called).to.be.false;
          expect(applies.called).to.be.false;
        });
      });
    });

    describe('should run rule on falsy, but non-empty, value', () => {
      Object.entries({
        zero: 0,
        false: false
      }).forEach(([t, val]) => {
        it(t, () => {
          const obj = { foo: val };
          objectTransformer([redactRule({
            name: 'test',
            paths: ['foo'],
            applies() { return true; },
            get(val) { return 'repl'; },
          })])({}, obj);
          expect(obj).to.eql({ foo: 'repl' });
        });
      });
    });

    it('should not run applies twice for the same name/session combination', () => {
      const applies = sinon.stub().callsFake(() => true);
      const notApplies = sinon.stub().callsFake(() => false);
      const t1 = objectTransformer([
        {
          name: 'applies',
          paths: ['foo'],
          applies,
          get(val) { return `repl_r1_${val}`; },
        },
        {
          name: 'notApplies',
          paths: ['notFoo'],
          applies: notApplies,
        }
      ].map(redactRule));
      const t2 = objectTransformer([
        {
          name: 'applies',
          paths: ['bar'],
          applies,
          get(val) { return `repl_r2_${val}`; }
        },
        {
          name: 'notApplies',
          paths: ['notBar'],
          applies: notApplies,
        }
      ].map(redactRule));
      const obj = {
        foo: '1',
        notFoo: '2',
        bar: '3',
        notBar: '4'
      };
      const session = {};
      t1(session, obj);
      t2(session, obj);
      expect(obj).to.eql({
        foo: 'repl_r1_1',
        notFoo: '2',
        bar: 'repl_r2_3',
        notBar: '4'
      });
      expect(applies.callCount).to.equal(1);
      expect(notApplies.callCount).to.equal(1);
    });
  });
});

describe('redactor', () => {
  const MODULE_TYPE = 'mockType';
  const MODULE_NAME = 'mockModule';

  let isAllowed, redactor;

  beforeEach(() => {
    isAllowed = sinon.stub();
    redactor = redactorFactory((activity, params) => {
      if (params[ACTIVITY_PARAM_COMPONENT_TYPE] === MODULE_TYPE && params[ACTIVITY_PARAM_COMPONENT_NAME] === MODULE_NAME) {
        return isAllowed(activity);
      } else {
        throw new Error('wrong component');
      }
    })(activityParams(MODULE_TYPE, MODULE_NAME));
  });

  function testAllowDeny(activity, fn) {
    Object.entries({
      allowed: true,
      denied: false
    }).forEach(([t, allowed]) => {
      describe(`when '${activity}' is ${t}`, () => {
        beforeEach(() => {
          isAllowed.callsFake((act) => {
            if (act === activity) {
              return allowed;
            } else {
              throw new Error('wrong activity');
            }
          });
        });
        fn(allowed);
      });
    });
  }

  function testPropertiesAreRemoved(method, properties, allowed) {
    properties.forEach(prop => {
      it(`should ${allowed ? 'NOT ' : ''}remove ${prop}`, () => {
        const obj = {};
        deepSetValue(obj, prop, 'mockVal');
        method()(obj);
        expect(deepAccess(obj, prop)).to.eql(allowed ? 'mockVal' : undefined);
      });
    });
  }

  describe('.bidRequest', () => {
    testAllowDeny(ACTIVITY_TRANSMIT_EIDS, (allowed) => {
      testPropertiesAreRemoved(() => redactor.bidRequest, ['userId', 'userIdAsEids'], allowed);
    });

    testAllowDeny(ACTIVITY_TRANSMIT_TID, (allowed) => {
      testPropertiesAreRemoved(() => redactor.bidRequest, ['ortb2Imp.ext.tid', 'ortb2Imp.ext.tidSource'], allowed);
    });
  });

  describe('.ortb2', () => {
    testAllowDeny(ACTIVITY_TRANSMIT_EIDS, (allowed) => {
      testPropertiesAreRemoved(() => redactor.ortb2, ORTB_EIDS_PATHS, allowed);
    });

    testAllowDeny(ACTIVITY_TRANSMIT_UFPD, (allowed) => {
      testPropertiesAreRemoved(() => redactor.ortb2, ORTB_UFPD_PATHS, allowed);
    });

    testAllowDeny(ACTIVITY_TRANSMIT_TID, (allowed) => {
      testPropertiesAreRemoved(() => redactor.ortb2, ['source.tid', 'source.ext.tidSource'], allowed);
    });

    testAllowDeny(ACTIVITY_TRANSMIT_PRECISE_GEO, (allowed) => {
      ORTB_GEO_PATHS.forEach(path => {
        it(`should ${allowed ? 'NOT ' : ''} round down ${path}`, () => {
          const ortb2 = {};
          deepSetValue(ortb2, path, 1.2345);
          redactor.ortb2(ortb2);
          expect(deepAccess(ortb2, path)).to.eql(allowed ? 1.2345 : 1.23);
        });
      });
      ORTB_IPV4_PATHS.forEach(path => {
        it(`should ${allowed ? 'NOT ' : ''} round down ${path}`, () => {
          const ortb2 = {};
          deepSetValue(ortb2, path, '192.168.1.1');
          redactor.ortb2(ortb2);
          expect(deepAccess(ortb2, path)).to.eql(allowed ? '192.168.1.1' : '192.168.1.0');
        });
      });
      ORTB_IPV6_PATHS.forEach(path => {
        it(`should ${allowed ? 'NOT ' : ''} round down ${path}`, () => {
          const ortb2 = {};
          deepSetValue(ortb2, path, '2001:0000:130F:0000:0000:09C0:876A:130B');
          redactor.ortb2(ortb2);
          expect(deepAccess(ortb2, path)).to.eql(allowed ? '2001:0000:130F:0000:0000:09C0:876A:130B' : '2001:0:130f:0:0:0:0:0');
        });
      });
      if (!allowed) {
        it('should not leave host bits of a compressed ipv6 address', () => {
          const ortb2 = { device: { ipv6: '2001:db8::abcd:1' } };
          redactor.ortb2(ortb2);
          expect(ortb2.device.ipv6).to.eql('2001:db8:0:0:0:0:0:0');
        });

        it('should drop ambiguous IPv4 input and mask the IPv4 host octet in 6to4', () => {
          const ortb2 = { device: { ip: '01.2.3.4', ipv6: '2002:c000:0201::1' } };
          redactor.ortb2(ortb2);
          expect(ortb2.device).to.eql({ ipv6: '2002:c000:200:0:0:0:0:0' });
        });

        it('should remove ip addresses that cannot be parsed', () => {
          const ortb2 = { device: { ip: '256.2.3.4', ipv6: 'not-an-ip' } };
          redactor.ortb2(ortb2);
          expect(ortb2.device).to.eql({});
        });
      }
    });
  });

  describe('transmitPageDetail', () => {
    testAllowDeny(ACTIVITY_TRANSMIT_PAGE_DETAIL, (allowed) => {
      describe('.ortb2', () => {
        testPropertiesAreRemoved(() => redactor.ortb2, ORTB_PAGE_DETAIL_PATHS, allowed);

        it(`should ${allowed ? 'NOT ' : ''}replace site.page with the home page`, () => {
          const ortb2 = { site: { page: 'https://example.com/news/story?id=1#top', domain: 'example.com' } };
          redactor.ortb2(ortb2);
          expect(ortb2.site).to.eql({
            page: allowed ? 'https://example.com/news/story?id=1#top' : 'https://example.com/',
            domain: 'example.com'
          });
        });

        if (!allowed) {
          it('should remove site.page if it is not a URL', () => {
            const ortb2 = { site: { page: 'not a url' } };
            redactor.ortb2(ortb2);
            expect(ortb2.site).to.eql({});
          });

          it('should remove content ids from site.content.data, and entries left without segments', () => {
            const ortb2 = {
              site: {
                content: {
                  language: 'en',
                  data: [
                    { name: 'a', cids: ['id'], segment: [{ id: '1' }], ext: { cids: ['id'], segtax: 1 } },
                    { name: 'b', cids: ['id'] },
                    null
                  ]
                }
              }
            };
            redactor.ortb2(ortb2);
            expect(ortb2.site.content).to.eql({
              language: 'en',
              data: [{ name: 'a', segment: [{ id: '1' }], ext: { segtax: 1 } }]
            });
          });

          it('should remove site.content.data if no entries are left', () => {
            const ortb2 = { site: { content: { data: [{ cids: ['id'] }] } } };
            redactor.ortb2(ortb2);
            expect(ortb2.site.content).to.eql({});
          });

          it('should keep generic content attributes and other site fields', () => {
            const site = {
              name: 'Example',
              domain: 'example.com',
              publisher: { id: 'pub' },
              cat: ['IAB1'],
              content: { len: 120, livestream: 0, genre: 'news', cat: ['IAB1'], language: 'en', prodq: 1, context: 1, ext: { other: true } }
            };
            const ortb2 = { site: JSON.parse(JSON.stringify(site)) };
            redactor.ortb2(ortb2);
            expect(ortb2.site).to.eql(site);
          });
        }
      });

      describe('.refererInfo', () => {
        function refererInfo() {
          return {
            reachedTop: true,
            isAmp: false,
            numIframes: 1,
            stack: ['https://example.com/news/story?id=1', null],
            topmostLocation: 'https://example.com/news/story?id=1',
            location: 'https://example.com/news/story?id=1',
            canonicalUrl: 'https://example.com/news/story',
            page: 'https://example.com/news/story?id=1',
            domain: 'example.com',
            ref: 'https://referrer.example/search?q=story',
            frameLocation: 'https://frame.example/ad?page=story',
            legacy: {
              reachedTop: true,
              isAmp: false,
              numIframes: 1,
              stack: ['https://example.com/news/story?id=1', null],
              referer: 'https://example.com/news/story?id=1',
              canonicalUrl: 'https://example.com/news/story'
            }
          };
        }

        it(`should ${allowed ? 'NOT ' : ''}reduce the URLs to their home page and remove the referrer`, () => {
          const ri = redactor.refererInfo(refererInfo());
          if (allowed) {
            expect(ri).to.eql(refererInfo());
          } else {
            const home = 'https://example.com/';
            expect(ri).to.eql({
              ...refererInfo(),
              stack: [home, null],
              topmostLocation: home,
              location: home,
              canonicalUrl: home,
              page: home,
              ref: null,
              frameLocation: 'https://frame.example/',
              legacy: {
                ...refererInfo().legacy,
                stack: [home, null],
                referer: home,
                canonicalUrl: home
              }
            });
          }
        });

        if (!allowed) {
          it('should leave null URLs as null', () => {
            const ri = redactor.refererInfo({ page: null, ref: null, canonicalUrl: null, frameLocation: null, stack: [] });
            expect(ri).to.eql({ page: null, ref: null, canonicalUrl: null, frameLocation: null, stack: [] });
          });

          REFERER_INFO_URL_PATHS.forEach(path => {
            it(`should set ${path} to null if it is not a URL`, () => {
              const ri = {};
              deepSetValue(ri, path, 'not a url');
              redactor.refererInfo(ri);
              expect(deepAccess(ri, path)).to.be.null;
            });
          });
        }
      });
    });
  });

  describe('addRedactedPaths', () => {
    // a path no real module registers
    const ORTB_PATH = 'site.ext.data.redactorSpec.id';
    const BID_PATH = 'ortb2Imp.ext.data.redactorSpec.id';

    before(() => {
      addRedactedPaths(ACTIVITY_TRANSMIT_PAGE_DETAIL, { ortb2: [ORTB_PATH], bidRequest: [BID_PATH] });
    });

    testAllowDeny(ACTIVITY_TRANSMIT_PAGE_DETAIL, (allowed) => {
      testPropertiesAreRemoved(() => redactor.ortb2, [ORTB_PATH], allowed);
      testPropertiesAreRemoved(() => redactor.bidRequest, [BID_PATH], allowed);
    });
  });
});

describe('getHomePage', () => {
  Object.entries({
    'https://example.com/path?q=1#h': 'https://example.com/',
    'http://example.com:8080/path': 'http://example.com:8080/',
    'not a url': null,
    'about:blank': null,
    '': null,
  }).forEach(([url, expected]) => {
    it(`returns ${expected} for "${url}"`, () => {
      expect(getHomePage(url)).to.equal(expected);
    });
  });

  [null, undefined].forEach(url => {
    it(`returns null for ${url}`, () => {
      expect(getHomePage(url)).to.be.null;
    });
  });
});

describe('pageDetail config', () => {
  const params = () => activityParams('bidder', 'mockBidder');

  afterEach(() => {
    config.resetConfig();
  });

  it('allows transmitPageDetail when not set', () => {
    expect(isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params())).to.be.true;
  });

  [false, 'true', 1].forEach(reduce => {
    it(`allows transmitPageDetail when reduce is ${JSON.stringify(reduce)}`, () => {
      config.setConfig({ pageDetail: { reduce } });
      expect(isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params())).to.be.true;
    });
  });

  it('denies transmitPageDetail to every component when reduce is true', () => {
    config.setConfig({ pageDetail: { reduce: true } });
    [params(), activityParams('analytics', 'mockAnalytics'), activityParams('prebid', 'gamAdServerVideo')].forEach(p => {
      expect(isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, p)).to.be.false;
    });
  });

  describe('gamVideo', () => {
    const gamVideo = () => activityParams('prebid', 'gamAdServerVideo');

    [
      [undefined, undefined, true],
      [undefined, true, false],
      [undefined, false, true],
      [false, true, false],
      [false, false, true],
      [true, undefined, false],
      [true, true, false],
      [true, false, true],
      [true, 'false', false],
    ].forEach(([reduce, gamVideoSetting, allowed]) => {
      it(`${allowed ? 'allows' : 'denies'} transmitPageDetail to the GAM video module with reduce: ${reduce}, gamVideo: ${JSON.stringify(gamVideoSetting)}`, () => {
        config.setConfig({ pageDetail: { reduce, gamVideo: gamVideoSetting } });
        expect(isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, gamVideo())).to.equal(allowed);
      });
    });

    it('does not change other components', () => {
      config.setConfig({ pageDetail: { gamVideo: true } });
      expect(isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params())).to.be.true;
      config.setConfig({ pageDetail: { reduce: true, gamVideo: false } });
      expect(isActivityAllowed(ACTIVITY_TRANSMIT_PAGE_DETAIL, params())).to.be.false;
    });
  });
});
