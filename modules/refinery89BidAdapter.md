# Overview

```
Module Name: Refinery89 Bid Adapter
Module Type: Bidder Adapter
Maintainer: prebid@refinery89.com
```

# Description

Connects web publishers to Refinery89's server-side demand. Requests go to Refinery89's Prebid Server
(`pbs.refinery89.com`), where each ad unit is a stored impression that holds the demand partners and their
parameters. Banner and video are supported.

Bids are returned under the `refinery89` bidder code. The demand partner that won on Prebid Server is reported
in `bid.meta.demandSource`.

# Bid Parameters

| Name | Scope | Description | Example | Type |
| --- | --- | --- | --- | --- |
| `websiteId` | required | Refinery89 website id, provided by your account manager | `'1'` | `string` or `number` |
| `adUnitId` | required | Refinery89 ad unit id, provided by your account manager | `'787'` | `string` or `number` |
| `tmax` | optional | Milliseconds Prebid Server waits for its demand partners. Overrides `ortb2.tmax`; without either, defaults to 500. Capped at the Prebid timeout minus 100ms, or at half of it for timeouts under 200ms. Read from the first ad unit of the request, so set the same value on all of them | `400` | `number` |
| `test` | optional | Returns a stored test response instead of running a real auction | `true` | `boolean` |

# Notes

- User syncs: enable iframe syncs for `refinery89`. The adapter cookie-syncs the Prebid Server demand partners
  that took part in the auction; without it they bid without user ids.
- GDPR: Refinery89 B.V is IAB TCF vendor 1264. Make sure it is configured in your CMP.
- Floors (`getFloor`), first party data, user ids, schain, GPID, GDPR, USP, GPP and COPPA signals are passed
  through to Prebid Server.
- Video: instream and outstream. Outstream ad units must define their own renderer.
- Supply chain: Refinery89's Prebid Server adds the Refinery89 schain node for each website.
- Specific ads.txt / sellers.json entries are required. Contact your account manager or prebid@refinery89.com.

# Test Parameters

```js
var adUnits = [
  {
    code: 'test-div-banner',
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    bids: [{
      bidder: 'refinery89',
      params: {
        websiteId: 'r89-test',
        adUnitId: 'r89-test-banner',
        test: true
      }
    }]
  },
  {
    code: 'test-div-video',
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [[640, 360]],
        mimes: ['video/mp4'],
        protocols: [2, 3, 5, 6]
      }
    },
    bids: [{
      bidder: 'refinery89',
      params: {
        websiteId: 'r89-test',
        adUnitId: 'r89-test-video',
        test: true
      }
    }]
  }
];

pbjs.setConfig({
  userSync: {
    filterSettings: {
      iframe: { bidders: ['refinery89'], filter: 'include' }
    }
  }
});
```
