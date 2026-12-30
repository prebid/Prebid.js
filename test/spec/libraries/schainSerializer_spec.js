import { expect } from 'chai';
import { serializeSupplyChain } from 'libraries/schainSerializer/schainSerializer.js';
import { getSchain11, SCHAIN_11_SERIALIZED } from 'test/fixtures/schain.js';

describe('schainSerializer', () => {
  const NODE_PROPS = ['asi', 'sid', 'hp', 'rid', 'name', 'domain'];

  it('should serialize hp: 0 nodes of a SupplyChain 1.1 chain as 0', () => {
    expect(serializeSupplyChain(getSchain11(), NODE_PROPS)).to.equal(SCHAIN_11_SERIALIZED);
  });

  it('should leave missing properties empty', () => {
    expect(serializeSupplyChain({ ver: '1.0', complete: 0, nodes: [{ asi: 'a.example', sid: '1', hp: 1 }] }, NODE_PROPS))
      .to.equal('1.0,0!a.example,1,1,,,');
  });

  it('should return null without nodes', () => {
    expect(serializeSupplyChain({ ver: '1.0', complete: 1 }, NODE_PROPS)).to.equal(null);
  });
});
