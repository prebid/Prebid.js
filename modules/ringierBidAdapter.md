# Ringier Bidder Adapter

## Overview

```text
Module Name:  Ringier Bidder Adapter
Module Type:  Bidder Adapter
Maintainer:   tech-accounts@ringier.ch
GVL ID:       1436
```

## Description

Connects publishers to the Ringier Advertising Bidlayer, a server-side auction built on Prebid Server.
The adapter sends one OpenRTB 2.6 request per auction with all ad units of the publisher. Bidders, bidder
parameters and rules are configured on the server for each `publisherId` and `placementId`. If ad units on a
page use different `publisherId`s (a misconfiguration), the adapter logs a warning and sends one request per `publisherId`.

All bids are returned under the bidder code `ringier`. The demand source of a bid is only available as an
opaque identifier in `bid.meta.demandSource`. Deal IDs carry the demand source as a prefix
(`<demand source>:<deal ID>`), so line items for deals have to target this value.

Supported media types: **banner**, **video** and **native**. For ad units with several media types the Bidlayer bids
with one of them: banner, then video, then native, as far as the placement allows. For outstream video the publisher
provides the renderer.

## Bid Parameters

| Name          | Scope    | Type   | Description                                     | Example           |
|---------------|----------|--------|-------------------------------------------------|-------------------|
| `publisherId` | required | string | Publisher ID provided by Ringier Advertising.   | `'pub-123'`       |
| `placementId` | required | string | Placement ID provided by Ringier Advertising.   | `'example-top'`   |

Sizes, consent, user IDs and first-party data come from the ad unit and the Prebid.js configuration.

Use one `publisherId` per auction. The Bidlayer processes up to 18 valid impressions per request in the order sent.

The adapter sends the Prebid Floors Module value in `imp.bidfloor` with its currency in `imp.bidfloorcur`. The Bidlayer converts this floor to the publisher currency and sends the higher of the browser and placement floors to Prebid Server. It checks the browser floor against the net bid after fees and price adjustments, even when placement floors are advisory. Configured deal exemptions apply. If the floor is invalid or cannot be converted, the Bidlayer skips that impression. Fixed test creatives bypass floor checks.

## Configuration

Optional settings via `pbjs.bidderSettings.ringier`:

| Name            | Type     | Description                                                                                                    |
|-----------------|----------|----------------------------------------------------------------------------------------------------------------|
| `clientBidders` | string[] | Bidders the publisher calls client-side on the page. The Bidlayer does not call them a second time server-side. |
| `sendEvents`    | boolean  | `true` switches on the event pixels (see Disclosures). Default: `false`.                                       |

```javascript
pbjs.bidderSettings = pbjs.bidderSettings || {};
pbjs.bidderSettings.ringier = {
  ...pbjs.bidderSettings.ringier,
  clientBidders: ['exampleBidder']
};
```

## User Sync

The adapter syncs only when the auction returns exactly one Bidlayer response and the corresponding request has a usable `publisherId`. HTTP 204 counts as a response. If a network or HTTP error leaves the auction without a response, a later auction on the page can still sync. The ID may contain ASCII letters, digits, `.`, `_` and `-` and must not consist entirely of digits.

The Bidlayer iframe (`/static/load-cookie.html`) calls `/cookie_sync` for the bidders configured for that account. It can load both nested iframes and image pixels. The adapter registers it only when `userSync.filterSettings` allows both sync types for all bidders. Ringier-specific settings cannot relax global exclusions.

The server chooses the bidders, so the adapter cannot evaluate `allowActivities.syncUser` rules for each of them. It skips both sync paths if the default is to deny syncs or if any rule can deny a sync, even when the rule targets just one bidder.

```javascript
pbjs.setConfig({
  userSync: {
    filterSettings: {
      iframe: { bidders: '*', filter: 'include' }
    }
  }
});
```

If only image syncs are open to all bidders, the adapter can register HTTPS image syncs from the auction response. Restricting image syncs to particular bidders disables both paths.

The iframe passes GDPR, GPP and US Privacy signals to Prebid Server. COPPA disables all syncs. When GDPR applies or the TCF module reports an unknown scope, syncing requires purpose 1 consent.

## Disclosures

- This bidder can record win, render, timeout and error events with a pixel call (keepalive request) to the
  Bidlayer domain. The events are off by default; a publisher switches them on with `sendEvents: true` in
  `pbjs.bidderSettings.ringier` (see Configuration). Auctions work the same without them. The requests carry the
  cookies of the Bidlayer domain.
  - `onBidWon`, `onAdRenderSucceeded`: the event token of the bid (`/event?t=<token>&type=win|render`).
  - `onTimeout`, `onBidderError`: `publisherId`, the `placementId`s of the ad units, and the auction timeout
    or the HTTP status (`/event?type=timeout|error&pub=…&pl=…&tmax=…|status=…`). When an auction spans multiple
    publisher IDs, the adapter skips HTTP error events because Prebid.js does not identify which request failed.
- Billing URLs (`burl`) of the bids are handed to Prebid.js as impression trackers. Prebid.js fires them once when
  the bid wins, that is when the creative is rendered through Prebid.js (`pbjs.renderAd`) or the bid is marked as
  used (`pbjs.markWinningBidAsUsed`). They do not depend on `sendEvents`.
- For ad units with `deferBilling`, Prebid.js fires the billing URLs only on `pbjs.triggerBilling()`. This adapter
  has no `onBidBillable` handler, so Prebid.js also holds back rendering the creative until then: the publisher has
  to call `pbjs.triggerBilling()` for the ad to show.
- Requests are gzip-compressed (`endpointCompression`, where the browser supports it and outside debug mode) and
  sent with credentials.

## Build

```shell
gulp build --modules=ringierBidAdapter,consentManagementTcf,consentManagementGpp,userId,priceFloors
```

## Test Parameters

These parameters always return a bid with a static test creative from the Bidlayer.

The video ad unit is answered with VAST XML. As for every bidder that returns `vastXml`, Prebid.js accepts an
instream video bid only when a cache is configured, for example `pbjs.setConfig({ cache: { useLocal: true } })`
or a Prebid Cache URL.

```javascript
var adUnits = [
  {
    code: 'test-banner',
    mediaTypes: { banner: { sizes: [[300, 250], [300, 600]] } },
    bids: [{
      bidder: 'ringier',
      params: { publisherId: 'prebid-test', placementId: 'prebid-test-banner' }
    }]
  },
  {
    code: 'test-video',
    mediaTypes: {
      video: { context: 'instream', playerSize: [[640, 480]], mimes: ['video/mp4'], protocols: [2, 3, 5, 6], plcmt: 1, placement: 1 }
    },
    bids: [{
      bidder: 'ringier',
      params: { publisherId: 'prebid-test', placementId: 'prebid-test-video' }
    }]
  },
  {
    code: 'test-native',
    mediaTypes: {
      native: {
        ortb: {
          assets: [
            { id: 1, required: 1, title: { len: 80 } },
            { id: 2, required: 1, img: { type: 3, w: 300, h: 250 } }
          ]
        }
      }
    },
    bids: [{
      bidder: 'ringier',
      params: { publisherId: 'prebid-test', placementId: 'prebid-test-native' }
    }]
  }
];
```
