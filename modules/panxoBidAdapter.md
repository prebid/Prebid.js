# Overview

```text
Module Name: Panxo Bid Adapter
Module Type: Bidder Adapter
Maintainer: tech@panxo.ai
```

# Description

Panxo is a specialized SSP for AI-referred traffic monetization. This adapter enables publishers to monetize traffic coming from AI assistants like ChatGPT, Perplexity, Claude, and Gemini through Prebid.js header bidding.

## Availability

`panxoBidAdapter` has been published in Prebid.js since version 10.23. The
Panxo provider, `panxoRtdProvider`, has been published since version 10.25.
The adapter accepts absent or legacy RTD signals and filters the Panxo
namespace independently of the provider version.

**Important**: Publishers must include and enable `rtdModule` and
`panxoRtdProvider`; no separate Panxo Signal tag is installed on the page. The
provider loads the RTD implementation through Prebid. The adapter reads the
Panxo ID only where the publisher allows it (see User ID), forwards consent and
the identity fields Prebid core leaves after activity controls (see First Party
Data), returns one image user sync (see User Sync), and bids with or without a
user ID.

The bid adapter is tolerant of absent RTD data, but the Panxo RTD provider is a
required publisher integration for AI classification. The provider forwards
only the coarse AI visit flag `{ai: true}` through `site.ext.data.panxo`;
false, missing or invalid `ai` values produce `{}`. It discards the bridge's
legacy device/user payloads and richer site context.
Use `waitForIt: true` plus an appropriate `auctionDelay` when those RTD signals
must be present in the first auction. When the publisher supplies explicit
`app` inventory, the adapter preserves App as the sole channel and moves this
Panxo RTD context to `app.ext.data.panxo`.

# Prerequisites

