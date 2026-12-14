import {
  accessDeviceRule,
  accessRequestCredentialsRule,
  ACTIVE_RULES,
  DEFAULT_PURPOSE_DECLARATION,
  enrichEidsRule,
  fetchBidsRule,
  getAcceptableFlags,
  getAcpId,
  getGvlid,
  getGvlidFromAnalyticsAdapter,
  getPurposeDeclarations,
  NO_PURPOSE_DECLARATION,
  reportAnalyticsRule,
  setEnforcementConfig,
  STRICT_STORAGE_ENFORCEMENT,
  syncUserRule,
  transmitEidsRule,
  transmitPreciseGeoRule,
  ufpdRule,
  validateRules
} from 'modules/tcfControl.js';
import { config } from 'src/config.js';
import adapterManager, { gdprDataHandler } from 'src/adapterManager.js';
import * as utils from 'src/utils.js';
import {
  MODULE_TYPE_ANALYTICS,
  MODULE_TYPE_BIDDER,
  MODULE_TYPE_PREBID,
  MODULE_TYPE_UID
} from '../../../src/activities/modules.js';
import * as events from 'src/events.js';
import { requestBids } from 'src/prebid.js';
import { hook } from '../../../src/hook.js';
import { GDPR_ACPIDS, GDPR_GVLIDS, GVL_PURPOSES, VENDORLESS_GVLID } from '../../../src/consentHandler.js';
import { activityParams } from '../../../src/activities/activityParams.js';

