import { metadataRepository } from '../../../libraries/metadata/metadata.js';
import {
  checkDisclosure, dynamicDisclosureCollector, ENFORCE_ALIAS,
  ENFORCE_OFF,
  ENFORCE_STRICT,
  getDisclosures,
  storageControlRule,
  deactivate
} from '../../../modules/storageControl.js';
import {
  ACTIVITY_PARAM_ADAPTER_CODE,
  ACTIVITY_PARAM_COMPONENT,
  ACTIVITY_PARAM_COMPONENT_NAME,
  ACTIVITY_PARAM_COMPONENT_TYPE, ACTIVITY_PARAM_STORAGE_KEY,
  ACTIVITY_PARAM_STORAGE_TYPE
} from '../../../src/activities/params.js';
import { MODULE_TYPE_BIDDER } from '../../../src/activities/modules.js';
import { STORAGE_TYPE_COOKIES } from '../../../src/storageManager.js';
import * as utils from '../../../src/utils.js';

// since the module is on by default, importing it here turn it on for other tests
// that happen to run together with this suite - turn it off
deactivate();

describe('storageControl', () => {
  describe('getDisclosures', () => {
    let metadata;
    beforeEach(() => {
      metadata = metadataRepository();
    });

    function mkParams(type = STORAGE_TYPE_COOKIES, key = undefined, bidder = 'mockBidder') {
      return {
        [ACTIVITY_PARAM_COMPONENT_TYPE]: MODULE_TYPE_BIDDER,
        [ACTIVITY_PARAM_COMPONENT_NAME]: bidder,
        [ACTIVITY_PARAM_STORAGE_TYPE]: type,
        [ACTIVITY_PARAM_STORAGE_KEY]: key
      };
    }

    it('should return null when no metadata is available', () => {
      expect(getDisclosures(mkParams(), metadata)).to.be.null;
    });

    describe('when metadata is available', () => {
      beforeEach(() => {
        metadata.register('mockModule', {
          disclosures: {
            'mock.url': {
              disclosures: [
                {
                  identifier: 'mockCookie',
                  type: 'cookie'
                },
                {
                  identifier: 'mockKey',
                  type: 'web'
                },
                {
                  identifier: 'wildcard*',
                  type: 'cookie'
                },
                {
                  identifier: 'wrongType',
                  type: 'wrong'
                }
              ]
            }
          },
          components: [
            {
              [ACTIVITY_PARAM_COMPONENT_TYPE]: MODULE_TYPE_BIDDER,
              [ACTIVITY_PARAM_COMPONENT_NAME]: 'mockBidder',
              disclosureURL: 'mock.url'
            },
            {
              [ACTIVITY_PARAM_COMPONENT_TYPE]: MODULE_TYPE_BIDDER,
              [ACTIVITY_PARAM_COMPONENT_NAME]: 'mockAlias',
              disclosureURL: null,
              aliasOf: 'mockBidder'
            },
            {
              [ACTIVITY_PARAM_COMPONENT_TYPE]: MODULE_TYPE_BIDDER,
              [ACTIVITY_PARAM_COMPONENT_NAME]: 'noDisclosureBidder',
              disclosureURL: null,
            },
          ]
        });
      });

      it('should return an empty array when bidder has no disclosure', () => {
        expect(getDisclosures(mkParams(STORAGE_TYPE_COOKIES, 'mockCookie', 'noDisclosureBidder'), metadata)).to.eql({
          disclosureURLs: {
            noDisclosureBidder: null
          },
          matches: []
        });
      });

      it('should return an empty array if the type is neither web nor cookie', () => {
        expect(getDisclosures(mkParams(STORAGE_TYPE_COOKIES, 'wrongType', 'mockBidder'), metadata).matches).to.eql([]);
      });

      Object.entries({
        'its own module': 'mockBidder',
        'the parent module, when an alias': 'mockAlias'
      }).forEach(([t, bidderCode]) => {
        it(`should return matching disclosures for ${t}`, () => {
          expect(getDisclosures(mkParams(STORAGE_TYPE_COOKIES, 'mockCookie', bidderCode), metadata).matches).to.eql(
            [
              {
                componentName: 'mockBidder',
                disclosureURL: 'mock.url',
                disclosure: {
                  identifier: 'mockCookie',
                  type: 'cookie'
                },
              }
            ]
          );
        });
      });

      [
        'wildcard',
        'wildcard_any',
        'wildcard*'
      ].forEach(key => {
        it(`can match wildcard disclosure (${key})`, () => {
          expect(getDisclosures(mkParams(STORAGE_TYPE_COOKIES, key), metadata)).to.eql({
            disclosureURLs: {
              mockBidder: 'mock.url'
            },
            matches: [
              {
                componentName: 'mockBidder',
                disclosureURL: 'mock.url',
                disclosure: {
                  identifier: 'wildcard*',
                  type: 'cookie'
                },
              }
            ]
          });
        });
      });

      describe('when a component has more than one disclosure', () => {
        beforeEach(() => {
          metadata.register('multiModule', {
            disclosures: {
              'other.url': {
                disclosures: [
                  {
                    identifier: 'otherCookie',
                    type: 'cookie'
                  }
                ]
              }
            },
            components: [
              {
                [ACTIVITY_PARAM_COMPONENT_TYPE]: MODULE_TYPE_BIDDER,
                [ACTIVITY_PARAM_COMPONENT_NAME]: 'multiBidder',
                disclosureURL: ['mock.url', 'other.url']
              },
              {
                [ACTIVITY_PARAM_COMPONENT_TYPE]: MODULE_TYPE_BIDDER,
                [ACTIVITY_PARAM_COMPONENT_NAME]: 'multiAlias',
                disclosureURL: null,
                aliasOf: 'multiBidder'
              }
            ]
          });
        });

        Object.entries({
          mockCookie: 'mock.url',
          otherCookie: 'other.url'
        }).forEach(([key, url]) => {
          it(`should match keys disclosed in any of them (${key})`, () => {
            expect(getDisclosures(mkParams(STORAGE_TYPE_COOKIES, key, 'multiBidder'), metadata)).to.eql({
              disclosureURLs: {
                multiBidder: ['mock.url', 'other.url']
              },
              matches: [
                {
                  componentName: 'multiBidder',
                  disclosureURL: url,
                  disclosure: {
                    identifier: key,
                    type: 'cookie'
                  }
                }
              ]
            });
          });

          it(`should match keys disclosed in any of the parent's (${key})`, () => {
            const { disclosed, parent } = checkDisclosure(mkParams(STORAGE_TYPE_COOKIES, key, 'multiAlias'), (params) => getDisclosures(params, metadata));
            expect(disclosed).to.be.false;
            expect(parent).to.be.true;
          });
        });

        it('should consider keys disclosed if any of them disclose it', () => {
          expect(checkDisclosure(mkParams(STORAGE_TYPE_COOKIES, 'otherCookie', 'multiBidder'), (params) => getDisclosures(params, metadata))).to.eql({
            disclosed: true,
            parent: false,
            reason: null
          });
        });

        it('should list all of them when a key is not disclosed', () => {
          const { disclosed, reason } = checkDisclosure(mkParams(STORAGE_TYPE_COOKIES, 'undisclosed', 'multiBidder'), (params) => getDisclosures(params, metadata));
          expect(disclosed).to.be.false;
          expect(reason).to.contain('@ mock.url, other.url');
        });
      });

      it('should not match when storage type differs', () => {
        expect(getDisclosures(mkParams(STORAGE_TYPE_COOKIES, 'mockKey'), metadata)).to.eql({
          disclosureURLs: {
            mockBidder: 'mock.url',
          },
          matches: []
        });
      });

      describe('when the component is an alias without metadata', () => {
        function mkAliasParams(key, adapterCode = 'mockBidder', alias = 'dynamicAlias') {
          return {
            ...mkParams(STORAGE_TYPE_COOKIES, key, alias),
            [ACTIVITY_PARAM_COMPONENT]: `${MODULE_TYPE_BIDDER}.${alias}`,
            [ACTIVITY_PARAM_ADAPTER_CODE]: adapterCode
          };
        }

        const check = (params) => checkDisclosure(params, (params) => getDisclosures(params, metadata));

        it('should return disclosures from the aliased module', () => {
          expect(getDisclosures(mkAliasParams('mockCookie'), metadata)).to.eql({
            disclosureURLs: {
              mockBidder: 'mock.url'
            },
            matches: [
              {
                componentName: 'mockBidder',
                disclosureURL: 'mock.url',
                disclosure: {
                  identifier: 'mockCookie',
                  type: 'cookie'
                }
              }
            ]
          });
        });

        ['unknownBidder', 'dynamicAlias'].forEach(adapterCode => {
          it(`should report missing metadata when there is none for the adapter code either (${adapterCode})`, () => {
            const params = mkAliasParams('mockCookie', adapterCode);
            expect(getDisclosures(params, metadata)).to.be.null;
            const { disclosed, parent, reason } = check(params);
            expect(disclosed).to.be.false;
            expect(parent).to.be.false;
            expect(reason).to.contain('metadata is missing');
          });
        });

        it('should prefer aliasOf over the adapter code when the alias has metadata', () => {
          expect(getDisclosures(mkAliasParams('mockCookie', 'noDisclosureBidder', 'mockAlias'), metadata).disclosureURLs).to.eql({
            mockAlias: null,
            mockBidder: 'mock.url'
          });
        });

        it('should give the same result as an alias with metadata when the aliased module discloses the key', () => {
          const result = check(mkAliasParams('mockCookie'));
          expect(result).to.eql({
            disclosed: false,
            parent: true,
            reason: 'Storage key "mockCookie" is disclosed by module "mockBidder", but not by "dynamicAlias" itself (the latter is an alias of the former)'
          });
          const staticResult = check(mkAliasParams('mockCookie', 'mockBidder', 'mockAlias'));
          expect(staticResult).to.eql({
            ...result,
            reason: result.reason.replace('dynamicAlias', 'mockAlias')
          });
        });

        Object.entries({
          mockBidder: '@ mock.url',
          noDisclosureBidder: '- no disclosure URL was provided, or it could not be retrieved'
        }).forEach(([adapterCode, suffix]) => {
          it(`should refer to the aliased module when it does not disclose the key (${adapterCode})`, () => {
            expect(check(mkAliasParams('undisclosed', adapterCode))).to.eql({
              disclosed: false,
              parent: false,
              reason: `Storage key "undisclosed" (for cookie storage) is not disclosed by "bidder.dynamicAlias" (an alias of "${adapterCode}") ${suffix}`
            });
          });
        });

        describe('storageControlRule', () => {
          let sandbox;
          beforeEach(() => {
            sandbox = sinon.createSandbox();
            sandbox.stub(utils, 'logWarn');
          });
          afterEach(() => {
            sandbox.restore();
          });

          [
            { enforcement: ENFORCE_STRICT, key: 'mockCookie', allowed: false, reason: 'is disclosed by module "mockBidder"' },
            { enforcement: ENFORCE_ALIAS, key: 'mockCookie', allowed: true, reason: 'is disclosed by module "mockBidder"' },
            { enforcement: ENFORCE_OFF, key: 'mockCookie', allowed: true, reason: 'is disclosed by module "mockBidder"' },
            { enforcement: ENFORCE_STRICT, key: 'undisclosed', allowed: false, reason: 'is not disclosed by' },
            { enforcement: ENFORCE_ALIAS, key: 'undisclosed', allowed: false, reason: 'is not disclosed by' },
            { enforcement: ENFORCE_OFF, key: 'undisclosed', allowed: true, reason: 'is not disclosed by' },
          ].forEach(({ enforcement, key, allowed, reason }) => {
            it(`should ${allowed ? 'allow with a warning' : 'deny'} when enforcement is ${enforcement} and key is ${key}`, () => {
              const result = storageControlRule(() => enforcement, check)(mkAliasParams(key));
              if (allowed) {
                expect(result).to.not.exist;
                sinon.assert.calledWith(utils.logWarn, 'storageControl:', sinon.match(reason));
              } else {
                expect(result.allow).to.be.false;
                expect(result.reason).to.contain(reason);
                sinon.assert.notCalled(utils.logWarn);
              }
            });
          });
        });
      });
    });
  });
  describe('checkDisclosure', () => {
    let disclosures;
    beforeEach(() => {
      disclosures = sinon.stub();
    });
    it('should not check when no key is present (e.g. cookiesAreEnabled)', () => {
      expect(checkDisclosure({
        [ACTIVITY_PARAM_COMPONENT_TYPE]: 'bidder',
        [ACTIVITY_PARAM_COMPONENT_NAME]: 'mockBidder',
        [ACTIVITY_PARAM_STORAGE_TYPE]: STORAGE_TYPE_COOKIES
      }, disclosures).disclosed).to.be.null;
      sinon.assert.notCalled(disclosures);
    });

    it('should return true when key is disclosed', () => {
      const params = {
        [ACTIVITY_PARAM_COMPONENT_TYPE]: 'bidder',
        [ACTIVITY_PARAM_COMPONENT_NAME]: 'mockBidder',
        [ACTIVITY_PARAM_STORAGE_TYPE]: STORAGE_TYPE_COOKIES,
        [ACTIVITY_PARAM_STORAGE_KEY]: 'mockCookie'
      };
      disclosures.returns({
        matches: [{
          componentName: 'mockBidder',
          identifier: 'mockCookie'
        }]
      });
      expect(checkDisclosure(params, disclosures).disclosed).to.be.true;
      sinon.assert.calledWith(disclosures, params);
    });
  });
  describe('storageControlRule', () => {
    let enforcement, checkResult, rule;
    beforeEach(() => {
      rule = storageControlRule(() => enforcement, () => checkResult);
    });

    it('should allow when disclosed is null', () => {
      enforcement = ENFORCE_STRICT;
      checkResult = { disclosed: null };
      expect(rule()).to.not.exist;
    });

    it('should allow when there is no disclosure, but enforcement is off', () => {
      enforcement = ENFORCE_OFF;
      checkResult = { disclosed: false, parent: false };
      expect(rule()).to.not.exist;
    });

    it('should allow when disclosed is true', () => {
      enforcement = ENFORCE_STRICT;
      checkResult = { disclosed: true };
      expect(rule()).to.not.exist;
    });

    it('should deny when enforcement is strict and disclosure is done by the aliased module', () => {
      enforcement = ENFORCE_STRICT;
      checkResult = { disclosed: false, parent: true, reason: 'denied' };
      expect(rule()).to.eql({ allow: false, reason: 'denied' });
    });

    it('should deny by default when enforcement is not set', () => {
      enforcement = undefined;
      checkResult = { disclosed: false, parent: false, reason: 'denied' };
      expect(rule()).to.eql({ allow: false, reason: 'denied' });
    });

    it('should allow when enforcement is allowAliases and disclosure is done by the aliased module', () => {
      enforcement = ENFORCE_ALIAS;
      checkResult = { disclosed: false, parent: true, reason: 'allowed' };
      expect(rule()).to.not.exist;
    });
  });

  describe('dynamic disclosures', () => {
    let next, hook, getDisclosures;
    beforeEach(() => {
      next = sinon.stub();
      ({ hook, getDisclosures } = dynamicDisclosureCollector());
    });
    it('should collect and return disclosures', () => {
      const disclosure = { identifier: 'mock', type: 'web', purposes: [1] };
      hook(next, 'module', disclosure);
      sinon.assert.calledWith(next, 'module', disclosure);
      expect(getDisclosures()).to.eql([
        {
          disclosedBy: ['module'],
          ...disclosure
        }
      ]);
    });
    it('should update disclosures for the same identifier', () => {
      hook(next, 'module1', { identifier: 'mock', type: 'cookie', maxAgeSeconds: 10, cookieRefresh: true, purposes: [1] });
      hook(next, 'module2', { identifier: 'mock', type: 'cookie', maxAgeSeconds: 1, cookieRefresh: true, purposes: [2] });
      expect(getDisclosures()).to.eql([{
        disclosedBy: ['module1', 'module2'],
        identifier: 'mock',
        type: 'cookie',
        maxAgeSeconds: 10,
        cookieRefresh: true,
        purposes: [1, 2]
      }]);
    });
    it('should not repeat the same module', () => {
      const disclosure = {
        identifier: 'mock', type: 'web', purposes: [1]
      };
      hook(next, 'module', disclosure);
      hook(next, 'module', disclosure);
      expect(getDisclosures()).to.eql([{
        disclosedBy: ['module'],
        ...disclosure
      }]);
    });
    it('should treat web and cookie disclosures as separate', () => {
      hook(next, 'module1', { identifier: 'mock', type: 'cookie', purposes: [1] });
      hook(next, 'module2', { identifier: 'mock', type: 'web', purposes: [2] });
      expect(getDisclosures()).to.have.deep.members([
        {
          disclosedBy: ['module1'],
          identifier: 'mock',
          type: 'cookie',
          purposes: [1],
        },
        {
          disclosedBy: ['module2'],
          identifier: 'mock',
          type: 'web',
          purposes: [2]
        }
      ]);
    });
  });
});
