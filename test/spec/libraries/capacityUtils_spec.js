import { expect } from 'chai';
import {
  getCapacityRecommendation,
  getNextHopProtocol,
  isMultiplexedProtocol,
} from '../../../libraries/capacityUtils/capacityUtils.js';

function fakePerformance(entries) {
  return {
    getEntriesByType: () => entries.slice(),
  };
}

describe('capacityUtils', () => {
  describe('getNextHopProtocol', () => {
    it('reads nextHopProtocol from the newest entry for the URL', () => {
      const perf = fakePerformance([
        { name: 'https://bid.example/a', nextHopProtocol: 'http/1.1' },
        { name: 'https://bid.example/a', nextHopProtocol: 'h2' },
      ]);
      expect(getNextHopProtocol('https://bid.example/a', perf)).to.equal('h2');
    });

    it('matches entries that differ only in the query string', () => {
      const perf = fakePerformance([{ name: 'https://bid.example/a?gzip=1', nextHopProtocol: 'h3' }]);
      expect(getNextHopProtocol('https://bid.example/a', perf)).to.equal('h3');
      expect(getNextHopProtocol('https://bid.example/b', perf)).to.equal(null);
      expect(getNextHopProtocol('https://other.example/a', perf)).to.equal(null);
    });

    it('reads the newest entry across query-string variants, and an empty newest protocol as unknown', () => {
      const entries = [
        { name: 'https://pbs.example/auction', nextHopProtocol: 'h2' },
        { name: 'https://pbs.example/auction?gzip=1', nextHopProtocol: 'http/1.1' },
      ];
      expect(getNextHopProtocol('https://pbs.example/auction', fakePerformance(entries))).to.equal('http/1.1');
      entries.push({ name: 'https://pbs.example/auction', nextHopProtocol: '' });
      expect(getNextHopProtocol('https://pbs.example/auction', fakePerformance(entries))).to.equal(null);
    });

    it('ignores entries that started before the request', () => {
      const perf = fakePerformance([
        { name: 'https://bid.example/a', nextHopProtocol: 'h2', startTime: 10 },
        { name: 'https://bid.example/a', nextHopProtocol: 'http/1.1', startTime: 50 },
      ]);
      expect(getNextHopProtocol('https://bid.example/a', perf, 40)).to.equal('http/1.1');
      expect(getNextHopProtocol('https://bid.example/a', perf, 60)).to.equal(null);
      expect(getNextHopProtocol('https://bid.example/a', perf)).to.equal('http/1.1');
    });

    it('resolves protocol-relative URLs against the page', () => {
      const perf = fakePerformance([{ name: `${window.location.protocol}//bid.example/a`, nextHopProtocol: 'h2' }]);
      expect(getNextHopProtocol('//bid.example/a', perf)).to.equal('h2');
    });

    it('returns null for an empty protocol, a missing entry or no performance API', () => {
      expect(getNextHopProtocol('https://bid.example/a', fakePerformance([{ name: 'https://bid.example/a', nextHopProtocol: '' }]))).to.equal(null);
      expect(getNextHopProtocol('https://bid.example/a', fakePerformance([]))).to.equal(null);
      expect(getNextHopProtocol('https://bid.example/a', null)).to.equal(null);
      expect(getNextHopProtocol('not a url', fakePerformance([]))).to.equal(null);
    });
  });

  describe('isMultiplexedProtocol', () => {
    it('recognizes HTTP/2 and HTTP/3', () => {
      ['h2', 'h2c', 'h3', 'h3-29', 'hq'].forEach((protocol) => expect(isMultiplexedProtocol(protocol), protocol).to.equal(true));
    });
    it('recognizes HTTP/1.x', () => {
      ['http/1.1', 'http/1.0', 'HTTP/1.1'].forEach((protocol) => expect(isMultiplexedProtocol(protocol), protocol).to.equal(false));
    });
    it('treats anything else as unknown', () => {
      ['', 'spdy/3', undefined, null].forEach((protocol) => expect(isMultiplexedProtocol(protocol), String(protocol)).to.equal(null));
    });
  });

  describe('getCapacityRecommendation', () => {
    Object.entries({
      'HTTP/1.1 with the flag': ['http/1.1', true, 'remove'],
      'HTTP/2 without the flag': ['h2', false, 'add'],
      'HTTP/3 without the flag': ['h3', undefined, 'add'],
      'HTTP/2 with the flag': ['h2', true, null],
      'HTTP/1.1 without the flag': ['http/1.1', false, null],
      'an unknown protocol with the flag': [null, true, null],
      'an unknown protocol without the flag': ['', false, null],
    }).forEach(([description, [protocol, flag, expected]]) => {
      it(`returns ${expected} for ${description}`, () => {
        expect(getCapacityRecommendation(protocol, flag)).to.equal(expected);
      });
    });
  });
});