describe('gdpr enforcement', function () {
  let logWarnSpy;

  const staticConfig = {
    cmpApi: 'static',
    timeout: 7500,
    consentData: {
      getTCData: {
        'tcString': 'COuqj-POu90rDBcBkBENAZCgAPzAAAPAACiQFwwBAABAA1ADEAbQC4YAYAAgAxAG0A',
        'cmpId': 92,
        'cmpVersion': 100,
        'tcfPolicyVersion': 2,
        'gdprApplies': true,
        'isServiceSpecific': true,
        'useNonStandardStacks': false,
        'purposeOneTreatment': false,
        'publisherCC': 'US',
        'cmpStatus': 'loaded',
        'eventStatus': 'tcloaded',
        'outOfBand': {
          'allowedVendors': {},
          'discloseVendors': {}
        },
        'purpose': {
          'consents': {
            '1': true,
            '2': true,
            '3': true,
            '7': true
          },
          'legitimateInterests': {
            '1': false,
            '2': true,
            '3': false
          }
        },
        'vendor': {
          'consents': {
            '1': true,
            '2': true,
            '3': false,
            '4': true,
            '5': false
          },
          'legitimateInterests': {
            '1': false,
            '2': true,
            '3': false,
            '4': false,
            '5': false
          }
        },
        'specialFeatureOptins': {
          '1': false,
          '2': false
        },
        'restrictions': {},
        'publisher': {
          'consents': {
            '1': false,
            '2': false,
            '3': false
          },
          'legitimateInterests': {
            '1': false,
            '2': false,
            '3': false
          },
          'customPurpose': {
            'consents': {},
            'legitimateInterests': {}
          }
        }
      }
    }
  };
  let gvlids, acpids, sandbox;

  function setupConsentData({ gdprApplies = true, apiVersion = 2, tcDataMutator } = {}) {
    const cd = utils.deepClone(staticConfig);
    if (typeof tcDataMutator === 'function') {
      tcDataMutator(cd.consentData.getTCData);
    }
    const consent = {
      vendorData: cd.consentData.getTCData,
      gdprApplies,
      apiVersion
    };
    sandbox.stub(gdprDataHandler, 'getConsentData').callsFake(() => consent);
    return consent;
  }

  before(() => {
    hook.ready();
  });

  after(function () {
    requestBids.getHooks().remove();
  });

  function expectAllow(allow, ruleResult) {
    if (allow) {
      expect(ruleResult).to.not.exist;
    } else {
      sinon.assert.match(ruleResult, { allow: false });
    }
  }

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    gvlids = {};
    acpids = {};
    sandbox.stub(GDPR_GVLIDS, 'get').callsFake((name) => ({ gvlid: gvlids[name], modules: {} }));
    sandbox.stub(GDPR_ACPIDS, 'get').callsFake((name) => ({ gvlid: acpids[name], modules: {} }));
  });

  afterEach(() => {
    sandbox.restore();
  });
  describe('getPurposeDeclarations', () => {
    const GVL_ID = 123;
    let origDecl, decl;
    beforeEach(() => {
      origDecl = GVL_PURPOSES[GVL_ID];
      delete GVL_PURPOSES[GVL_ID];
      decl = {
        purposes: [1],
        legIntPurposes: [2],
        flexiblePurposes: [2],
        specialFeatures: [3]
      };
    });
    afterEach(() => {
      GVL_PURPOSES[GVL_ID] = origDecl;
      config.resetConfig();
    });
    it('should use data from GVL_PURPOSES', () => {
      GVL_PURPOSES[GVL_ID] = decl;
      expect(getPurposeDeclarations(GVL_ID)).to.eql(decl);
    });
    it('should give precedence to gvlLegalBasisMapping', () => {
      GVL_PURPOSES[GVL_ID] = decl;
      config.setConfig({
        gvlLegalBasisMapping: {
          [GVL_ID]: {
            ...decl,
            purposes: [1, 3]
          }
        }
      });
      expect(getPurposeDeclarations(GVL_ID)).to.eql({
        ...decl,
        purposes: [1, 3]
      });
    });
    it('should provide defaults for gvlLegalBasisMapping', () => {
      config.setConfig({
        gvlLegalBasisMapping: {
          [GVL_ID]: {
            purposes: [1]
          }
        }
      });
      expect(getPurposeDeclarations(GVL_ID)).to.eql({
        purposes: [1],
        legIntPurposes: [],
        flexiblePurposes: [],
        specialFeatures: []
      });
    });
    Object.entries({
      'no declaration is available for a GVL ID': GVL_ID,
      'GVL ID is not known': null
    }).forEach(([t, gvlid]) => {
      it('should fall back to allow (almost) anything when defaultLegalBasis is not set', () => {
        expect(getPurposeDeclarations(gvlid)).to.eql(DEFAULT_PURPOSE_DECLARATION);
      });
      it('should fall back to defaultLegalBasis when provided', () => {
        config.setConfig({
          consentManagement: {
            gdpr: {
              defaultLegalBasis: {
                purposes: [1]
              }
            }
          }
        });
        expect(getPurposeDeclarations(gvlid)).to.eql({
          purposes: [1],
          legIntPurposes: [],
          flexiblePurposes: [],
          specialFeatures: [],
        });
      });
    });
    it('should fall back to allow nothing when the declaration is invalid', () => {
      config.setConfig({
        gvlLegalBasisMapping: {
          [GVL_ID]: {
            flexiblePurposes: [2]
          }
        }
      });
      expect(getPurposeDeclarations(GVL_ID)).to.eql(NO_PURPOSE_DECLARATION);
    });
  });

  describe('getAcceptableFlags', () => {
    let consentData;

    beforeEach(() => {
      consentData = {
        vendorData: {
          publisher: {
            restrictions: {}
          }
        }
      };
    });

    Object.entries({
      'purpose accepts consent': {
        type: 'purpose',
        gvlid: 123,
        purpose: 2,
        declaration: {
          purposes: [2],
          legIntPurposes: [],
          flexiblePurposes: [],
        },
        expectation: {
          acceptConsent: true,
          acceptLI: false
        }
      },
      'purpose accepts LI': {
        type: 'purpose',
        gvlid: 123,
        purpose: 2,
        declaration: {
          purposes: [],
          legIntPurposes: [2],
          flexiblePurposes: []
        },
        expectation: {
          acceptConsent: true,
          acceptLI: true,
        }
      },
      'purpose is flexible (default consent)': {
        type: 'purpose',
        gvlid: 123,
        purpose: 2,
        declaration: {
          purposes: [2],
          legIntPurposes: [],
          flexiblePurposes: [2],
        },
        expectation: {
          acceptConsent: true,
          acceptLI: true,
        }
      },
      'purpose is flexible (default LI)': {
        type: 'purpose',
        gvlid: 123,
        purpose: 2,
        declaration: {
          purposes: [],
          legIntPurposes: [2],
          flexiblePurposes: [2],
        },
        expectation: {
          acceptConsent: true,
          acceptLI: true,
        }
      },
      'special feature is declared': {
        type: 'feature',
        gvlid: 123,
        purpose: 2,
        declaration: {
          specialFeatures: [2]
        },
        expectation: {
          acceptConsent: true,
          acceptLI: false,
        }
      },
      'special feature is not declared': {
        type: 'feature',
        gvlid: 123,
        purpose: 2,
        declaration: {
          specialFeatures: []
        },
        expectation: {
          acceptConsent: false,
          acceptLI: false
        }
      },
      'vendorless gvlid, LI purpose': {
        type: 'purpose',
        gvlid: VENDORLESS_GVLID,
        purpose: 2,
        declaration: {
          // should be ignored
          legIntPurposes: [],
          purposes: [],
          flexiblePurposes: []
        },
        expectation: {
          acceptLI: true,
          acceptConsent: true
        }
      },
      'vendorless gvlid, non-LI purpose': {
        type: 'purpose',
        gvlid: VENDORLESS_GVLID,
        purpose: 4,
        declaration: {
          // should be ignored
          legIntPurposes: [],
          purposes: [],
          flexiblePurposes: []
        },
        expectation: {
          acceptLI: false,
          acceptConsent: true
        }
      },
      'vendorless gvlid, special feature': {
        type: 'feature',
        gvlid: VENDORLESS_GVLID,
        purpose: 1,
        declaration: {
          // should be ignored
          legIntPurposes: [],
          purposes: [],
          flexiblePurposes: []
        },
        expectation: {
          acceptLI: false,
          acceptConsent: true
        }
      }
    }).forEach(([t, { gvlid, purpose, type, declaration, expectation }]) => {
      describe(t, () => {
        function getPurposes(id) {
          if (id === gvlid) return declaration;
        }
        describe('with no restrictions', () => {
          it(`should return acceptConsent=${expectation.acceptConsent}, acceptLI=${expectation.acceptLI}`, () => {
            expect(getAcceptableFlags({}, type, purpose, gvlid, getPurposes)).to.eql({
              acceptConsent: expectation.acceptConsent,
              acceptLI: expectation.acceptLI
            });
          });
        });
        describe('with restrictions', () => {
          [
            {
              restriction: 0,
              expectation: {
                acceptConsent: false,
                acceptLI: false,
              }
            },
            {
              restriction: 1,
              expectation: {
                acceptConsent: expectation.acceptConsent,
                acceptLI: false
              }
            },
            {
              restriction: 2,
              expectation: {
                acceptConsent: false,
                acceptLI: expectation.acceptLI
              }
            },
          ].forEach(({ restriction, expectation: newExpectation }) => {
            describe(`restriction is ${restriction}`, () => {
              const restrictedExpectation = type === 'feature' ? expectation : newExpectation;

              it(`should return ${JSON.stringify(restrictedExpectation)}`, () => {
                consentData.vendorData.publisher.restrictions = {
                  [purpose]: {
                    [gvlid]: restriction
                  }
                };
                expect(getAcceptableFlags(consentData, type, purpose, gvlid, getPurposes)).to.eql(restrictedExpectation);
              });
            });
          });
        });
      });
    });
  });

  Object.entries({
    accessDeviceRule,
    accessRequestCredentialsRule
  }).forEach(([name, rule]) => {
    describe(name, () => {
      afterEach(() => {
        config.resetConfig();
      });

      it('should not check for consent when enforcePurpose and enforceVendor are false', function () {
        Object.assign(gvlids, {
          appnexus: 1,
          rubicon: 5
        });
        setEnforcementConfig({
          gdpr: {
            rules: [{
              purpose: 'storage',
              enforcePurpose: false,
              enforceVendor: false,
              vendorExceptions: ['appnexus']
            }]
          }
        });
        setupConsentData();
        ['appnexus', 'rubicon'].forEach(bidder => expectAllow(true, rule(activityParams(MODULE_TYPE_BIDDER, bidder))));
      });

      it('should check consent for all vendors when enforcePurpose and enforceVendor are true', function () {
        Object.assign(gvlids, {
          appnexus: 1,
          rubicon: 3
        });
        setEnforcementConfig({
          gdpr: {
            rules: [{
              purpose: 'storage',
              enforcePurpose: true,
              enforceVendor: true,
            }]
          }
        });
        setupConsentData();
        Object.entries({
          appnexus: true,
          rubicon: false
        }).forEach(([bidder, isAllowed]) => {
          expectAllow(isAllowed, rule(activityParams(MODULE_TYPE_BIDDER, bidder)));
        });
      });

      it('should allow device access when gdprApplies is false and hasDeviceAccess flag is true', function () {
        gvlids.appnexus = 1;
        setEnforcementConfig({
          gdpr: {
            rules: [{
              purpose: 'storage',
              enforcePurpose: true,
              enforceVendor: true,
              vendorExceptions: []
            }]
          }
        });
        setupConsentData({
          gdprApplies: false
        });
        expectAllow(true, rule(activityParams(MODULE_TYPE_BIDDER, 'appnexus')));
      });

      it('should accept TCF 2.3 tcData (tcfPolicyVersion 3, disclosedVendors)', function () {
        gvlids.appnexus = 1;
        setEnforcementConfig({
          gdpr: {
            rules: [{
              purpose: 'storage',
              enforcePurpose: true,
              enforceVendor: true,
              vendorExceptions: []
            }]
          }
        });
        setupConsentData({
          tcDataMutator: (tcData) => {
            tcData.tcfPolicyVersion = 3;
            tcData.disclosedVendors = { '1': true, '2': true };
          }
        });
        expectAllow(true, rule(activityParams(MODULE_TYPE_BIDDER, 'appnexus')));
      });

      it('should use gvlMapping set by publisher', function() {
        config.setConfig({
          'gvlMapping': {
            'appnexus': 4
          }
        });
        setEnforcementConfig({
          gdpr: {
            rules: [{
              purpose: 'storage',
              enforcePurpose: true,
              enforceVendor: true,
              vendorExceptions: []
            }]
          }
        });
        setupConsentData();
        expectAllow(true, rule(activityParams(MODULE_TYPE_BIDDER, 'appnexus')));
      });
    });
  });

  it(`accessDeviceRule should not enforce consent for vendorless modules if ${STRICT_STORAGE_ENFORCEMENT} is not set`, () => {
    setEnforcementConfig({});
    setupConsentData();
    expectAllow(true, accessDeviceRule(activityParams(MODULE_TYPE_PREBID, 'mockCoreModule')));
  });

  describe('syncUserRule', () => {
    it('should allow bidder to do user sync if consent is true', function () {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'storage',
            enforcePurpose: false,
            enforceVendor: true,
            vendorExceptions: ['sampleBidder2']
          }]
        }
      });
      setupConsentData();
      Object.assign(gvlids, {
        sampleBidder1: 1,
        sampleBidder2: 2
      });
      Object.keys(gvlids).forEach(bidder => expect(syncUserRule(activityParams(MODULE_TYPE_BIDDER, bidder))).to.not.exist);
    });

    it('should not allow bidder to do user sync if user has denied consent', function () {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'storage',
            enforcePurpose: false,
            enforceVendor: true,
            vendorExceptions: []
          }]
        }
      });
      setupConsentData();
      Object.assign(gvlids, {
        sampleBidder1: 1,
        sampleBidder2: 3
      });

      Object.entries({
        sampleBidder1: true,
        sampleBidder2: false
      }).forEach(([bidder, isAllowed]) => {
        expectAllow(isAllowed, syncUserRule(activityParams(MODULE_TYPE_BIDDER, bidder)));
      });
    });

    it('should not check vendor consent when enforceVendor is false', function () {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'storage',
            enforcePurpose: true,
            enforceVendor: false,
            vendorExceptions: ['sampleBidder1']
          }]
        }
      });
      setupConsentData();
      Object.assign(gvlids, {
        sampleBidder1: 1,
        sampleBidder2: 3
      });
      Object.keys(gvlids).forEach(bidder => expect(syncUserRule(activityParams(MODULE_TYPE_BIDDER, bidder))).to.not.exist);
    });
  });
  describe('enrichEidsRule', () => {
    it('should allow user id module if consent is given', function () {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'storage',
            enforcePurpose: false,
            enforceVendor: true,
            vendorExceptions: []
          }]
        }
      });
      setupConsentData();
      gvlids.sampleUserId = 1;
      expect(enrichEidsRule(activityParams(MODULE_TYPE_UID, 'sampleUserId'))).to.not.exist;
    });

    it('should allow userId module if gdpr not in scope', function () {
      gvlids.sampleUserId = 1;
      const consent = setupConsentData({ gdprApplies: false });
      consent.vendorData.purpose.consents['1'] = false;
      expect(enrichEidsRule(activityParams(MODULE_TYPE_UID, 'sampleUserId'))).to.not.exist;
    });

    it('should not allow user id module if user denied consent', function () {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'storage',
            enforcePurpose: false,
            enforceVendor: true,
            vendorExceptions: []
          }]
        }
      });
      setupConsentData();
      Object.assign(gvlids, {
        sampleUserId: 1,
        sampleUserId1: 3
      });
      Object.entries({
        sampleUserId: true,
        sampleUserId1: false
      }).forEach(([name, allow]) => {
        expectAllow(allow, enrichEidsRule(activityParams(MODULE_TYPE_UID, name)));
      });
    });
  });

  describe('fetchBidsRule', () => {
    afterEach(function () {
      config.resetConfig();
    });

    it('should block bidder which does not have consent and allow bidder which has consent (LI is established)', function () {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'basicAds',
            enforcePurpose: true,
            enforceVendor: true,
            vendorExceptions: []
          }]
        }
      });
      const cd = setupConsentData();
      Object.assign(gvlids, {
        bidder_1: 4,
        bidder_2: 5,
      });
      Object.assign(cd.vendorData.vendor.legitimateInterests, {
        4: true,
        5: true,
      });

      ['bidder_1', 'bidder_2'].forEach(bidder => expect(fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, bidder))).to.not.exist);
    });

    it('should block bidder which does not have consent and allow bidder which has consent (liTransparency is NOT established)', function() {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'basicAds',
            enforcePurpose: true,
            enforceVendor: true,
            vendorExceptions: ['bidder_3']
          }]
        }
      });
      const consent = setupConsentData();
      consent.vendorData.purpose.legitimateInterests['2'] = false;
      Object.assign(gvlids, {
        bidder_1: 4,
        bidder_2: 5,
      });
      Object.entries({
        bidder_1: true,
        bidder_2: false,
        bidder_3: true
      }).forEach(([bidder, allowed]) => {
        expectAllow(allowed, fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, bidder)));
      });
    });

    it('should allow S2S bidder when deferS2Sbidders is true', function() {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'basicAds',
            enforcePurpose: true,
            enforceVendor: true,
            vendorExceptions: [],
            deferS2Sbidders: true
          }]
        }
      });
      const consent = setupConsentData();
      consent.vendorData.vendor.consents = {};
      consent.vendorData.vendor.legitimateInterests = {};
      consent.vendorData.purpose.consents['2'] = true;

      const s2sBidderParams = activityParams(MODULE_TYPE_BIDDER, 's2sBidder', { isS2S: true });
      expectAllow(true, fetchBidsRule(s2sBidderParams));
    });

    it('should not make exceptions for client bidders when deferS2Sbidders is true', function() {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'basicAds',
            enforcePurpose: true,
            enforceVendor: true,
            vendorExceptions: [],
            deferS2Sbidders: true
          }]
        }
      });
      const consent = setupConsentData();
      consent.vendorData.vendor.consents = {};
      consent.vendorData.vendor.legitimateInterests = {};
      consent.vendorData.purpose.consents['2'] = true;

      const clientBidderParams = activityParams(MODULE_TYPE_BIDDER, 'clientBidder');
      expectAllow(false, fetchBidsRule(clientBidderParams));
    });
  });

  describe('modules with multiple GVL IDs', () => {
    beforeEach(() => {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'basicAds',
            enforcePurpose: true,
            enforceVendor: true,
            vendorExceptions: ['excepted']
          }]
        }
      });
    });

    afterEach(() => {
      config.resetConfig();
    });

    Object.entries({
      'all of them have consent': [[1, 2], true],
      'one of them does not have consent': [[1, 3], false],
      'none of them have consent': [[3, 5], false],
    }).forEach(([t, [ids, allow]]) => {
      it(`should ${allow ? 'allow' : 'deny'} when ${t}`, () => {
        setupConsentData();
        gvlids.bidder = ids;
        expectAllow(allow, fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, 'bidder')));
      });
    });

    it('should name the GVL IDs that have no legal basis', () => {
      setupConsentData();
      gvlids.bidder = [1, 3, 5];
      expect(fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, 'bidder'))).to.eql({
        allow: false,
        reason: 'no legal basis for GVL ID(s) 3, 5'
      });
    });

    it('should check each GVL ID against its own publisher restrictions', () => {
      setupConsentData({
        tcDataMutator(tcData) {
          tcData.publisher.restrictions = { 2: { 2: 0 } };
        }
      });
      gvlids.bidder = [1, 2];
      expectAllow(false, fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, 'bidder')));
    });

    it('should accept a list from gvlMapping', () => {
      setupConsentData();
      gvlids.bidder = 1;
      config.setConfig({ gvlMapping: { bidder: [1, 3] } });
      expectAllow(false, fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, 'bidder')));
    });

    it('should let vendorExceptions apply to all GVL IDs', () => {
      setupConsentData();
      gvlids.excepted = [3, 5];
      expectAllow(true, fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, 'excepted')));
    });

    it('should not check Additional Consent', () => {
      const cd = setupConsentData();
      cd.addtlConsent = '2~89~dv.';
      gvlids.bidder = [1, 3];
      acpids.bidder = 89;
      expectAllow(false, fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, 'bidder')));
    });

    it('should require legal basis for every GVL ID to transmit EIDs', () => {
      setupConsentData();
      gvlids.bidder = [1, 3];
      expectAllow(false, transmitEidsRule(activityParams(MODULE_TYPE_BIDDER, 'bidder')));
      gvlids.bidder = [1, 2];
      expectAllow(true, transmitEidsRule(activityParams(MODULE_TYPE_BIDDER, 'bidder')));
    });
  });

  describe('reportAnalyticsRule', () => {
    it('should use the GVL ID(s) from the analytics adapter when none was registered', () => {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'measurement',
            enforcePurpose: true,
            enforceVendor: true,
          }]
        }
      });
      setupConsentData();
      const adapter = {};
      sandbox.stub(adapterManager, 'getAnalyticsAdapter').withArgs('analytics').returns({ adapter });
      Object.entries({
        1: true,
        3: false,
      }).forEach(([gvlid, allow]) => {
        adapter.gvlid = () => Number(gvlid);
        expectAllow(allow, reportAnalyticsRule(activityParams(MODULE_TYPE_ANALYTICS, 'analytics')));
      });
      adapter.gvlid = () => [1, 3];
      expectAllow(false, reportAnalyticsRule(activityParams(MODULE_TYPE_ANALYTICS, 'analytics')));
    });

    it('should block analytics adapter which does not have consent and allow the one(s) which have consent', function() {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'measurement',
            enforcePurpose: true,
            enforceVendor: true,
            vendorExceptions: ['analyticsAdapter_B']
          }]
        }
      });

      Object.assign(gvlids, {
        analyticsAdapter_A: 3,
        analyticsAdapter_B: 5,
        analyticsAdapter_C: 1
      });

      setupConsentData();

      Object.entries({
        analyticsAdapter_A: false,
        analyticsAdapter_B: true,
        analyticsAdapter_C: true
      }).forEach(([adapter, allow]) => {
        expectAllow(allow, reportAnalyticsRule(activityParams(MODULE_TYPE_ANALYTICS, adapter)));
      });
    });
  });

  describe('transmitUfpdRule', () => {
    it('should allow when purpose 4 and vendor consent are given', () => {
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'personalizedAds',
            enforcePurpose: true,
            enforceVendor: true,
          }]
        }
      });
      Object.assign(gvlids, {
        mockBidder: 123
      });
      const consent = setupConsentData();
      consent.vendorData.purpose.consents[4] = true;
      consent.vendorData.vendor.consents[123] = true;
      expectAllow(true, ufpdRule(activityParams(MODULE_TYPE_BIDDER, 'mockBidder')));
    });

    it('should return deny by default when vendor consent is withheld', () => {
      setEnforcementConfig({});
      Object.assign(gvlids, {
        mockBidder: 123
      });
      const consent = setupConsentData();
      consent.vendorData.purpose.consents[4] = true;
      consent.vendorData.vendor.consents[123] = false;
      expectAllow(false, ufpdRule(activityParams(MODULE_TYPE_BIDDER, 'mockBidder')));
    });
  });

  describe('transmitEidsRule', () => {
    const GVL_ID = 123;
    const BIDDER = 'mockBidder';
    let cd;
    const RULES_2_10 = {
      basicAds: 2,
      personalizedAds: 4,
      measurement: 7,
    };

    beforeEach(() => {
      cd = setupConsentData();
      cd.vendorData = {
        vendor: {
          consents: {},
          legitimateInterests: {},
        },
        purpose: {
          consents: {},
          legitimateInterests: {}
        }
      };
      Object.assign(gvlids, {
        [BIDDER]: GVL_ID
      });
    });

    function setVendorConsent(type = 'consents') {
      cd.vendorData.vendor[type][GVL_ID] = true;
    }

    function runRule() {
      return transmitEidsRule(activityParams(MODULE_TYPE_BIDDER, BIDDER));
    }

    describe('default behavior', () => {
      const CS_PURPOSES = [3, 4, 5, 6, 7, 8, 9, 10];
      const LI_PURPOSES = [2];
      const CONSENT_TYPES = ['consents', 'legitimateInterests'];

      beforeEach(() => {
        config.setConfig({
          gvlLegalBasisMapping: {
            [GVL_ID]: {
              purposes: LI_PURPOSES.concat(CS_PURPOSES),
              flexiblePurposes: LI_PURPOSES
            }
          }
        });
      });
      afterEach(() => {
        config.resetConfig();
      });

      describe('should deny if', () => {
        describe('config is default', () => {
          beforeEach(() => {
            setEnforcementConfig({});
          });

          it('no consent is given, of any type or for any vendor', () => {
            expectAllow(false, runRule());
          });

          CONSENT_TYPES.forEach(type => {
            it(`vendor ${type} is given, but no purpose has consent`, () => {
              setVendorConsent(type);
              expectAllow(false, runRule());
            });

            it(`${type} is given for purpose other than 2-10`, () => {
              setVendorConsent(type);
              cd.vendorData.purpose[type][1] = true;
              expectAllow(false, runRule());
            });

            LI_PURPOSES.forEach(purpose => {
              it(`purpose ${purpose} has ${type}, but vendor does not`, () => {
                cd.vendorData.purpose[type][purpose] = true;
                expectAllow(false, runRule());
              });
            });
          });
        });

        describe(`no consent is given`, () => {
          [
            {
              enforcePurpose: false,
            },
            {
              enforceVendor: false,
            },
            {
              enforcePurpose: false,
              enforceVendor: false,
            }
          ].forEach(t => {
            it(`config has ${JSON.stringify(t)} for each of ${Object.keys(RULES_2_10).join(', ')}`, () => {
              setEnforcementConfig({
                gdpr: {
                  rules: Object.keys(RULES_2_10).map(rule => Object.assign({
                    purpose: rule,
                    vendorExceptions: [],
                    enforcePurpose: true,
                    enforceVendor: true
                  }, t))
                }
              });
              expectAllow(false, runRule());
            });
          });
        });
      });

      describe('should allow if', () => {
        describe('config is default', () => {
          beforeEach(() => {
            setEnforcementConfig({});
          });
          LI_PURPOSES.forEach(purpose => {
            it(`purpose ${purpose} has LI, vendor has LI`, () => {
              setVendorConsent('legitimateInterests');
              cd.vendorData.purpose.legitimateInterests[purpose] = true;
              expectAllow(true, runRule());
            });
          });

          LI_PURPOSES.concat(CS_PURPOSES).forEach(purpose => {
            it(`purpose ${purpose} has consent, vendor has consent`, () => {
              setVendorConsent();
              cd.vendorData.purpose.consents[purpose] = true;
              expectAllow(true, runRule());
            });
          });
        });

        Object.keys(RULES_2_10).forEach(rule => {
          it(`no consent given, but '${rule}' config has a vendor exception`, () => {
            setEnforcementConfig({
              gdpr: {
                rules: [
                  {
                    purpose: rule,
                    enforceVendor: false,
                    enforcePurpose: false,
                    vendorExceptions: [BIDDER]
                  }
                ]
              }
            });
            expectAllow(true, runRule());
          });

          it(`vendor consent is missing, but '${rule}' config has a softVendorException`, () => {
            setEnforcementConfig({
              gdpr: {
                rules: [
                  {
                    purpose: rule,
                    enforceVendor: false,
                    enforcePurpose: false,
                    softVendorExceptions: [BIDDER]
                  }
                ]
              }
            });
            cd.vendorData.purpose.consents[RULES_2_10[rule]] = true;
            expectAllow(true, runRule());
          });
        });
      });
    });

    describe('with eidsRequireP4consent', () => {
      function setupPAdsRule(cfg = {}) {
        setEnforcementConfig({
          gdpr: {
            rules: [
              Object.assign({
                purpose: 'personalizedAds',
                eidsRequireP4Consent: true,
                enforcePurpose: true,
                enforceVendor: true,
              }, cfg)
            ]
          }
        });
      }
      describe('allows when', () => {
        Object.entries({
          'purpose 4 consent is given'() {
            setupPAdsRule();
            setVendorConsent();
            cd.vendorData.purpose.consents[4] = true;
          },
          'enforcePurpose is false, with vendor consent given'() {
            setupPAdsRule({ enforcePurpose: false });
            setVendorConsent();
          },
          'enforceVendor is false, with purpose consent given'() {
            setupPAdsRule({ enforceVendor: false });
            cd.vendorData.purpose.consents[4] = true;
          },
          'vendor is excepted'() {
            setupPAdsRule({ vendorExceptions: [BIDDER] });
          },
          'vendor is softly excepted, with purpose consent given'() {
            setupPAdsRule({ softVendorExceptions: [BIDDER] });
            cd.vendorData.purpose.consents[4] = true;
          }
        }).forEach(([t, setup]) => {
          it(t, () => {
            setup();
            expectAllow(true, runRule());
          });
        });
      });
      describe('denies when', () => {
        Object.entries({
          'purpose 4 consent is not given'() {
            setupPAdsRule();
            setVendorConsent();
          },
          'vendor consent is not given'() {
            setupPAdsRule();
            cd.vendorData.purpose.consents[4] = true;
          },
        }).forEach(([t, setup]) => {
          it(t, () => {
            setup();
            expectAllow(false, runRule());
          });
        });
      });
    });
  });

  describe('transmitPreciseGeoRule', () => {
    const BIDDER = 'mockBidder';
    let cd;

    function runRule() {
      return transmitPreciseGeoRule(activityParams(MODULE_TYPE_BIDDER, BIDDER));
    }

    beforeEach(() => {
      cd = setupConsentData();
      setEnforcementConfig({
        gdpr: {
          rules: [{
            purpose: 'transmitPreciseGeo',
            enforcePurpose: true,
            enforceVendor: false
          }]
        }
      });
    });

    it('should allow when special feature 1 consent is given', () => {
      cd.vendorData.specialFeatureOptins[1] = true;
      expectAllow(true, runRule());
    });
    it('should deny when configured, but consent is missing', () => {
      cd.vendorData.specialFeatureOptins[1] = false;
      expectAllow(false, runRule());
    });
  });

  describe('validateRules', function () {
    const createGdprRule = (purposeName = 'storage', enforcePurpose = true, enforceVendor = true, vendorExceptions = [], softVendorExceptions = []) => ({
      purpose: purposeName,
      enforcePurpose,
      enforceVendor,
      vendorExceptions,
      softVendorExceptions,
    });

    const consentData = {
      vendorData: staticConfig.consentData.getTCData,
      apiVersion: 2,
      gdprApplies: true
    };

    // Bidder = 'bidderB' doesn't have vendorConsent
    const module = 'bidderB';
    const gvlid = 3;

    describe('when the vendor has a softVendorException', () => {
      let gdprRule, consentDataWithPurposeConsentFalse;
      beforeEach(() => {
        config.setConfig({
          // make sure the vendor's declaration is ignored
          gvlLegalBasisMapping: {
            [gvlid]: {}
          }
        });
        consentDataWithPurposeConsentFalse = utils.deepClone(consentData);
        consentDataWithPurposeConsentFalse.vendorData.purpose.consents['1'] = false;
        gdprRule = createGdprRule('storage', true, true, [], [module]);
      });
      afterEach(() => {
        config.resetConfig();
      });
      it('should return false if general consent was not given', () => {
        const isAllowed = validateRules(gdprRule, consentDataWithPurposeConsentFalse, module, gvlid);
        expect(isAllowed).to.be.false;
      });
      it('should return true if general consent was given', () => {
        const isAllowed = validateRules(gdprRule, consentData, module, gvlid);
        expect(isAllowed).to.be.true;
      });
      it('should return true if LI was given, and defaultLegalBasis accepts it', () => {
        config.setConfig({
          consentManagement: {
            gdpr: {
              defaultLegalBasis: {
                legIntPurposes: [1],
                flexiblePurposes: [1]
              }
            }
          }
        });
        consentDataWithPurposeConsentFalse.vendorData.purpose.legitimateInterests[1] = true;
        const isAllowed = validateRules(gdprRule, consentDataWithPurposeConsentFalse, module, gvlid);
        expect(isAllowed).to.be.true;
      });
    });

    describe('first party modules', () => {
      Object.entries({
        'storage': {
          purposeNo: 1,
          allowsLI: false
        },
        'basicAds': {
          purposeNo: 2,
          allowsLI: true
        },
        'measurement': {
          purposeNo: 7,
          allowsLI: true
        },
        'personalizedAds': {
          purposeNo: 4,
          allowsLI: false
        },
      }).forEach(([purpose, { purposeNo, allowsLI }]) => {
        describe(`purpose ${purpose}`, () => {
          let consent;
          beforeEach(() => {
            consent = utils.deepClone(consentData);
          });
          const rule = createGdprRule(purpose);
          Object.entries({
            'allowed': true,
            'not allowed': false
          }).forEach(([t, consentGiven]) => {
            it(`should be ${t} when publisher is ${t}`, () => {
              consent.vendorData.publisher.consents[purposeNo] = consentGiven;
              consent.vendorData.publisher.legitimateInterests[purposeNo] = false;
              const actual = validateRules(rule, consent, 'mockModule', VENDORLESS_GVLID);
              expect(actual).to.equal(consentGiven);
            });
          });
          it(`should ${allowsLI ? '' : 'NOT '}be allowed when publisher consent is not given, but LI is`, () => {
            consent.vendorData.publisher.consents[purposeNo] = false;
            consent.vendorData.publisher.legitimateInterests[purposeNo] = true;
            const actual = validateRules(rule, consent, 'mockModule', VENDORLESS_GVLID);
            expect(actual).to.equal(allowsLI);
          });
        });
      });
    });

    describe('validateRules', function () {
      Object.entries({
        '1 (which does not consider LI)': [1, 'storage', false],
        '2 (which does consider LI)': [2, 'basicAds', true]
      }).forEach(([t, [purposeNo, purpose, allowsLI]]) => {
        describe(`for purpose ${t}`, () => {
          Object.entries({
            'enforcePurpose=true, enforceVendor=true': [true, true],
            'enforcePurpose=true, enforceVendor=false': [true, false],
            'enforcePurpose=false, enforceVendor=true': [false, true],
            'enforcePurpose=false, enforceVendor=false': [false, false],
          }).forEach(([t, [enforcePurpose, enforceVendor]]) => {
            describe(`with ${t}`, () => {
              let rule;
              beforeEach(() => {
                rule = createGdprRule(purpose, enforcePurpose, enforceVendor, []);
              });

              ['consents', 'legitimateInterests'].forEach(ctype => {
                Object.entries({
                  'purpose=true, vendor=true': [true, true, true],
                  'purpose=true, vendor=false': [true, false, !enforceVendor],
                  'purpose=false, vendor=true': [false, true, !enforcePurpose],
                  'purpose=false, vendor=false': [false, false, !enforcePurpose && !enforceVendor]
                }).forEach(([t, [purposeConsent, vendorConsent, expected]]) => {
                  describe(`when ${ctype} for ${t}`, () => {
                    let consentData;
                    beforeEach(() => {
                      consentData = {
                        vendorData: {
                          purpose: {
                            [ctype]: {
                              [purposeNo]: purposeConsent,
                            }
                          },
                          vendor: {
                            [ctype]: {
                              123: vendorConsent,
                            }
                          }
                        }
                      };
                    });
                    if (allowsLI || ctype !== 'legitimateInterests') {
                      it(`should return ${expected}`, () => {
                        const allowed = validateRules(rule, consentData, 'mockVendor', 123);
                        expect(allowed).to.eql(expected);
                      });
                    } else if (enforceVendor || enforcePurpose) {
                      it(`should return false (LI is irrelevant)`, () => {
                        const allowed = validateRules(rule, consentData, 'mockVendor', 123);
                        expect(allowed).to.be.false;
                      });
                    } else {
                      it(`should return true (nothing is enforced)`, () => {
                        const allowed = validateRules(rule, consentData, 'mockVendor', 123);
                        expect(allowed).to.be.true;
                      });
                    }
                  });
                });
              });
            });
          });
        });
      });
    });
  });

  describe('setEnforcementConfig', function () {
    let sandbox;
    const DEFAULT_RULES = [{
      purpose: 'storage',
      enforcePurpose: true,
      enforceVendor: true,
      vendorExceptions: []
    }, {
      purpose: 'basicAds',
      enforcePurpose: true,
      enforceVendor: true,
      vendorExceptions: [],
      deferS2Sbidders: false
    }];
    beforeEach(function () {
      sandbox = sinon.createSandbox();
      logWarnSpy = sandbox.spy(utils, 'logWarn');
    });
    afterEach(function () {
      config.resetConfig();
      sandbox.restore();
    });

    it('should enforce TCF2 Purpose1 and Purpose 2 if no "rules" found in the config', function () {
      setEnforcementConfig({
        gdpr: {
          cmpApi: 'iab',
          timeout: 5000
        }
      });

      expect(logWarnSpy.calledOnce).to.equal(true);
      expect(ACTIVE_RULES.purpose[1]).to.deep.equal(DEFAULT_RULES[0]);
      expect(ACTIVE_RULES.purpose[2]).to.deep.equal(DEFAULT_RULES[1]);
    });

    it('should enforce TCF2 Purpose 2 also if only Purpose 1 is defined in "rules"', function () {
      const purpose1RuleDefinedInConfig = {
        purpose: 'storage',
        enforcePurpose: false,
        enforceVendor: true,
        vendorExceptions: ['bidderA']
      };
      setEnforcementConfig({
        gdpr: {
          rules: [purpose1RuleDefinedInConfig]
        }
      });

      expect(ACTIVE_RULES.purpose[1]).to.deep.equal(purpose1RuleDefinedInConfig);
      expect(ACTIVE_RULES.purpose[2]).to.deep.equal(DEFAULT_RULES[1]);
    });

    it('should enforce TCF2 Purpose 1 also if only Purpose 2 is defined in "rules"', function () {
      const purpose2RuleDefinedInConfig = {
        purpose: 'basicAds',
        enforcePurpose: false,
        enforceVendor: true,
        vendorExceptions: ['bidderA'],
        deferS2Sbidders: false
      };
      setEnforcementConfig({
        gdpr: {
          rules: [purpose2RuleDefinedInConfig]
        }
      });

      expect(ACTIVE_RULES.purpose[1]).to.deep.equal(DEFAULT_RULES[0]);
      expect(ACTIVE_RULES.purpose[2]).to.deep.equal(purpose2RuleDefinedInConfig);
    });

    it('should use the "rules" defined in config if a definition found', function() {
      const rules = [{
        purpose: 'storage',
        enforcePurpose: false,
        enforceVendor: false
      }, {
        purpose: 'basicAds',
        enforcePurpose: false,
        enforceVendor: false
      }];
      setEnforcementConfig({ gdpr: { rules } });
      expect(ACTIVE_RULES.purpose[1]).to.deep.equal(rules[0]);
      expect(ACTIVE_RULES.purpose[2]).to.deep.equal(rules[1]);
    });

    Object.entries({
      'undefined': undefined,
      'null': null,
    }).forEach(([t, cfg]) => {
      it(`should not throw when config is ${t} (e.g. for non-GDPR countries)`, function () {
        expect(() => setEnforcementConfig(cfg)).to.not.throw();
      });

      it(`should fall back to the default purpose declaration when config is ${t}`, function () {
        setEnforcementConfig(cfg);
        expect(getPurposeDeclarations(null)).to.eql(DEFAULT_PURPOSE_DECLARATION);
      });
    });
  });

  describe('TCF2FinalResults', function() {
    let sandbox;
    beforeEach(function() {
      sandbox = sinon.createSandbox();
      sandbox.spy(events, 'emit');
    });
    afterEach(function() {
      config.resetConfig();
      sandbox.restore();
    });
    it('should emit TCF2 enforcement data on auction end', function() {
      const rules = [{
        purpose: 'storage',
        enforcePurpose: false,
        enforceVendor: false
      }, {
        purpose: 'basicAds',
        enforcePurpose: false,
        enforceVendor: false
      }];
      setEnforcementConfig({ gdpr: { rules } });

      events.emit('auctionEnd', {});

      // Assertions
      sinon.assert.calledWith(events.emit.getCall(1), 'tcf2Enforcement', sinon.match.object);
    });
  });

  describe('Google Additional Consent providers', () => {
    const BIDDER = 'acpBidder';
    const ACP_ID = 2343;
    let cd;

    beforeEach(() => {
      setEnforcementConfig({});
      cd = setupConsentData();
      cd.vendorData.vendor.consents = {};
      cd.vendorData.vendor.legitimateInterests = {};
      cd.addtlConsent = `2~1.${ACP_ID}.3~dv.4.5`;
      acpids[BIDDER] = ACP_ID;
    });

    afterEach(() => {
      config.resetConfig();
    });

    function runFetchBids(bidder = BIDDER) {
      return fetchBidsRule(activityParams(MODULE_TYPE_BIDDER, bidder));
    }

    it('should allow a module without GVL ID that has Additional Consent', () => {
      expectAllow(true, runFetchBids());
    });

    it('should accept v1 Additional Consent strings', () => {
      cd.addtlConsent = `1~${ACP_ID}`;
      expectAllow(true, runFetchBids());
    });

    Object.entries({
      'the provider is not in the consent string': '2~1.3~dv.4.5',
      'the provider was only disclosed': `2~1.3~dv.4.${ACP_ID}`,
      'nothing was consented to': `2~~dv.${ACP_ID}`,
      'the version is unknown': `3~${ACP_ID}`,
      'there is no consent string': undefined,
    }).forEach(([t, addtlConsent]) => {
      it(`should block a module without GVL ID when ${t}`, () => {
        cd.addtlConsent = addtlConsent;
        expectAllow(false, runFetchBids());
      });
    });

    it('should block a module without GVL ID or Additional Consent provider ID', () => {
      delete acpids[BIDDER];
      expectAllow(false, runFetchBids());
    });

    it('should still require purpose consent', () => {
      cd.vendorData.purpose.consents['2'] = false;
      cd.vendorData.purpose.legitimateInterests['2'] = false;
      expectAllow(false, runFetchBids());
    });

    it('should not use Additional Consent for modules that have a GVL ID', () => {
      gvlids[BIDDER] = ACP_ID;
      expectAllow(false, runFetchBids());
    });

    it('should use acpMapping', () => {
      delete acpids[BIDDER];
      config.setConfig({ acpMapping: { [BIDDER]: ACP_ID } });
      expectAllow(true, runFetchBids());
    });

    it('should apply to other rules', () => {
      cd.vendorData.specialFeatureOptins['1'] = true;
      expectAllow(true, syncUserRule(activityParams(MODULE_TYPE_BIDDER, BIDDER)));
      expectAllow(true, transmitPreciseGeoRule(activityParams(MODULE_TYPE_BIDDER, BIDDER)));
    });

    describe('transmitEidsRule', () => {
      function runRule() {
        return transmitEidsRule(activityParams(MODULE_TYPE_BIDDER, BIDDER));
      }

      it('should allow with Additional Consent and consent for any purpose 2-10', () => {
        cd.vendorData.purpose.consents = { 7: true };
        cd.vendorData.purpose.legitimateInterests = {};
        expectAllow(true, runRule());
      });

      it('should deny without Additional Consent', () => {
        cd.addtlConsent = '2~1~dv.';
        expectAllow(false, runRule());
      });
    });

    describe('getAcpId', () => {
      it('should return null without a module name', () => {
        expect(getAcpId()).to.equal(null);
      });

      it('should return null for core modules', () => {
        expect(getAcpId(MODULE_TYPE_PREBID, BIDDER)).to.equal(null);
      });

      it('should return null if no ID was registered', () => {
        expect(getAcpId(MODULE_TYPE_BIDDER, 'other')).to.equal(null);
      });

      it('should return the registered ID', () => {
        expect(getAcpId(MODULE_TYPE_BIDDER, BIDDER)).to.equal(ACP_ID);
      });

      it('should prefer acpMapping over the registered ID', () => {
        config.setConfig({ acpMapping: { [BIDDER]: 1 } });
        expect(getAcpId(MODULE_TYPE_BIDDER, BIDDER)).to.equal(1);
      });

      it('should use the bidder\'s ID when multiple modules declare different IDs', () => {
        GDPR_ACPIDS.get.callsFake(() => ({ modules: { [MODULE_TYPE_BIDDER]: 123, [MODULE_TYPE_UID]: 321 } }));
        expect(getAcpId(MODULE_TYPE_UID, BIDDER)).to.equal(123);
      });
    });
  });

  describe('gvlid resolution', () => {
    let sandbox;
    beforeEach(function() {
      sandbox = sinon.createSandbox();
    });

    afterEach(function() {
      sandbox.restore();
      config.resetConfig();
    });

    describe('getGvlid', function() {
      const MOCK_MODULE = 'moduleA';
      let entry;

      beforeEach(function() {
        entry = { modules: {} };
        GDPR_GVLIDS.get.resetHistory();
        GDPR_GVLIDS.get.callsFake((mod) => mod === MOCK_MODULE ? entry : { modules: {} });
      });

      it('should return "null" if called without passing any argument', function() {
        const gvlid = getGvlid();
        expect(gvlid).to.equal(null);
      });

      it('should return "null" if no GVL ID was registered', function() {
        const gvlid = getGvlid('type', MOCK_MODULE);
        expect(gvlid).to.equal(null);
      });

      it('should return null if the wrong GVL ID was registered', () => {
        entry = { gvlid: 123 };
        expect(getGvlid('type', 'someOtherModule')).to.equal(null);
      });

      Object.entries({
        'without fallback': null,
        'with fallback': () => 'shouldBeIgnored'
      }).forEach(([t, fallbackFn]) => {
        describe(t, () => {
          it('should return the GVL ID from gvlMapping if it is defined in setConfig', function() {
            config.setConfig({
              gvlMapping: {
                [MOCK_MODULE]: 1
              }
            });

            entry = { gvlid: 2 };

            const gvlid = getGvlid('type', MOCK_MODULE, fallbackFn);
            expect(gvlid).to.equal(1);
          });

          it('should return the GVL ID that was registered', function() {
            entry = { gvlid: 7 };
            expect(getGvlid('type', MOCK_MODULE, fallbackFn)).to.equal(7);
          });

          it('should return VENDORLESS_GVLID for core modules', () => {
            entry = { gvlid: 123 };
            expect(getGvlid(MODULE_TYPE_PREBID, MOCK_MODULE, fallbackFn)).to.equal(VENDORLESS_GVLID);
          });

          describe('multiple GVL IDs are found', () => {
            it('should use bidder over others', () => {
              entry = { modules: { [MODULE_TYPE_BIDDER]: 123, [MODULE_TYPE_UID]: 321 } };
              expect(getGvlid(MODULE_TYPE_UID, MOCK_MODULE, fallbackFn)).to.equal(123);
            });
            it('should use uid over analytics', () => {
              entry = { modules: { [MODULE_TYPE_UID]: 123, [MODULE_TYPE_ANALYTICS]: 321 } };
              expect(getGvlid(MODULE_TYPE_ANALYTICS, MOCK_MODULE, fallbackFn)).to.equal(123);
            });
            it('handles the prototype-free modules map the registry returns', () => {
              entry = { modules: Object.assign(Object.create(null), { [MODULE_TYPE_BIDDER]: 123, [MODULE_TYPE_UID]: 321 }) };
              expect(getGvlid(MODULE_TYPE_UID, MOCK_MODULE, fallbackFn)).to.equal(123);
            });
          });
        });
      });

      it('should use fallbackFn if no other lookup produces a gvl id', () => {
        expect(getGvlid('type', MOCK_MODULE, () => 321)).to.equal(321);
      });

      it('should normalize lists returned by fallbackFn', () => {
        expect(getGvlid('type', MOCK_MODULE, () => [3, 1, 3])).to.eql([1, 3]);
      });

      it('should return a normalized list from gvlMapping', () => {
        config.setConfig({ gvlMapping: { [MOCK_MODULE]: [2, 1] } });
        entry = { gvlid: 3 };
        expect(getGvlid('type', MOCK_MODULE)).to.eql([1, 2]);
      });

      it('should ignore an empty list in gvlMapping', () => {
        config.setConfig({ gvlMapping: { [MOCK_MODULE]: [] } });
        entry = { gvlid: 3 };
        expect(getGvlid('type', MOCK_MODULE)).to.equal(3);
      });
    });

    describe('getGvlidFromAnalyticsConfig', () => {
      let getAnalyticsAdapter, adapter, adapterEntry;

      beforeEach(() => {
        adapter = {};
        adapterEntry = {
          adapter
        };
        getAnalyticsAdapter = sandbox.stub(adapterManager, 'getAnalyticsAdapter');
        getAnalyticsAdapter.withArgs('analytics').returns(adapterEntry);
      });

      it('should return gvlid from adapter if defined', () => {
        adapter.gvlid = 321;
        expect(getGvlidFromAnalyticsAdapter('analytics')).to.equal(321);
      });

      it('should invoke adapter.gvlid if it\'s a function', () => {
        adapter.gvlid = (cfg) => cfg.k;
        const cfg = { k: 231 };
        expect(getGvlidFromAnalyticsAdapter('analytics', cfg)).to.eql(231);
      });

      it('should not choke if adapter gvlid fn throws', () => {
        adapter.gvlid = () => { throw new Error(); };
        expect(getGvlidFromAnalyticsAdapter('analytics')).to.not.be.ok;
      });
    });
  });
});
