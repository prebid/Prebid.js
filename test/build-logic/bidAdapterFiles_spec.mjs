import { describe, it } from 'mocha';
import { expect } from 'chai';
import bidAdapterFiles from '../../.github/workflows/scripts/bidAdapterFiles.js';

const { isNewBidAdapter } = bidAdapterFiles;

describe('new bid adapter detection for PR labels', () => {
  [
    'modules/exampleBidAdapter.js',
    'modules/exampleBidAdapter.ts',
  ].forEach(filename => {
    it(`counts an added ${filename}`, () => {
      expect(isNewBidAdapter({ filename, status: 'added' })).to.be.true;
    });
  });

  ['modified', 'renamed', 'removed', 'copied', 'changed'].forEach(status => {
    it(`does not count a bid adapter with status '${status}'`, () => {
      expect(isNewBidAdapter({ filename: 'modules/exampleBidAdapter.js', status })).to.be.false;
    });
  });

  [
    'libraries/exampleUtils/index.js',
    'libraries/exampleUtils/exampleBidAdapter.js',
    'modules/example/otherBidAdapter.js',
    'modules/exampleBidAdapter.md',
    'modules/exampleBidAdapter.d.ts',
    'modules/exampleAnalyticsAdapter.js',
    'modules/exampleIdSystem.ts',
    'test/spec/modules/exampleBidAdapter_spec.js',
    'metadata/modules/exampleBidAdapter.json',
  ].forEach(filename => {
    it(`does not count an added ${filename}`, () => {
      expect(isNewBidAdapter({ filename, status: 'added' })).to.be.false;
    });
  });
});
