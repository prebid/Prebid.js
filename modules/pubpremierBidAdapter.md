# Overview

```
Module Name: Pub Premier Bidder Adapter
Module Type: Bidder Adapter
Maintainer: prebid@pubpremier.me
```

# Description

Connects to the Pub Premier exchange for banner demand. Publishers get their
website ID (`siteId`) from the Pub Premier portal. Bids are net, in USD.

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
