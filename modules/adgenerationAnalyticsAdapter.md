# Overview

```txt
Module Name: AdGeneration Analytics Adapter
Module Type: Analytics Adapter
Maintainer:  ssp-ope@supership.jp
```

#### About

This analytics adapter collects the bidding results of ad units that include an
AdGeneration (`adgeneration`, or one of its aliases) bid request, and sends them
to AdGeneration's analytics endpoint. For each such ad unit it reports the
status of every bidder (cpm / currency / response time / media type / size), so
AdGeneration can compare its results with the other bidders.

Which ad units are sent is decided per AdGeneration bid request, by hashing its
`bidId` (see [Sampling](#sampling)). The endpoint, the ratio and the batch
delay come from a config file that AdGeneration serves (see
[Config file](#config-file)), so they can be changed without touching the page.

#### Events

Each request body carries page-level values once, and an `events` array:

```json
{
  "v": 1,
  "analyticsVersion": "2.0.0",
  "pbjsVersion": "11.44.0",
  "page": "https://example.com/article/1",
  "events": [
    {
      "type": "auctionEnd",
      "ts": 1794386087018,
      "bidId": "6f1c2d3e-...",
      "locationId": "58278",
      "auctionId": "a1b2c3",
      "adUnitCode": "div-1",
      "auctionEnd": {
        "bidders": {
          "adgeneration": { "status": "noBid" },
          "appnexus": { "status": "bid", "bids": [{ "adId": "x1", "cpm": 0.42, "currency": "JPY", "timeToRespond": 210 }] }
        }
      }
    }
  ]
}
```

- `bidId` is the `bidId` of the AdGeneration bid request for that ad unit (the
  same value as `imp.id` in the request sent to AdGeneration). It is available
  even when AdGeneration times out.
- `locationId` is the AdGeneration ad unit ID that the publisher sets in the
  bidder params (`params.id`) of that bid request, as a string (`null` if it is
  not set). Each AdGeneration request is for one ad unit, so it is one per
  `bidId`.
- The data of each event is in a key named after its `type` (for example
  `auctionEnd`, `bidWon`), so the receiver can read each type with its own
  schema.
- Consent data (`gdpr`, `gdprConsent`, `usPrivacy`, `gpp`, `gppSid`, `coppa`) is
  added to the top level when available.
- `sampling` (the analytics base option, see [Sampling](#sampling)) is added to
  the top level when the publisher sets it.
- AdGeneration has no GVL ID. Like the bid adapter, the analytics adapter is
  registered with the Google Additional Consent provider ID `2567`, so under
  `tcfControl` it runs only when that provider has consent in `addtlConsent`.

| `type`           | Sent on            | Data (in the key named after `type`) |
|------------------|--------------------|--------|
| `auctionEnd`     | `AUCTION_END`      | `bidders`: status of every bidder of the ad unit. `status` is `requested`, `bid`, `noBid`, `timeout` or `rejected`. A successful `BID_RESPONSE` always wins over the other statuses. Successful responses are collected in `bids`, rejected responses (with their `reason`) in `rejectedBids`. |
| `bidWon`         | `BID_WON`          | `bidder` and the bid fields (`adId`, `cpm`, ...). |
| `adRenderFailed` | `AD_RENDER_FAILED` | `adId`, `reason`, `message`. |
| `viewable`       | `BID_VIEWABLE`     | `adId`, `bidder`, `mediaType`. |

Follow-up events (`bidWon`, `adRenderFailed`, `viewable`) are sent only for ad
units that were sent on `AUCTION_END`, for the latest 50 auctions.

#### Batching

Events are queued and sent together:

- The first queued event starts a timer of `batchDelay` ms (from the config
  file, 1000 by default).
  When it fires, every queued event is sent in one request. Later events do not
  extend the wait; the next event after sending starts a new timer.
- If adding an event would make the body larger than 60KB, the queued events are
  sent first. An event that alone is larger than that is dropped with a warning.
- These requests are made on the background task queue (`runBackgroundTask`),
  off the critical path.
- When the page becomes hidden (`visibilitychange`) or is unloaded
  (`pagehide`), the events still waiting in the analytics base and the queued
  events are sent immediately (`flushOnPageHide`).

Requests are `fetch` POSTs with `keepalive` and `mode: 'no-cors'`, without
cookies: like `navigator.sendBeacon()` they outlive the page and need no CORS
headers from the endpoint, but unlike it they send no cookies. The body is JSON
sent as `text/plain`. The send time in milliseconds is added
to the endpoint URL as `t` (for example `?t=1794386087018`).

#### Sampling

An AdGeneration bid request is sent when

```txt
fnv1a32(bidId) % 10000 < round(ratio * 10000)
```

where `fnv1a32` is FNV-1a 32bit over the UTF-8 bytes of `bidId`. The receiver can
reproduce the decision from the `bidId`, so the ad units that were not sent can
also be counted.

The analytics base option `sampling` is honored: it decides per page, at
random, whether the adapter runs at all. When it is set, the pages that run send
it as `sampling` at the top level of the body, so the receiver can scale the
counts back up; the `bidId` decision can then no longer tell which ad units of
the other pages were not sent. The decision is drawn again on every enable, for
example after a consent change; when a page is left out then, what it collected
before is dropped, not sent.

#### Known limitations

- The `auctionEnd` event is a snapshot taken at `AUCTION_END`. The core may
  still emit `BID_RESPONSE` for a response that arrives after the auction
  timeout, but it is not included in the event; that bidder is reported with
  the status `timeout`.
- If an ad unit has two or more AdGeneration bid requests (for example with
  different params), one event is sent per selected `bidId`, and they share the
  same bidder entry in `bidders`.

#### Viewability

The `BID_VIEWABLE` event is not emitted by the analytics adapter on its own. To
collect viewability data, include and enable one of the viewability modules:

- `bidViewabilityIO` — uses the browser `IntersectionObserver`. No ad server
  required. Banner only.
- `bidViewability` — uses GPT's `impressionViewable` event. Requires GAM + GPT.
  Banner / Outstream / Native.

```js
pbjs.setConfig({ bidViewabilityIO: { enabled: true } });
```

#### Config file

When analytics is enabled, the adapter loads a config file once per page
(GET, without credentials, 3 second timeout). By default it is
`https://i.socdm.com/sdk/prebid/analytics/config-v1.json`.

```json
{
  "v": 1,
  "endpoint": "https://rtb.socdm.com/pbanalytics/v1",
  "ratio": 0.1,
  "batchDelay": 1000
}
```

| Field        | Type     | Description |
|--------------|----------|-------------|
| `v`          | `number` | Format version. Only `1` is supported; any other value sends nothing. |
| `endpoint`   | `string` | Endpoint that receives the events. Must be `https` on `socdm.com`, `scaleout.jp` or `ad-generation.jp` (or their subdomains); otherwise nothing is sent. |
| `ratio`      | `number` | Ratio of AdGeneration bid requests to send, between `0` and `1`. An invalid value is treated as `0` (nothing is sent). |
| `batchDelay` | `number` | Time in ms to wait from the first queued event before sending, between `0` and `5000`. Defaults to `1000`. `0` sends without waiting; events queued in the same task go in one request. |

- Events that arrive before the config file are held (up to 1000) and
  processed when it arrives, keeping the time they were received.
- If the config file cannot be loaded, is not valid JSON or has an invalid
  `v` / `endpoint`, nothing is sent on that page.
- The config file is not loaded again when analytics is disabled and enabled
  again (for example when consent changes).

#### Analytics Options

| Name        | Scope    | Example                                                   | Type     | Description |
|-------------|----------|-----------------------------------------------------------|----------|-------------|
| `configUrl` | optional | `https://i.socdm.com/sdk/prebid/analytics/config-v1.json` | `string` | URL of the config file. Must be `https`. Set it only to point at a test config file. |

`endpoint`, `ratio` and `batchDelay` are not read from the options; they come
from the config file.

#### Build

```sh
gulp build --modules=adgenerationBidAdapter,adgenerationAnalyticsAdapter,bidViewabilityIO
```

#### Example Configuration

```js
pbjs.enableAnalytics({
    provider: 'adgeneration'
});
```

With a test config file:

```js
pbjs.enableAnalytics({
    provider: 'adgeneration',
    options: {
        configUrl: 'https://example.com/test/config-v1.json'
    }
});
```
