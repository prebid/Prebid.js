import { expect } from 'chai';
import adapterManager from 'src/adapterManager.js';
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from 'src/activities/activities.js';
import { registerActivityControl } from 'src/activities/rules.js';
import * as pixels from 'src/utils/pixels.js';

export function expectWinPixelsFollowBidderRules(bidderCodes, bid) {
  const sandbox = sinon.createSandbox();
  const sendPixel = sandbox.stub(pixels, 'sendPixel');
  let denied;
  const unregisterRule = registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'test', ({ component }) => ({ allow: component !== denied }));

  try {
    bidderCodes.forEach(deniedCode => {
      denied = `bidder.${deniedCode}`;
      bidderCodes.forEach(bidder => {
        sendPixel.resetHistory();
        adapterManager.callBidWonBidder(bidder, { ...bid, bidder }, []);
        const policies = new Set(sendPixel.args.map(([, { referrerPolicy }]) => referrerPolicy));
        expect([...policies], `${bidder} with ${deniedCode} denied`).to.eql([bidder === deniedCode ? 'no-referrer' : undefined]);
      });
    });
  } finally {
    unregisterRule();
    sandbox.restore();
  }
}
