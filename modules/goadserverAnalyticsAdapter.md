# Overview

```
Module Name:  goadserver Analytics Adapter
Module Type:  Analytics Adapter
Maintainer:   support@goadserver.com
```

# Description

Sends Prebid.js bid events (auctions, bid requests, responses, timeouts and wins) in batches to a GoAdserver
deployment's `/openrtb2/analytics` endpoint. The events show up in the publisher's GoAdserver panel under the
Prebid analytics report.

The adapter reports the events of every bidder in the auction, not only the `goadserver` bidder's.

# Configuration

```js
pbjs.enableAnalytics({
  provider: 'goadserver',
  options: {
    host: 'ads.example.com',   // required: your GoAdserver domain
    token: 'your-publisher-token', // required: from your GoAdserver panel
    flushInterval: 5000        // optional, ms (default 5000)
  }
});
```

| Option          | Scope    | Description                                                                                       | Type     |
| --------------- | -------- | ------------------------------------------------------------------------------------------------- | -------- |
| `host`          | required | Domain of the GoAdserver deployment. Events are sent to `https://{host}/openrtb2/analytics`.      | `string` |
| `token`         | required | Publisher token from the GoAdserver panel. GoAdserver attributes the events to the publisher by it. | `string` |
| `flushInterval` | optional | Milliseconds to wait before sending queued events (default `5000`). `auctionEnd` sends at once.   | `number` |

Without `host` or `token` the adapter logs an error and stays disabled.

# Events

| Prebid event    | Reported as                                                   |
| --------------- | ------------------------------------------------------------- |
| `AUCTION_INIT`  | one `auctionInit` event                                       |
| `BID_REQUESTED` | one `bidRequested` event per bid in the bidder request        |
| `BID_RESPONSE`  | one `bidResponse` event                                       |
| `BID_TIMEOUT`   | one `bidTimeout` event per timed-out bid                      |
| `BID_WON`       | one `bidWon` event                                            |
| `AUCTION_END`   | one `auctionEnd` event; sends the queue at once               |

# Sending

- `AUCTION_END` sends the queued events at once; other events are sent after `flushInterval` (default 5 seconds).
- When the page is hidden or unloaded (`pagehide`, or `visibilitychange` to hidden), the queue is sent before the
  page goes away.
- Events are sent with `fetch` `keepalive` as a `text/plain` POST, so the browser makes no preflight request and the
  request outlives the page. A request carries at most 500 events and 60,000 bytes; a larger queue is split over several
  requests.
- Browsers allow 64 KiB of keepalive request bodies in flight at a time, so requests that would exceed that wait for
  earlier ones to complete. When the page is hidden they are sent at once, without `keepalive`.

# Payload

```json
{
  "token": "your-publisher-token",
  "host": "publisher.example",
  "events": [
    {
      "eventType": "bidResponse",
      "timestamp": 1728912345000,
      "auctionId": "...",
      "adUnitCode": "div-1",
      "bidder": "goadserver",
      "bidId": "...",
      "cpm": 1.23,
      "currency": "USD",
      "mediaType": "banner",
      "creativeId": "cr-abc",
      "size": "300x250",
      "timeToRespond": 187
    }
  ]
}
```

Fields an event does not have are left out. `bidId` is the bid request's ID, the same on `bidRequested`,
`bidResponse`, `bidTimeout` and `bidWon`. The module stores nothing on the device.
