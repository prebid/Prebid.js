import { expect } from 'chai';
import { getEids, eidsSources, eidValue } from '../../../libraries/eidUtils/eidUtils.js';

describe('eidUtils', () => {
  const ORTB2 = {
    user: {
      eids: [
        { source: 'a.com', uids: [{ id: 'a-1' }, { id: 'a-2' }] },
        { source: 'b.com', uids: [{ id: 'b-1' }] }
      ],
      ext: {
        eids: [
          { source: 'b.com', uids: [{ id: 'b-2' }] },
          { source: 'c.com', uids: [{ id: 'c-1' }] },
          { uids: [{ id: 'no-source' }] }
        ]
      }
    }
  };

  describe('getEids', () => {
    it('keeps valid EIDs when the other location is not an array', () => {
      const eids = ORTB2.user.eids;
      expect(getEids({ user: { eids, ext: { eids: {} } } })).to.eql(eids);
      expect(getEids({ user: { eids: 'invalid', ext: { eids } } })).to.eql(eids);
    });

    it('lists the EIDs in user.eids, then those in user.ext.eids', () => {
      expect(getEids(ORTB2)).to.eql([...ORTB2.user.eids, ...ORTB2.user.ext.eids]);
    });

    [undefined, {}, { user: {} }, { user: { ext: {} } }].forEach(ortb2 => {
      it(`returns an empty list for ${JSON.stringify(ortb2)}`, () => {
        expect(getEids(ortb2)).to.eql([]);
      });
    });
  });

  describe('eidsSources', () => {
    it('ignores non-string sources without losing valid ones', () => {
      expect(eidsSources({ user: { eids: [null, { source: 1 }, { source: 'a.com' }] } })).to.eql(['a.com']);
    });

    it('lists unique sources across user.eids and user.ext.eids', () => {
      expect(eidsSources(ORTB2)).to.eql(['a.com', 'b.com', 'c.com']);
    });

    [undefined, {}, { user: {} }, { user: { ext: {} } }, { user: { eids: [], ext: { eids: [] } } }].forEach(ortb2 => {
      it(`returns an empty list for ${JSON.stringify(ortb2)}`, () => {
        expect(eidsSources(ortb2)).to.eql([]);
      });
    });
  });

  describe('eidValue', () => {
    it('returns the first id of the first EID with the given source', () => {
      expect(eidValue(ORTB2, 'a.com')).to.equal('a-1');
      expect(eidValue(ORTB2, 'b.com')).to.equal('b-1');
    });

    it('does not report a non-string UID as an analytics ID', () => {
      const user = { eids: [{ source: 'a.com', uids: [{ id: 123 }] }] };
      expect(eidValue({ user }, 'a.com')).to.be.undefined;
    });

    it('looks in user.ext.eids', () => {
      expect(eidValue(ORTB2, 'c.com')).to.equal('c-1');
    });

    it('returns undefined when there is no EID with that source', () => {
      expect(eidValue(ORTB2, 'd.com')).to.equal(undefined);
    });

    [undefined, {}, { user: { ext: { eids: [{ source: 'a.com' }] } } }, { user: { ext: { eids: [{ source: 'a.com', uids: [] }] } } }].forEach(ortb2 => {
      it(`returns undefined for ${JSON.stringify(ortb2)}`, () => {
        expect(eidValue(ortb2, 'a.com')).to.equal(undefined);
      });
    });
  });
});
