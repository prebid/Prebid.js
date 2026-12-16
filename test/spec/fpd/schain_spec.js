import { expect } from 'chai';
import { applySchainVersion, downgradeSchain, usesSchain11 } from '../../../src/fpd/schain.js';
import { getIncompleteSchain, getSchain10, getSchain11 } from 'test/fixtures/schain.js';

describe('schain versions', () => {
  describe('usesSchain11', () => {
    it('should detect hp: 0 nodes', () => {
      expect(usesSchain11({ ver: '1.0', complete: 1, nodes: [{ asi: 'a.example', sid: '1', hp: 0 }] })).to.be.true;
    });

    it('should detect complete: 2', () => {
      expect(usesSchain11({ ver: '1.0', complete: 2, nodes: [{ asi: 'a.example', sid: '1', hp: 1 }] })).to.be.true;
    });

    it('should not flag a 1.0 chain', () => {
      expect(usesSchain11(getSchain10())).to.be.false;
    });

    it('should not flag a chain declared as 1.1 that uses nothing specific to it', () => {
      expect(usesSchain11({ ...getSchain10(), ver: '1.1' })).to.be.false;
    });
  });

  describe('downgradeSchain', () => {
    it('should drop hp: 0 nodes, map complete 2 to 1 and set ver 1.0', () => {
      expect(downgradeSchain(getSchain11())).to.eql({
        ver: '1.0',
        complete: 1,
        nodes: getSchain11().nodes.filter(node => node.hp === 1)
      });
    });

    it('should keep complete: 1 and complete: 0', () => {
      expect(downgradeSchain({ ...getSchain11(), complete: 1 }).complete).to.equal(1);
      expect(downgradeSchain({ ...getSchain11(), complete: 0 }).complete).to.equal(0);
    });

    it('should return a 1.0 chain unchanged', () => {
      const schain = getSchain10();
      expect(downgradeSchain(schain)).to.equal(schain);
      expect(downgradeSchain(getIncompleteSchain())).to.eql(getIncompleteSchain());
    });

    it('should return undefined when only hp: 0 nodes are left', () => {
      expect(downgradeSchain({ ver: '1.1', complete: 2, nodes: [{ asi: 'a.example', sid: '1', hp: 0 }] })).to.be.undefined;
    });

    it('should not modify its argument', () => {
      const schain = getSchain11();
      downgradeSchain(schain);
      expect(schain).to.eql(getSchain11());
    });
  });

  describe('applySchainVersion', () => {
    it('should downgrade schain in source.ext and source for 1.0', () => {
      const ortb2 = { source: { schain: getSchain11(), ext: { schain: getSchain11() } } };
      const result = applySchainVersion(ortb2, '1.0');
      expect(result.source.schain).to.eql(downgradeSchain(getSchain11()));
      expect(result.source.ext.schain).to.eql(downgradeSchain(getSchain11()));
      expect(ortb2.source.ext.schain).to.eql(getSchain11());
    });

    it('should report how many nodes a downgrade removed', () => {
      const onDowngrade = sinon.spy();
      applySchainVersion({ source: { ext: { schain: getSchain11() } } }, '1.0', onDowngrade);
      sinon.assert.calledOnceWithExactly(onDowngrade, 2);
    });

    it('should remove the schain when no node is left', () => {
      const result = applySchainVersion({
        site: { domain: 'example.com' },
        source: { ext: { schain: { ver: '1.1', complete: 2, nodes: [{ asi: 'a.example', sid: '1', hp: 0 }] } } }
      }, '1.0');
      expect(result).to.eql({ site: { domain: 'example.com' }, source: { ext: {} } });
    });

    it('should return ortb2 itself when nothing changes', () => {
      const ortb2 = { source: { ext: { schain: getSchain10() } } };
      expect(applySchainVersion(ortb2, '1.0')).to.equal(ortb2);
      expect(applySchainVersion(ortb2, undefined)).to.equal(ortb2);
      const noSchain = { site: {} };
      expect(applySchainVersion(noSchain, '1.0')).to.equal(noSchain);
    });

    ['1.1', undefined].forEach(version => {
      it(`should pass 1.1 through for version ${version}`, () => {
        const ortb2 = { source: { ext: { schain: getSchain11() } } };
        expect(applySchainVersion(ortb2, version)).to.equal(ortb2);
      });
    });

    it('should set ver 1.1 on a chain that uses 1.1 features for version 1.1', () => {
      const result = applySchainVersion({ source: { ext: { schain: { ...getSchain11(), ver: '1.0' } } } }, '1.1');
      expect(result.source.ext.schain).to.eql(getSchain11());
    });

    it('should leave a mislabelled 1.1 chain unchanged when no version is set', () => {
      const ortb2 = { source: { ext: { schain: { ...getSchain11(), ver: '1.0' } } } };
      expect(applySchainVersion(ortb2, undefined)).to.equal(ortb2);
    });
  });
});
