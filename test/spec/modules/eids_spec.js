import { createEidsArray } from 'modules/userId/eids.js';

describe('eids array generation for known sub-modules', function () {
  it('pubProvidedId', function () {
    const userId = {
      pubProvidedId: [{
        source: 'example.com',
        uids: [{
          id: 'value read from cookie or local storage',
          ext: {
            stype: 'ppuid'
          }
        }]
      }, {
        source: 'id-partner.com',
        uids: [{
          id: 'value read from cookie or local storage'
        }]
      }]
    };
    const newEids = createEidsArray(userId);
    expect(newEids.length).to.equal(2);
    expect(newEids[0]).to.deep.equal({
      source: 'example.com',
      uids: [{
        id: 'value read from cookie or local storage',
        ext: {
          stype: 'ppuid'
        }
      }]
    });
    expect(newEids[1]).to.deep.equal({
      source: 'id-partner.com',
      uids: [{
        id: 'value read from cookie or local storage'
      }]
    });
  });
});

describe('Negative case', function () {
  it('eids array generation for UN-known sub-module', function () {
    // UnknownCommonId
    const userId = {
      unknowncid: 'some-random-id-value'
    };
    const newEids = createEidsArray(userId);
    expect(newEids.length).to.equal(0);
  });

  it('eids array generation for known sub-module with non-string value', function () {
    // pubCommonId
    const userId = {
      pubcid: undefined
    };
    let newEids = createEidsArray(userId);
    expect(newEids.length).to.equal(0);
    userId.pubcid = 123;
    newEids = createEidsArray(userId);
    expect(newEids.length).to.equal(0);
    userId.pubcid = [];
    newEids = createEidsArray(userId);
    expect(newEids.length).to.equal(0);
    userId.pubcid = {};
    newEids = createEidsArray(userId);
    expect(newEids.length).to.equal(0);
    userId.pubcid = null;
    newEids = createEidsArray(userId);
    expect(newEids.length).to.equal(0);
  });
});

describe('EID agent type validation', function () {
  it('omits an invalid agent type from declarative EID configuration', function () {
    const configs = new Map([
      ['invalid', { source: 'invalid.example', atype: '1' }],
      ['valid', { source: 'valid.example', atype: 3 }]
    ]);
    expect(createEidsArray({ invalid: 'bad-type', valid: 'good-type' }, configs)).to.deep.equal([
      { source: 'invalid.example', uids: [{ id: 'bad-type' }] },
      { source: 'valid.example', uids: [{ id: 'good-type', atype: 3 }] }
    ]);
  });

  it('omits invalid agent types from custom EIDs without losing valid UIDs or mutating the input', function () {
    const eid = {
      source: 'custom.example',
      uids: [
        { id: 'string', atype: '3', ext: { provider: 'custom.example' } },
        { id: 'fraction', atype: 1.5 },
        { id: 'negative', atype: -1 },
        { id: 'boolean', atype: true },
        { id: 'object', atype: {} },
        { id: 'unsafe', atype: Number.MAX_SAFE_INTEGER + 1 },
        { id: 'nan', atype: NaN },
        { id: 'infinite', atype: Infinity },
        { id: 'valid', atype: 1 },
        { id: 'extension', atype: 571187 },
        { id: 'zero', atype: 0 },
        { id: 'missing' }
      ]
    };
    const configs = new Map([['custom', () => eid]]);
    expect(createEidsArray({ custom: 'value' }, configs)).to.deep.equal([{
      source: 'custom.example',
      uids: [
        { id: 'string', ext: { provider: 'custom.example' } },
        { id: 'fraction' },
        { id: 'negative' },
        { id: 'boolean' },
        { id: 'object' },
        { id: 'unsafe' },
        { id: 'nan' },
        { id: 'infinite' },
        { id: 'valid', atype: 1 },
        { id: 'extension', atype: 571187 },
        { id: 'zero', atype: 0 },
        { id: 'missing' }
      ]
    }]);
    expect(eid.uids[0].atype).to.equal('3');
  });

  it('omits invalid agent types from publisher-provided IDs without mutating the input', function () {
    const userId = {
      pubProvidedId: [{
        source: 'publisher.example',
        uids: [{ id: 'bad-type', atype: null }, { id: 'good-type', atype: 3 }]
      }]
    };
    expect(createEidsArray(userId)).to.deep.equal([{
      source: 'publisher.example',
      uids: [{ id: 'bad-type' }, { id: 'good-type', atype: 3 }]
    }]);
    expect(userId.pubProvidedId[0].uids[0].atype).to.be.null;
  });
});
