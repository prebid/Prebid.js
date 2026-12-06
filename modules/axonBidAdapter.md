# Axon Bid Adapter

# Overview

```
Module Name: Axon Bid Adapter
Module Type: Bidder Adapter
Maintainer: info@adtechlab.eu
```

# Description

Connects publishers to Axon, the buying platform of Adtech Lab d.o.o. (adtechlab.eu),
over OpenRTB 2.6. Supports banner and video. IAB Europe TCF GVL ID: 1679.

The adapter is thin: all bidding logic runs on the Axon bid server. It reads and writes
no cookies or local storage and registers no user syncs.

Publishers need a `publisherId` (and optionally a `placementId`) from Adtech Lab.
Contact info@adtechlab.eu to get set up.

# Bid Params

| Name          | Scope    | Description                                  | Example       | Type   |
|---------------|----------|----------------------------------------------|---------------|--------|
| `publisherId` | required | Publisher ID, assigned by Adtech Lab         | `'atl-test'`  | string |
| `placementId` | optional | Placement ID within the publisher            | `'test-banner'` | string |

# Test Parameters

`publisherId: 'atl-test'` always returns a test bid (EUR 0.01 CPM) with a test creative.

```js
var adUnits = [
  {
    code: 'test-banner',
    mediaTypes: {
      banner: {
        sizes: [[300, 250], [300, 600]]
      }
    },
    bids: [
      {
        bidder: 'axon',
        params: {
          publisherId: 'atl-test',
          placementId: 'test-banner'
        }
      }
    ]
  },
  {
    code: 'test-video',
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [[640, 360]],
        mimes: ['video/mp4'],
        protocols: [2, 3, 5, 6],
        plcmt: 1
      }
    },
    bids: [
      {
        bidder: 'axon',
        params: {
          publisherId: 'atl-test',
          placementId: 'test-video'
        }
      }
    ]
  }
];
```