1. Register your property at [app.panxo.ai](https://app.panxo.ai)
2. Obtain your `propertyKey` from the Panxo dashboard
3. Build Prebid with the Panxo RTD modules and enable the provider:

```bash
gulp build --modules=panxoBidAdapter,rtdModule,panxoRtdProvider
```

```javascript
pbjs.setConfig({
    realTimeData: {
        auctionDelay: 300,
        dataProviders: [{
            name: 'panxo',
            waitForIt: true,
            params: { siteId: 'your-site-id' }
        }]
    }
});
```

4. To let the adapter read the Panxo ID (see User ID), allow local storage for
   the bidder. Merge the setting into the existing `bidderSettings`; assigning
   a new object would drop the `standard` and other bidders' settings:

```javascript
pbjs.bidderSettings = pbjs.bidderSettings || {};
pbjs.bidderSettings.panxo = Object.assign({}, pbjs.bidderSettings.panxo, {
    storageAllowed: ['html5']
});
```

   For an alias of `panxo`, Prebid reads `storageAllowed` from the `panxo`
   entry (or `standard`), not from the alias's own entry.

## Property-key migration restriction

The adapter does not support path-scoped zone keys. The
`/openrtb/2.6/bid` receiver rejects a key whose trusted zone
configuration has a non-root `pathPrefix`, even if a caller supplies
`site.page`. The page URL is forwarded as inventory context only; it is not an
authorization input for path-scoped keys.

Before moving an existing `propertyKey` to this adapter, confirm its trusted
inventory scope; non-root zone keys are not supported. An ordinary host-based
property or root-zone success does not prove section membership. Root-zone
keys retain their host, device and other authorization checks. An unknown key
scope is not evidence of compatibility; do not silently substitute a host or
root-zone key to make a request bid.

Contact Panxo before moving a path-scoped key to this adapter.

# Bid Params

| Name          | Scope                             | Description                                                                                                     | Example          | Type     |
| ------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------- | -------- |
| `propertyKey` | required                          | Your unique property identifier from Panxo dashboard                                                            | `'abc123def456'` | `string` |
| `floor`       | deprecated, legacy Prebid.js only | Legacy CPM fallback in USD; use standard Price Floors rules/defaults or an OpenRTB floor for new configurations | `0.50`           | `number` |

For new configurations, use publisher-controlled Price Floors rules/defaults
or a static OpenRTB floor. The legacy JS `params.floor` is deprecated but remains
available in USD when no standard floor control is active. Existing fallback
values must not be relabeled as the ad-server currency during migration.

An active Price Floors model controls the floor even when a rule yields zero,
null, no match, an A/B skip or `noFloorSignalBidders`. Those cases do not restore
the legacy bidder fallback. If the module reports no floor data, the existing
fallback remains available. Without active Price Floors control, JS preserves
an explicit `ortb2Imp.bidfloor` and `bidfloorcur` before considering the legacy
parameter; an omitted OpenRTB floor currency means USD.

Panxo transport uses USD. The adapter requests floors in USD and uses Prebid's
configured Currency module to convert any foreign impression or deal floor.
A positive floor without a valid rate causes that impression to be skipped;
the amount is never relabeled, ignored or replaced with a legacy fallback.
Zero can be normalized without a rate. Publisher inputs and other impressions
are preserved. Prebid converts the returned USD bid to the configured ad-server
currency after adapter response validation.

For Prebid Server, configure standard floors through its core or supply OpenRTB
`imp.bidfloor` and `bidfloorcur`. The Server adapter converts copied impression
and deal floors to USD using PBS currency rates, while the exchange retains the
original auction currency. It does not read `params.floor`. Migrate the legacy
value to an equivalent standard
rule/default before changing routes; `floorMin` is a mandatory minimum and is
not an equivalent fallback. Keep explicit zero and skip behavior in migration
checks. If a static positive floor is also present, both the pinned
Prebid.js-to-PBS serializer and PBS core floor processing can retain it when a
dynamic rule returns zero. Resolve that configuration conflict before asserting
equivalence across routes.

# Configuration Example

```javascript
var adUnits = [{
    code: 'banner-ad',
    mediaTypes: {
        banner: {
            sizes: [[300, 250], [728, 90]]
        }
    },
    bids: [{
        bidder: 'panxo',
        params: {
            propertyKey: 'your-property-key-here'
        }
    }]
}];
```

# Full Page Example

```html
<!DOCTYPE html>
<html>
<head>
    <!-- Includes panxoBidAdapter, rtdModule and panxoRtdProvider -->
    <script defer src="prebid.js"></script>
    
    <script>
        var pbjs = pbjs || {};
        pbjs.que = pbjs.que || [];
        
        pbjs.que.push(function() {
            pbjs.setConfig({
                realTimeData: {
                    auctionDelay: 300,
                    dataProviders: [{
                        name: 'panxo',
                        waitForIt: true,
                        params: { siteId: 'your-site-id' }
                    }]
                }
            });
            pbjs.addAdUnits([{
                code: 'div-ad-1',
                mediaTypes: {
                    banner: { sizes: [[300, 250]] }
                },
                bids: [{
                    bidder: 'panxo',
                    params: {
                        propertyKey: 'your-property-key'
                    }
                }]
            }]);
            
            pbjs.requestBids({
                bidsBackHandler: function() {
                    // Handle bids
                }
            });
        });
    </script>
</head>
<body>
    <div id="div-ad-1"></div>
</body>
</html>
```

# Media and Inventory Compatibility

The adapter handles banner, video and native impressions using OpenRTB 2.6.
Web inventory uses `site`; in-app inventory uses `app`. CTV uses `app`, video
and the connected-TV `device.devicetype`. A request with a non-empty
`ortb2.dooh` carries `dooh` and no `site`, as Prebid core keeps only one of
`dooh`, `app` and `site`. CTV and in-app are inventory contexts, not additional
media types. Unsupported audio receives no bid.

Video serving requires the publisher's Prebid renderer/cache configuration.
The synthetic fixtures exercise these request shapes; they do not certify
physical mobile/CTV devices or commercial integrations.

# Privacy & Consent

**IAB TCF Global Vendor List ID: 1527**

This adapter is registered with the IAB Europe Transparency and Consent Framework. Publishers using a CMP (Consent Management Platform) should ensure Panxo (Vendor ID 1527) is included in their vendor list.

This adapter supports:

- **GDPR/TCF 2.0**: Consent string is passed in bid requests. GVL ID: 1527
- **CCPA/US Privacy**: USP string is passed in bid requests  
- **GPP**: Global Privacy Platform strings are supported
- **COPPA**: `regs.coppa` is passed in bid requests. With `coppa: true` in the
  Prebid config, the adapter sends no stored Panxo ID and returns no user
  sync; a `regs.coppa` set only in `ortb2` also stops the stored ID

The adapter transports well-formed GDPR, USP and GPP signals without inventing
missing consent. Malformed optional fragments are omitted while other valid
auction context remains available; Prebid's valid `gpp_sid = -1` sentinel is
preserved when no section applies, while a mixed sentinel/section value is
omitted. The Panxo Worker remains the final privacy enforcement point.

## CMP Configuration

If you use a Consent Management Platform (Cookiebot, OneTrust, Quantcast Choice, etc.), ensure that:

1. Panxo (Vendor ID: 1527) is included in your vendor list
2. Users can grant/deny consent specifically for Panxo
3. The CMP loads before Prebid.js to ensure consent is available

Example TCF configuration with Prebid:

```javascript
pbjs.setConfig({
    consentManagement: {
        gdpr: {
            cmpApi: 'iab',
            timeout: 8000,
            defaultGdprScope: true
        },
        usp: {
            cmpApi: 'iab',
            timeout: 1000
        }
    }
});
```

# User ID

The Panxo runtime that `panxoRtdProvider` loads writes a first-party Panxo ID
to local storage under `panxo_uid`. The runtime writes the key itself, outside
Prebid's storage manager, so `storageAllowed`, the `accessDevice` activity and
`storageControl` govern only the adapter's read of the key, not that write. The
key is declared in Panxo's TCF device storage disclosure (vendor 1527). The
Panxo bidder looks up what it recorded for that ID: the visit's AI-referral
classification, audience memberships and per-campaign frequency caps. The
shared ID cannot replace it, because those records are keyed by the Panxo ID.
The adapter never writes the key.

The adapter reads `panxo_uid` and sends it as `user.buyeruid` only when all of
the following hold. The adapter checks these itself, whatever modules the
publisher's build includes:

- `ortb2.user.buyeruid` is not set, globally or for the bidder; a publisher
  value is forwarded instead;
- the `transmitUfpd` and `transmitEids` activities are allowed for the bidder
  code, the activities core applies to `user.buyeruid` and to EIDs;
- `regs.coppa` is not set;
- the US Privacy string, if any, does not signal an opt-out of sale (third
  character `Y`);
- GDPR does not apply, or the TCF consent grants Purpose 1. This check does
  not need `tcfControl` and is not relaxed by its exceptions, such as
  `vendorExceptions` or `enforcePurpose: false`.

Prebid's storage manager then reads the key only when the publisher allows
local storage for the bidder (step 4 of Prerequisites) and the `accessDevice`
activity is allowed. Prebid logs a denied read only in debug mode.

What the activities allow depends on the publisher's build:

- With `tcfControl`, where GDPR applies, reading the key (`accessDevice`)
  needs Purpose 1 consent and vendor consent for Panxo (1527); sending it
  (`transmitUfpd`) needs Purpose 4 consent and vendor consent; and
  `transmitEids` needs a purpose and vendor legal basis for one of Purposes 2
  to 10. An alias
  created without `useBaseGvlid: true` has no GVL ID, so `tcfControl` denies
  these activities for it; the alias also gets no request credentials (see
  User Sync).
- With `gppControl_usnat` or `gppControl_usstates`, the GPP rules for the
  applicable US sections can deny `transmitUfpd` and `transmitEids`, for
  example after an opt-out of sale or of targeted advertising; the ID is then
  not sent. The adapter has no GPP check of its own and relies on these core
  activity controls.

Otherwise the request carries no user ID and Panxo still bids.

# User Sync

`getUserSyncs` returns one image sync to
`https://panxo-sys.com/usersync?source=prebid` when image syncs are enabled for
the bidder, COPPA does not apply and, where GDPR applies, the TCF consent
grants Purpose 1. It adds `gdpr`, `gdpr_consent`, `us_privacy`, `gpp` and
`gpp_sid` when Prebid supplies them. No iframe sync is returned. The Server
registration omits user-sync configuration.

Prebid core decides whether that sync fires:

- image syncs are enabled for every bidder by default, but a publisher
  `userSync.filterSettings` list can leave Panxo out;
- an alias gets no sync unless `userSync.aliasSyncEnabled` is set;
- Prebid fires no user syncs on Safari, Firefox or Chrome on iOS, or when
  cookies are disabled;
- the `syncUser` activity applies: with `tcfControl` it needs Purpose 1
  consent and vendor consent where GDPR applies, and the GPP control modules
  can deny it for a US opt-out.

The endpoint sets `_psid`, Panxo's own ID cookie on `panxo-sys.com`
(`SameSite=None; Secure`), declared in Panxo's device storage disclosure. It
does not set or keep the cookie without valid consent; with a US opt-out
signal, from a US Privacy string or from GPP with applicable US sections, it
expires that cookie instead.

`_psid` identifies the browser to Panxo for frequency capping, audiences and
matching with the user IDs of Panxo's demand partners established by the user
sync. Bid requests carry it only when Prebid allows request credentials: the
adapter leaves `withCredentials` to Prebid's `accessRequestCredentials`
activity, which is denied when `deviceAccess` is `false` and, with
`tcfControl` where GDPR applies, without Purpose 1 consent and vendor consent
for Panxo. Without `tcfControl`, only `deviceAccess` and the endpoint's
consent rule above limit the cookie. The bid endpoint answers with the page's
origin and `Access-Control-Allow-Credentials: true`, so Prebid can read the
response to a credentialed request, which stays a simple `text/plain` POST
with no preflight.

# First Party Data

The adapter preserves normalized site/app context, including the full
`site.page` and `site.ref` URLs, which Prebid's first-party-data enrichment
fills from the page for web inventory, `site.content`, categories, keywords
and `site.ext.data`. An empty or `null` `site.page` or `site.ref` set by the
publisher suppresses that field; the adapter does not restore it from
`refererInfo`. It also preserves remaining root
device fields, regulation and supply-chain data, and per-bid media, placement,
PMP and floor fields. `ortb2Imp.ext` is forwarded as `imp.ext`, so the GPID
(`imp.ext.gpid`), `imp.ext.data` (including `pbadslot` and ad-server data) and
the impression transaction ID reach the bidder. Transaction IDs are forwarded
only as left by Prebid core after the `transmitTid` activity check (see
`enableTIDs`); the adapter never substitutes `auctionId` or `transactionId`.
`mediaTypes.banner.pos` populates `imp.banner.pos` unless
`ortb2Imp.banner.pos` is set. `device.ext` (e.g. viewport hints) is forwarded
without `device.ext.panxo`, which the adapter always drops: no activity
control covers `device.ext`, and the Panxo RTD provider does not write it. The
adapter omits top-level request `ext`. Currency controls are consumed locally
before request extensions are omitted.

Media objects, consent, billing and computed floors/currencies retain their
existing behavior. Publisher inputs and other bidders are not rewritten.
The JS and Server adapters independently retain only a strict boolean `ai`
inside `site.ext.data.panxo` or `app.ext.data.panxo`. They omit legacy IDs,
history, memberships, links and richer data in that namespace, including
RTD context transferred to an app request.
From `ortb2.user` the adapter forwards consent, `buyeruid`, `eids`,
`ext.eids` and `data` as Prebid core leaves them, trimming `buyeruid` and
omitting empty arrays: core removes EIDs when `transmitEids` is denied and
`buyeruid`/`data` when `transmitUfpd` is denied, and the adapter never reads
User ID module values from the bid.
When `ortb2.user` has no `buyeruid`, the stored Panxo ID may fill it (see User
ID).
Other user fields (`id`, `yob`, `gender`, `keywords`, other extensions) are not
forwarded. Device IFA, hashed device identifiers and IP addresses are omitted.
The RTD provider keeps only an own boolean
`ai: true` as `{ai: true}`, omitting `src`, `conf`, `seg`, `co`, `topics` and
arbitrary `context`. This classifies the visit, not whether a page is public
or about AI. Descriptor checks avoid executing getters without authenticating
provenance. Other contextual fields and the separately loaded runtime may
still carry identifiers; this filtering does not make the integration anonymous.

For example:

```javascript
pbjs.setConfig({
    ortb2: {
        site: {
            name: 'Example Site',
            cat: ['IAB1'],
            content: {
                keywords: 'technology, ai'
            }
        }
    }
});
```

# Supply Chain (schain)

Supply chain information is automatically passed when configured:

```javascript
pbjs.setConfig({
    schain: {
        validation: 'relaxed',
        config: {
            ver: '1.0',
            complete: 1,
            nodes: [{
                asi: 'publisher-domain.com',
                sid: '12345',
                hp: 1
            }]
        }
    }
});
```

# Floor Prices

This adapter supports the Prebid Price Floors Module. The following synthetic
example illustrates publisher-selected rules; it does not prescribe a price:

```javascript
pbjs.setConfig({
    floors: {
        enforcement: { floorDeals: true },
        data: {
            currency: 'USD',
            default: 0.50,
            schema: { fields: ['mediaType'] },
            values: { 'banner': 0.50 }
        }
    }
});
```

# Win and Billing Notifications

In Prebid.js, a non-empty OpenRTB `nurl` is sent from `onBidWon`, and a
non-empty `burl` is sent from `onBidBillable`. Both use Prebid's pixel helper
and require a finite price. The `${AUCTION_PRICE}` macro uses `originalCpm`
when finite, otherwise `cpm`.

By default a winning bid is also billable. If the publisher sets
`adUnit.deferBilling: true`, the win callback still runs, but billing waits for
the publisher's `pbjs.triggerBilling(winningBid)` call when appropriate.
Prebid core processes impression image trackers (`event: 1`, `method: 1`)
before calling `onBidBillable`. If the expanded `burl` exactly matches one of
those tracker URLs, the adapter leaves that notification to core rather than
sending a second pixel. This does not assert general deduplication of all
notification types or backend charging behavior.

These callbacks describe the client adapter. Prebid Server uses its own core
and integration tracking path; it does not execute the JavaScript hooks.

# Response Validation

Responses must contain a bid ID and match the grouped OpenRTB request ID,
impression ID, requested currency and one of the media types offered by that
impression. Banner dimensions must match a requested size; Video responses must
contain valid VAST markup and Native responses must contain a valid OpenRTB
Native response. When `mtype` is omitted it is inferred only for a single-format
impression, never for an ambiguous multi-format impression. Invalid prices,
empty creative markup and cross-property impression IDs are rejected; malformed
optional notification/deal fields are omitted. For Prebid.js TTL, a finite
`bid.exp` of at least one second is rounded down and capped at 300 seconds;
absent, non-finite or smaller values use the 300-second fallback.
An omitted OpenRTB response currency is USD by specification. JS validates the
response against the USD transport request before the Currency module converts
the bid to the publisher's currency. An explicitly malformed ad-server currency
fails closed. Notice macros retain the original USD bid price.

The adapter also maps OpenRTB response transparency fields (`adomain`, `cat`,
`cattax`, `attr`, `ext.dsa`, `ext.dchain` and `ext.eventtrackers`) to Prebid's
canonical bid response. Additional safe reporting fields may be returned under
`bid.ext.prebid.meta`; standard OpenRTB fields remain authoritative when both
locations contain the same information.

# Contact

For support or questions:

- Email: <tech@panxo.ai>
- Documentation: <https://docs.panxo.ai>
