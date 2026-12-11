# Azberry Bid Adapter

# Overview

```
Module Name: Azberry Bid Adapter
Module Type: Bidder Adapter
Maintainer: prebid@azberry.com
```

# Description

Connects publishers to Azberry's demand over OpenRTB 2.5. Supports banner, video
and native, including multi-format ad units.

Azberry issues each publisher a `sid`, which is required on every ad unit.
Contact prebid@azberry.com to get one.

Each request goes to the nearest Azberry region (US, EU or APAC), picked from
the user's browser time zone. If the time zone cannot be read, the US endpoint is
used.

Azberry uses iframe user syncs.

# Bid Params

| Name  | Scope    | Description      | Example                   | Type     |
|-------|----------|------------------|---------------------------|----------|
| `sid` | required | Your Azberry sid | `'test-azberry-prebidjs'` | `string` |

# Test Parameters

```js
const adUnits = [
  {
    code: 'banner-div',
    mediaTypes: {
      banner: {
        sizes: [[300, 250], [728, 90]]
      }
    },
    bids: [{
      bidder: 'azberry',
      params: {
        sid: 'test-azberry-prebidjs'
      }
    }]
  },
  {
    code: 'video-div',
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [[640, 480]],
        mimes: ['video/mp4'],
        protocols: [2, 3, 5, 6]
      }
    },
    bids: [{
      bidder: 'azberry',
      params: {
        sid: 'test-azberry-prebidjs'
      }
    }]
  },
  {
    code: 'native-div',
    mediaTypes: {
      native: {
        ortb: {
          ver: '1.2',
          assets: [
            { id: 1, required: 1, title: { len: 80 } },
            { id: 2, required: 1, img: { type: 3, w: 300, h: 250 } }
          ]
        }
      }
    },
    bids: [{
      bidder: 'azberry',
      params: {
        sid: 'test-azberry-prebidjs'
      }
    }]
  }
];
```

The `test-azberry-prebidjs` sid always returns test bids; the adapter flags its
requests with `test: 1`.
