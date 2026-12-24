---
layout: bidder
title: Metron
description: Prebid Metron Bidder Adapter
biddercode: metron
pbjs: true
pbs: false
media_types: banner
gvl_id: 1464
gdpr_supported: true
tcfeu_supported: true
usp_supported: true
gpp_supported: true
schain_supported: true
coppa_supported: true
userId: all
floors_supported: true
safeframes_ok: true
---

### Overview

```
Module Name: Metron Bid Adapter
Module Type: Bidder Adapter
Maintainer: bidder@metron.exchange
```

### Description

Metron ([metron.exchange](https://metron.exchange)) sends an OpenRTB 2.6 request to `https://bid.mtrnx.com/v1/request`. Bids are grouped by `siteId`, so one auction can produce more than one request. The body is `text/plain`. A bid is sent only when it has `mediaTypes.banner` and a `siteId`. Banner is the only declared format. Contact [bidder@metron.exchange](mailto:bidder@metron.exchange).

The request keeps every first-party field already on `bidderRequest.ortb2` and each bid's `ortb2Imp`: currency, seats, blocked categories and apps, supply chain, deals, floors, GPID, user ids on `user.eids`, consent (TCF EU, US Privacy, GPP, COPPA, DSA), and the ad unit's banner object. A publisher value is left as it is. `user.buyeruid` is removed. OpenRTB 2.6 copies are added when only the Prebid extension is present (`source.schain`, `user.eids`, `user.consent`, `regs.gdpr`, `regs.us_privacy`, `regs.gpp`, `regs.gpp_sid`).

The adapter fills these when the publisher has not already set them:

- `imp.displaymanager`, `imp.displaymanagerver`, `imp.ext.adUnitCode`, and `imp.ext.placementId` (which also fills an empty `imp.tagid`)
- slot counters on `imp.ext.counters`: `auctionsCount`, `bidRequestsCount`, `bidderRequestsCount`, `bidderWinsCount`
- the GPT slot path and element id on `imp.ext.gpt`
- one viewability metric when the slot element can be measured
- page detail, when the publisher allows it, on `site.ext.pageDetail` (title, Open Graph title, meta description, Open Graph description, keywords, charset, and scroll size). An empty `site.content.title` is filled from the page title. Document language goes on `site.ext.data.documentLang`, and `og:url` on `site.ext.ogUrl`
- the referrer chain once, on `site.ext.frames`
- device pixel ratio, connection, timezone, UTC offset, visibility and `document.hidden`, webdriver, and `device.js`
- `ext.metron.siteId`
- `ext.metron.channel`, `ext.metron.adapter`, `ext.metron.bidderRequestId`, `ext.metron.pageViewId`, `ext.metron.auctionStart`, and `ext.metron.adUnitCount`
- `ext.metron.tmaxmax`, the original timeout. When the elapsed time is between 0 and 60 seconds, `ext.metron.auctionElapsedMs` is that elapsed time and `tmax` is the time still remaining
- `cur`, defaulting to USD

The Prebid auction id is not added to the bid request. IP address, precise location, GPT targeting, and `pbadslot` are not created here.

Metron reuses GVL ID 1464. With Prebid's default TCF control, the bid request is allowed when GDPR applies and vendor 1464 has a legal basis. GDPR, US Privacy, GPP, and COPPA on the bidder request are forwarded.

The adapter does not store its own identifier. A SharedID already on the request is forwarded as `user.eids`.

### User sync

Upstream bidders are synced through `https://scripts.mtrnx.com/user-sync/load-cookie.html`. The adapter registers that iframe once per page, and only after the publisher allows iframe syncs for `metron`:

```javascript
pbjs.setConfig({
  userSync: {
    filterSettings: {
      iframe: { bidders: ['metron'], filter: 'include' }
    }
  }
});
```

While that iframe is allowed and this page has not yet been given a bidder list, the bid request sets `ext.metron.syncBidders` to `true`. The matching response carries the ordered bidder codes for the site in `ext.metron.syncBidders`. The adapter then loads:

```text
https://scripts.mtrnx.com/user-sync/load-cookie.html?endpoint=https%3A%2F%2Fbid.mtrnx.com%2Fcookie_sync&bidders=rubicon%2Cpubmatic&coop_sync=0
```

`endpoint` sends the page's `POST /cookie_sync` to `bid.mtrnx.com`. The `uids` cookie is then on the same host as the Metron auction. The page's own default is `pbs.atmtd.com`, so the adapter always passes `endpoint` and does not rely on that default. `bidders` replaces the page's built-in list. At most 10 codes are used, and each code must be letters, digits, `_`, or `-`. `coop_sync=0` keeps Prebid Server from adding bidders beyond it. Consent on the auction is copied to `gdpr`, `gdpr_consent`, `us_privacy`, `gpp`, and `gpp_sid`. The bid request is sent with credentials, so that cookie goes with it.

Later auctions on the same page omit `ext.metron.syncBidders`. A response with no list leaves the flag set for the next request. An empty list clears it and registers no iframe.

### Auction trace

Each auction posts to `https://e01.atmtd.com/bidanalytics-event/json`, the same collector Mile uses, on the background queue. The event type starts with `metron-bidder-` and `bidder` is `metron`, so a Metron event is not a Mile event. `auctionID` is the Prebid auction id and `metaData.impressionID` is the bid id. The same two values are on the auction (`metron-bidder-request`), the returned bids (`metron-bidder-bids`), the win (`metron-bidder-win-notify`), the render (`metron-bidder-render`), and the billable event (`metron-bidder-billable`). A timeout uses `metron-bidder-timeout` and the same ids. `siteUID` is the `siteId`. On a win, render, or billable event, `winningBidder` is the seat (`meta.demandSource`) or `metron`. `isPBS` is false. The auction id is not added to the bid request.

### Creative API

A creative running in a friendly iframe can call the adapter on the parent page. `track` is for tracking. `call` is for anything else. Both accept whatever arguments the creative sends and do nothing until a behavior is attached. Calls queued on `que` before the adapter loads run once it does.

```javascript
var metron = window.parent.metron;
metron.track('card-view', { position: 2 });
metron.call('hook-name', { any: true });
```

### Bid response

`mtype` sets the media type. When `mtype` is absent, `ext.prebid.type` is used. The seat is copied to `meta.demandSource` and, when present, to `adserverTargeting.upstream_partner`. `meta.mediaType` is set. `burl` becomes an impression image tracker and `ext.prebid.events.win` becomes a win image tracker. Currency defaults to USD when the response has no `cur`. The bid TTL is 300 seconds and revenue is net.

### Bid Params

{: .table .table-bordered .table-striped }
| Name | Scope | Description | Example | Type |
|---|---|---|---|---|
| `siteId` | required | Metron site id. Sent as `ext.metron.siteId`. The adapter does not write `publisher.id`; the server fills publisher from the site document. | `'HYSS70KJ'` | `string` |
| `placementId` | optional | Metron placement id. Sent as `imp.ext.placementId`. Also used as `imp.tagid` when the impression has none. | `'1'` | `string` |

### Test Parameters — Banner

```javascript
var adUnits = [{
  code: 'test-banner',
  mediaTypes: {
    banner: {
      sizes: [[300, 250]]
    }
  },
  bids: [{
    bidder: 'metron',
    params: {
      siteId: 'HYSS70KJ',
      placementId: '1'
    }
  }]
}];
```
