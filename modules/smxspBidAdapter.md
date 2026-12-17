# Overview

```
Module Name: SmartXSP Bid Adapter
Bidder Code: smxsp
Module Type: Bidder Adapter
Maintainer: prebid@smartxsp.io
```

# Description

Connects publishers to SmartXSP demand over OpenRTB 2.6: the publisher's own
SmartXSP ad server line items and the SmartXSP DSP, in a single auction.
Supports the banner media type. Bids are net, in EUR.

SmartXSP sets no cookies and performs no user sync. Without TCF consent, bids
are contextual only.

Publishers need a SmartXSP account: `accountId` is given during onboarding, and
`unit` is an ad unit path declared in SmartXSP (it defaults to the ad unit's
`tagid`, then to its code). Contact prebid@smartxsp.io to get set up.

# Bid parameters

| Name        | Scope    | Description                                   | Example                 | Type             |
|-------------|----------|-----------------------------------------------|-------------------------|------------------|
| `accountId` | required | SmartXSP publisher account ID                 | `12`                    | integer, string  |
| `unit`      | optional | SmartXSP ad unit path                         | `'home/top'`            | string           |
| `kv`        | optional | Key-values for line item targeting            | `{section: 'sport'}`    | object           |
| `test`      | optional | Always returns a fixed, non billable test bid | `true`                  | boolean          |

# Test parameters

```js
const adUnits = [
  {
    code: 'test-div-1',
    mediaTypes: {
      banner: {
        sizes: [[300, 250], [728, 90]],
      },
    },
    bids: [
      {
        bidder: 'smxsp',
        params: {
          accountId: 1,
          test: true,
        },
      },
    ],
  },
];
```
