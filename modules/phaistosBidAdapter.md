# Overview

```
Module Name: Phaistos Bid Adapter
Module Type: Bidder Adapter
Maintainer: prebid@phaistos.eu
```

# Description

Client-side Prebid.js adapter for the Phaistos (`https://pbs.phaistos.eu`).  
It posts one OpenRTB auction request to `/openrtb2/auction` and maps the  
response with the shared ortbConverter and Prebid Server extensions.

The adapter sends required `params.accountId` on `imp.ext.prebid.bidder.phaistos`.
`accountId` identifies the publisher, so every Phaistos ad unit on the page uses the same value.
The Phaistos prebid server authenticates the publisher from that account id, and cookie sync uses it too.

Supported media types: banner and video. Bids are in EUR. GVL vendor id is
**47** (ADMAN - Phaistos Networks, S.A.). Device-storage disclosure:
`https://static.adman.gr/phaistos_ads_cookies_disclosure.json`.

User sync runs through Prebid `getUserSyncs` when
`userSync.iframeEnabled` is true: the adapter returns an iframe to
`https://pbs.phaistos.eu/static/cookie_sync.html`, which POSTs
`/cookie_sync` and fires the returned syncs. When image sync is disabled
for this bidder, the loader is told to skip image pixels. Publishers should
enable iframe user sync:

```js
pbjs.setConfig({
  userSync: {
    iframeEnabled: true,
    filterSettings: {
      iframe: { bidders: ['phaistos'], filter: 'include' }
    }
  }
});
```

First-party data, supply chain, COPPA, and privacy strings are taken from
publisher `ortb2` / consent modules via ortbConverter.

# Bid Params

| Name        | Scope    | Description                                                                                      | Type              |
| ----------- | -------- | ------------------------------------------------------------------------------------------------ | ----------------- |
| `id`        | required | ad unit id                                                                                       | `string`/`number` |
| `host`      | optional | the grxchange origin. When omitted, Phaistos prebid server falls back to `https://x.grxchange.gr` | `string`          |
| `accountId` | required | Publisher identifier. The same value on every Phaistos ad unit on the page. Sent on the bidder params. | `string`          |

# Test Parameters

```js
var adUnits = [
  {
    code: 'test-banner',
    mediaTypes: {
      banner: { sizes: [[300, 250]] }
    },
    bids: [{
      bidder: 'phaistos',
      params: {
        id: 42551,
        accountId: 'test-account'
      }
    }]
  },
  {
    code: 'test-video',
    mediaTypes: {
      video: {
        context: 'instream',
        playerSize: [[640, 360]],
        mimes: ['video/mp4', 'video/webm'],
        protocols: [2, 3, 5, 6],
        api: [1, 2],
        maxduration: 30,
        linearity: 1
      }
    },
    bids: [{
      bidder: 'phaistos',
      params: {
        id: 42552,
        accountId: 'test-account'
      }
    }]
  }
];
```
