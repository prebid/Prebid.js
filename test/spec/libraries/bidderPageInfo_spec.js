import { expect } from 'chai';
import sinon from 'sinon';
import { auctionManager } from 'src/auctionManager.js';
import { getBidderDomain, getPagePath } from 'libraries/pageInfosUtils/bidderPageInfo.js';
import { stubAuctionIndex } from '../../helpers/indexStub.js';

describe('bidder page information', function () {
  afterEach(function () {
    sinon.restore();
  });

  it('looks up the originating bidder request by bid or bidder request ID', function () {
    const index = stubAuctionIndex({
      bidderRequests: [
        { bidderRequestId: 'request-one', refererInfo: { domain: 'first.example' }, bids: [{ bidId: 'bid-one' }] },
        { bidderRequestId: 'request-two', refererInfo: { domain: 'second.example' }, bids: [{ bidId: 'bid-two' }] }
      ]
    });
    sinon.stub(auctionManager, 'index').value(index);
    expect(getBidderDomain({ requestId: 'bid-one' })).to.equal('first.example');
    expect(getBidderDomain([{ bidId: 'bid-two', bidderRequestId: 'request-two' }])).to.equal('second.example');
    expect(getBidderDomain({ requestId: 'replaced', originalRequestId: 'bid-one' })).to.equal('first.example');
    expect(getBidderDomain({ requestId: 'bid-one' })).to.equal('first.example');
    expect(getBidderDomain({ requestId: 'bid-one', bidderRequestId: 'request-two' })).to.be.undefined;
    expect(getBidderDomain({ requestId: 'missing' })).to.be.undefined;
    expect(getBidderDomain(null)).to.be.undefined;
    expect(getBidderDomain([])).to.be.undefined;
  });

  it('uses the bidder request on an error event', function () {
    const lookup = sinon.stub(auctionManager.index, 'getBidderRequest');
    expect(getBidderDomain({ bidderRequest: { refererInfo: { domain: 'error.example' } } })).to.equal('error.example');
    expect(getBidderDomain({ bidderRequest: {} })).to.be.undefined;
    expect(lookup.called).to.be.false;
  });

  it('only extracts paths from absolute HTTP URLs', function () {
    expect(getPagePath('https://publisher.example/article%2Fone?private=1#section')).to.equal('/article%2Fone');
    expect(getPagePath('https://publisher.example/')).to.equal('/');
    [null, '', '/private', 'not-a-url', 'file:///private'].forEach(page => {
      expect(getPagePath(page)).to.be.undefined;
    });
  });
});
