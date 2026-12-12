# Overview

```
Module Name:  Melvad Bid Adapter
Module Type:  Bidder Adapter
Maintainer:   support@melvad.com
```

# Description

Connects to the Melvad SSP for banner, native and video bids. The SSP runs its own auction among the
connected DSPs and answers one bid per impression, priced after the Melvad commission (`netRevenue: true`).

The adapter sends one OpenRTB 2.5 request per auction to `https://pub.supplier.melvad.com/prebid`
(`Content-Type: text/plain`, no cookies, so no preflight); `params.endpoint` of the first bid replaces that URL for
testing (a value that is not an http(s) URL is ignored with a warning). Every impression carries the Melvad placement
in `imp.ext.melvad.placementId`. A bid names its format in `bid.ext.melvad.mediaType` (or `mtype`), its
lifetime in `bid.exp` and carries the markup (HTML, Native 1.2 JSON or VAST XML) in `adm`. Video bids are
returned as `vastXml` only, without a `vastUrl`. The adapter calls the win and billing URLs of a bid on the
Prebid `bidWon` and `billable` events and fills the price macros of the banner markup with the price and the
currency of the response. A malformed bid (no price, `exp`, markup or a known media type) is skipped with a
warning; the other bids of the response are kept.

Every bid also carries `bid.melvad` for pages that render the markup themselves: `api` (the OpenRTB API
frameworks of the creative), `attr` (the creative attributes) and `nroa` (the advertising marking required
in Russia: `erid`, `inn`, `name`).

Melvad bids in the ad server currency of the request (USD, EUR, GBP or RUB). The user is the `buyeruid` of the
first party data given to Melvad (see Configuration); without it the request gets no bid. The adapter runs no user
sync of its own.

# Bid Params

| Name          | Scope    | Description                                                                   | Example                                    | Type     |
|---------------|----------|-------------------------------------------------------------------------------|--------------------------------------------|----------|
| `placementId` | required | Placement ID issued by Melvad                                                 | `'pl-a962d9cff'`                           | `string` |
| `endpoint`    | optional | Endpoint URL for testing; `https://pub.supplier.melvad.com/prebid` by default | `'https://pub.supplier.melvad.com/prebid'` | `string` |

# Configuration

Melvad needs a user id. Give it to Melvad only, so that the other bidders of the page do not receive it as
their own `buyeruid`:

```javascript
pbjs.setBidderConfig({
  bidders: ['melvad'],
  config: { ortb2: { user: { buyeruid: 'prebid-test-user' } } }
});
```

Video bids carry the VAST XML only. Whether the page needs the page-wide `cache.allowVastXmlOnly` (or a cache
URL) depends on the video player of the publisher and applies to every bidder; check it against the player rather
than set it for Melvad.

# Test Parameters

```javascript
var adUnits = [
  {
    code: 'banner-div',
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    bids: [{ bidder: 'melvad', params: { placementId: 'pl-a962d9cff' } }]
  },
  {
    code: 'native-div',
    mediaTypes: {
      native: {
        ortb: {
          assets: [
            { id: 1, required: 1, title: { len: 25 } },
            { id: 4, required: 1, img: { type: 3, wmin: 1200, hmin: 627 } },
            { id: 2, data: { type: 2, len: 90 } }
          ]
        }
      }
    },
    bids: [{ bidder: 'melvad', params: { placementId: 'pl-c4ead8e7b' } }]
  }
];
```
