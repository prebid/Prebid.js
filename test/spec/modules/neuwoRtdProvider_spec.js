import * as neuwo from "modules/neuwoRtdProvider";
import { ACTIVITY_TRANSMIT_PAGE_DETAIL } from "src/activities/activities.js";
import { registerActivityControl } from "src/activities/rules.js";
import { auctionManager } from "src/auctionManager.js";
import { config as prebidConfig } from "src/config.js";
import * as refererDetection from "src/refererDetection.js";
import { targeting } from "src/targeting.js";
import * as utils from "src/utils.js";
import { server } from "test/mocks/xhr.js";

const NEUWO_API_URL = "https://ctx.neuwo.ai/api/aitopics/edge/v2/iab";
const NEUWO_API_TOKEN = "token-a";
const PAGE_URL = "https://www.example.com/article";

const ANSWER_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
};

const NEUWO_PAGE_SNIPPET = `(function (u, t) {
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
})("https://ctx.neuwo.ai/api/aitopics/edge/v2/iab", "<TOKEN>");`;

const NEXT_URL = "https://www.example.com/next-article";

const OTHER_API_URL = "https://api.example.com/api/aitopics/edge/v2/iab";

const UNPARSEABLE_API_URL = "https://[";

function config(extraParams = {}) {
  return {
    params: {
      neuwoApiUrl: NEUWO_API_URL,
      neuwoApiToken: NEUWO_API_TOKEN,
      ...extraParams,
    },
  };
}

function pageConfig(path, extraParams = {}) {
  return config({ websiteToAnalyseUrl: "https://www.example.com/" + path, ...extraParams });
}

function apiUrlFor(page) {
  return NEUWO_API_URL + "?token=" + NEUWO_API_TOKEN + "&url=" + encodeURIComponent(page);
}

function enrichedOrtb2() {
  return {
    site: {
      cat: ["IAB12"],
      sectioncat: ["IAB12"],
      pagecat: ["IAB12"],
      content: {
        cat: ["IAB12"],
        data: [{ name: "www.neuwo.ai", segment: [{ id: "52" }], ext: { segtax: 6 } }],
      },
    },
    user: {
      data: [{ name: "www.neuwo.ai", segment: [{ id: "49" }], ext: { segtax: 4 } }],
    },
  };
}

function okBody(group = "enriched", ortb2 = group === "enriched" ? enrichedOrtb2() : {}) {
  return {
    group,
    ortb2,
    debug: {
      url: PAGE_URL,
      settings_version: 3,
      settings: {
        content_taxonomy: "2.2",
        ortb25_fields: true,
        enrichment_share: { enabled: true, ratio: 0.9 },
      },
    },
  };
}

function notReadyBody(group = "enriched") {
  return { detail: "No data yet available", group };
}

function respond(request, status, body) {
  request.respond(status, ANSWER_HEADERS, typeof body === "string" ? body : JSON.stringify(body));
}

function respondOk(request, body = okBody()) {
  respond(request, 200, body);
}

function respondNotReady(request, group) {
  respond(request, 404, notReadyBody(group));
}

function bidsConfiglike() {
  return { ortb2Fragments: { global: {} } };
}

function auction(conf, bidsConfig = bidsConfiglike()) {
  const callback = sinon.spy();
  let active = true;
  neuwo.getBidRequestData(bidsConfig, callback, conf, "consent data", 500, () => active);
  return {
    bidsConfig,
    callback,
    release: () => {
      active = false;
    },
  };
}

function denyPageDetailToNeuwo() {
  return registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, "test", (params) =>
    params.component === "rtd.NeuwoRTDModule" ? { allow: false } : undefined
  );
}

function homePageOf(url) {
  return new URL(url).origin + "/";
}

function groupOf(bidsConfig) {
  return neuwo.getTargetingData(["div-1"], {}, {}, { auctionId: bidsConfig.auctionId })["div-1"]?.neuwo_rtd_group;
}

function apiCallCount(logInfoStub) {
  return logInfoStub.getCalls().filter((call) => call.args[2] === "Calling Neuwo API Endpoint:").length;
}

function snippetResponse(status, body) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: ANSWER_HEADERS });
}

function snippetWindow(href, extra = {}) {
  const stub = {
    location: { href },
    fetch: sinon.stub().resolves(snippetResponse(200, okBody())),
    AbortSignal: { timeout: sinon.stub().returns(new AbortController().signal) },
  };
  stub.top = stub;
  return Object.assign(stub, extra);
}

function historyWindow(href, extra = {}) {
  const listeners = [];
  const win = snippetWindow(href, {
    addEventListener: sinon.spy((type, listener) => listeners.push({ type, listener })),
    ...extra,
  });
  const location = win.location;
  const navigate = (state, title, url) => {
    location.href = url;
    return "original result";
  };
  win.history = { pushState: sinon.spy(navigate), replaceState: sinon.spy(navigate) };
  win.goBack = (url) => {
    location.href = url;
    listeners.filter(({ type }) => type === "popstate").forEach(({ listener }) => listener({}));
  };
  return win;
}

function runPageSnippet(win, endpoint = NEUWO_API_URL, token = NEUWO_API_TOKEN) {
  const snippet = NEUWO_PAGE_SNIPPET.replace("<TOKEN>", token).replace(`"${NEUWO_API_URL}"`, JSON.stringify(endpoint));
  // eslint-disable-next-line no-new-func
  new Function("window", "fetch", "AbortSignal", snippet)(win, win.fetch, win.AbortSignal);
}

function snippetFields(url = PAGE_URL) {
  return { url, version: "4.0.2", endpoint: NEUWO_API_URL, token: NEUWO_API_TOKEN };
}

function pageSnippet(href, response) {
  const win = snippetWindow(href, { fetch: sinon.stub().resolves(response) });
  runPageSnippet(win);
  return win.neuwoRtd;
}

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

async function snippetAnswered() {
  await Promise.resolve(window.neuwoRtd.data).catch(() => null);
  await flushPromises();
}

async function unhandledRejectionsDuring(run) {
  const listener = sinon.spy();
  window.addEventListener("unhandledrejection", listener);
  try {
    await run();
    await flushPromises();
  } finally {
    window.removeEventListener("unhandledrejection", listener);
  }
  return listener.getCalls().map((call) => call.args[0].reason);
}

