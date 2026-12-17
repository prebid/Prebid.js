# Overview

```
Module Name: Railu Bidder Adapter
Module Type: Bidder Adapter
Maintainer: dev@railu.ai
```

# Description

Connects a Prebid.js publisher to Railu's auction over OpenRTB 2.6. One request per auction to
`https://api.railu.ai/v1/ortb/bid`; the answer carries the served creative (VAST for video, HTML for banner, OpenRTB
Native 1.2 for native) with Railu's signed impression trackers inside, so an impression is counted the same way as for
a directly trafficked tag. No cookies, no user syncs.

Supported media types: banner, video (instream and outstream), native (video and native where the Prebid build includes
them). An ad unit with several formats sends them all;
Railu answers in the first one it can fill, in the order the ad unit declares them. Everything Prebid knows about the
page, the device, consent, floors, blocks (`badv`, `bcat`), the supply chain and private marketplace deals
(`ortb2Imp.pmp`) goes in the request as standard OpenRTB.

# Bid params

| Name | Scope | Description | Example |
|---|---|---|---|
| `tagid` | recommended | your public Railu tag ID (Connect your supply in the console); bids count as yours on your own domains | `'t_k3m9p2x7q4w8z6'` |
| `source` | optional | your registered Railu source key | `'src_7f3a'` |
| `test` | optional | `true`: Railu answers a fixed sample bid that is never billed; defaults to `ortb2.test` | `true` |
| `endpoint` | optional | override the bid endpoint (staging) | `'https://railu-edge-staging.praevis.workers.dev/v1/ortb/bid'` |

Where the slot sits on the page (`topscroll`, `midscroll`, `instream`, ...) is read from `ortb2Imp.ext.data.placement`.

# Test parameters

`test: true` returns a fixed sample bid for each format, never billed, so these ad units bid with no Railu account.

```js
var adUnits = [
  { code: 'banner-1', mediaTypes: { banner: { sizes: [[300, 250]] } }, bids: [{ bidder: 'railu', params: { test: true } }] },
  { code: 'video-1', mediaTypes: { video: { context: 'instream', playerSize: [[640, 360]], mimes: ['video/mp4'], protocols: [2, 3, 7, 8], maxduration: 30 } }, bids: [{ bidder: 'railu', params: { test: true } }] },
  { code: 'native-1', mediaTypes: { native: { title: { required: true }, image: { required: true } } }, bids: [{ bidder: 'railu', params: { test: true } }] },
];
```

# Deals

When a Railu deal wins, the bid carries `dealId`. Prebid then sets the `hb_deal_railu` targeting key (and `hb_deal`
when it is the winning bid), so a Google Ad Manager line item that targets the deal key serves it. The Railu console
lists each deal's ID; the Prebid setup guide shows the line item step by step.

