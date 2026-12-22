# Test guidelines

Read this before creating or changing anything in `test/`. Commands and the testing scope, including the rule against
nested tests and hooks, are in the root [`AGENTS.md`](../AGENTS.md#testing-scope).
Don't change this file to get a code change through; see
[General guidance](../AGENTS.md#general-guidance).

## Spec patterns

The examples test the [worked examples](../modules/AGENTS-examples.md) in `modules/AGENTS-examples.md`.

Specs live in `test/spec/modules/<module>_spec.js` and import the module by its source path. They make no network
requests: requests go to the fake server in `test/mocks/xhr.js`. Stubs go in a sandbox restored after each test.

```js
import { expect } from 'chai';
import { spec } from 'modules/exampleBidAdapter.ts';
import { deepClone } from 'src/utils.js';

const BID = {
  bidder: 'example',
  bidId: 'bid-1',
  adUnitCode: 'div-1',
  mediaTypes: { banner: { sizes: [[300, 250]] } },
  params: { placementId: 'p-1' },
};

describe('exampleBidAdapter', () => {
  let bid, bidderRequest;
  beforeEach(() => {
    bid = deepClone(BID);
    bidderRequest = { bidderCode: 'example', bids: [bid], ortb2: { site: { page: 'https://publisher.example/page' } } };
  });

  describe('isBidRequestValid', () => {
    it('accepts a placementId or a publisherId', () => {
      expect(spec.isBidRequestValid(bid)).to.be.true;
      bid.params = { publisherId: 'pub-1' };
      expect(spec.isBidRequestValid(bid)).to.be.true;
    });
    it('rejects missing or empty IDs', () => {
      for (const params of [undefined, {}, { placementId: '' }, { placementId: 42 }]) {
        bid.params = params;
        expect(spec.isBidRequestValid(bid)).to.be.false;
      }
    });
  });

  describe('interpretResponse', () => {
    it('returns the bids, and none for an empty response', () => {
      const request = spec.buildRequests([bid], bidderRequest);
      const body = {
        seatbid: [{ bid: [{ impid: request.data.imp[0].id, price: 1.5, adm: '<div></div>', w: 300, h: 250, crid: 'c1', mtype: 1, adomain: ['advertiser.example'] }] }]
      };
      const [result] = spec.interpretResponse({ body }, request).bids;
      expect(result).to.include({ requestId: 'bid-1', cpm: 1.5, mediaType: 'banner', netRevenue: true, ttl: 300 });
      expect(result.meta.advertiserDomains).to.deep.equal(['advertiser.example']);
      expect(spec.interpretResponse({ body: undefined }, request)).to.deep.equal([]);
    });
  });

  describe('getUserSyncs', () => {
    it('passes consent to the sync URL', () => {
      const [sync] = spec.getUserSyncs({ iframeEnabled: true, pixelEnabled: false }, [], { gdprApplies: true, consentString: 'CONSENT' }, '1YNN', { gppString: 'GPP', applicableSections: [7] }, false);
      const params = new URL(sync.url).searchParams;
      expect(params.get('gdpr')).to.equal('1');
      expect(params.get('gdpr_consent')).to.equal('CONSENT');
      expect(params.get('us_privacy')).to.equal('1YNN');
      expect(params.get('gpp_sid')).to.equal('7');
    });
    it('omits missing consent fields and skips syncs for COPPA', () => {
      const options = { iframeEnabled: true, pixelEnabled: false };
      const [sync] = spec.getUserSyncs(options, [], undefined, undefined, { gppString: 'GPP' }, false);
      const params = new URL(sync.url).searchParams;
      expect(params.has('gdpr')).to.be.false;
      expect(params.has('gpp_sid')).to.be.false;
      expect(params.get('gpp')).to.equal('GPP');
      expect(spec.getUserSyncs(options, [], undefined, undefined, undefined, true)).to.deep.equal([]);
    });
  });
});
```

For a User ID module, stub storage in a sandbox and answer requests from the fake server:

```js
import { expect } from 'chai';
import { exampleIdSubmodule, storage } from 'modules/exampleIdSystem.ts';
import { server } from 'test/mocks/xhr.js';

describe('exampleIdSystem', () => {
  let sandbox;
  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(storage, 'getDataFromLocalStorage').returns(null);
  });
  afterEach(() => {
    sandbox.restore();
  });

  it('fetches the ID with the consent signals', () => {
    const setId = sinon.spy();
    const { callback } = exampleIdSubmodule.getId({ name: 'exampleId', params: { partnerId: 7 } }, { gdpr: { gdprApplies: true, consentString: 'CONSENT' } });
    callback(setId);
    const request = server.requests[0];
    expect(new URL(request.url).searchParams.get('gdpr_consent')).to.equal('CONSENT');
    request.respond(200, { 'Content-Type': 'application/json' }, JSON.stringify({ id: 'abc' }));
    expect(setId.calledWith('abc')).to.be.true;
  });

  it('ends with setId(undefined) on a malformed response or a failed request', () => {
    const callbacks = [];
    for (const answer of [
      (request) => request.respond(200, { 'Content-Type': 'application/json' }, 'not json'),
      (request) => request.respond(500, {}, ''),
      (request) => request.error(),
    ]) {
      const setId = sinon.spy();
      exampleIdSubmodule.getId({ name: 'exampleId', params: { partnerId: 7 } }, {}).callback(setId);
      answer(server.requests[server.requests.length - 1]);
      callbacks.push(setId);
    }
    for (const setId of callbacks) {
      sinon.assert.calledOnceWithExactly(setId, undefined);
    }
  });

  it('respects an opt-out, including for a stored ID', () => {
    storage.getDataFromLocalStorage.withArgs('_exid_optout').returns('1');
    expect(exampleIdSubmodule.getId({ name: 'exampleId', params: { partnerId: 7 } }, {})).to.be.undefined;
    expect(exampleIdSubmodule.decode('abc', { name: 'exampleId' })).to.be.undefined;
  });
});
```

More patterns reviewers ask for:

- Wrap tests of video, native or audio behaviour in `if (FEATURES.VIDEO)` (or `NATIVE`, `AUDIO`): CI also runs the
  suite with those features compiled out.
- Test the module, not core: don't re-run core's floors, currency or ranking logic in an adapter's spec.
- Make assertions exact; `oneOf` or a wide `within` range passes for almost any implementation.
- To get `imp.bidfloor` or `cur` from `ortbConverter` in a spec, import the `priceFloors` or `currency` module first.
- Don't hard-code the test page's address or assume a secure context; see `CONTRIBUTING.md`.
