# Overview

```
Module Name:  RediAds Bid Adapter
Module Type:  Bidder Adapter
Maintainer:   support@rediads.com
```

# Description

Connect to RediAds exchange for bids.

The RediAds adapter requires setup and approval.
Please reach out to support@rediads.com for more information.

# Test Parameters
```
    var adUnits = [
        {
            code: 'test-div',
            mediaTypes: {
                banner: {
                    sizes: [[300, 250]]
                }
            },
            bids: [
                {
                    bidder: "rediads",
                    params: {
                        account_id: '123',
                        slot: '321', // optional
                        endpoint: 'bidding2' // optional, only to be used if rediads team provides one
                    }
                }
            ]
        }
    ];
```

# Parameters

| Name | Required | Type | Description |
|---|---|---|---|
| `account_id` | yes | string or number | RediAds account ID |
| `slot` | no | string or number | Slot name, sent as `imp.tagid` |
| `endpoint` | no | string | Sub-domain of `rediads.com` to send bids to, e.g. `bidding2`. Only plain sub-domain names are accepted. Use only when the RediAds team provides one. |

# Configuration

Gzip request bodies are off by default. Turn them on with:

```
pbjs.setConfig({ rediads: { gzipEnabled: true } });
```

Prebid sends the body uncompressed in debug mode (`?pbjs_debug=true`) and in browsers without gzip support.

# User sync

The adapter returns one iframe sync per page (`https://cdn.rediads.com/cookie.html`) with the GDPR, US Privacy and GPP values when present. Allow iframe syncs for `rediads` to use it.

# Debugging

Add `#rediads_debug=<options>` to the page URL. Options, comma separated:

| Option | Effect |
|---|---|
| `staging` | Send bids to `stagingbidding.rediads.com` |
| `test` | Mark the request as a test (`test: 1`) |
| `raw` | Send the body uncompressed, without turning on `pbjs_debug` |
| `log` | Print the RediAds request and response in the browser console |
| `all` | All of the above |

The older `#rediads-staging` and `#rediads-test-bids` hashes still work.
