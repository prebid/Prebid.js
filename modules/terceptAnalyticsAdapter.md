# Overview
Module Name: Tercept Analytics Adapter
Module Type: Analytics Adapter
Maintainer: gourav.chindlur@tercept.com

# Description

Analytics adapter for prebid provided by Tercept. Contact gourav.chindlur@tercept.com for information.

# Test Parameters

```
{
  provider: 'Tercept',
    options : {
      pubId : 50357   //id provided by Tercept
      pubKey: 'xxx'   //key provided by Tercept
      hostName: 'us-central1-quikr-ebay.cloudfunctions.net' //Tercept endpoint host
      pathName: '/prebid-analytics' //Tercept endpoint path
    }
}
```

# Timeouts, late answers and renders

A bid that Prebid reports in `bidTimeout` keeps `renderStatus` 3 (timed out). A response, no-bid or bidder error that
reaches the adapter after `auctionEnd` was too late for the auction and does not change the bid's status. A timed-out
bid that later wins still sends its `bidWon` request.

Late answers and render results can be sent as events (`lateBidResponse`, `lateNoBid`, `lateBidderError`,
`adRenderSucceeded`, `adRenderFailed`). They are off unless `postAuctionEvents` is set in the options. While render
events are off, render results are recorded on the bid in the auction batch, as before.

```
options: {
  ...
  postAuctionEvents: {
    enabled: true,      // default true when the object is given; postAuctionEvents: true uses all defaults
    lateAnswers: true,  // lateBidResponse, lateNoBid, lateBidderError
    renders: true,      // adRenderSucceeded, adRenderFailed (the bid then keeps its auction status)
    maxWait: 10000,     // ms buffered events wait for the next auction batch before they are sent on their own
    perRequest: 25      // most events per request, and the number waiting that triggers a send (kept between 10 and 100)
  }
}
```

Events are buffered and sent in an `events` array with the next auction batch. They are sent on their own, with
`sendBeacon` from a background task, only when `perRequest` are waiting or after `maxWait`, and at once when the page
is hidden. Requests sent on their own are split so that each fits in the 64 KB `sendBeacon` limit; a request that
`sendBeacon` still refuses is sent as a normal request instead.
