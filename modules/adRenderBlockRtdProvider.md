## Overview

Module Name: Ad Render Block Realtime Data Module
Module Type: Rtd Provider
Maintainer: prebid@prebid.org

## Description

**Status: RFC / experimental.** Opt-in module for [issue #10126](https://github.com/prebid/Prebid.js/issues/10126).

This module detects when Prebid's creative render is likely to be blocked in the current environment
(ad blocker cosmetic filters, browser tracking protection / strict modes) and either:

- **flags** it on the outgoing bid request so bidders can react, or
- **cancels** the auction so no SSP is asked to pay for an impression that cannot render.

It targets the "half-blocked" case: Prebid loads, bidder requests and win/nurl fire, but the render
iframe is blocked so the creative never paints. Buyers then count a win the publisher's ad server
never records, producing a discrepancy.

This is a publisher-opt-in measurement / addressability signal, not evasion. It is off by default,
makes **no new third-party network calls** (all probes are local), and does **not** read, weaken, or
override GPC / TCF / USP / GPP, which remain the authoritative privacy signals.

### Detection

Two client-side probes, both best-effort and non-intrusive (1px, offscreen, removed immediately):

- `dom`: an element carrying EasyList-style class names; a cosmetic filter that hides it is likely to
  hide Prebid's creative container too.
- `iframe`: a hidden iframe shaped like a creative container (ad-pattern name/id), to mirror the
  thing that actually breaks - Prebid's cross-domain render iframe.

Detection is probabilistic. The emitted signal reports **which** probes tripped so downstream can set
its own tolerance.

### Signal

When a block is detected (or registered via the API below), with `action: 'flag'`:

```
ortb2.device.ext.adblocked = 1
ortb2.device.ext.adrender  = { blocked: true, scope: "full", signals: ["dom","iframe"] }
```

### Self-notify API (issue #10126 item 3)

```javascript
pbjs.que.push(() => {
  pbjs.registerAdRestrictions({ type: 'extension', scope: 'full' });
  // or, when only some ads are restricted:
  pbjs.registerAdRestrictions({ type: 'browser', scope: 'partial', blocked: ['example.com'] });
});

pbjs.getAdRestrictions(); // copy of everything registered so far
```

A cooperating browser / extension / third party can declare restrictions directly; the module's own
detection funnels through the same registry so every source produces the same shape. The emitted
`adrender.scope` is `"full"` if any registered or detected restriction is full, otherwise `"partial"`.

Restrictions can be registered through `pbjs.registerAdRestrictions` at any time, including before
`setConfig` (for example from an extension content script at `document_start`); the module's
`init` keeps them and only resets its own detection state. Detection itself runs once per page, on
the first auction after `<body>` exists, and its result is cached for the rest of the page.

## Integration

```
gulp build --modules=rtdModule,adRenderBlockRtdProvider
```

## Configuration

This module is configured as part of the `realTimeData.dataProviders` object.

| Name | Scope | Description | Example | Type |
|---|---|---|---|---|
| `name` | required | Real time data module name | `'adRenderBlock'` | `string` |
| `waitForIt` | optional | Delay the auction (up to `auctionDelay`) until detection resolves | `true` | `boolean` |
| `params.action` | optional | `'flag'` (default) appends the ORTB signal; `'cancel'` also empties the auction's ad units when a full restriction applies (a partial one is only flagged) | `'flag'` | `string` |
| `params.methods` | optional | Which probes to run. Defaults to `['dom','iframe']` | `['dom','iframe']` | `string[]` |

### Example

```javascript
pbjs.setConfig({
  realTimeData: {
    auctionDelay: 100,
    dataProviders: [{
      name: 'adRenderBlock',
      waitForIt: true,
      params: {
        action: 'flag',
        methods: ['dom', 'iframe']
      }
    }]
  }
});
```
