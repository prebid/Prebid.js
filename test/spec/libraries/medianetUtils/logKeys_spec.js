import { expect } from 'chai';
import { KeysMap } from '../../../../libraries/medianetUtils/logKeys.js';
import { pick } from '../../../../libraries/medianetUtils/utils.js';

describe('medianetUtils logKeys', function () {
  describe('Log.Auction refererInfo.ref', function () {
    const idx = KeysMap.Log.Auction.indexOf('refererInfo.ref');
    const keys = KeysMap.Log.Auction.slice(idx, idx + 2);

    it('logs the referrer from refererInfo', function () {
      const logged = pick({ refererInfo: { ref: 'https://referrer.example/' } }, keys);
      expect(logged.ref).to.equal('https://referrer.example/');
    });

    it('does not fall back to document.referrer when refererInfo.ref is null', function () {
      expect(pick({ refererInfo: { ref: null } }, keys).ref).to.equal('');
      expect(pick({ refererInfo: {} }, keys).ref).to.equal('');
    });
  });
});
