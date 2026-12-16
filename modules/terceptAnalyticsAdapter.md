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
reaches the adapter after `auctionEnd` was too late for the auction and does not change the bid's status. Render
results do not change the bid's status either. A timed-out bid that later wins still sends its `bidWon` request.

Late answers and render results can be sent as events (`lateBidResponse`, `lateNoBid`, `lateBidderError`,
`adRenderSucceeded`, `adRenderFailed`). They are off unless `postAuctionEvents` is set in the options:

```
options: {
  ...
  postAuctionEvents: {
    enabled: true,      // default true when the object is given; postAuctionEvents: true uses all defaults
    lateAnswers: true,  // lateBidResponse, lateNoBid, lateBidderError
    renders: true,      // adRenderSucceeded, adRenderFailed
    maxWait: 10000,     // ms buffered events wait for another request before they are sent on their own
    perRequest: 25      // events per request, and the number waiting that triggers a send (at most 100)
  }
}
```

Events are buffered and sent in an `events` array on the next request the adapter sends anyway (an auction batch, a
win or the page-hide beacon). They are sent on their own only when `perRequest` are waiting, after `maxWait` with no
other request, or when the page is hidden.
