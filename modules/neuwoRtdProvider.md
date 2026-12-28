# Overview

    Module Name: Neuwo Rtd Provider
    Module Type: Rtd Provider
    Maintainer: neuwo-helpdesk@neuwo.ai

## Description

The Neuwo RTD provider fetches real-time contextual data from the Neuwo Edge API. The module sends only your API token and the page URL. The Neuwo API applies the settings of the token, which are managed on the Neuwo portal, draws the enrichment group for the request and answers with ready-made OpenRTB 2 data. In the enriched group, the module merges that data into the bid request. This enrichment allows bidders to leverage Neuwo's contextual analysis for more precise targeting and decision-making.

To get started, you can generate your API token at [https://neuwo.ai/generatetoken/](https://neuwo.ai/generatetoken/), send us an email to [neuwo-helpdesk@neuwo.ai](mailto:neuwo-helpdesk@neuwo.ai) or [contact us here](https://neuwo.ai/contact-us/).

## Configuration

> **Important:** You must add the domain (origin) where Prebid.js is running to the list of allowed origins in Neuwo Edge API configuration. If you have problems, send us an email to [neuwo-helpdesk@neuwo.ai](mailto:neuwo-helpdesk@neuwo.ai) or [contact us here](https://neuwo.ai/contact-us/).

This module is configured as part of the `realTimeData.dataProviders` object.

```javascript
pbjs.setConfig({
  realTimeData: {
    auctionDelay: 500, // Value can be adjusted based on the needs. Recommended to start with value `500`
    dataProviders: [
      {
        name: "NeuwoRTDModule",
        waitForIt: true, // Recommended to be set to `true`
        params: {
          neuwoApiUrl: "<Your Neuwo Edge API Endpoint URL>",
          neuwoApiToken: "<Your Neuwo API Token>",
        },
      },
    ],
  },
});
```

**Parameters**

| Name                         | Type    | Required | Default              | Description                                                                                                                                                                                                                                                                                                           |
| :--------------------------- | :------ | :------- | :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                       | String  | Yes      |                      | The name of the module, which is `NeuwoRTDModule`.                                                                                                                                                                                                                                                                    |
| `params`                     | Object  | Yes      |                      | Container for module-specific parameters.                                                                                                                                                                                                                                                                             |
| `params.neuwoApiUrl`         | String  | Yes      |                      | The Neuwo Edge API endpoint URL: an absolute URL whose path ends in `/edge/v2/iab`. Any other URL logs a warning.                                                                                                                                                                                                     |
| `params.neuwoApiToken`       | String  | Yes      |                      | Your unique API token provided by Neuwo.                                                                                                                                                                                                                                                                              |
| `params.websiteToAnalyseUrl` | String  | No       | The current page URL | The URL to analyse instead of the current page.                                                                                                                                                                                                                                                                       |
| `params.enableCache`         | Boolean | No       | `true`               | If `true`, keeps the answer for a page URL once the API has given a final one. With `false`, only the request started at `setConfig` (the module's own or the page snippet's) is shared, and only with the first auction; every other auction makes its own request. See [Answers and Retries](#answers-and-retries). |

An example page is served at [http://localhost:9999/integrationExamples/gpt/neuwoRtdProvider_example.html](http://localhost:9999/integrationExamples/gpt/neuwoRtdProvider_example.html).

### Settings on the Neuwo Portal

Everything else is managed per token on the Neuwo portal's Bid Enrichment page, so a change needs no change on the page. A new token starts with the defaults below:

| Setting                                                                                         | Default     |
| :---------------------------------------------------------------------------------------------- | :---------- |
| IAB Content Taxonomy version                                                                    | 2.2         |
| OpenRTB 2.5 category fields (`site.cat`, `site.sectioncat`, `site.pagecat`, `site.content.cat`) | On          |
| Taxonomy filters (relevance threshold and count per tier)                                       | No filters  |
| URL cleaning (query parameters)                                                                 | No cleaning |
| Enrichment share                                                                                | Off         |

The enrichment share is the share of requests that the server puts in the enriched group, the rest being the baseline group. While it is off, every request is in the enriched group. The server draws on every request, so one page load can get several draws, for example after a 404, with the cache off or after a single-page app changes the URL.

The module sends the page URL without its fragment, and the Neuwo server applies the portal's URL cleaning after receiving it. Publishers who need query strings to stay in the browser can set `websiteToAnalyseUrl` (for example the origin plus the path) and leave out the page snippet, which sends the page URL with its query string.

**When the module calls the Neuwo API**

The module starts the Neuwo API call as soon as Prebid.js processes `setConfig({ realTimeData })`, so the answer is usually ready when the first auction starts. The call therefore leaves the browser before the consent management platform answers. It carries only the page URL and your token. To keep the call until after consent, call `setConfig({ realTimeData })` after consent is resolved.

If you set `pageUrl`, set it before `realTimeData` or in the same `setConfig` call. A `pageUrl` set later changes the analysed URL after the call has started, so the early response goes unused and the first auction makes a second call.

When the `transmitPageDetail` activity is denied to the module and `websiteToAnalyseUrl` is not set, the module sends the site's home page instead of the page URL.

### What the Module Writes

In the enriched group, the module merges the `ortb2` of the answer into the global ORTB2 fragments, only under these six paths. Anything else in the answer is ignored with a warning, as is a path that does not hold an array of strings (`cat` paths) or of objects (`data` paths). Values already present are kept.

| Path                   | Content                                                      |
| :--------------------- | :----------------------------------------------------------- |
| `site.cat`             | IAB Content Taxonomy 1.0 category IDs (OpenRTB 2.5)          |
| `site.sectioncat`      | IAB Content Taxonomy 1.0 category IDs (OpenRTB 2.5)          |
| `site.pagecat`         | IAB Content Taxonomy 1.0 category IDs (OpenRTB 2.5)          |
| `site.content.cat`     | IAB Content Taxonomy 1.0 category IDs (OpenRTB 2.5)          |
| `site.content.data`    | IAB Content Taxonomy data                                    |
| `user.data`            | IAB Audience Taxonomy data                                   |

Which of them the answer holds depends on the token's settings. Prebid.js drops the `user.data` part when the `enrichUfpd` activity is denied to the module. An example of the merged data:

```javascript
ortb2: {
  site: {
    cat: ["IAB12", "IAB12-3", "IAB12-5"],
    sectioncat: ["IAB12", "IAB12-3", "IAB12-5"],
    pagecat: ["IAB12", "IAB12-3", "IAB12-5"],
    content: {
      cat: ["IAB12", "IAB12-3", "IAB12-5"],
      data: [{
        name: "www.neuwo.ai",
        segment: [{ id: "274" }, { id: "42" }, { id: "210" }],
        ext: { segtax: 6 },
      }],
    },
  },
  user: {
    data: [{
      name: "www.neuwo.ai",
      segment: [{ id: "49" }, { id: "161" }, { id: "6" }],
      ext: { segtax: 4 },
    }],
  },
}
```

In the baseline group, the module adds no Neuwo data to the bid request.

### Answers and Retries

The API answers with a `group` (`enriched` or `baseline`) and, when the page is ready, an `ortb2` object. A page the API has not analysed yet gets a 404 with the group only.

- A 200 answer in either group is final for that page URL while `enableCache` is `true`. The module does not ask again for it, so the group stays the same for the page URL.
- Only a success (2xx) answer can be final. A 404 or another error status gives only the group it carries; it is not kept, and neither is a failed call or a timeout. The next auction on that page asks again, and the server draws the group again.
- With `enableCache: false`, only the request started at `setConfig` (the module's own or the page snippet's) is shared, and only with the first auction. Every other auction makes its own request, even when auctions overlap, which can help with dynamic content. If you pass your own `auctionId` to `requestBids`, give overlapping auctions different ids: the module keeps one group per auction id, so overlapping auctions that share one can get another auction's group or `none`.
- With `enableCache: true`, overlapping auctions that start while a call is running share it.

### The `neuwo_rtd_group` Key

The module sets the ad server targeting key `neuwo_rtd_group` on every ad unit of an auction, with the group of the answer that served that auction: `enriched` or `baseline`. A 404 that served the auction sets the group it carried. An auction whose call failed, or whose answer arrived after Prebid.js stopped waiting for it (for example because `auctionDelay` ran out), gets `none`, so its ad units do not keep the group of an earlier auction and it counts in neither group. Keep `waitForIt: true` and an `auctionDelay` that leaves time for the answer. While comparing the groups, keep `useBidCache` off (its default): with it on, a cached bid from an earlier auction can win a later auction that has another group. The key is set as ad server targeting, so `pbjs.setTargetingForGPTAsync()` applies it; wrappers that set GPT targeting themselves can read it with `pbjs.getAdserverTargetingForAdUnitCode()`. The group goes to the ad server only. It is not added to bid requests, so bidders cannot treat the two groups differently.

**GAM setup, before relying on it:**

1. Create the key `neuwo_rtd_group` with the predefined values `enriched`, `baseline` and `none`.
2. In the key's settings, choose "Include values in the Key-values dimension & add key as custom dimension".
3. GAM reports a key only for ad requests made after it was set up; it does not fill in earlier traffic.

Revenue per group then comes from a GAM report split by the `neuwo_rtd_group` custom dimension, comparing `enriched` with `baseline`.

> **Important:** if Neuwo data is copied elsewhere on the page, for example into GAM Publisher Provided Signals or a `window` variable, make sure it is never reused on baseline page loads. Otherwise the baseline group receives Neuwo data and the measured difference shrinks.

### Page Snippet (Faster Start)

The module starts the Neuwo API call when Prebid.js processes `setConfig`. To start it even earlier, while the page is still loading and before Prebid.js has downloaded, add the Neuwo page snippet. The snippet is optional: without it, the module works exactly as described above.

Paste the snippet inline in the page `<head>`, before the Prebid.js script tag, and replace `<TOKEN>` with your API token:

```html
<script>
(function (u, t) {
  var w = window, h = w.history;
  if (w.neuwoRtd) return;
  function ask() {
    var p = w.location.href;
    try { p = w.top.location.href; } catch (e) {}
    p = p.split("#")[0];
    if (w.neuwoRtd && w.neuwoRtd.url === p) return;
    var o = { url: p, version: "4.0.2", endpoint: u, token: t, data: null };
    try {
      var s = w.AbortSignal && AbortSignal.timeout ? { signal: AbortSignal.timeout(3000) } : {};
      var q = u + (u.indexOf("?") < 0 ? "?" : "&") + "token=" + encodeURIComponent(t) + "&url=" + encodeURIComponent(p);
      o.data = fetch(q, s)
        .then(function (r) {
          return r.json().then(function (b) { return !r.ok && b ? { group: b.group } : b; });
        })
        .catch(function () { return null; });
    } catch (e) {}
    w.neuwoRtd = o;
  }
  ask();
  ["pushState", "replaceState"].forEach(function (m) {
    var f = h && h[m];
    if (typeof f === "function") h[m] = function () {
      var r = f.apply(this, arguments);
      try { ask(); } catch (e) {}
      return r;
    };
  });
  if (w.addEventListener) w.addEventListener("popstate", ask);
})("https://ctx.neuwo.ai/api/aitopics/edge/v2/iab", "<TOKEN>");
</script>
```

The snippet does nothing when `window.neuwoRtd` already exists. Otherwise it sets `window.neuwoRtd` for the page, and sets it again for the new address whenever the page changes its address without loading, through `history.pushState`, `history.replaceState` or the back and forward buttons. A change in the fragment alone does not count. The module reads `window.neuwoRtd` and never writes it:

| Field      | Type                                   | Meaning                                                                                                                     |
| :--------- | :------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- |
| `url`      | String                                 | The page the snippet analysed, without its fragment: the top page when readable, otherwise the frame                        |
| `version`  | String                                 | The snippet version, `"4.0.2"`                                                                                              |
| `endpoint` | String                                 | The Neuwo Edge API endpoint the snippet called                                                                              |
| `token`    | String                                 | The API token the snippet sent                                                                                              |
| `data`     | A promise of the API answer, or `null` | The parsed answer body (for an error status, only its group), or `null` when the call failed, timed out or was not possible |

**How the module uses it:**

- The module looks for `window.neuwoRtd` when it initialises and at every auction that has no kept answer for the page: first in its own frame, then in the top page when the module runs in a frame and the browser lets it read the top page (same origin).
- It adopts one only when it is an object with a `data` property, a `version` that starts with `"4."`, the same `endpoint` and `token` as the module's `neuwoApiUrl` and `neuwoApiToken`, and a `url` with the same host, path and query as the page the module analyses. Then it makes no call of its own and waits for the snippet's answer, up to 3 seconds from adopting it; an auction still waits no longer than `auctionDelay`.
- It checks each `window.neuwoRtd` object once. A page that changes its address gets a new object from the snippet, which the next auction adopts.
- Any other object with `data`, such as one another script wrote without a `version`, is not adopted. The module logs one warning about an unsupported page snippet version, naming the version it found or saying it has none, and asking for the 4.x snippet, and makes its own call.
- If the snippet has no `endpoint` or `token`, or they differ from the module's params, the module logs one warning, which names both endpoints but not the token, and makes its own call.
- If the snippet analysed another page than the module does (compared by host, path and query), for example because `websiteToAnalyseUrl` names another page, the module logs one warning and makes its own call.
- When there is no `window.neuwoRtd` it can use, the module makes its own call.
- The snippet's answer follows the same rules as the module's own: a success (2xx) answer is final, and a 404, an error, a timeout, `data: null` or no answer within 3 seconds is not kept, so the next auction asks again. The module does not adopt that snippet again and makes its own call.
- The snippet runs outside Prebid.js, before the consent management platform answers, and Prebid.js activity controls such as `transmitPageDetail` do not apply to it.

## Accessing Neuwo Data Outside Prebid.js

The enriched data can be read in application code, for example for analytics or for Google Ad Manager [Publisher Provided Signals (PPS)](https://support.google.com/admanager/answer/15287325), from the `ortb2` of the `bidRequested` event:

```javascript
pbjs.que.push(function () {
  pbjs.onEvent("bidRequested", function (bidRequest) {
    const ortb2 = bidRequest.ortb2;
    const neuwoSiteData = ortb2?.site?.content?.data?.find((d) => d.name === "www.neuwo.ai");
    const neuwoUserData = ortb2?.user?.data?.find((d) => d.name === "www.neuwo.ai");
    console.log("Neuwo data:", { siteContent: neuwoSiteData, user: neuwoUserData });
  });
});
```

> Version **4.0.2**
