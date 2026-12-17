import { expect } from 'chai';
import { getConnectionDownLink, getReferrerInfo } from 'libraries/pageInfosUtils/pageInfosUtils.js';

describe('pageInfosUtils', () => {
  describe('getReferrerInfo', () => {
    it('should return the referrer URL if available', () => {
      const bidderRequest = {
        refererInfo: {
          page: 'http://example.com'
        }
      };
      const result = getReferrerInfo(bidderRequest);
      expect(result).to.equal('http://example.com');
    });

    it('should return an empty string if referrer URL is not available', () => {
      const bidderRequest = {};
      const result = getReferrerInfo(bidderRequest);
      expect(result).to.equal('');
    });
  });

  describe('getConnectionDownLink', () => {
    it('should return the downlink speed if available', () => {
      const nav = {
        connection: {
          downlink: 10
        }
      };
      const result = getConnectionDownLink(nav);
      expect(result).to.equal('10');
    });

    it('should return an empty string if downlink speed is not available', () => {
      const nav = {};
      const result = getConnectionDownLink(nav);
      expect(result).to.equal('');
    });
  });
});
