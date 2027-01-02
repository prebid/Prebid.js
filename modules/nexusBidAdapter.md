# Nexus Bid Adapter

```text
Module Name: Nexus Bid Adapter
Module Type: Bidder Adapter
Maintainer: contacts@nexus-soft.org
```

Nexus bids on one fixed-size web banner per impression. It supports first-price open auctions with publisher net CPM and floors in USD. Publishers register each origin and size with Nexus. Set the linked exchange's HTTPS `endpoint` and choose either a public `placementId` for a fixed size or an ordered `placements` list for responsive sizes. The Prebid page and the window running the auction must share the registered publisher origin.

Nexus applies the highest applicable USD floor from the impression, the ad unit minimum, the banner, the matching pixel format and the Prebid Price Floors module. A missing conversion or an invalid amount excludes the affected size. An invalid shared floor excludes the entire impression.

For responsive banners, order the placements by preference. Nexus requests the first eligible fixed size and can try one more within the same auction. Ratio-only formats cannot identify a fixed banner.

The adapter passes the Prebid auction timeout to Nexus for commercial placements. The gateway applies its own maximum processing time of 1,000 ms.

## Test parameters

Use these test parameters on the registered reviewer page with a floor at or below USD 1.00. The demo and reviewer IDs require `ortb2.test: 1` and a 300 × 250 banner. They cannot serve as fallback placements in publisher auctions. The demo request uses the shorter of the auction timeout and 1,000 ms. The test ID returns a self-contained 300 × 250 creative for each eligible auction. It has no external assets or tracking. A commercial placement requires a separate ID. Contact `contacts@nexus-soft.org` to register another reviewer origin.

```js
pbjs.setConfig({ ortb2: { test: 1, regs: { gdpr: 0 } } });
const adUnits = [{
  code: 'nexus-review-slot',
  mediaTypes: { banner: { sizes: [[300, 250]] } },
  bids: [{ bidder: 'nexus', params: { placementId: 'nexus-demo-direct-300x250' } }]
}];
```

Run `pbjs.requestBids({ adUnits, timeout: 1000 })`. Expect bidder `nexus`, creative ID `1`, currency `USD`, CPM `1`, dimensions 300 × 250 and `netRevenue: true`.

Use the site's CMP for publisher traffic. This release requires an explicit determination that GDPR does not apply. Approved commercial placements support GPP US National, including section 7 version 3 with a registered MSPA publisher ID and a compatible buyer. Nexus verifies the configured SupplyChain against seller records. Unknown GDPR scope, COPPA, GPC, legacy US Privacy and mandatory DSA requirements cause no bid. The adapter avoids device storage and user syncs.

[Open the registered reviewer page](https://demo.nexus-soft.org/prebid/review/)
