import { expect } from 'chai';
import adapterManager from 'src/adapterManager.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from 'src/activities/activities.js';
import { registerActivityControl } from 'src/activities/rules.js';
import * as pixels from 'src/utils/pixels.js';

export function expectWinPixelsFollowBidderRules(bidderCodes, bid) {
  const sandbox = sinon.createSandbox();
  const sendPolitePixel = sandbox.stub(pixels, 'sendPolitePixel');
  let denied;
  const unregisterRule = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => ({ allow: component !== denied }));

  try {
    [...bidderCodes, 'otherBidder'].forEach(deniedCode => {
      denied = `bidder.${deniedCode}`;
      bidderCodes.forEach(bidder => {
        sendPolitePixel.resetHistory();
        adapterManager.callBidWonBidder(bidder, { ...bid, bidder }, []);
        const policies = new Set(sendPolitePixel.args.map(([, { referrerPolicy }]) => referrerPolicy));
        expect([...policies], `${bidder} with ${deniedCode} denied`).to.eql([bidder === deniedCode ? 'no-referrer' : undefined]);
      });
    });
  } finally {
    unregisterRule();
    sandbox.restore();
  }
}
