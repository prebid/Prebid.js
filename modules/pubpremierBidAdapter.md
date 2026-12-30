# Overview

```
Module Name: Pub Premier Bidder Adapter
Module Type: Bidder Adapter
Maintainer: prebid@pubpremier.me
```

# Description

Connects to the Pub Premier exchange for banner demand. Publishers get their
website ID (`siteId`) from the Pub Premier portal. Bids are net, in USD.

# Storage and identifiers

The adapter does not set any cookie or storage item. If the page also runs the
Pub Premier publisher tag, that tag stores an anonymous first-party visitor ID
named `pp_uid` (32 random hex characters) in a cookie (one year) and in
localStorage. When it is present and Prebid's storage manager allows access
(for example after consent under the TCF), the adapter reads `pp_uid` and sends
it to the Pub Premier endpoint in the bid request field `u`. It is used for
frequency capping, reach and invalid-traffic measurement, and is sent only to
the Pub Premier endpoint. Without the Pub Premier tag, no identifier is read or sent.
See `metadata/disclosures/modules/pubpremierBidAdapterDisclosure.json`.

# Notifications

Win (`nurl`) and billing (`burl`) notices are sent with `${AUCTION_PRICE}`
replaced by the bid's original CPM, on Prebid's background task queue and
without cookies. The billing notice is sent when Prebid marks the bid billable.

# Test Parameters

```
var adUnits = [{
  code: 'test-div',
  mediaTypes: { banner: { sizes: [[300, 250], [336, 280]] } },
  bids: [{
    bidder: 'pubpremier',
    params: { siteId: '00000000-0000-0000-0000-000000000000', test: true }
  }]
}];
```