describe("neuwoRtdModule", function () {
  beforeEach(function () {
    neuwo.clearCache();
  });

  describe("submodule", function () {
    it("should expose the real-time data hooks under its name", function () {
      expect(neuwo.neuwoRtdModule.name).to.equal("NeuwoRTDModule");
      expect(neuwo.neuwoRtdModule.init).to.be.a("function");
      expect(neuwo.neuwoRtdModule.getBidRequestData).to.equal(neuwo.getBidRequestData);
      expect(neuwo.neuwoRtdModule.getTargetingData).to.equal(neuwo.getTargetingData);
    });
  });

  describe("init", function () {
    it("should return true when all required parameters are provided", function () {
      expect(neuwo.neuwoRtdModule.init(config())).to.be.true;
    });

    it("should return false when no configuration is provided", function () {
      expect(neuwo.neuwoRtdModule.init()).to.be.false;
    });

    it("should return false when the neuwoApiUrl parameter is missing", function () {
      expect(neuwo.neuwoRtdModule.init({ params: { neuwoApiToken: NEUWO_API_TOKEN } })).to.be.false;
      expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
    });

    it("should return false when the neuwoApiToken parameter is missing", function () {
      expect(neuwo.neuwoRtdModule.init({ params: { neuwoApiUrl: NEUWO_API_URL } })).to.be.false;
      expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
    });

    describe("configuration warnings", function () {
      let logWarnStub;

      beforeEach(function () {
        logWarnStub = sinon.stub(utils, "logWarn");
      });

      afterEach(function () {
        logWarnStub.restore();
      });

      function initWithUrl(neuwoApiUrl) {
        return neuwo.neuwoRtdModule.init(config({ neuwoApiUrl, websiteToAnalyseUrl: PAGE_URL }));
      }

      function expectEndpointWarning() {
        expect(logWarnStub.calledOnce, "should warn once").to.be.true;
        expect(logWarnStub.firstCall.args[0]).to.equal("NeuwoRTDModule");
        expect(logWarnStub.firstCall.args[2]).to.match(/problem with the Neuwo API URL.*\/edge\/v2\/iab/);
      }

      it("should not warn for an /edge/v2/iab URL", function () {
        expect(initWithUrl("https://api.example.com/api/aitopics/edge/v2/iab")).to.be.true;
        expect(logWarnStub.called, "should not warn").to.be.false;
      });

      it("should not warn for an /edge/v2/iab URL with a trailing slash", function () {
        expect(initWithUrl("https://api.example.com/api/aitopics/edge/v2/iab/")).to.be.true;
        expect(logWarnStub.called, "should not warn").to.be.false;
      });

      it("should not warn for an /edge/v2/iab URL with query parameters", function () {
        expect(initWithUrl("https://api.example.com/api/aitopics/edge/v2/iab?environment=production")).to.be.true;
        expect(logWarnStub.called, "should not warn").to.be.false;
      });

      it("should warn but still initialise when the URL has another path", function () {
        expect(initWithUrl("https://proxy.example.com/neuwo")).to.be.true;
        expectEndpointWarning();
      });

      it("should warn when /edge/v2/iab appears only in the query string", function () {
        expect(initWithUrl("https://proxy.example.com/api?redirect=/edge/v2/iab")).to.be.true;
        expectEndpointWarning();
      });

      it("should warn but still initialise when the URL is not absolute", function () {
        expect(initWithUrl("/api/aitopics/edge/v2/iab")).to.be.true;
        expectEndpointWarning();
      });

      it("should not warn about its optional params or about params it does not read", function () {
        const params = { websiteToAnalyseUrl: PAGE_URL, enableCache: false, unknownParam: true };

        expect(neuwo.neuwoRtdModule.init(config(params))).to.be.true;

        expect(logWarnStub.called, "should not warn").to.be.false;
        expect(server.requests[0].url, "unknown params should not reach the request").to.equal(apiUrlFor(PAGE_URL));
      });
    });

    describe("early request", function () {
      it("should start the request for the page in init", function () {
        const conf = pageConfig("early");

        expect(neuwo.neuwoRtdModule.init(conf)).to.be.true;

        expect(server.requests.length, "init should call the Neuwo API").to.equal(1);
        expect(server.requests[0].url).to.equal(neuwo.buildNeuwoApiUrl(conf.params));
      });

      it("should serve the first auction from the request started in init", async function () {
        const conf = pageConfig("early");
        neuwo.neuwoRtdModule.init(conf);

        const { bidsConfig, callback } = auction(conf);
        expect(server.requests.length, "the auction should not call again").to.equal(1);
        respondOk(server.requests[0]);
        await flushPromises();

        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
        expect(callback.calledOnce, "should continue the auction once").to.be.true;
      });

      it("should serve concurrent auctions from the request started in init", async function () {
        const conf = pageConfig("early");
        neuwo.neuwoRtdModule.init(conf);

        const first = auction(conf);
        const second = auction(conf);
        expect(server.requests.length, "both auctions should share the call").to.equal(1);
        respondOk(server.requests[0]);
        await flushPromises();

        expect(first.bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
        expect(second.bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      });

      it("should make no request in init when there is no URL to analyse", function () {
        const detectRefererStub = sinon.stub(refererDetection, "detectReferer").returns(() => ({ page: "" }));

        try {
          expect(neuwo.neuwoRtdModule.init(config())).to.be.true;
          expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
        } finally {
          detectRefererStub.restore();
        }
      });

      it("should leave Prebid's shared referer cache alone in init", function () {
        const getRefererInfoSpy = sinon.spy(refererDetection, "getRefererInfo");

        try {
          neuwo.neuwoRtdModule.init(config());

          expect(server.requests.length, "init should still call the Neuwo API").to.equal(1);
          expect(getRefererInfoSpy.called, "a later pageUrl must still reach the rest of Prebid").to.be.false;
        } finally {
          getRefererInfoSpy.restore();
        }
      });

      it("should send only the site's home page from init when transmitPageDetail is denied to the module", function () {
        const detectRefererStub = sinon
          .stub(refererDetection, "detectReferer")
          .returns(() => ({ page: "https://www.example.com/news/story?id=7" }));
        const allowPageDetail = denyPageDetailToNeuwo();

        try {
          neuwo.neuwoRtdModule.init(config());

          expect(server.requests.length, "init should call the Neuwo API").to.equal(1);
          expect(server.requests[0].url).to.equal(apiUrlFor("https://www.example.com/"));
        } finally {
          allowPageDetail();
          detectRefererStub.restore();
        }
      });

      it("should request again in the auction when the request from init fails", async function () {
        const conf = pageConfig("early");
        neuwo.neuwoRtdModule.init(conf);
        respond(server.requests[0], 500, "error");
        await flushPromises();

        auction(conf);

        expect(server.requests.length, "the auction should request again").to.equal(2);
      });

      it("should request a new URL after init", function () {
        const detectRefererStub = sinon
          .stub(refererDetection, "detectReferer")
          .returns(() => ({ page: "https://www.example.com/a" }));
        const getRefererInfoStub = sinon
          .stub(refererDetection, "getRefererInfo")
          .returns({ page: "https://www.example.com/b" });

        try {
          const conf = config();
          neuwo.neuwoRtdModule.init(conf);
          auction(conf);

          expect(server.requests.length, "the new URL should get its own request").to.equal(2);
          expect(server.requests[0].url).to.equal(apiUrlFor("https://www.example.com/a"));
          expect(server.requests[1].url).to.equal(apiUrlFor("https://www.example.com/b"));
        } finally {
          detectRefererStub.restore();
          getRefererInfoStub.restore();
        }
      });

      it("should share a pending request from init but not keep its answer when enableCache is false", async function () {
        const conf = pageConfig("early", { enableCache: false });
        neuwo.neuwoRtdModule.init(conf);

        const { bidsConfig } = auction(conf);
        expect(server.requests.length, "the first auction should share the pending request").to.equal(1);
        respondOk(server.requests[0]);
        await flushPromises();
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());

        auction(conf);
        expect(server.requests.length, "the next auction should request again").to.equal(2);
      });

      it("should serve only the first auction from init when enableCache is false", async function () {
        const conf = pageConfig("early", { enableCache: false });
        neuwo.neuwoRtdModule.init(conf);
        respondOk(server.requests[0]);
        await flushPromises();

        const { bidsConfig } = auction(conf);
        await flushPromises();
        expect(server.requests.length, "the first auction should use the request from init").to.equal(1);
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());

        auction(conf);
        expect(server.requests.length, "the second auction should request again").to.equal(2);
      });

      it("should not request again when init runs again for the same page", function () {
        const conf = pageConfig("early");

        neuwo.neuwoRtdModule.init(conf);
        neuwo.neuwoRtdModule.init(conf);

        expect(server.requests.length, "the second init should share the request").to.equal(1);
      });

      it("should leave no rejected request behind when the request from init throws", async function () {
        const logWarnStub = sinon.stub(utils, "logWarn");
        const logInfoStub = sinon.stub(utils, "logInfo");

        try {
          const conf = config({ neuwoApiUrl: UNPARSEABLE_API_URL, websiteToAnalyseUrl: PAGE_URL });
          const unhandled = await unhandledRejectionsDuring(() => neuwo.neuwoRtdModule.init(conf));
          expect(unhandled, "should leave no unhandled rejection").to.deep.equal([]);

          const { bidsConfig, callback } = auction(conf);
          await flushPromises();

          expect(apiCallCount(logInfoStub), "the auction should request again").to.equal(2);
          expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
          expect(callback.calledOnce, "should continue the auction once").to.be.true;
        } finally {
          logWarnStub.restore();
          logInfoStub.restore();
        }
      });
    });
  });

  describe("buildNeuwoApiUrl", function () {
    it("should return null when there is no URL to analyse", function () {
      const getRefererInfoStub = sinon.stub(refererDetection, "getRefererInfo").returns({ page: "" });

      try {
        expect(neuwo.buildNeuwoApiUrl(config().params)).to.be.null;
      } finally {
        getRefererInfoStub.restore();
      }
    });

    it("should read the page from Prebid's referer info, as the module may see it, by default", function () {
      const page = refererDetection.getUnredactedRefererInfo().page;
      expect(page, "the test page should have more than its home page").to.not.equal(homePageOf(page));
      const allowPageDetail = denyPageDetailToNeuwo();

      try {
        expect(neuwo.buildNeuwoApiUrl(config().params)).to.equal(apiUrlFor(homePageOf(page)));
      } finally {
        allowPageDetail();
      }
    });

    it("should build the exact URL for a page with a query, without its fragment", function () {
      const page = "https://www.example.com/news/story?id=7&utm_source=x#comments";

      expect(neuwo.buildNeuwoApiUrl(config().params, () => ({ page }))).to.equal(
        NEUWO_API_URL +
          "?token=token-a&url=https%3A%2F%2Fwww.example.com%2Fnews%2Fstory%3Fid%3D7%26utm_source%3Dx"
      );
    });

    it("should analyse websiteToAnalyseUrl instead of the page", function () {
      const params = config({ websiteToAnalyseUrl: "https://www.example.com/chosen?a=1" }).params;

      expect(neuwo.buildNeuwoApiUrl(params, () => ({ page: "https://www.example.com/ignored" }))).to.equal(
        NEUWO_API_URL + "?token=token-a&url=https%3A%2F%2Fwww.example.com%2Fchosen%3Fa%3D1"
      );
    });

    it("should join with & when the endpoint already has a query", function () {
      const params = config({ neuwoApiUrl: NEUWO_API_URL + "?environment=production" }).params;

      expect(neuwo.buildNeuwoApiUrl(params, () => ({ page: "https://www.example.com/a" }))).to.equal(
        NEUWO_API_URL + "?environment=production&token=token-a&url=https%3A%2F%2Fwww.example.com%2Fa"
      );
    });

    it("should encode the token", function () {
      const params = config({ neuwoApiToken: "token a/b+c" }).params;

      expect(neuwo.buildNeuwoApiUrl(params, () => ({ page: "https://www.example.com/a" }))).to.equal(
        NEUWO_API_URL + "?token=token%20a%2Fb%2Bc&url=https%3A%2F%2Fwww.example.com%2Fa"
      );
    });

    it("should add debug=1 when Prebid debug is on", function () {
      const getConfigStub = sinon.stub(prebidConfig, "getConfig").callThrough();
      getConfigStub.withArgs("debug").returns(true);

      try {
        expect(neuwo.buildNeuwoApiUrl(config().params, () => ({ page: "https://www.example.com/a" }))).to.equal(
          NEUWO_API_URL + "?token=token-a&url=https%3A%2F%2Fwww.example.com%2Fa&debug=1"
        );
      } finally {
        getConfigStub.restore();
      }
    });
  });

  describe("toAnswer", function () {
    it("should make a 200 body with an ortb2 object final", function () {
      expect(neuwo.toAnswer({ group: "enriched", ortb2: {} })).to.deep.equal({
        group: "enriched",
        ortb2: {},
        final: true,
      });
    });

    it("should keep the ortb2 and drop the other fields of a 200 body", function () {
      expect(neuwo.toAnswer(okBody())).to.deep.equal({ group: "enriched", ortb2: enrichedOrtb2(), final: true });
      expect(neuwo.toAnswer(okBody("baseline"))).to.deep.equal({ group: "baseline", ortb2: {}, final: true });
    });

    it("should make a 404 body valid but not final", function () {
      expect(neuwo.toAnswer({ detail: "No data yet available", group: "baseline" })).to.deep.equal({
        group: "baseline",
        ortb2: undefined,
        final: false,
      });
    });

    it("should keep only the group of an error body, even with an ortb2 object", function () {
      expect(neuwo.toAnswer(okBody(), false)).to.deep.equal({
        group: "enriched",
        ortb2: undefined,
        final: false,
      });
    });

    it("should not make an answer final when its ortb2 is not a plain object", function () {
      [[], null, "x"].forEach((ortb2) => {
        expect(neuwo.toAnswer({ group: "enriched", ortb2 }), JSON.stringify(ortb2)).to.deep.equal({
          group: "enriched",
          ortb2: undefined,
          final: false,
        });
      });
    });

    it("should return null for anything without a valid group", function () {
      [{ group: "x" }, { ortb2: {} }, { group: "ENRICHED", ortb2: {} }, null, undefined, "enriched", ["enriched"]].forEach(
        (body) => {
          expect(neuwo.toAnswer(body), JSON.stringify(body)).to.be.null;
        }
      );
    });
  });

  describe("samePage", function () {
    it("should match the same host, path and query whatever the scheme and fragment", function () {
      expect(neuwo.samePage("https://www.example.com/a?x=1#top", "http://www.example.com/a?x=1")).to.be.true;
    });

    it("should not match another query", function () {
      expect(neuwo.samePage("https://www.example.com/a?id=1", "https://www.example.com/a?id=2")).to.be.false;
      expect(neuwo.samePage("https://www.example.com/a?id=1", "https://www.example.com/a")).to.be.false;
    });

    it("should not match another host", function () {
      expect(neuwo.samePage("https://www.example.com/a", "https://news.example.com/a")).to.be.false;
    });

    it("should not match another path", function () {
      expect(neuwo.samePage("https://www.example.com/a", "https://www.example.com/b")).to.be.false;
    });

    it("should not match when either value is not an absolute URL", function () {
      expect(neuwo.samePage("/a", "https://www.example.com/a")).to.be.false;
      expect(neuwo.samePage("https://www.example.com/a", undefined)).to.be.false;
    });
  });

  describe("mergeOrtb2", function () {
    let logWarnStub;

    beforeEach(function () {
      logWarnStub = sinon.stub(utils, "logWarn");
    });

    afterEach(function () {
      logWarnStub.restore();
    });

    it("should write the six allowed paths", function () {
      const bidsConfig = bidsConfiglike();

      neuwo.mergeOrtb2(bidsConfig, enrichedOrtb2());

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      expect(logWarnStub.called, "should not warn").to.be.false;
    });

    it("should keep the publisher's existing values", function () {
      const publisherContentData = { name: "publisher.example", segment: [{ id: "1" }] };
      const publisherUserData = { name: "publisher.example", segment: [{ id: "2" }] };
      const bidsConfig = bidsConfiglike();
      bidsConfig.ortb2Fragments.global = {
        site: {
          name: "Publisher",
          cat: ["IAB1", "IAB12"],
          content: { title: "Story", data: [publisherContentData] },
        },
        user: { data: [publisherUserData] },
      };
      const ortb2 = enrichedOrtb2();

      neuwo.mergeOrtb2(bidsConfig, ortb2);

      const global = bidsConfig.ortb2Fragments.global;
      expect(global.site.name).to.equal("Publisher");
      expect(global.site.content.title).to.equal("Story");
      expect(global.site.cat, "should not add a duplicate").to.deep.equal(["IAB1", "IAB12"]);
      expect(global.site.sectioncat).to.deep.equal(["IAB12"]);
      expect(global.site.content.data).to.deep.equal([publisherContentData, ortb2.site.content.data[0]]);
      expect(global.user.data).to.deep.equal([publisherUserData, ortb2.user.data[0]]);
    });

    it("should not share objects with the answer, which may be kept for later auctions", function () {
      const bidsConfig = bidsConfiglike();
      const ortb2 = enrichedOrtb2();

      neuwo.mergeOrtb2(bidsConfig, ortb2);
      bidsConfig.ortb2Fragments.global.user.data[0].segment.push({ id: "changed" });
      bidsConfig.ortb2Fragments.global.site.content.data[0].ext.segtax = 0;

      expect(ortb2).to.deep.equal(enrichedOrtb2());
    });

    it("should ignore site.ext and user.eids with one warning", function () {
      const bidsConfig = bidsConfiglike();
      const ortb2 = enrichedOrtb2();
      ortb2.site.ext = { data: { x: 1 } };
      ortb2.user.eids = [{ source: "example.com", uids: [{ id: "u" }] }];

      neuwo.mergeOrtb2(bidsConfig, ortb2);

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      expect(logWarnStub.calledOnce, "should warn once").to.be.true;
      expect(logWarnStub.firstCall.args[3]).to.deep.equal(["site.ext", "user.eids"]);
    });

    it("should ignore every other field and a parent that is not an object", function () {
      const bidsConfig = bidsConfiglike();
      const data = [{ name: "www.neuwo.ai", segment: [{ id: "49" }], ext: { segtax: 4 } }];

      neuwo.mergeOrtb2(bidsConfig, {
        device: { ua: "x" },
        site: "https://www.example.com/a",
        user: { data, keywords: "k" },
      });

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal({ user: { data } });
      expect(logWarnStub.firstCall.args[3]).to.deep.equal(["device", "site", "user.keywords"]);
    });

    it("should ignore fields beside the allowed ones under site.content", function () {
      const bidsConfig = bidsConfiglike();

      neuwo.mergeOrtb2(bidsConfig, { site: { page: "p", content: { cat: ["IAB12"], title: "t" } } });

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal({ site: { content: { cat: ["IAB12"] } } });
      expect(logWarnStub.firstCall.args[3]).to.deep.equal(["site.page", "site.content.title"]);
    });

    it("should keep the publisher's user.data and warn when the answer's user.data is null", function () {
      const bidsConfig = bidsConfiglike();
      const publisherUserData = { name: "publisher.example", segment: [{ id: "2" }] };
      bidsConfig.ortb2Fragments.global = { user: { data: [publisherUserData] } };

      neuwo.mergeOrtb2(bidsConfig, { user: { data: null } });

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal({ user: { data: [publisherUserData] } });
      expect(logWarnStub.calledOnce, "should warn once").to.be.true;
      expect(logWarnStub.firstCall.args[3]).to.deep.equal(["user.data"]);
    });

    [
      { name: "a scalar site.cat", ortb2: { site: { cat: "IAB12" } }, path: "site.cat" },
      { name: "a number in site.pagecat", ortb2: { site: { pagecat: ["IAB12", 7] } }, path: "site.pagecat" },
      { name: "a string in user.data", ortb2: { user: { data: ["x"] } }, path: "user.data" },
      { name: "a false site.content.cat", ortb2: { site: { content: { cat: false } } }, path: "site.content.cat" },
    ].forEach(({ name, ortb2, path }) => {
      it(`should not write ${name} and should warn`, function () {
        const bidsConfig = bidsConfiglike();
        bidsConfig.ortb2Fragments.global = { site: { cat: ["IAB1"] } };

        neuwo.mergeOrtb2(bidsConfig, ortb2);

        expect(bidsConfig.ortb2Fragments.global).to.deep.equal({ site: { cat: ["IAB1"] } });
        expect(logWarnStub.firstCall.args[3]).to.deep.equal([path]);
      });
    });

    it("should write nothing and not warn for an empty ortb2", function () {
      const bidsConfig = bidsConfiglike();

      neuwo.mergeOrtb2(bidsConfig, {});

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal({});
      expect(logWarnStub.called, "should not warn").to.be.false;
    });

    it("should write nothing and not warn for empty arrays", function () {
      const bidsConfig = bidsConfiglike();

      neuwo.mergeOrtb2(bidsConfig, {
        site: { cat: [], sectioncat: [], pagecat: [], content: { cat: [], data: [] } },
        user: { data: [] },
      });

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal({});
      expect(logWarnStub.called, "should not warn").to.be.false;
    });
  });

  describe("getBidRequestData", function () {
    it("should merge the ortb2 of an enriched answer and call back once", async function () {
      const { bidsConfig, callback } = auction(pageConfig("enriched"));
      expect(server.requests[0].url).to.equal(apiUrlFor("https://www.example.com/enriched"));
      expect(callback.called, "should wait for the answer").to.be.false;

      respondOk(server.requests[0]);
      await flushPromises();

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      expect(callback.calledOnce, "should continue the auction once").to.be.true;
    });

    it("should analyse the current page when websiteToAnalyseUrl is not set", function () {
      const { callback } = auction(config());

      expect(server.requests.length, "should call the Neuwo API").to.equal(1);
      expect(server.requests[0].url).to.equal(apiUrlFor(refererDetection.getUnredactedRefererInfo().page));
      expect(callback.called, "should wait for the answer").to.be.false;
    });

    it("should analyse only the site's home page when transmitPageDetail is denied to the module", function () {
      const page = refererDetection.getUnredactedRefererInfo().page;
      expect(page, "the test page should have more than its home page").to.not.equal(homePageOf(page));
      const allowPageDetail = denyPageDetailToNeuwo();

      try {
        auction(config());

        expect(server.requests[0].url).to.equal(apiUrlFor(homePageOf(page)));
      } finally {
        allowPageDetail();
      }
    });

    it("should drop __proto__ keys from the answer before merging it", async function () {
      const logWarnStub = sinon.stub(utils, "logWarn");

      try {
        const { bidsConfig } = auction(pageConfig("proto"));
        respond(
          server.requests[0],
          200,
          '{"group":"enriched","ortb2":{"user":{"data":[{"name":"www.neuwo.ai","segment":[{"id":"49"}],"__proto__":{"polluted":true}}]}}}'
        );
        await flushPromises();

        const merged = bidsConfig.ortb2Fragments.global.user.data[0];
        expect(Object.keys(merged)).to.deep.equal(["name", "segment"]);
        expect(merged.polluted, "the prototype should be untouched").to.be.undefined;
      } finally {
        logWarnStub.restore();
      }
    });

    it("should merge nothing for a baseline answer and call back once", async function () {
      const { bidsConfig, callback } = auction(pageConfig("baseline"));

      respondOk(server.requests[0], okBody("baseline", enrichedOrtb2()));
      await flushPromises();

      expect(bidsConfig.ortb2Fragments.global, "should merge nothing").to.deep.equal({});
      expect(callback.calledOnce, "should continue the auction once").to.be.true;
    });

    ["enriched", "baseline"].forEach((group) => {
      it(`should write nothing for a 404 ${group} answer and request again on the next call`, async function () {
        const conf = pageConfig("not-ready-" + group);
        const { bidsConfig, callback } = auction(conf);

        respondNotReady(server.requests[0], group);
        await flushPromises();

        expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
        expect(callback.calledOnce, "should continue the auction once").to.be.true;
        auction(conf);
        expect(server.requests.length, "the next call should request again").to.equal(2);
      });
    });

    it("should never request a baseline 200 again", async function () {
      const conf = pageConfig("baseline-final");
      auction(conf);
      respondOk(server.requests[0], okBody("baseline"));
      await flushPromises();

      const { bidsConfig, callback } = auction(conf);
      await flushPromises();

      expect(server.requests.length, "two calls should make one request").to.equal(1);
      expect(bidsConfig.ortb2Fragments.global, "should merge nothing").to.deep.equal({});
      expect(callback.calledOnce, "should continue the auction once").to.be.true;
    });

    it("should serve an enriched 200 again without a request", async function () {
      const conf = pageConfig("enriched-final");
      auction(conf);
      respondOk(server.requests[0]);
      await flushPromises();

      const { bidsConfig } = auction(conf);
      await flushPromises();

      expect(server.requests.length, "two calls should make one request").to.equal(1);
      expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
    });

    it("should request on every call when enableCache is false", async function () {
      const conf = pageConfig("no-cache", { enableCache: false });

      for (let i = 0; i < 3; i++) {
        const { bidsConfig } = auction(conf);
        expect(server.requests.length, "call " + (i + 1) + " should request").to.equal(i + 1);
        respondOk(server.requests[i]);
        await flushPromises();
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      }
    });

    it("should make a request per overlapping auction when enableCache is false", async function () {
      const conf = pageConfig("no-cache-overlap", { enableCache: false });

      const first = auction(conf);
      const second = auction(conf);
      expect(server.requests.length, "each auction should request").to.equal(2);

      respondOk(server.requests[0]);
      respondOk(server.requests[1]);
      await flushPromises();

      [first, second].forEach(({ bidsConfig, callback }) => {
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
        expect(callback.calledOnce, "should continue each auction once").to.be.true;
      });
    });

    it("should share a pending request between concurrent auctions", async function () {
      const conf = pageConfig("concurrent");
      const auctions = [auction(conf), auction(conf), auction(conf)];
      expect(server.requests.length, "should make one request").to.equal(1);

      respondOk(server.requests[0]);
      await flushPromises();

      auctions.forEach(({ bidsConfig, callback }) => {
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
        expect(callback.calledOnce, "should continue each auction once").to.be.true;
      });
    });

    it("should resolve a network error to no answer and request again on the next call", async function () {
      const conf = pageConfig("network-error");
      const { bidsConfig, callback } = auction(conf);

      server.requests[0].error();
      await flushPromises();

      expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
      expect(callback.calledOnce, "should continue the auction once").to.be.true;
      auction(conf);
      expect(server.requests.length, "the next call should request again").to.equal(2);
    });

    it("should treat a timeout as no answer and request again on the next call", async function () {
      const conf = pageConfig("timeout");
      const clock = sinon.useFakeTimers();
      server.autoTimeout = true;
      let timedOut;

      try {
        timedOut = auction(conf);
        clock.tick(3000);
      } finally {
        clock.restore();
        server.autoTimeout = false;
      }
      await flushPromises();

      expect(server.requests[0].fetch.request.signal.aborted, "the request should time out").to.be.true;
      expect(timedOut.bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
      expect(timedOut.callback.calledOnce, "should continue the auction once").to.be.true;
      auction(conf);
      expect(server.requests.length, "the next call should request again").to.equal(2);
    });

    it("should treat a request that throws as no answer and request again on the next call", async function () {
      const logInfoStub = sinon.stub(utils, "logInfo");

      try {
        const conf = config({ neuwoApiUrl: UNPARSEABLE_API_URL, websiteToAnalyseUrl: PAGE_URL });
        const { bidsConfig, callback } = auction(conf);
        await flushPromises();

        expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
        expect(callback.calledOnce, "should continue the auction once").to.be.true;
        auction(conf);
        expect(apiCallCount(logInfoStub), "the next call should request again").to.equal(2);
      } finally {
        logInfoStub.restore();
      }
    });

    [
      { name: "fails", answer: (request) => request.error() },
      { name: "answers 404", answer: (request) => respondNotReady(request, "enriched") },
    ].forEach(({ name, answer }) => {
      it(`should call back every auction waiting on a request that ${name} and request again`, async function () {
        const conf = pageConfig("shared-no-answer");
        const auctions = [auction(conf), auction(conf)];
        expect(server.requests.length, "both auctions should share the request").to.equal(1);

        answer(server.requests[0]);
        await flushPromises();

        auctions.forEach(({ bidsConfig, callback }) => {
          expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
          expect(callback.calledOnce, "should continue each auction once").to.be.true;
        });
        auction(conf);
        expect(server.requests.length, "the next call should request again").to.equal(2);
      });
    });

    [
      { name: "a server error", status: 500, body: "Internal Server Error" },
      { name: "a body that is not JSON", status: 200, body: "{ not json" },
      { name: "a body without a valid group", status: 200, body: { group: "x", ortb2: enrichedOrtb2() } },
    ].forEach(({ name, status, body }) => {
      it(`should treat ${name} as no answer and request again on the next call`, async function () {
        const conf = pageConfig("no-answer");
        const { bidsConfig, callback } = auction(conf);

        respond(server.requests[0], status, body);
        await flushPromises();

        expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
        expect(callback.calledOnce, "should continue the auction once").to.be.true;
        auction(conf);
        expect(server.requests.length, "the next call should request again").to.equal(2);
      });
    });

    [
      { name: "a network error", answer: (request) => request.error() },
      { name: "a server error", answer: (request) => respond(request, 500, "Internal Server Error") },
      { name: "a body without a valid group", answer: (request) => respondOk(request, { group: "x" }) },
    ].forEach(({ name, answer }) => {
      it(`should log ${name} as a warning, not as an error`, async function () {
        const logErrorStub = sinon.stub(utils, "logError");
        const logWarnStub = sinon.stub(utils, "logWarn");

        try {
          auction(pageConfig("warn-" + name.replace(/ /g, "-")));
          answer(server.requests[0]);
          await flushPromises();

          expect(logErrorStub.called, "should not log an error").to.be.false;
          expect(
            logWarnStub.getCalls().some((call) => call.args.includes("No valid answer from the Neuwo API:")),
            "should warn"
          ).to.be.true;
        } finally {
          logErrorStub.restore();
          logWarnStub.restore();
        }
      });
    });

    it("should use only the group of an error answer that carries ortb2, and request again on the next call", async function () {
      const conf = pageConfig("error-with-ortb2");
      const { bidsConfig, callback } = auction(conf);

      respond(server.requests[0], 500, okBody());
      await flushPromises();

      expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
      expect(callback.calledOnce, "should continue the auction once").to.be.true;
      expect(groupOf(bidsConfig)).to.equal("enriched");
      auction(conf);
      expect(server.requests.length, "the next call should request again").to.equal(2);
    });

    it("should merge the answer when RTD passes no isAuctionActive", async function () {
      const bidsConfig = bidsConfiglike();
      const callback = sinon.spy();

      neuwo.getBidRequestData(bidsConfig, callback, pageConfig("no-is-auction-active"), "consent data", 500);
      respondOk(server.requests[0]);
      await flushPromises();

      expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      expect(callback.calledOnce, "should continue the auction once").to.be.true;
    });

    it("should call back once and log the error when merging throws", async function () {
      const logErrorStub = sinon.stub(utils, "logError");

      try {
        const { callback } = auction(pageConfig("merge-throws"), { ortb2Fragments: null });
        respondOk(server.requests[0]);
        await flushPromises();

        expect(callback.calledOnce, "should continue the auction once").to.be.true;
        expect(
          logErrorStub.getCalls().some((call) => call.args.includes("Error processing the Neuwo API answer:")),
          "should log the processing error"
        ).to.be.true;
      } finally {
        logErrorStub.restore();
      }
    });

    it("should call back without a request when there is no URL to analyse", function () {
      const getRefererInfoStub = sinon.stub(refererDetection, "getRefererInfo").returns({ page: "" });

      try {
        const { bidsConfig, callback } = auction(config());

        expect(callback.calledOnce, "should continue the auction once").to.be.true;
        expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal({});
      } finally {
        getRefererInfoStub.restore();
      }
    });

    it("should request each page URL separately", function () {
      auction(pageConfig("page-a"));
      auction(pageConfig("page-b"));

      expect(server.requests.length).to.equal(2);
      expect(server.requests[0].url).to.equal(apiUrlFor("https://www.example.com/page-a"));
      expect(server.requests[1].url).to.equal(apiUrlFor("https://www.example.com/page-b"));
    });

    it("should request again after clearCache()", async function () {
      const conf = pageConfig("clear-cache");
      auction(conf);
      respondOk(server.requests[0]);
      await flushPromises();

      neuwo.clearCache();
      auction(conf);

      expect(server.requests.length).to.equal(2);
    });

    it("should evict the oldest kept answer when more than ten are kept", async function () {
      for (let i = 0; i < 10; i++) {
        auction(pageConfig("page-" + i));
        respondOk(server.requests[i]);
      }
      await flushPromises();
      expect(server.requests.length).to.equal(10);

      auction(pageConfig("page-0"));
      expect(server.requests.length, "page-0 should still be kept").to.equal(10);

      auction(pageConfig("page-10"));
      expect(server.requests.length, "page-10 should be requested").to.equal(11);
      respondOk(server.requests[10]);
      await flushPromises();

      auction(pageConfig("page-0"));
      expect(server.requests.length, "page-0 should have been evicted").to.equal(12);

      auction(pageConfig("page-2"));
      expect(server.requests.length, "requesting page-0 again evicted page-1, so page-2 is still kept").to.equal(12);
    });

    it("should leave the newer request in place when an evicted request for the same URL ends", async function () {
      for (let i = 0; i <= 10; i++) {
        auction(pageConfig("pending-" + i));
      }
      auction(pageConfig("pending-0"));
      expect(server.requests.length, "the evicted pending-0 should be requested again").to.equal(12);

      respondNotReady(server.requests[0], "enriched");
      await flushPromises();
      auction(pageConfig("pending-0"));

      expect(server.requests.length, "should still share the newer request").to.equal(12);
    });

    it("should ask for the debug fields and log them when Prebid debug is on", async function () {
      const getConfigStub = sinon.stub(prebidConfig, "getConfig").callThrough();
      getConfigStub.withArgs("debug").returns(true);
      const logInfoStub = sinon.stub(utils, "logInfo");

      try {
        auction(config({ websiteToAnalyseUrl: PAGE_URL }));
        expect(server.requests[0].url).to.equal(apiUrlFor(PAGE_URL) + "&debug=1");

        const body = okBody();
        body.debug.segments = { 6: { 1: [{ id: "52", name: "Sports", relevance: "0.9" }] } };
        respondOk(server.requests[0], body);
        await flushPromises();

        expect(
          logInfoStub.calledWithMatch("NeuwoRTDModule", sinon.match.any, sinon.match.any, { debug: body.debug }),
          "should log the debug fields"
        ).to.be.true;
      } finally {
        getConfigStub.restore();
        logInfoStub.restore();
      }
    });
  });

  describe("getTargetingData", function () {
    it("should set none without an auction or before its answer", function () {
      expect(neuwo.getTargetingData(["div-1"]), "no auction").to.deep.equal({ "div-1": { neuwo_rtd_group: "none" } });

      const { bidsConfig } = auction(pageConfig("pending"));

      expect(groupOf(bidsConfig), "a pending request is no answer").to.equal("none");
    });

    it("should give each auction its own id, keep the one it already has, and label each by its id", async function () {
      const { bidsConfig } = auction(pageConfig("targeting"));
      const { bidsConfig: other } = auction(pageConfig("targeting"));
      const { bidsConfig: ownId } = auction(pageConfig("targeting"), { auctionId: "auction-1", ortb2Fragments: { global: {} } });
      respondOk(server.requests[0]);
      await flushPromises();

      expect(bidsConfig.auctionId).to.be.a("string").and.not.be.empty;
      expect(other.auctionId, "should generate a new id per auction").to.not.equal(bidsConfig.auctionId);
      expect(ownId.auctionId).to.equal("auction-1");
      [bidsConfig, other, ownId].forEach((labelled) => expect(groupOf(labelled)).to.equal("enriched"));
    });

    it("should set the group of the answer that served the auction for every ad unit code", async function () {
      const { bidsConfig } = auction(pageConfig("targeting"));
      respondOk(server.requests[0]);
      await flushPromises();

      expect(neuwo.getTargetingData(["div-1", "div-2"], {}, {}, { auctionId: bidsConfig.auctionId })).to.deep.equal({
        "div-1": { neuwo_rtd_group: "enriched" },
        "div-2": { neuwo_rtd_group: "enriched" },
      });
      expect(neuwo.getTargetingData([], {}, {}, { auctionId: bidsConfig.auctionId }), "no codes give no targeting").to.deep.equal({});
      expect(neuwo.getTargetingData(["div-1"], {}, {}, { auctionId: "other" }), "another auction").to.deep.equal({
        "div-1": { neuwo_rtd_group: "none" },
      });
    });

    it("should set baseline from a baseline 200", async function () {
      const { bidsConfig } = auction(pageConfig("targeting"));
      respondOk(server.requests[0], okBody("baseline"));
      await flushPromises();

      expect(groupOf(bidsConfig)).to.equal("baseline");
    });

    it("should set the group of a 404 answer, which writes no categories", async function () {
      const { bidsConfig } = auction(pageConfig("targeting"));
      respondNotReady(server.requests[0], "baseline");
      await flushPromises();

      expect(groupOf(bidsConfig)).to.equal("baseline");
      expect(bidsConfig.ortb2Fragments.global).to.deep.equal({});
    });

    it("should label each auction with the answer that served it", async function () {
      const conf = pageConfig("targeting");
      const { bidsConfig: first } = auction(conf);
      respondNotReady(server.requests[0], "baseline");
      await flushPromises();

      const { bidsConfig: second } = auction(conf);
      respondOk(server.requests[1]);
      await flushPromises();

      expect(groupOf(first)).to.equal("baseline");
      expect(groupOf(second)).to.equal("enriched");
    });

    it("should set none for an auction whose request failed", async function () {
      const conf = pageConfig("targeting");
      const { bidsConfig: first } = auction(conf);
      respondNotReady(server.requests[0], "baseline");
      await flushPromises();

      const { bidsConfig: second, callback } = auction(conf);
      server.requests[1].error();
      await flushPromises();

      expect(groupOf(second)).to.equal("none");
      expect(callback.calledOnce, "should continue the auction once").to.be.true;
      expect(groupOf(first), "the earlier auction keeps its group").to.equal("baseline");
    });

    [
      { name: "an enriched 200", answer: (request) => respondOk(request) },
      { name: "a baseline 404", answer: (request) => respondNotReady(request, "baseline") },
    ].forEach(({ name, answer }) => {
      it(`should label none and not enrich an auction that RTD released before ${name} arrived`, async function () {
        const logWarnStub = sinon.stub(utils, "logWarn");
        try {
          const { bidsConfig, callback, release } = auction(pageConfig("late"));
          release();
          answer(server.requests[0]);
          await flushPromises();

          expect(groupOf(bidsConfig)).to.equal("none");
          expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
          expect(callback.calledOnce, "should still call back once").to.be.true;
          expect(logWarnStub.calledWithMatch("NeuwoRTDModule", sinon.match.any, sinon.match(/after the auction started/)), "should warn").to.be.true;
        } finally {
          logWarnStub.restore();
        }
      });
    });

    it("should keep a late answer for the next auction on the page", async function () {
      const conf = pageConfig("late");
      auction(conf).release();
      respondOk(server.requests[0]);
      await flushPromises();

      const { bidsConfig } = auction(conf);
      await flushPromises();

      expect(server.requests.length, "should not ask again").to.equal(1);
      expect(groupOf(bidsConfig)).to.equal("enriched");
      expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
    });

    it("should use the page of each auction", async function () {
      const { bidsConfig: pageA } = auction(pageConfig("page-a"));
      respondOk(server.requests[0]);
      const { bidsConfig: pageB } = auction(pageConfig("page-b"));
      respondOk(server.requests[1], okBody("baseline"));
      await flushPromises();

      const { bidsConfig: pageAAgain } = auction(pageConfig("page-a"));
      await flushPromises();

      expect(server.requests.length, "page-a should be served from the kept answer").to.equal(2);
      expect(groupOf(pageA)).to.equal("enriched");
      expect(groupOf(pageB)).to.equal("baseline");
      expect(groupOf(pageAAgain)).to.equal("enriched");
    });

    it("should label an auction served by the request started in init", async function () {
      const conf = pageConfig("early");
      neuwo.neuwoRtdModule.init(conf);
      respondOk(server.requests[0], okBody("baseline"));
      await flushPromises();

      const { bidsConfig } = auction(conf);
      await flushPromises();

      expect(server.requests.length, "should not ask again").to.equal(1);
      expect(groupOf(bidsConfig)).to.equal("baseline");
    });

    it("should keep the group of a live auction while many later auctions get theirs", async function () {
      const conf = pageConfig("many");
      const { bidsConfig: first } = auction(conf);
      respondOk(server.requests[0]);
      await flushPromises();
      const later = [];
      for (let i = 0; i < 60; i++) {
        later.push(auction(conf).bidsConfig);
      }
      await flushPromises();

      expect(groupOf(first)).to.equal("enriched");
      expect(groupOf(later[59])).to.equal("enriched");
    });

    it("should forget an auction's group once its targeting is collected", async function () {
      const { bidsConfig } = auction(pageConfig("targeting"));
      respondOk(server.requests[0]);
      await flushPromises();

      expect(groupOf(bidsConfig)).to.equal("enriched");
      expect(groupOf(bidsConfig), "the RTD core collects the targeting once, at the auction's end").to.equal("none");
    });

    it("should keep the groups of at most 1000 auctions whose targeting is never collected", async function () {
      const conf = pageConfig("many");
      const { bidsConfig: first } = auction(conf);
      respondOk(server.requests[0]);
      await flushPromises();
      const later = [];
      for (let i = 0; i < 1000; i++) {
        later.push(auction(conf).bidsConfig);
      }
      await flushPromises();

      expect(groupOf(first), "the oldest auction is dropped").to.equal("none");
      expect(groupOf(later[0])).to.equal("enriched");
      expect(groupOf(later[999])).to.equal("enriched");
    });

    it("should replace an earlier auction's group with none in the ad server targeting when a later auction has no answer", async function () {
      const conf = pageConfig("refresh", { enableCache: false });
      const { bidsConfig: first } = auction(conf);
      respondOk(server.requests[0]);
      await flushPromises();
      const { bidsConfig: second } = auction(conf);
      server.requests[1].error();
      await flushPromises();
      const adUnitsOf = (bidsConfig) => {
        const adUnit = { code: "div-1" };
        adUnit.adserverTargeting = neuwo.getTargetingData(["div-1"], {}, {}, { auctionId: bidsConfig.auctionId })["div-1"];
        return adUnit;
      };
      const adUnits = [adUnitsOf(first), adUnitsOf(second)];
      const sandbox = sinon.createSandbox();
      try {
        sandbox.stub(auctionManager, "getAdUnits").returns(adUnits);
        sandbox.stub(auctionManager, "getAdUnitCodes").returns(["div-1"]);
        sandbox.stub(auctionManager, "getBidsReceived").returns([]);

        expect(adUnits[0].adserverTargeting.neuwo_rtd_group, "the first auction was enriched").to.equal("enriched");
        expect(targeting.getAllTargeting(["div-1"])["div-1"].neuwo_rtd_group).to.equal("none");
      } finally {
        sandbox.restore();
      }
    });

    it("should never put the group where bidders can see it", async function () {
      const bidsConfig = {
        adUnits: [{ code: "div-1", ortb2Imp: {} }],
        ortb2Fragments: { global: {}, bidder: {} },
      };
      auction(pageConfig("targeting"), bidsConfig);
      respondOk(server.requests[0]);
      await flushPromises();

      expect(bidsConfig.ortb2Fragments.global, "should still enrich").to.deep.equal(enrichedOrtb2());
      expect(JSON.stringify(bidsConfig), "should not contain the group key").to.not.include("neuwo_rtd_group");
    });
  });

  describe("page snippet", function () {
    afterEach(function () {
      delete window.neuwoRtd;
    });

    describe("the snippet", function () {
      it("should store the page, the version, the endpoint, the token and a data promise in window.neuwoRtd", function () {
        const win = snippetWindow(PAGE_URL);

        runPageSnippet(win);

        expect(Object.keys(win.neuwoRtd)).to.deep.equal(["url", "version", "endpoint", "token", "data"]);
        expect(win.neuwoRtd.url).to.equal(PAGE_URL);
        expect(win.neuwoRtd.version).to.equal("4.0.2");
        expect(win.neuwoRtd.endpoint).to.equal(NEUWO_API_URL);
        expect(win.neuwoRtd.token).to.equal(NEUWO_API_TOKEN);
        expect(win.neuwoRtd.data).to.be.an.instanceof(Promise);
      });

      it("should join with & when the endpoint already has a query", function () {
        const win = snippetWindow(PAGE_URL);

        runPageSnippet(win, NEUWO_API_URL + "?environment=production");

        expect(win.fetch.firstCall.args[0]).to.equal(
          NEUWO_API_URL + "?environment=production&token=token-a&url=" + encodeURIComponent(PAGE_URL)
        );
      });

      it("should ask the endpoint about the page with the token and a 3-second timeout", function () {
        const win = snippetWindow(PAGE_URL);

        runPageSnippet(win);

        expect(win.AbortSignal.timeout.calledOnceWithExactly(3000), "should time out after 3 seconds").to.be.true;
        expect(win.fetch.calledOnce, "should fetch once").to.be.true;
        expect(win.fetch.firstCall.args[0]).to.equal(
          NEUWO_API_URL + "?token=token-a&url=" + encodeURIComponent(PAGE_URL)
        );
        expect(win.fetch.firstCall.args[1].signal).to.equal(win.AbortSignal.timeout.firstCall.returnValue);
      });

      it("should resolve data to the parsed body of a 200", async function () {
        const body = okBody("baseline");
        const win = snippetWindow(PAGE_URL, { fetch: sinon.stub().resolves(snippetResponse(200, body)) });

        runPageSnippet(win);

        expect(await win.neuwoRtd.data).to.deep.equal(body);
      });

      [
        { name: "a 404", status: 404, body: notReadyBody("baseline") },
        { name: "a server error that carries ortb2", status: 500, body: okBody("baseline") },
      ].forEach(({ name, status, body }) => {
        it(`should resolve data to only the group of ${name}`, async function () {
          const win = snippetWindow(PAGE_URL, { fetch: sinon.stub().resolves(snippetResponse(status, body)) });

          runPageSnippet(win);

          expect(await win.neuwoRtd.data).to.deep.equal({ group: "baseline" });
        });
      });

      [
        { name: "the fetch rejects", fetch: () => sinon.stub().rejects(new TypeError("Failed to fetch")) },
        { name: "the body is not JSON", fetch: () => sinon.stub().resolves(snippetResponse(200, "{ not json")) },
      ].forEach(({ name, fetch }) => {
        it(`should resolve data to null when ${name}`, async function () {
          const win = snippetWindow(PAGE_URL, { fetch: fetch() });

          runPageSnippet(win);

          expect(await win.neuwoRtd.data).to.be.null;
        });
      });

      it("should resolve data to null after the timeout", async function () {
        const timer = new AbortController();
        const win = snippetWindow(PAGE_URL, {
          AbortSignal: { timeout: sinon.stub().returns(timer.signal) },
          fetch: (url, options) =>
            new Promise((resolve, reject) => {
              options.signal.addEventListener("abort", () => reject(options.signal.reason));
            }),
        });

        runPageSnippet(win);
        timer.abort(new DOMException("signal timed out", "TimeoutError"));

        expect(await win.neuwoRtd.data).to.be.null;
      });

      it("should send and store the page without its fragment, keeping its query", function () {
        const win = snippetWindow(PAGE_URL + "?id=7#comments");

        runPageSnippet(win);

        expect(win.neuwoRtd.url).to.equal(PAGE_URL + "?id=7");
        expect(win.fetch.firstCall.args[0]).to.equal(
          NEUWO_API_URL + "?token=token-a&url=" + encodeURIComponent(PAGE_URL + "?id=7")
        );
      });

      it("should use the top window's address when it can read it", function () {
        const win = snippetWindow("https://www.example.com/frame", { top: { location: { href: PAGE_URL } } });

        runPageSnippet(win);

        expect(win.neuwoRtd.url).to.equal(PAGE_URL);
        expect(win.fetch.firstCall.args[0]).to.equal(NEUWO_API_URL + "?token=token-a&url=" + encodeURIComponent(PAGE_URL));
      });

      it("should use its own address when it cannot read the top window's", function () {
        const frameUrl = "https://www.example.com/frame";
        const crossOriginTop = {
          get location() {
            throw new DOMException("Blocked a frame from accessing a cross-origin frame", "SecurityError");
          },
        };
        const win = snippetWindow(frameUrl, { top: crossOriginTop });

        runPageSnippet(win);

        expect(win.neuwoRtd.url).to.equal(frameUrl);
        expect(win.fetch.firstCall.args[0]).to.equal(NEUWO_API_URL + "?token=token-a&url=" + encodeURIComponent(frameUrl));
      });

      it("should do nothing when window.neuwoRtd already exists", function () {
        const existing = { url: PAGE_URL, version: "4.0.2", data: null };
        const win = historyWindow(PAGE_URL);
        win.neuwoRtd = existing;
        const { pushState, replaceState } = win.history;

        runPageSnippet(win);

        expect(win.neuwoRtd).to.equal(existing);
        expect(win.fetch.called, "should not fetch").to.be.false;
        expect(win.history.pushState, "should not watch pushState").to.equal(pushState);
        expect(win.history.replaceState, "should not watch replaceState").to.equal(replaceState);
        expect(win.addEventListener.called, "should not watch popstate").to.be.false;
      });

      it("should not throw and store null data when fetch is missing", function () {
        const win = snippetWindow(PAGE_URL, { fetch: undefined });

        expect(() => runPageSnippet(win)).to.not.throw();

        expect(win.neuwoRtd).to.deep.equal({ ...snippetFields(), data: null });
      });

      describe("address changes", function () {
        ["pushState", "replaceState"].forEach((method) => {
          it(`should ask about the new address right after history.${method}`, async function () {
            const win = historyWindow(PAGE_URL, {
              fetch: sinon.stub().callsFake(() => Promise.resolve(snippetResponse(200, okBody("baseline")))),
            });
            const original = win.history[method];
            runPageSnippet(win);
            const first = win.neuwoRtd;

            const result = win.history[method]({ page: 2 }, "", NEXT_URL + "#top");

            expect(original.calledOnceWithExactly({ page: 2 }, "", NEXT_URL + "#top"), "should call the original").to.be.true;
            expect(original.firstCall.thisValue).to.equal(win.history);
            expect(result, "should return the original's result").to.equal("original result");
            expect(win.fetch.calledTwice, "should ask again").to.be.true;
            expect(win.fetch.secondCall.args[0]).to.equal(
              NEUWO_API_URL + "?token=token-a&url=" + encodeURIComponent(NEXT_URL)
            );
            expect(win.neuwoRtd).to.not.equal(first);
            expect(win.neuwoRtd.url).to.equal(NEXT_URL);
            expect(win.neuwoRtd.version).to.equal("4.0.2");
            expect(await win.neuwoRtd.data).to.deep.equal(okBody("baseline"));
          });
        });

        it("should ask about the new address on popstate", function () {
          const win = historyWindow(NEXT_URL);
          runPageSnippet(win);

          win.goBack(PAGE_URL);

          expect(win.fetch.calledTwice, "should ask again").to.be.true;
          expect(win.neuwoRtd.url).to.equal(PAGE_URL);
          expect(win.fetch.secondCall.args[0]).to.equal(
            NEUWO_API_URL + "?token=token-a&url=" + encodeURIComponent(PAGE_URL)
          );
        });

        it("should not ask again when the address stays the same apart from its fragment", function () {
          const win = historyWindow(PAGE_URL + "?id=7");
          runPageSnippet(win);
          const first = win.neuwoRtd;

          win.history.replaceState({}, "", PAGE_URL + "?id=7");
          win.history.pushState({}, "", PAGE_URL + "?id=7#comments");
          win.goBack(PAGE_URL + "?id=7");

          expect(win.fetch.calledOnce, "should not ask again").to.be.true;
          expect(win.neuwoRtd).to.equal(first);
        });

        it("should ask again when only the query changes", function () {
          const win = historyWindow(PAGE_URL + "?utm_source=x");
          runPageSnippet(win);

          win.history.replaceState({}, "", PAGE_URL);

          expect(win.fetch.calledTwice, "should ask again").to.be.true;
          expect(win.neuwoRtd.url).to.equal(PAGE_URL);
        });

        it("should store null data for the new address when fetch throws", function () {
          const win = historyWindow(PAGE_URL);
          runPageSnippet(win);
          win.fetch.throws(new TypeError("fetch blocked"));

          expect(() => win.history.pushState({}, "", NEXT_URL)).to.not.throw();

          expect(win.neuwoRtd).to.deep.equal({ ...snippetFields(NEXT_URL), data: null });
        });

        it("should keep history working when reading the address throws", function () {
          const win = historyWindow(PAGE_URL);
          runPageSnippet(win);
          Object.defineProperty(win, "location", {
            get() {
              throw new Error("location blocked");
            },
          });

          expect(win.history.pushState({}, "", NEXT_URL)).to.equal("original result");
        });

        it("should not throw without history or event listeners", function () {
          const win = snippetWindow(PAGE_URL, { history: undefined, addEventListener: undefined });

          expect(() => runPageSnippet(win)).to.not.throw();

          expect(win.neuwoRtd.url).to.equal(PAGE_URL);
        });
      });

      it("should fetch without a timeout when AbortSignal.timeout is missing", function () {
        [undefined, {}].forEach((abortSignal) => {
          const win = snippetWindow(PAGE_URL, { AbortSignal: abortSignal });

          runPageSnippet(win);

          expect(win.fetch.firstCall.args[1], JSON.stringify(abortSignal)).to.deep.equal({});
        });
      });
    });

    describe("adoption by the module", function () {
      let logWarnStub;

      beforeEach(function () {
        logWarnStub = sinon.stub(utils, "logWarn");
      });

      afterEach(function () {
        logWarnStub.restore();
      });

      function snippetConfig(extraParams = {}) {
        return config({ websiteToAnalyseUrl: PAGE_URL, ...extraParams });
      }

      it("should adopt the snippet's answer for the first auction without its own request", async function () {
        window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(200, okBody()));
        const conf = snippetConfig();

        neuwo.neuwoRtdModule.init(conf);
        const { bidsConfig, callback } = auction(conf);
        await snippetAnswered();

        expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
        expect(callback.calledOnce, "should continue the auction once").to.be.true;
        expect(groupOf(bidsConfig)).to.equal("enriched");
        expect(logWarnStub.called, "should not warn for the same page").to.be.false;
      });

      it("should keep the snippet's final answer for later auctions", async function () {
        window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(200, okBody("baseline")));
        const conf = snippetConfig();

        neuwo.neuwoRtdModule.init(conf);
        await snippetAnswered();
        auction(conf);
        const { bidsConfig } = auction(conf);
        await flushPromises();

        expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
        expect(bidsConfig.ortb2Fragments.global, "should merge nothing").to.deep.equal({});
        expect(groupOf(bidsConfig)).to.equal("baseline");
      });

      it("should adopt the snippet without a warning when only the scheme or the fragment differs", async function () {
        window.neuwoRtd = pageSnippet(PAGE_URL.replace("https:", "http:") + "#top", snippetResponse(200, okBody()));
        const conf = snippetConfig();

        neuwo.neuwoRtdModule.init(conf);
        const { bidsConfig } = auction(conf);
        await snippetAnswered();

        expect(logWarnStub.called, "should not warn").to.be.false;
        expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      });

      [
        { name: "used another endpoint", run: (win) => runPageSnippet(win, OTHER_API_URL), shown: OTHER_API_URL },
        { name: "used another token", run: (win) => runPageSnippet(win, NEUWO_API_URL, "token-b"), shown: NEUWO_API_URL },
        {
          name: "has no endpoint or token",
          run: (win) => {
            win.neuwoRtd = { url: PAGE_URL, version: "4.0.2", data: Promise.resolve(okBody("baseline")) };
          },
          shown: undefined,
        },
      ].forEach(({ name, run, shown }) => {
        it(`should warn once and make its own request when the snippet ${name}`, async function () {
          const win = snippetWindow(PAGE_URL, { fetch: sinon.stub().resolves(snippetResponse(200, okBody("baseline"))) });
          run(win);
          window.neuwoRtd = win.neuwoRtd;
          const conf = snippetConfig();

          neuwo.neuwoRtdModule.init(conf);
          const { bidsConfig } = auction(conf);
          auction(conf);
          await snippetAnswered();

          expect(logWarnStub.calledOnce, "should warn once").to.be.true;
          expect(logWarnStub.firstCall.args.join(" ")).to.match(/endpoint or token is missing or differs/);
          expect(logWarnStub.firstCall.args.slice(3)).to.deep.equal([shown, "instead of", NEUWO_API_URL]);
          expect(logWarnStub.firstCall.args.join(" "), "should not log the token").to.not.match(/token-[ab]/);
          expect(server.requests.length, "should make its own request").to.equal(1);
          respondOk(server.requests[0]);
          await flushPromises();
          expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
          expect(groupOf(bidsConfig)).to.equal("enriched");
        });
      });

      it("should not warn about the 3-second limit once the snippet has answered", async function () {
        const clock = sinon.useFakeTimers();

        try {
          window.neuwoRtd = { ...snippetFields(), data: Promise.resolve(okBody()) };
          neuwo.neuwoRtdModule.init(snippetConfig());
          await clock.tickAsync(3000);
        } finally {
          clock.restore();
        }

        expect(logWarnStub.called, "should not warn").to.be.false;
      });

      it("should log snippet data that rejects as a warning, not as an error", async function () {
        const logErrorStub = sinon.stub(utils, "logError");

        try {
          window.neuwoRtd = { ...snippetFields(), data: Promise.reject(new Error("replaced by the page")) };
          neuwo.neuwoRtdModule.init(snippetConfig());
          await snippetAnswered();

          expect(logErrorStub.called, "should not log an error").to.be.false;
          expect(
            logWarnStub.getCalls().some((call) => call.args.includes("No answer from the Neuwo page snippet:")),
            "should warn"
          ).to.be.true;
        } finally {
          logErrorStub.restore();
        }
      });

      it("should stop waiting for a snippet that does not answer within 3 seconds and request at the next auction", async function () {
        const clock = sinon.useFakeTimers();
        let first;

        try {
          window.neuwoRtd = { ...snippetFields(), data: new Promise(() => {}) };
          const conf = snippetConfig();
          neuwo.neuwoRtdModule.init(conf);
          first = auction(conf);
          await clock.tickAsync(2999);
          expect(first.callback.called, "should still wait before 3 seconds").to.be.false;
          await clock.tickAsync(1);
        } finally {
          clock.restore();
        }
        await flushPromises();

        expect(first.callback.calledOnce, "should continue the auction once").to.be.true;
        expect(first.bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
        expect(
          logWarnStub.getCalls().some((call) => /within 3000 ms/.test(call.args.join(" "))),
          "should warn about the snippet"
        ).to.be.true;
        expect(server.requests.length, "should not call the Neuwo API yet").to.equal(0);
        const { bidsConfig } = auction(snippetConfig());
        expect(server.requests.length, "the next auction should request").to.equal(1);
        respondOk(server.requests[0]);
        await flushPromises();
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      });

      [
        { name: "host", url: "https://news.example.com/article" },
        { name: "path", url: "https://www.example.com/other" },
        { name: "query", url: PAGE_URL + "?id=2" },
      ].forEach(({ name, url }) => {
        it(`should warn once when the snippet's ${name} differs, and make its own request`, async function () {
          window.neuwoRtd = pageSnippet(url, snippetResponse(200, okBody("baseline")));
          const conf = snippetConfig();

          neuwo.neuwoRtdModule.init(conf);
          const { bidsConfig } = auction(conf);
          auction(conf);
          await snippetAnswered();

          expect(logWarnStub.calledOnce, "should warn once").to.be.true;
          expect(logWarnStub.firstCall.args[0]).to.equal("NeuwoRTDModule");
          expect(logWarnStub.firstCall.args[2]).to.match(/page snippet/);
          expect(logWarnStub.firstCall.args.slice(3)).to.include.members([url, PAGE_URL]);
          expect(server.requests.length, "should make its own request").to.equal(1);
          expect(server.requests[0].url).to.equal(apiUrlFor(PAGE_URL));
          respondOk(server.requests[0]);
          await flushPromises();
          expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
          expect(groupOf(bidsConfig)).to.equal("enriched");
        });
      });

      describe("at later auctions", function () {
        let topStub;

        function withTop(top) {
          topStub = sinon.stub(utils, "getWindowTop").returns(top);
        }

        afterEach(function () {
          topStub?.restore();
          topStub = undefined;
        });

        it("should adopt the snippet for the address the page moved to, without its own request", async function () {
          const detectRefererStub = sinon.stub(refererDetection, "detectReferer").returns(() => ({ page: PAGE_URL }));
          const getRefererInfoStub = sinon.stub(refererDetection, "getRefererInfo").returns({ page: NEXT_URL });
          try {
            window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(200, okBody("baseline")));
            neuwo.neuwoRtdModule.init(config());
            await snippetAnswered();

            window.neuwoRtd = pageSnippet(NEXT_URL, snippetResponse(200, okBody()));
            const { bidsConfig, callback } = auction(config());
            await snippetAnswered();

            expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
            expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
            expect(groupOf(bidsConfig)).to.equal("enriched");
            expect(callback.calledOnce, "should continue the auction once").to.be.true;
            expect(logWarnStub.called, "should not warn").to.be.false;
          } finally {
            detectRefererStub.restore();
            getRefererInfoStub.restore();
          }
        });

        it("should read the top page's snippet when the frame has none", async function () {
          const top = { neuwoRtd: pageSnippet(PAGE_URL, snippetResponse(200, okBody())) };
          withTop(top);
          const conf = snippetConfig();

          neuwo.neuwoRtdModule.init(conf);
          const { bidsConfig } = auction(conf);
          await top.neuwoRtd.data;
          await flushPromises();

          expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
          expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
          expect(groupOf(bidsConfig)).to.equal("enriched");
          expect(top.neuwoRtd.url, "should leave the top page's snippet unchanged").to.equal(PAGE_URL);
        });

        it("should read the top page's snippet at an auction after the page moved", async function () {
          const top = { neuwoRtd: pageSnippet(PAGE_URL, snippetResponse(200, okBody("baseline"))) };
          withTop(top);
          window.neuwoRtd = top.neuwoRtd;
          neuwo.neuwoRtdModule.init(snippetConfig());
          await snippetAnswered();

          top.neuwoRtd = pageSnippet(NEXT_URL, snippetResponse(200, okBody()));
          const { bidsConfig } = auction(config({ websiteToAnalyseUrl: NEXT_URL }));
          await top.neuwoRtd.data;
          await flushPromises();

          expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
          expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
          expect(logWarnStub.called, "should not warn about the frame's adopted snippet").to.be.false;
        });

        it("should prefer the frame's own snippet when both analysed the page", async function () {
          window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(200, okBody("baseline")));
          withTop({ neuwoRtd: pageSnippet(PAGE_URL, snippetResponse(200, okBody())) });
          const conf = snippetConfig();

          neuwo.neuwoRtdModule.init(conf);
          const { bidsConfig } = auction(conf);
          await snippetAnswered();

          expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
          expect(groupOf(bidsConfig)).to.equal("baseline");
        });

        it("should warn once and make its own request when the top page's snippet analysed another page", async function () {
          withTop({ neuwoRtd: pageSnippet(NEXT_URL, snippetResponse(200, okBody())) });
          const conf = snippetConfig();

          neuwo.neuwoRtdModule.init(conf);
          auction(conf);
          auction(conf);

          expect(server.requests.length, "should make its own request").to.equal(1);
          expect(logWarnStub.calledOnce, "should warn once").to.be.true;
          expect(logWarnStub.firstCall.args.slice(3)).to.include.members([NEXT_URL, PAGE_URL]);
        });

        it("should make its own request when it cannot read the top page", function () {
          withTop({
            get neuwoRtd() {
              throw new DOMException("Blocked a frame from accessing a cross-origin frame", "SecurityError");
            },
          });
          const conf = snippetConfig();

          expect(neuwo.neuwoRtdModule.init(conf), "init should succeed").to.be.true;
          auction(conf);

          expect(server.requests.length, "should make its own request").to.equal(1);
          expect(logWarnStub.called, "should not warn").to.be.false;
        });

        it("should keep using the stored answer rather than a new snippet for the same page", async function () {
          window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(200, okBody("baseline")));
          const conf = snippetConfig();
          neuwo.neuwoRtdModule.init(conf);
          await snippetAnswered();

          window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(200, okBody()));
          const { bidsConfig } = auction(conf);
          await snippetAnswered();

          expect(groupOf(bidsConfig), "should keep the final answer's group").to.equal("baseline");
        });
      });

      it("should set the group of a snippet 404 for the auctions it answered, without categories", async function () {
        window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(404, notReadyBody("baseline")));
        const conf = snippetConfig();

        neuwo.neuwoRtdModule.init(conf);
        const { bidsConfig, callback } = auction(conf);
        await snippetAnswered();

        expect(server.requests.length, "the auction should wait for the snippet").to.equal(0);
        expect(bidsConfig.ortb2Fragments.global, "should write nothing").to.deep.equal({});
        expect(callback.calledOnce, "should continue the auction once").to.be.true;
        expect(groupOf(bidsConfig)).to.equal("baseline");
      });

      [
        {
          name: "a 404",
          data: () => pageSnippet(PAGE_URL, snippetResponse(404, notReadyBody("enriched"))).data,
        },
        { name: "null data", data: () => Promise.resolve(null) },
        { name: "data that rejects", data: () => Promise.reject(new Error("replaced by the page")) },
        { name: "an answer without a valid group", data: () => Promise.resolve({ ortb2: enrichedOrtb2() }) },
      ].forEach(({ name, data }) => {
        it(`should request again at the next auction after ${name} from the snippet`, async function () {
          const conf = snippetConfig();

          const unhandled = await unhandledRejectionsDuring(async () => {
            window.neuwoRtd = { ...snippetFields(), data: data() };
            neuwo.neuwoRtdModule.init(conf);
            expect(server.requests.length, "init should wait for the snippet").to.equal(0);
            await snippetAnswered();
          });
          expect(unhandled, "should leave no unhandled rejection").to.deep.equal([]);

          const { bidsConfig } = auction(conf);
          expect(server.requests.length, "the auction should request again").to.equal(1);
          respondOk(server.requests[0]);
          await flushPromises();

          expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
        });
      });

      [
        { name: "a snippet without a version", snippet: { group: "enriched" }, found: /no version/ },
        { name: "another version", snippet: { version: "5.0.0", url: PAGE_URL }, found: /5\.0\.0/ },
        { name: "a non-string version", snippet: { version: 4, url: PAGE_URL }, found: /4/ },
      ].forEach(({ name, snippet, found }) => {
        it(`should warn once, not adopt it and make its own request for ${name}`, async function () {
          window.neuwoRtd = { ...snippet, data: Promise.resolve({ ortb2: enrichedOrtb2() }) };
          const conf = snippetConfig();

          neuwo.neuwoRtdModule.init(conf);

          expect(server.requests.length, "init should call the Neuwo API").to.equal(1);
          expect(logWarnStub.callCount, "should warn once").to.equal(1);
          expect(logWarnStub.firstCall.args.join(" ")).to.match(/Unsupported Neuwo page snippet version/).and.to.match(found);
          expect(logWarnStub.firstCall.args.join(" ")).to.match(/4\.x snippet/);
          const { bidsConfig } = auction(conf);
          expect(server.requests.length, "the auction should wait for init's request").to.equal(1);
          respondOk(server.requests[0]);
          await flushPromises();
          expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
        });
      });

      it("should adopt another 4.x snippet version without its own request", async function () {
        window.neuwoRtd = { ...pageSnippet(PAGE_URL, snippetResponse(200, okBody())), version: "4.1.0" };
        const conf = snippetConfig();

        neuwo.neuwoRtdModule.init(conf);
        await snippetAnswered();
        const { bidsConfig } = auction(conf);
        await flushPromises();

        expect(server.requests.length, "should not call the Neuwo API").to.equal(0);
        expect(logWarnStub.called, "should not warn").to.be.false;
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      });

      it("should adopt a 4.x snippet whose data is null as no answer and ask again at the first auction", async function () {
        window.neuwoRtd = { ...snippetFields(), data: null };
        const conf = snippetConfig();

        neuwo.neuwoRtdModule.init(conf);
        await snippetAnswered();
        expect(server.requests.length, "init should not call the Neuwo API").to.equal(0);
        expect(logWarnStub.called, "should not warn").to.be.false;

        const { bidsConfig } = auction(conf);
        expect(server.requests.length, "the auction should ask").to.equal(1);
        respondOk(server.requests[0]);
        await flushPromises();
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());
      });

      it("should serve only the first auction from the snippet's answer when enableCache is false", async function () {
        window.neuwoRtd = pageSnippet(PAGE_URL, snippetResponse(200, okBody()));
        const conf = snippetConfig({ enableCache: false });

        neuwo.neuwoRtdModule.init(conf);
        await snippetAnswered();
        const { bidsConfig } = auction(conf);
        await flushPromises();
        expect(server.requests.length, "the first auction should use the snippet's answer").to.equal(0);
        expect(bidsConfig.ortb2Fragments.global).to.deep.equal(enrichedOrtb2());

        auction(conf);
        expect(server.requests.length, "the second auction should request again").to.equal(1);
      });

      [null, undefined, "x", true, ["data"], { url: PAGE_URL, version: "4.0.2" }].forEach((value) => {
        it(`should make its own request in init when window.neuwoRtd is ${JSON.stringify(value)}`, function () {
          window.neuwoRtd = value;

          expect(neuwo.neuwoRtdModule.init(snippetConfig()), "init should succeed").to.be.true;

          expect(server.requests.length, "init should call the Neuwo API").to.equal(1);
          expect(logWarnStub.called, "should not warn").to.be.false;
        });
      });

      it("should leave window.neuwoRtd unchanged", async function () {
        const snippet = pageSnippet(PAGE_URL, snippetResponse(200, okBody()));
        const data = snippet.data;
        window.neuwoRtd = snippet;
        const conf = snippetConfig();

        neuwo.neuwoRtdModule.init(conf);
        auction(conf);
        await snippetAnswered();

        expect(window.neuwoRtd).to.equal(snippet);
        expect(Object.keys(snippet)).to.deep.equal(["url", "version", "endpoint", "token", "data"]);
        expect(snippet.url).to.equal(PAGE_URL);
        expect(snippet.version).to.equal("4.0.2");
        expect(snippet.data).to.equal(data);
      });
    });
  });
});
