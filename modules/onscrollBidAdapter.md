# Overview

```
Module Name: OnScroll Bid Adapter
Module Type: Bidder Adapter
Maintainer: adops@onscrollmedia.com
```

# Description

Connects to the OnScroll SSP (https://onscrollmedia.com) over OpenRTB 2.6.
Supports banner (including HTML5 / rich media) and video (instream and outstream).

Each ad unit needs a `placementId`, which publishers get from the OnScroll publisher portal.
Publishers must also add the OnScroll line to their `ads.txt` / `app-ads.txt`.

# Bid Params

| Name          | Scope    | Description                                     | Example         | Type             |
|---------------|----------|-------------------------------------------------|-----------------|------------------|
| `placementId` | required | Placement ID from the OnScroll portal           | `'plc_ab12cd34'`| `string`         |
| `bidFloor`    | optional | Static floor CPM in USD (ignored if the Price Floors module sets one) | `0.5` | `number` |
| `endpoint`    | optional | Override the bid endpoint (testing only)        | `'https://...'` | `string`         |

# Test Parameters

The placement IDs below always return a test creative (no real demand, nothing is billed).
Instream video bids return VAST XML, so the page needs a Prebid cache setting, e.g. `pbjs.setConfig({ cache: { useLocal: true } })`.

```js
var adUnits = [
  {
    code: 'onscroll-banner',
    mediaTypes: { banner: { sizes: [[300, 250], [320, 50]] } },
    bids: [{ bidder: 'onscroll', params: { placementId: 'onscroll-test-banner' } }]
  },
  {
    code: 'onscroll-video',
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [640, 360],
        mimes: ['video/mp4'],
        protocols: [2, 3, 5, 6],
        plcmt: 1
      }
    },
    bids: [{ bidder: 'onscroll', params: { placementId: 'onscroll-test-video' } }]
  }
];
```
