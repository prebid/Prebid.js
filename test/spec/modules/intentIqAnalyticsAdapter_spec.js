import { expect } from "chai";
import iiqAnalyticsAnalyticsAdapter, {
  REPORTER_ID,
  preparePayload,
  restoreReportList,
} from "modules/intentIqAnalyticsAdapter.js";
import * as utils from "src/utils.js";
import { server } from "test/mocks/xhr.js";
import { mockGptSlot } from "test/mocks/gpt.js";
import { config } from "src/config.js";
import { EVENTS } from "src/constants.js";
import * as events from "src/events.js";
import { getGlobal } from "../../../src/prebidGlobal.js";
import adapterManager from "../../../src/adapterManager.js";
import { auctionManager } from "../../../src/auctionManager.js";
import sinon from "sinon";
import {
  FIRST_PARTY_KEY,
  PREBID,
  VERSION,
  WITHOUT_IIQ,
  AB_CONFIG_SOURCE,
  GVLID,
} from "../../../libraries/intentIqConstants/intentIqConstants.js";
import * as detectBrowserUtils from "../../../libraries/intentIqUtils/detectBrowserUtils.js";
import { encryptData } from "../../../libraries/intentIqUtils/cryptionUtils.js";
import { intentIqIdSubmodule } from "modules/intentIqIdSystem.js";
import {
  getCurrentUrl,
  appendVrrefAndFui,
} from "../../../libraries/intentIqUtils/getRefferer.js";
import {
  gppDataHandler,
  uspDataHandler,
  gdprDataHandler,
  GDPR_GVLIDS,
  allConsent,
} from "../../../src/consentHandler.js";
import { getWindowTop } from '../../../src/utils.js';
import * as refererDetection from '../../../src/refererDetection.js';
import { activityParams } from '../../../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS } from '../../../src/activities/modules.js';

let getConfigStub;
let userIdConfigForTest;
const partner = 10;
const identityName = `iiq_identity_${partner}`;
const defaultIdentityObject = {
  firstPartyData: {
    pcid: "f961ffb1-a0e1-4696-a9d2-a21d815bd344",
    pcidDate: 1762527405808,
    uspString: "undefined",
    gppString: "undefined",
    gdprString: "",
    date: Date.now(),
    sCal: Date.now() - 36000,
    isOptedOut: false,
    pid: "profile",
    dbsaved: "true"
  },
  partnerData: {
    abTestUuid: "abTestUuid",
    adserverDeviceType: 1,
    clientType: 2,
    cttl: 43200000,
    date: Date.now(),
    profile: "profile",
  },
  wsrvcll: true,
  clientHints: JSON.stringify({
    0: '"Chromium";v="142", "Google Chrome";v="142", "Not_A Brand";v="99"',
    1: "?0",
    2: '"macOS"',
    3: '"arm"',
    4: '"64"',
    6: '"15.6.1"',
    7: "?0",
    8: '"Chromium";v="142.0.7444.60", "Google Chrome";v="142.0.7444.60", "Not_A Brand";v="99.0.0.0"',
  }),
};
const regionCases = [
  {
    name: 'default (no region)',
    region: undefined,
    expectedEndpoint: 'https://reports.intentiq.com/report'
  },
  {
    name: 'apac',
    region: 'apac',
    expectedEndpoint: 'https://reports-apac.intentiq.com/report'
  },
  {
    name: 'emea',
    region: 'emea',
    expectedEndpoint: 'https://reports-emea.intentiq.com/report'
  },
  {
    name: 'gdpr',
    region: 'gdpr',
    expectedEndpoint: 'https://reports-gdpr.intentiq.com/report'
  }
];
const version = VERSION;
const REPORT_ENDPOINT = "https://reports.intentiq.com/report";

const REPORT_SERVER_ADDRESS = "https://test-reports.intentiq.com/report";

const randomVal = () => Math.floor(Math.random() * 100000) + 1;

const getDefaultConfig = () => {
  return {
    partner,
    manualWinReportEnabled: false,
  };
};

const getUserConfigWithReportingServerAddress = () => [
  {
    'name': 'intentIqId',
    'params': {
      'partner': partner,
      'unpack': null,
    },
    'storage': {
      'type': 'html5',
      'name': 'intentIqId',
      'expires': 60,
      'refreshInSeconds': 14400
    }
  }
];

const getWonRequest = () => ({
  bidderCode: "pubmatic",
  width: 728,
  height: 90,
  adId: "23caeb34c55da51",
  requestId: "87615b45ca4973",
  transactionId: "5e69fd76-8c86-496a-85ce-41ae55787a50",
  auctionId: "0cbd3a43-ff45-47b8-b002-16d3946b23bf-" + randomVal(),
  mediaType: "banner",
  source: "client",
  cpm: 5,
  currency: "USD",
  ttl: 300,
  referrer: "",
  adapterCode: "pubmatic",
  originalCpm: 5,
  originalCurrency: "USD",
  responseTimestamp: 1669644710345,
  requestTimestamp: 1669644710109,
  bidder: "testbidder",
  timeToRespond: 236,
  pbLg: "5.00",
  pbMg: "5.00",
  pbHg: "5.00",
  pbAg: "5.00",
  pbDg: "5.00",
  pbCg: "",
  size: "728x90",
  status: "rendered",
});

const enableAnalyticWithSpecialOptions = (receivedOptions) => {
  iiqAnalyticsAnalyticsAdapter.disableAnalytics();
  iiqAnalyticsAnalyticsAdapter.enableAnalytics({
    provider: "iiqAnalytics",
    options: {
      ...getDefaultConfig(),
      ...receivedOptions
    },
  });
};

const getDecodedPayload = (index = 0) => {
  const url = new URL(server.requests[index].url);
  return JSON.parse(atob(JSON.parse(url.searchParams.get('payload'))[0]));
};

describe("IntentIQ tests all", function () {
  let logErrorStub;
  let getWindowSelfStub;
  let getWindowTopStub;
  let getWindowLocationStub;
  let canAccessWindowTopStub;
  let detectBrowserStub;

  // getCurrentUrl() reads the page URL from the module's own refererInfo
  function stubRefererInfo(fields) {
    const getRefererInfo = refererDetection.getRefererInfo;
    return sinon.stub(refererDetection, "getRefererInfo").callsFake((params) => ({ ...getRefererInfo(params), ...fields }));
  }
  const iiqParams = () => activityParams(MODULE_TYPE_ANALYTICS, "iiqAnalytics");

  beforeEach(function () {
    logErrorStub = sinon.stub(utils, "logError");
    sinon.stub(events, "getEvents").returns([]);

    if (config.getConfig && config.getConfig.restore) {
      config.getConfig.restore();
    }

    iiqAnalyticsAnalyticsAdapter.initOptions = {
      lsValueInitialized: false,
      partner: null,
      fpid: null,
      userGroup: null,
      currentGroup: null,
      dataInLs: null,
      eidl: null,
      lsIdsInitialized: false,
      manualWinReportEnabled: false,
      domainName: null,
    };
    iiqAnalyticsAnalyticsAdapter.enableAnalytics({
      provider: "iiqAnalytics",
      options: getDefaultConfig()
    });
    if (iiqAnalyticsAnalyticsAdapter.track.restore) {
      iiqAnalyticsAnalyticsAdapter.track.restore();
    }
    sinon.spy(iiqAnalyticsAnalyticsAdapter, "track");
    window[identityName] = utils.deepClone(defaultIdentityObject);
  });

  afterEach(function () {
    logErrorStub.restore();
    if (getConfigStub && getConfigStub.restore) getConfigStub.restore();
    if (getWindowSelfStub) getWindowSelfStub.restore();
    if (getWindowTopStub) getWindowTopStub.restore();
    if (getWindowLocationStub) getWindowLocationStub.restore();
    if (canAccessWindowTopStub) canAccessWindowTopStub.restore();
    if (detectBrowserStub) detectBrowserStub.restore();
    events.getEvents.restore();
    iiqAnalyticsAnalyticsAdapter.disableAnalytics();
    if (iiqAnalyticsAnalyticsAdapter.track.restore) {
      iiqAnalyticsAnalyticsAdapter.track.restore();
    }
    localStorage.clear();
    server.reset();
    delete window[`iiq_identity_${partner}`];
  });

  it("registers itself with the adapter manager with IntentIQ GVL ID", function () {
    const adapter = adapterManager.getAnalyticsAdapter("iiqAnalytics");
    expect(adapter).to.exist;
    expect(adapter.adapter).to.equal(iiqAnalyticsAnalyticsAdapter);
    expect(adapter.gvlid).to.equal(GVLID);
    expect(GDPR_GVLIDS.get("iiqAnalytics").gvlid).to.equal(GVLID);
  });

  it("should send POST request with payload in request body if reportMethod is POST", function () {
    enableAnalyticWithSpecialOptions({
      reportMethod: "POST",
    });
    const wonRequest = getWonRequest();

    events.emit(EVENTS.BID_WON, wonRequest);

    const request = server.requests[0];
    restoreReportList();

    const expectedData = preparePayload(wonRequest);
    const expectedPayload = `["${btoa(JSON.stringify(expectedData))}"]`;

    expect(request.method).to.equal("POST");
    expect(request.requestBody).to.equal(expectedPayload);
  });

  it("should send GET request with payload in query string if reportMethod is NOT provided", function () {
    const wonRequest = getWonRequest();

    events.emit(EVENTS.BID_WON, wonRequest);

    const request = server.requests[0];

    expect(request.method).to.equal("GET");

    const url = new URL(request.url);
    const payloadEncoded = url.searchParams.get("payload");
    const decoded = JSON.parse(atob(JSON.parse(payloadEncoded)[0]));

    restoreReportList();
    const expected = preparePayload(wonRequest);

    expect(decoded.partnerId).to.equal(expected.partnerId);
    expect(decoded.adType).to.equal(expected.adType);
    expect(decoded.prebidAuctionId).to.equal(expected.prebidAuctionId);
  });

  it("IIQ Analytical Adapter bid win report", function () {
    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com" });
    // getWindowTop() is the spec's own frame (test/helpers/windowTop.js), so getCurrentUrl() reads the stubbed frameLocation
    const expectedVrref = "http://example.com";
    events.emit(EVENTS.BID_WON, getWonRequest());

    expect(server.requests.length).to.be.above(0);
    const request = server.requests[0];
    const parsedUrl = new URL(request.url);
    const vrref = parsedUrl.searchParams.get("vrref");
    expect(request.url).to.contain(
      REPORT_ENDPOINT + "?pid=" + partner + "&mct=1"
    );
    expect(request.url).to.contain(`&jsver=${version}`);
    expect(`&vrref=${decodeURIComponent(vrref)}`).to.contain(
      `&vrref=${expectedVrref}`
    );
    expect(request.url).to.contain("&payload=");
    expect(request.url).to.contain(
      "iiqid=f961ffb1-a0e1-4696-a9d2-a21d815bd344"
    );
  });

  it("should include adType in payload when present in BID_WON event", function () {
    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com/" });
    const bidWonEvent = { ...getWonRequest(), mediaType: "video" };

    events.emit(EVENTS.BID_WON, bidWonEvent);

    const request = server.requests[0];
    const urlParams = new URL(request.url);
    const payloadEncoded = urlParams.searchParams.get("payload");
    const payloadDecoded = JSON.parse(atob(JSON.parse(payloadEncoded)[0]));

    expect(server.requests.length).to.be.above(0);
    expect(payloadDecoded).to.have.property("adType", bidWonEvent.mediaType);
  });

  it("should include adType in payload when present in reportExternalWin event", function () {
    enableAnalyticWithSpecialOptions({ manualWinReportEnabled: true });
    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com/" });
    const externalWinEvent = { cpm: 1, currency: "USD", adType: "banner" };

    events.emit(EVENTS.BID_REQUESTED);

    window[`intentIqAnalyticsAdapter_${partner}`].reportExternalWin(
      externalWinEvent
    );

    const request = server.requests[0];
    const urlParams = new URL(request.url);
    const payloadEncoded = urlParams.searchParams.get("payload");
    const payloadDecoded = JSON.parse(atob(JSON.parse(payloadEncoded)[0]));

    expect(server.requests.length).to.be.above(0);
    expect(payloadDecoded).to.have.property("adType", externalWinEvent.adType);
  });

  it("should get pos from pbjs.adUnits when BID_WON has no pos", function () {
    const pbjs = getGlobal();
    const prevAdUnits = pbjs.adUnits;

    pbjs.adUnits = Array.isArray(pbjs.adUnits) ? pbjs.adUnits : [];
    pbjs.adUnits.push({ code: "myVideoAdUnit", mediaTypes: { video: { pos: 777 } } });

    enableAnalyticWithSpecialOptions({ manualWinReportEnabled: false });

    events.emit(EVENTS.BID_WON, {
      ...getWonRequest(),
      adUnitCode: "myVideoAdUnit",
      mediaType: "video"
    });

    const request = server.requests[0];
    const payloadEncoded = new URL(request.url).searchParams.get("payload");
    const payloadDecoded = JSON.parse(atob(JSON.parse(payloadEncoded)[0]));

    expect(payloadDecoded.pos).to.equal(777);

    pbjs.adUnits = prevAdUnits;
  });

  it("should get pos from reportExternalWin when present", function () {
    enableAnalyticWithSpecialOptions({ manualWinReportEnabled: true });

    const winPos = 999;

    window[`intentIqAnalyticsAdapter_${partner}`].reportExternalWin({
      adUnitCode: "myVideoAdUnit",
      bidderCode: "appnexus",
      cpm: 1.5,
      currency: "USD",
      mediaType: "video",
      size: "300x250",
      status: "rendered",
      auctionId: "auc123",
      pos: winPos
    });

    const request = server.requests[0];
    const payloadEncoded = new URL(request.url).searchParams.get("payload");
    const payloadDecoded = JSON.parse(atob(JSON.parse(payloadEncoded)[0]));

    expect(payloadDecoded.pos).to.equal(winPos);
  });

  it("should initialize with default configurations", function () {
    expect(iiqAnalyticsAnalyticsAdapter.initOptions.lsValueInitialized).to.be
      .false;
  });

  it("should handle BID_WON event with group configuration from local storage", function () {
    window[`iiq_identity_${partner}`].firstPartyData = {
      ...window[`iiq_identity_${partner}`].firstPartyData,
      group: "B",
    };

    const expectedVrref = encodeURIComponent(`${getWindowTop().location.origin}/`);

    events.emit(EVENTS.BID_WON, getWonRequest());

    expect(server.requests.length).to.be.above(0);
    const request = server.requests[0];
    expect(request.url).to.contain(
      "https://reports.intentiq.com/report?pid=" + partner + "&mct=1"
    );
    expect(request.url).to.contain(`&jsver=${version}`);
    expect(request.url).to.contain(`&vrref=${expectedVrref}`);
  });

  it("should handle BID_WON event with default group configuration", function () {
    const spdData = "server provided data";
    const expectedSpdEncoded = encodeURIComponent(spdData);
    window[identityName].partnerData.spd = spdData;
    const wonRequest = getWonRequest();

    events.emit(EVENTS.BID_WON, wonRequest);

    expect(server.requests.length).to.be.above(0);
    const request = server.requests[0];
    restoreReportList();
    const dataToSend = preparePayload(wonRequest);
    const base64String = btoa(JSON.stringify(dataToSend));
    const payload = encodeURIComponent(JSON.stringify([base64String]));
    const expectedUrl = appendVrrefAndFui(
      REPORT_ENDPOINT +
      `?pid=${partner}&mct=1&iiqid=${defaultIdentityObject.firstPartyData.pcid}&agid=${REPORTER_ID}&jsver=${version}&source=pbjs&uh=${encodeURIComponent(window[identityName].clientHints)}&gdpr=0&spd=${expectedSpdEncoded}`,
      iiqAnalyticsAnalyticsAdapter.initOptions.domainName,
      iiqParams()
    );
    const urlWithPayload = expectedUrl + `&payload=${payload}`;

    expect(request.url).to.equal(urlWithPayload);
    expect(dataToSend.pcid).to.equal(defaultIdentityObject.firstPartyData.pcid);
  });

  it("should send CMP data in report if available", function () {
    const uspData = "1NYN";
    const gppData = { gppString: '{"key1":"value1","key2":"value2"}' };
    const gdprData = { consentString: "gdprConsent" };

    const gppStub = sinon
      .stub(gppDataHandler, "getConsentData")
      .returns(gppData);
    const uspStub = sinon
      .stub(uspDataHandler, "getConsentData")
      .returns(uspData);
    const gdprStub = sinon
      .stub(gdprDataHandler, "getConsentData")
      .returns(gdprData);

    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com/" });

    events.emit(EVENTS.BID_WON, getWonRequest());

    expect(server.requests.length).to.be.above(0);
    const request = server.requests[0];

    expect(request.url).to.contain(
      `&us_privacy=${encodeURIComponent(uspData)}`
    );
    expect(request.url).to.contain(
      `&gpp=${encodeURIComponent(gppData.gppString)}`
    );
    expect(request.url).to.contain(
      `&gdpr_consent=${encodeURIComponent(gdprData.consentString)}`
    );
    expect(request.url).to.contain(`&gdpr=1`);
    gppStub.restore();
    uspStub.restore();
    gdprStub.restore();
  });

  it("should include tcfv (TCF API version) in report when TCF CMP is detected", function () {
    const uspData = "1NYN";
    const gppData = { gppString: '{"k":"v"}' };
    const gdprData = { consentString: "gdprConsent", apiVersion: 2, gdprApplies: true };

    const gppStub = sinon.stub(gppDataHandler, "getConsentData").returns(gppData);
    const uspStub = sinon.stub(uspDataHandler, "getConsentData").returns(uspData);
    const gdprStub = sinon.stub(gdprDataHandler, "getConsentData").returns(gdprData);

    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com/" });

    events.emit(EVENTS.BID_WON, getWonRequest());

    expect(server.requests.length).to.be.above(0);
    const request = server.requests[0];
    expect(request.url).to.contain(`&gdpr_consent=${encodeURIComponent(gdprData.consentString)}`);
    expect(request.url).to.contain(`&gdpr=1`);
    expect(request.url).to.contain(`&tcfv=2`);

    gppStub.restore();
    uspStub.restore();
    gdprStub.restore();
  });

  regionCases.forEach(({ name, region, expectedEndpoint }) => {
    it(`should send request to region-specific report endpoint when region is "${name}"`, function () {
      userIdConfigForTest = getUserConfigWithReportingServerAddress();
      getConfigStub = sinon.stub(config, "getConfig");
      getConfigStub.withArgs("userSync.userIds").callsFake(() => userIdConfigForTest);

      enableAnalyticWithSpecialOptions({ region });

      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(server.requests.length).to.be.above(0);
      const request = server.requests[0];
      expect(request.url).to.contain(expectedEndpoint);
    });
  });

  it("should not send request if manualWinReportEnabled is true", function () {
    iiqAnalyticsAnalyticsAdapter.initOptions.manualWinReportEnabled = true;
    events.emit(EVENTS.BID_WON, getWonRequest());
    expect(server.requests.length).to.equal(0);
  });

  it("should handle initialization values from local storage", function () {
    window[`iiq_identity_${partner}`].actualABGroup = WITHOUT_IIQ;

    events.emit(EVENTS.BID_WON, getWonRequest());
    expect(iiqAnalyticsAnalyticsAdapter.initOptions.currentGroup).to.equal(
      WITHOUT_IIQ
    );
    expect(iiqAnalyticsAnalyticsAdapter.initOptions.fpid).to.be.not.null;
  });

  it("should handle reportExternalWin", function () {
    events.emit(EVENTS.BID_REQUESTED);
    iiqAnalyticsAnalyticsAdapter.initOptions.manualWinReportEnabled = false;
    expect(
      window[`intentIqAnalyticsAdapter_${partner}`].reportExternalWin
    ).to.be.a("function");
    expect(
      window[`intentIqAnalyticsAdapter_${partner}`].reportExternalWin({
        cpm: 1,
        currency: "USD",
      })
    ).to.equal(false);
  });

  it("should return refererInfo.frameLocation when window.self === window.top", function () {
    // Stub helper functions
    getWindowSelfStub = sinon.stub(utils, "getWindowSelf").returns(window);
    getWindowTopStub = sinon.stub(utils, "getWindowTop").returns(window);
    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com/" });

    const referrer = getCurrentUrl(iiqParams());
    expect(referrer).to.equal("http://example.com/");
  });

  it("should return refererInfo.location when window.self !== window.top and the top window is accessible", function () {
    // Stub helper functions to simulate iframe
    getWindowSelfStub = sinon.stub(utils, "getWindowSelf").returns({});
    canAccessWindowTopStub = sinon.stub(utils, "canAccessWindowTop").returns(true);
    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://frame.example/", location: "http://example.com/" });

    const referrer = getCurrentUrl(iiqParams());

    expect(referrer).to.equal("http://example.com/");
  });

  it("should return an empty string, not an iframe URL, when referer detection stops below the top window", function () {
    getWindowSelfStub = sinon.stub(utils, "getWindowSelf").returns({});
    canAccessWindowTopStub = sinon.stub(utils, "canAccessWindowTop").returns(true);
    // maxNestedIframes reached: topmostLocation is an intermediate frame and location is null
    getWindowLocationStub = stubRefererInfo({ frameLocation: "about:blank", topmostLocation: "http://frame.example/", location: null });

    expect(getCurrentUrl(iiqParams())).to.equal("");
  });

  it("should return an empty string when window.self !== window.top and the top window is not accessible", function () {
    getWindowSelfStub = sinon.stub(utils, "getWindowSelf").returns({});
    canAccessWindowTopStub = sinon.stub(utils, "canAccessWindowTop").returns(false);
    getWindowLocationStub = stubRefererInfo({ location: "http://example.com/" });

    expect(getCurrentUrl(iiqParams())).to.equal("");
  });

  it("should send only the origin as vrref when transmitPageDetail is denied", function () {
    config.setConfig({ pageDetail: { reduce: true } });
    try {
      events.emit(EVENTS.BID_WON, getWonRequest());
    } finally {
      config.setConfig({ pageDetail: { reduce: false } });
    }

    const parsedUrl = new URL(server.requests[0].url);
    expect(parsedUrl.searchParams.get("vrref")).to.equal(`${window.location.origin}/`);
    const payloadDecoded = JSON.parse(atob(JSON.parse(parsedUrl.searchParams.get("payload"))[0]));
    expect(decodeURIComponent(payloadDecoded.vrref)).to.equal(`${window.location.origin}/`);
  });

  it("should return an empty string and log an error when accessing window.top.location.href throws an error", function () {
    // Stub helper functions to simulate error
    getWindowSelfStub = sinon.stub(utils, "getWindowSelf").returns({});
    getWindowTopStub = sinon
      .stub(utils, "getWindowTop")
      .throws(new Error("Access denied"));

    const referrer = getCurrentUrl(iiqParams());
    expect(referrer).to.equal("");
    expect(logErrorStub.calledOnce).to.be.true;
    expect(logErrorStub.firstCall.args[0]).to.contain(
      "Error accessing location: Error: Access denied"
    );
  });

  it("should not send request if the browser is in blacklist (chrome)", function () {
    enableAnalyticWithSpecialOptions({
      browserBlackList: "ChrOmE"
    });
    detectBrowserStub = sinon
      .stub(detectBrowserUtils, "detectBrowser")
      .returns("chrome");

    events.emit(EVENTS.BID_WON, getWonRequest());

    expect(server.requests.length).to.equal(0);
  });

  it("should send request if the browser is not in blacklist (safari)", function () {
    enableAnalyticWithSpecialOptions({
      browserBlackList: "chrome,firefox"
    });

    detectBrowserStub = sinon
      .stub(detectBrowserUtils, "detectBrowser")
      .returns("safari");

    events.emit(EVENTS.BID_WON, getWonRequest());

    expect(server.requests.length).to.be.above(0);
    const request = server.requests[0];
    expect(request.url).to.contain(
      `https://reports.intentiq.com/report?pid=${partner}&mct=1`
    );
    expect(request.url).to.contain(`&jsver=${version}`);
    expect(request.url).to.contain(
      `&vrref=${encodeURIComponent(`${getWindowTop().location.origin}/`)}`
    );
    expect(request.url).to.contain("&payload=");
    expect(request.url).to.contain(
      "iiqid=f961ffb1-a0e1-4696-a9d2-a21d815bd344"
    );
  });

  it("should send request in reportingServerAddress no gdpr", function () {
    detectBrowserStub = sinon
      .stub(detectBrowserUtils, "detectBrowser")
      .returns("safari");
    enableAnalyticWithSpecialOptions({
      reportingServerAddress: REPORT_SERVER_ADDRESS,
      browserBlackList: "chrome,firefox"
    });

    events.emit(EVENTS.BID_WON, getWonRequest());

    expect(server.requests.length).to.be.above(0);
    const request = server.requests[0];
    expect(request.url).to.contain(REPORT_SERVER_ADDRESS);
  });

  it("should include source parameter in report URL", function () {
    events.emit(EVENTS.BID_WON, getWonRequest());
    const request = server.requests[0];

    expect(server.requests.length).to.be.above(0);
    expect(request.url).to.include(`&source=${PREBID}`);
  });

  it("should send additionalParams in report if valid and small enough", function () {
    enableAnalyticWithSpecialOptions({
      additionalParams: [
        {
          parameterName: "general",
          parameterValue: "Lee",
          destination: [0, 0, 1],
        },
      ]
    });

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];
    expect(request.url).to.include("general=Lee");
  });

  it("should include domainName in both query and payload when fullUrl is empty (cross-origin)", function () {
    const domainName = "mydomain-frame.com";

    enableAnalyticWithSpecialOptions({ domainName });

    getWindowTopStub = sinon.stub(utils, "getWindowTop").throws(new Error("cross-origin"));

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];

    // Query contain vrref=domainName
    const parsedUrl = new URL(request.url);
    const vrrefParam = parsedUrl.searchParams.get("vrref");

    // Payload contain vrref=domainName
    const payloadEncoded = parsedUrl.searchParams.get("payload");
    const payloadDecoded = JSON.parse(atob(JSON.parse(payloadEncoded)[0]));

    expect(server.requests.length).to.be.above(0);
    expect(vrrefParam).to.not.equal(null);
    expect(decodeURIComponent(vrrefParam)).to.equal(domainName);
    expect(parsedUrl.searchParams.get("fui")).to.equal("1");

    expect(payloadDecoded).to.have.property("vrref");
    expect(decodeURIComponent(payloadDecoded.vrref)).to.equal(domainName);

    restoreReportList();
  });

  it("should not send additionalParams in report if value is too large", function () {
    const longVal = "x".repeat(5000000);

    enableAnalyticWithSpecialOptions({
      additionalParams: [
        {
          parameterName: "general",
          parameterValue: longVal,
          destination: [0, 0, 1],
        },
      ]
    });

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];
    expect(request.url).not.to.include("general");
  });

  it("should include spd parameter from LS in report URL", function () {
    const spdObject = { foo: "bar", value: 42 };
    const expectedSpdEncoded = encodeURIComponent(JSON.stringify(spdObject));
    window[identityName].firstPartyData.spd =
      JSON.stringify(spdObject);
    window[identityName].partnerData.spd = spdObject;

    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com/" });

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];

    expect(server.requests.length).to.be.above(0);
    expect(request.url).to.include(`&spd=${expectedSpdEncoded}`);
  });

  it("should include spd parameter string from LS in report URL", function () {
    const spdData = "server provided data";
    const expectedSpdEncoded = encodeURIComponent(spdData);
    window[identityName].partnerData.spd = spdData;

    getWindowLocationStub = stubRefererInfo({ frameLocation: "http://example.com/" });

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];

    expect(server.requests.length).to.be.above(0);
    expect(request.url).to.include(`&spd=${expectedSpdEncoded}`);
  });

  describe("GAM prediction reporting", function () {
    function createMockGAM() {
      const listeners = {};
      return {
        cmd: [],
        pubads: () => ({
          addEventListener: (name, cb) => {
            listeners[name] = cb;
          },
        }),
        _listeners: listeners,
      };
    }

    it("should subscribe to GAM and send report on slotRenderEnded without prior bidWon", function () {
      const gam = createMockGAM();

      enableAnalyticWithSpecialOptions({
        gamObjectReference: gam
      });

      // enable subscription by LS flag
      window[`iiq_identity_${partner}`].partnerData.gpr = true;

      // provide recent auctionEnd with matching bid to enrich payload
      events.getEvents.restore();
      sinon.stub(events, "getEvents").returns([
        {
          eventType: "auctionEnd",
          args: {
            auctionId: "auc-1",
            adUnitCodes: ["ad-unit-1"],
            bidsReceived: [
              {
                bidder: "pubmatic",
                adUnitCode: "ad-unit-1",
                cpm: 1,
                currency: "USD",
                originalCpm: 1,
                originalCurrency: "USD",
                status: "rendered",
              },
            ],
          },
        },
      ]);

      // trigger adapter to subscribe
      events.emit(EVENTS.BID_REQUESTED);

      // execute GAM cmd to register listener
      gam.cmd.forEach((fn) => fn());

      // simulate slotRenderEnded
      const slot = mockGptSlot(
        { hb_bidder: "pubmatic", hb_adid: "ad123" },
        {
          getSlotElementId: () => "ad-unit-1",
          getAdUnitPath: () => "/123/foo",
        }
      );
      if (gam._listeners["slotRenderEnded"]) {
        gam._listeners["slotRenderEnded"]({ isEmpty: false, slot });
      }

      expect(server.requests.length).to.be.above(0);
    });

    it("should NOT send report if a matching bidWon already exists", function () {
      const gam = createMockGAM();

      enableAnalyticWithSpecialOptions({
        gamObjectReference: gam
      });
      window[`iiq_identity_${partner}`].partnerData.gpr = true;

      // provide prior bidWon matching placementId and hb_adid
      events.getEvents.restore();
      sinon
        .stub(events, "getEvents")
        .returns([
          { eventType: "bidWon", args: { adId: "ad123" }, id: "ad-unit-1" },
        ]);

      events.emit(EVENTS.BID_REQUESTED);
      gam.cmd.forEach((fn) => fn());

      const slot = mockGptSlot(
        { hb_bidder: "pubmatic", hb_adid: "ad123" },
        {
          getSlotElementId: () => "ad-unit-1",
          getAdUnitPath: () => "/123/foo",
        }
      );

      expect(gam._listeners["slotRenderEnded"]).to.be.a("function");
      const initialRequests = server.requests.length;
      gam._listeners["slotRenderEnded"]({ isEmpty: false, slot });
      expect(server.requests.length).to.equal(initialRequests);
    });
  });

  const testCasesVrref = [
    {
      description: "domainName matches window.top.location.href",
      getWindowSelf: {},
      getWindowTop: { location: { href: "http://example.com/page" } },
      getWindowLocation: { href: "http://example.com/page" },
      domainName: "example.com",
      expectedVrref: encodeURIComponent("http://example.com/page"),
      shouldContainFui: false,
    },
    {
      description: "domainName does not match window.top.location.href",
      getWindowSelf: {},
      getWindowTop: { location: { href: "http://anotherdomain.com/page" } },
      getWindowLocation: { href: "http://anotherdomain.com/page" },
      domainName: "example.com",
      expectedVrref: encodeURIComponent("example.com"),
      shouldContainFui: false,
    },
    {
      description: "domainName is missing, only fui=1 is returned",
      getWindowSelf: {},
      getWindowTop: { location: { href: "" } },
      getWindowLocation: { href: "" },
      domainName: null,
      expectedVrref: "",
      shouldContainFui: true,
    },
    {
      description: "domainName is missing",
      getWindowSelf: {},
      getWindowTop: { location: { href: "http://example.com/page" } },
      getWindowLocation: { href: "http://example.com/page" },
      domainName: null,
      expectedVrref: encodeURIComponent("http://example.com/page"),
      shouldContainFui: false,
    },
  ];

  testCasesVrref.forEach(
    ({
      description,
      getWindowSelf,
      getWindowTop,
      getWindowLocation,
      domainName,
      expectedVrref,
      shouldContainFui,
    }) => {
      it(`should append correct vrref when ${description}`, function () {
        getWindowSelfStub = sinon
          .stub(utils, "getWindowSelf")
          .returns(getWindowSelf);
        getWindowTopStub = sinon
          .stub(utils, "getWindowTop")
          .returns(getWindowTop);
        canAccessWindowTopStub = sinon.stub(utils, "canAccessWindowTop").returns(true);
        getWindowLocationStub = stubRefererInfo({ location: getWindowTop.location.href, frameLocation: getWindowLocation.href });

        const url = "https://reports.intentiq.com/report?pid=10";
        const modifiedUrl = appendVrrefAndFui(url, domainName, iiqParams());
        const urlObj = new URL(modifiedUrl);

        const vrref = encodeURIComponent(
          urlObj.searchParams.get("vrref") || ""
        );
        const fui = urlObj.searchParams.get("fui");

        expect(vrref).to.equal(expectedVrref);
        expect(urlObj.searchParams.has("fui")).to.equal(shouldContainFui);
        if (shouldContainFui) {
          expect(fui).to.equal("1");
        }
      });
    }
  );

  const adUnitConfigTests = [
    {
      adUnitConfig: 1,
      description: "should extract adUnitCode first (adUnitConfig = 1)",
      event: { adUnitCode: "adUnitCode-123", placementId: "placementId-456" },
      expectedPlacementId: "adUnitCode-123",
    },
    {
      adUnitConfig: 1,
      description:
        "should extract placementId if there is no adUnitCode (adUnitConfig = 1)",
      event: { placementId: "placementId-456" },
      expectedPlacementId: "placementId-456",
    },
    {
      adUnitConfig: 2,
      description: "should extract placementId first (adUnitConfig = 2)",
      event: { adUnitCode: "adUnitCode-123", placementId: "placementId-456" },
      expectedPlacementId: "placementId-456",
    },
    {
      adUnitConfig: 2,
      description:
        "should extract adUnitCode if there is no placementId (adUnitConfig = 2)",
      event: { adUnitCode: "adUnitCode-123" },
      expectedPlacementId: "adUnitCode-123",
    },
    {
      adUnitConfig: 3,
      description: "should extract only adUnitCode (adUnitConfig = 3)",
      event: { adUnitCode: "adUnitCode-123", placementId: "placementId-456" },
      expectedPlacementId: "adUnitCode-123",
    },
    {
      adUnitConfig: 4,
      description: "should extract only placementId (adUnitConfig = 4)",
      event: { adUnitCode: "adUnitCode-123", placementId: "placementId-456" },
      expectedPlacementId: "placementId-456",
    },
    {
      adUnitConfig: 1,
      description:
        "should return empty placementId if neither adUnitCode or placementId exist",
      event: {},
      expectedPlacementId: "",
    },
    {
      adUnitConfig: 1,
      description:
        "should extract placementId from params array if no top-level adUnitCode or placementId exist (adUnitConfig = 1)",
      event: {
        params: [{ someKey: "value" }, { placementId: "nested-placementId" }],
      },
      expectedPlacementId: "nested-placementId",
    },
  ];

  adUnitConfigTests.forEach(
    ({ adUnitConfig, description, event, expectedPlacementId }) => {
      it(description, function () {
        enableAnalyticWithSpecialOptions({ adUnitConfig });

        const testEvent = { ...getWonRequest(), ...event };
        events.emit(EVENTS.BID_WON, testEvent);

        const request = server.requests[0];
        const urlParams = new URL(request.url);
        const encodedPayload = urlParams.searchParams.get("payload");
        const decodedPayload = JSON.parse(atob(JSON.parse(encodedPayload)[0]));

        expect(server.requests.length).to.be.above(0);
        expect(encodedPayload).to.exist;
        expect(decodedPayload).to.have.property(
          "placementId",
          expectedPlacementId
        );
      });
    }
  );

  it("should include ABTestingConfigurationSource in payload when provided", function () {
    const ABTestingConfigurationSource = "percentage";
    enableAnalyticWithSpecialOptions({ ABTestingConfigurationSource });

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];
    const urlParams = new URL(request.url);
    const encodedPayload = urlParams.searchParams.get("payload");
    const decodedPayload = JSON.parse(atob(JSON.parse(encodedPayload)[0]));

    expect(server.requests.length).to.be.above(0);
    expect(decodedPayload).to.have.property(
      "ABTestingConfigurationSource",
      ABTestingConfigurationSource
    );
  });

  it("should not include ABTestingConfigurationSource in payload when not provided", function () {
    enableAnalyticWithSpecialOptions({});

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];
    const urlParams = new URL(request.url);
    const encodedPayload = urlParams.searchParams.get("payload");
    const decodedPayload = JSON.parse(atob(JSON.parse(encodedPayload)[0]));

    expect(server.requests.length).to.be.above(0);
    expect(decodedPayload).to.not.have.property("ABTestingConfigurationSource");
  });

  it("should use group from provided options when ABTestingConfigurationSource is 'group'", function () {
    const providedGroup = WITHOUT_IIQ;
    // Ensure actualABGroup is not set so group from options is used
    delete window[`iiq_identity_${partner}`].actualABGroup;

    enableAnalyticWithSpecialOptions({
      group: providedGroup,
      ABTestingConfigurationSource: AB_CONFIG_SOURCE.GROUP,
    });

    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];
    const urlParams = new URL(request.url);
    const encodedPayload = urlParams.searchParams.get("payload");
    const decodedPayload = JSON.parse(atob(JSON.parse(encodedPayload)[0]));

    expect(server.requests.length).to.be.above(0);
    // Verify that the group from options is used in the payload
    expect(decodedPayload).to.have.property("abGroup", providedGroup);
  });

  it("should include partnerAuctionId in query params and payload if provided by partner (GET)", function () {
    const partnerAuctionId = "TEST-PAUCID-123";
    enableAnalyticWithSpecialOptions({
      manualWinReportEnabled: true,
      reportMethod: "GET"
    });

    window[`intentIqAnalyticsAdapter_${partner}`].reportExternalWin({
      cpm: 1,
      currency: "USD",
      adType: "banner",
      partnerAuctionId
    });

    const request = server.requests[0];
    const url = new URL(request.url);
    const paucidParam = url.searchParams.get("paucid");
    const payloadEncoded = url.searchParams.get("payload");
    const payloadDecoded = JSON.parse(
      atob(JSON.parse(payloadEncoded)[0])
    );

    expect(payloadEncoded).to.be.a('string');
    expect(JSON.parse(paucidParam)).to.deep.equal([partnerAuctionId]);
    expect(payloadDecoded.partnerAuctionId).to.equal(partnerAuctionId);
  });

  it("should include partnerAuctionId in query params and payload if provided by partner (POST)", function () {
    const partnerAuctionId = "TEST-PAUCID-123";
    enableAnalyticWithSpecialOptions({
      manualWinReportEnabled: true,
      reportMethod: "POST"
    });

    window[`intentIqAnalyticsAdapter_${partner}`].reportExternalWin({
      cpm: 1,
      currency: "USD",
      adType: "banner",
      partnerAuctionId
    });

    const request = server.requests[0];
    const url = new URL(request.url);
    const paucidParam = url.searchParams.get("paucid");
    const bodyArray = JSON.parse(request.requestBody);
    const payloadDecoded = JSON.parse(atob(bodyArray[0]));

    expect(request.requestBody).to.be.a('string');
    expect(JSON.parse(paucidParam)).to.deep.equal([partnerAuctionId]);
    expect(payloadDecoded.partnerAuctionId).to.equal(partnerAuctionId);
  });

  it('should include abPercentage and userPercentage in payload when set in global identity object', function () {
    window[identityName].abPercentage = 70;
    window[identityName].userProvidedAbPercentage = 70;
    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];
    const url = new URL(request.url);
    const decoded = JSON.parse(atob(JSON.parse(url.searchParams.get('payload'))[0]));

    expect(decoded.abPercentage).to.equal(70);
    expect(decoded.userPercentage).to.equal(70);
  });

  it('should include abPercentage but not userPercentage in payload when abPercentage is set but user did not provide it', function () {
    window[identityName].abPercentage = 95;
    window[identityName].userProvidedAbPercentage = undefined;
    events.emit(EVENTS.BID_WON, getWonRequest());

    const request = server.requests[0];
    const url = new URL(request.url);
    const decoded = JSON.parse(atob(JSON.parse(url.searchParams.get('payload'))[0]));

    expect(decoded.abPercentage).to.equal(95);
    expect(decoded).to.not.have.property('userPercentage');
  });

  describe('rtt (request round-trip time)', function () {
    it('should report rtt 0 when VR was not called in this session even if partnerData from LS has rrtt', function () {
      window[identityName].partnerData.rrtt = 123;
      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(getDecodedPayload().rtt).to.equal(0);
    });

    it('should report rtt from the identity global object when VR was called in this session', function () {
      window[identityName].partnerData.rrtt = 123;
      window[identityName].rrtt = 250;
      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(getDecodedPayload().rtt).to.equal(250);
    });

    it('rtt -1 reported on timeout', function () {
      window[identityName].rrtt = -1;
      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(getDecodedPayload().rtt).to.equal(-1);
    });

    it('should report rtt 0 when the identity global object is missing', function () {
      delete window[identityName];
      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(getDecodedPayload().rtt).to.equal(0);
    });
  });

  describe('identity removed after a report in the same session', function () {
    let installedModules;

    beforeEach(function () {
      // With the ID module configured, the adapter must not fall back to a first-party ID of its own.
      installedModules = getGlobal().installedModules;
      getGlobal().installedModules = [...installedModules, 'intentIqIdSystem'];
      getConfigStub = sinon.stub(config, 'getConfig').callThrough();
      getConfigStub.withArgs('userSync.userIds').returns([{ name: 'intentIqId' }]);
      Object.assign(window[identityName], {
        rrtt: 250,
        eidt: 1700000000000,
        eidl: 3,
        abPercentage: 80,
        userProvidedAbPercentage: 80
      });
      window[identityName].partnerData.siteId = 77;
      window[identityName].partnerData.data = 'encrypted';
    });

    afterEach(function () {
      getGlobal().installedModules = installedModules;
    });

    it('does not reuse the identity data of the earlier report', function () {
      events.emit(EVENTS.BID_WON, getWonRequest());
      const first = getDecodedPayload(0);
      expect(first.pcid).to.equal(defaultIdentityObject.firstPartyData.pcid);
      expect(first.clientType).to.equal(2);
      expect(new URL(server.requests[0].url).searchParams.get('iiqid')).to.equal(defaultIdentityObject.firstPartyData.pcid);

      delete window[identityName];
      events.emit(EVENTS.BID_WON, getWonRequest());

      const url = new URL(server.requests[1].url);
      expect(url.searchParams.has('iiqid')).to.be.false;
      expect(url.searchParams.get('uh')).to.equal('');
      const second = getDecodedPayload(1);
      expect(second.terminationCause).to.equal(-1);
      expect(second).to.not.have.property('pcid');
      expect(second).to.not.have.property('profile');
      expect(second).to.not.have.property('abTestUuid');
      expect(second).to.not.have.property('abPercentage');
      expect(second).to.not.have.property('userPercentage');
      expect(second.idls).to.equal(false);
      expect(second.aeidln).to.equal(-1);
      expect(second.clientType).to.equal(null);
      expect(second.sid).to.equal(null);
      expect(second.wsrvcll).to.equal(false);
      expect(second.rtt).to.equal(0);
      expect(second.eidt).to.equal(null);
    });
  });

  // Stubs auctionManager.index.getAuction for the enclosing describe; returns a setter for an auction's start time
  const stubAuctionStartTimes = () => {
    let getAuctionStub;
    beforeEach(function () {
      getAuctionStub = sinon.stub(auctionManager.index, 'getAuction');
    });
    afterEach(function () {
      getAuctionStub.restore();
    });
    return (auctionId, timestamp) =>
      getAuctionStub.withArgs({ auctionId }).returns({ getAuctionStart: () => timestamp });
  };

  describe('first-party ID without the ID module (manageFirstPartyId)', function () {
    const PCID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    let installedModules;
    let consentStub;

    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const stored = (key = FIRST_PARTY_KEY) => JSON.parse(localStorage.getItem(key));
    const at46Requests = () => server.requests.filter(r => r.url.includes('at=46'));
    const reportRequests = () => server.requests.filter(r => r.url.includes('/report?'));
    const reportIiqid = () => new URL(reportRequests().at(-1).url).searchParams.get('iiqid');
    const gdprConsent = (consentString) => ({ gdpr: { gdprApplies: true, consentString }, usp: null, gpp: null });

    async function start(options = {}) {
      enableAnalyticWithSpecialOptions({ manageFirstPartyId: true, ...options });
      await allConsent.promise;
      await flush();
    }

    beforeEach(function () {
      installedModules = getGlobal().installedModules;
      getGlobal().installedModules = installedModules.filter(m => m !== 'intentIqIdSystem');
      consentStub = sinon.stub(allConsent, 'getConsentData').returns({ gdpr: null, usp: null, gpp: null });
      delete window[identityName];
      localStorage.clear();
    });

    afterEach(function () {
      getGlobal().installedModules = installedModules;
      consentStub.restore();
    });

    it('is off by default: no storage, no request and no pcid in the report', async function () {
      consentStub.returns(gdprConsent('tcf-1'));
      await start({ manageFirstPartyId: undefined });

      events.emit(EVENTS.BID_WON, getWonRequest());
      expect(localStorage.getItem(FIRST_PARTY_KEY)).to.equal(null);
      expect(at46Requests()).to.have.length(0);
      expect(reportIiqid()).to.equal(null);
    });

    it('does not read a stored pcid when off', async function () {
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1 }));
      await start({ manageFirstPartyId: false });

      events.emit(EVENTS.BID_WON, getWonRequest());
      expect(reportIiqid()).to.equal(null);
    });

    it('does nothing when analytics is disabled before consent resolves', async function () {
      consentStub.returns(gdprConsent('tcf-1'));
      enableAnalyticWithSpecialOptions({ manageFirstPartyId: true });
      iiqAnalyticsAnalyticsAdapter.disableAnalytics();
      await allConsent.promise;
      await flush();

      expect(localStorage.getItem(FIRST_PARTY_KEY)).to.equal(null);
      expect(at46Requests()).to.have.length(0);
    });

    it('creates a pcid, stores it and reports it', async function () {
      await start();
      const fpd = stored();
      expect(fpd.pcid).to.match(PCID_RE);
      expect(fpd.pcidDate).to.be.a('number');

      events.emit(EVENTS.BID_WON, getWonRequest());
      expect(reportIiqid()).to.equal(fpd.pcid);
      expect(getDecodedPayload(server.requests.indexOf(reportRequests().at(-1))).pcid).to.equal(fpd.pcid);
      expect(at46Requests()).to.have.length(0);
    });

    it('reuses the stored pcid', async function () {
      localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1700000000000 }));
      await start();

      events.emit(EVENTS.BID_WON, getWonRequest());
      expect(reportIiqid()).to.equal('stored-pcid');
      expect(stored().pcid).to.equal('stored-pcid');
    });

    it('creates the pcid on the first win when consent has not resolved yet', function () {
      enableAnalyticWithSpecialOptions({ manageFirstPartyId: true });
      events.emit(EVENTS.BID_WON, getWonRequest());
      expect(reportIiqid()).to.match(PCID_RE);
      expect(reportIiqid()).to.equal(stored().pcid);
    });

    it('uses the partner key with siloEnabled and writes no other key', async function () {
      await start({ siloEnabled: true });
      expect(stored(`${FIRST_PARTY_KEY}_p_${partner}`).pcid).to.match(PCID_RE);
      expect(localStorage.getItem(FIRST_PARTY_KEY)).to.equal(null);
      expect(localStorage.getItem(`${FIRST_PARTY_KEY}_${partner}`)).to.equal(null);
    });

    it('does nothing when the ID module is installed and configured', async function () {
      getGlobal().installedModules = [...installedModules, 'intentIqIdSystem'];
      getConfigStub = sinon.stub(config, 'getConfig').callThrough();
      getConfigStub.withArgs('userSync.userIds').returns([{ name: 'intentIqId' }]);
      consentStub.returns(gdprConsent('tcf'));
      await start();

      events.emit(EVENTS.BID_WON, getWonRequest());
      expect(localStorage.getItem(FIRST_PARTY_KEY)).to.equal(null);
      expect(at46Requests()).to.have.length(0);
      expect(reportIiqid()).to.equal(null);
    });

    it('still runs when the config lists intentIqId but the module is not installed', async function () {
      getConfigStub = sinon.stub(config, 'getConfig').callThrough();
      getConfigStub.withArgs('userSync.userIds').returns([{ name: 'intentIqId' }]);
      await start();
      expect(stored().pcid).to.match(PCID_RE);
    });

    it('does nothing while the identity global exists', async function () {
      window[identityName] = utils.deepClone(defaultIdentityObject);
      await start();
      expect(localStorage.getItem(FIRST_PARTY_KEY)).to.equal(null);
      expect(at46Requests()).to.have.length(0);
    });

    describe('opt-out status request (at=46)', function () {
      it('keeps a new GDPR user\'s pcid out of storage until the server answers', async function () {
        consentStub.returns(gdprConsent('tcf-1'));
        await start({ region: 'gdpr' });

        expect(stored().pcid).to.equal(undefined);
        expect(stored().isOptedOut).to.equal(true);

        const [request] = at46Requests();
        expect(request).to.exist;
        expect(request.method).to.equal('GET');
        expect(request.withCredentials).to.equal(true);
        expect(request.url).to.contain('https://api-gdpr.intentiq.com/profiles_engine/ProfilesEngineServlet?at=46&mi=10&dpi=' + partner + '&pt=17&dpn=1');
        const params = new URL(request.url).searchParams;
        expect(params.get('iiqpcid')).to.match(PCID_RE);
        expect(params.get('gdpr_consent')).to.equal('tcf-1');
        expect(params.get('gdpr')).to.equal('1');
        expect(params.get('jsver')).to.equal(String(VERSION));
        expect(params.get('source')).to.equal(PREBID);

        events.emit(EVENTS.BID_WON, getWonRequest());
        expect(reportIiqid()).to.equal(params.get('iiqpcid'));

        request.respond(200, {}, JSON.stringify({ isOptedOut: false }));
        const fpd = stored();
        expect(fpd.pcid).to.equal(params.get('iiqpcid'));
        expect(fpd.isOptedOut).to.equal(false);
        expect(fpd.sCal).to.be.a('number');
        expect(fpd.gdprString).to.equal('tcf-1');
      });

      it('never stores the pcid of an opted-out user, and still reports it', async function () {
        consentStub.returns(gdprConsent('tcf-1'));
        await start();
        const [request] = at46Requests();
        const pcid = new URL(request.url).searchParams.get('iiqpcid');

        request.respond(200, {}, JSON.stringify({ isOptedOut: true }));
        expect(stored().pcid).to.equal(undefined);
        expect(stored().isOptedOut).to.equal(true);
        expect(stored().sCal).to.be.a('number');

        events.emit(EVENTS.BID_WON, getWonRequest());
        expect(reportIiqid()).to.equal(pcid);
      });

      it('removes a stored pcid when the user opts out', async function () {
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1, isOptedOut: false, sCal: 1, gdprString: 'old' }));
        consentStub.returns(gdprConsent('new'));
        await start();

        at46Requests()[0].respond(200, {}, JSON.stringify({ isOptedOut: true }));
        expect(stored().pcid).to.equal(undefined);
        expect(stored().isOptedOut).to.equal(true);
      });

      it('makes a new pcid on the next page view of an opted-out user without asking again', async function () {
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ isOptedOut: true, sCal: 1, gdprString: 'tcf-1' }));
        consentStub.returns(gdprConsent('tcf-1'));
        await start();

        expect(at46Requests()).to.have.length(0);
        expect(stored().pcid).to.equal(undefined);
        events.emit(EVENTS.BID_WON, getWonRequest());
        expect(reportIiqid()).to.match(PCID_RE);
      });

      it('asks again when the consent string changes', async function () {
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1, isOptedOut: false, sCal: 1, gdprString: 'old' }));
        consentStub.returns(gdprConsent('new'));
        await start();

        expect(at46Requests()).to.have.length(1);
        expect(stored().gdprString).to.equal('old');
        expect(stored().pcid).to.equal('stored-pcid');

        at46Requests()[0].respond(200, {}, JSON.stringify({ isOptedOut: false }));
        expect(stored().gdprString).to.equal('new');
      });

      it('asks when the GPP string changes without GDPR', async function () {
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1 }));
        consentStub.returns({ gdpr: null, usp: null, gpp: { gppString: 'gpp-1' } });
        await start();

        expect(at46Requests()).to.have.length(1);
        expect(new URL(at46Requests()[0].url).searchParams.get('gpp')).to.equal('gpp-1');
        expect(stored().pcid).to.equal('stored-pcid');

        at46Requests()[0].respond(200, {}, JSON.stringify({ isOptedOut: false }));
        expect(stored().gppString).to.equal('gpp-1');
      });

      it('does not ask when the consent strings are unchanged and already answered', async function () {
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1, isOptedOut: false, sCal: 1, gdprString: 'tcf-1' }));
        consentStub.returns(gdprConsent('tcf-1'));
        await start();
        expect(at46Requests()).to.have.length(0);
      });

      describe('when consent changes while the page is open', function () {
        it('asks again on the next auction, and removes the pcid on an opt-out', async function () {
          consentStub.returns(gdprConsent('tcf-1'));
          await start();
          at46Requests()[0].respond(200, {}, JSON.stringify({ isOptedOut: false }));
          const pcid = stored().pcid;
          expect(pcid).to.match(PCID_RE);

          consentStub.returns(gdprConsent('tcf-2'));
          events.emit(EVENTS.BID_REQUESTED);

          expect(at46Requests()).to.have.length(2);
          expect(new URL(at46Requests()[1].url).searchParams.get('gdpr_consent')).to.equal('tcf-2');

          at46Requests()[1].respond(200, {}, JSON.stringify({ isOptedOut: true }));
          expect(stored().pcid).to.equal(undefined);
          expect(stored().isOptedOut).to.equal(true);
          expect(stored().gdprString).to.equal('tcf-2');
        });

        it('asks again on a win after a GPP change', async function () {
          localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1 }));
          await start();
          expect(at46Requests()).to.have.length(0);

          consentStub.returns({ gdpr: null, usp: null, gpp: { gppString: 'gpp-1' } });
          events.emit(EVENTS.BID_WON, getWonRequest());

          expect(at46Requests()).to.have.length(1);
          expect(new URL(at46Requests()[0].url).searchParams.get('gpp')).to.equal('gpp-1');
        });

        it('does not ask again while consent is unchanged, even before the first answer', async function () {
          consentStub.returns(gdprConsent('tcf-1'));
          await start();
          events.emit(EVENTS.BID_REQUESTED);
          events.emit(EVENTS.BID_WON, getWonRequest());
          events.emit(EVENTS.BID_REQUESTED);
          expect(at46Requests()).to.have.length(1);
        });

        it('ignores the answer for the earlier consent string', async function () {
          consentStub.returns(gdprConsent('tcf-1'));
          await start();
          consentStub.returns(gdprConsent('tcf-2'));
          events.emit(EVENTS.BID_REQUESTED);
          const [first, second] = at46Requests();

          first.respond(200, {}, JSON.stringify({ isOptedOut: false }));
          expect(stored().pcid).to.equal(undefined);
          expect(stored().sCal).to.equal(undefined);

          second.respond(200, {}, JSON.stringify({ isOptedOut: false }));
          expect(stored().pcid).to.match(PCID_RE);
          expect(stored().gdprString).to.equal('tcf-2');
        });
      });

      it('retries on the next page view after a failed request', async function () {
        consentStub.returns(gdprConsent('tcf-1'));
        await start();
        at46Requests()[0].respond(500, {}, '');

        expect(stored().pcid).to.equal(undefined);
        expect(stored().sCal).to.equal(undefined);
        expect(logErrorStub.calledWith('IIQ ANALYTICS -> AT46 request failed')).to.equal(true);

        server.reset();
        await start();
        expect(at46Requests()).to.have.length(1);
      });

      it('keeps the old consent strings after a failed request, and asks again on the next page', async function () {
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1, isOptedOut: false, sCal: 1, gdprString: 'old' }));
        consentStub.returns(gdprConsent('new'));
        await start();
        at46Requests()[0].respond(500, {}, '');

        expect(stored().gdprString).to.equal('old');
        expect(stored().sCal).to.equal(1);

        server.reset();
        await start();
        expect(at46Requests()).to.have.length(1);
        expect(new URL(at46Requests()[0].url).searchParams.get('gdpr_consent')).to.equal('new');
      });

      it('does not ask again on the same page after a failed request', async function () {
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'stored-pcid', pcidDate: 1, isOptedOut: false, sCal: 1, gdprString: 'old' }));
        consentStub.returns(gdprConsent('new'));
        await start();
        at46Requests()[0].respond(500, {}, '');

        events.emit(EVENTS.BID_REQUESTED);
        events.emit(EVENTS.BID_WON, getWonRequest());
        expect(at46Requests()).to.have.length(1);
      });

      it('ignores an answer without isOptedOut', async function () {
        consentStub.returns(gdprConsent('tcf-1'));
        await start();
        at46Requests()[0].respond(200, {}, 'not json');
        expect(stored().pcid).to.equal(undefined);
        expect(stored().sCal).to.equal(undefined);
      });

      it('ignores an answer that arrives after the adapter was restarted', async function () {
        consentStub.returns(gdprConsent('tcf-1'));
        await start();
        const [request] = at46Requests();

        iiqAnalyticsAnalyticsAdapter.disableAnalytics();
        localStorage.clear();
        request.respond(200, {}, JSON.stringify({ isOptedOut: false }));
        expect(localStorage.getItem(FIRST_PARTY_KEY)).to.equal(null);
      });
    });
  });

  describe('ast (auction start time)', function () {
    const setAuctionStart = stubAuctionStartTimes();

    it('ast equals the auction start from auctionManager for the won auction', function () {
      const wonRequest = getWonRequest();
      setAuctionStart(wonRequest.auctionId, 1700000000123);
      events.emit(EVENTS.BID_WON, wonRequest);

      expect(getDecodedPayload().ast).to.equal(1700000000123);
    });

    it('ast is taken from auctionManager, not from AUCTION_INIT', function () {
      const wonRequest = getWonRequest();
      setAuctionStart(wonRequest.auctionId, 1700000000123);
      events.emit(EVENTS.AUCTION_INIT, { auctionId: wonRequest.auctionId, timestamp: 1700000000999 });
      events.emit(EVENTS.BID_WON, wonRequest);

      expect(getDecodedPayload().ast).to.equal(1700000000123);
    });

    it('ast is 0 for untracked auction', function () {
      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(getDecodedPayload().ast).to.equal(0);
    });

    it('each of two auctions reports its own ast', function () {
      const firstWon = getWonRequest();
      const secondWon = { ...getWonRequest(), auctionId: firstWon.auctionId + '-second' };
      setAuctionStart(firstWon.auctionId, 1700000000100);
      setAuctionStart(secondWon.auctionId, 1700000000200);
      events.emit(EVENTS.BID_WON, secondWon);
      events.emit(EVENTS.BID_WON, firstWon);

      expect(getDecodedPayload(0).ast).to.equal(1700000000200);
      expect(getDecodedPayload(1).ast).to.equal(1700000000100);
    });
  });

  describe('eidt (eids read time)', function () {
    it('eidt sent in report from the identity global object', function () {
      window[identityName].eidt = 1700000000050;
      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(getDecodedPayload().eidt).to.equal(1700000000050);
    });

    it('eidt sent as null when eids were not available yet', function () {
      events.emit(EVENTS.BID_WON, getWonRequest());

      const payload = getDecodedPayload();
      expect(payload).to.have.property('eidt');
      expect(payload.eidt).to.equal(null);
    });
  });

  describe('hadEids', function () {
    const AUCTION_START = 1700000000100;
    const setAuctionStart = stubAuctionStartTimes();
    const emitTrackedWin = () => {
      const wonRequest = getWonRequest();
      setAuctionStart(wonRequest.auctionId, AUCTION_START);
      events.emit(EVENTS.BID_WON, wonRequest);
    };

    it('hadEids true when eidt <= ast', function () {
      window[identityName].eidt = AUCTION_START;
      emitTrackedWin();

      expect(getDecodedPayload().hadEids).to.equal(true);
    });

    it('hadEids false when eidt > ast', function () {
      window[identityName].eidt = AUCTION_START + 1;
      emitTrackedWin();

      expect(getDecodedPayload().hadEids).to.equal(false);
    });

    it('hadEids false when eidt is null', function () {
      emitTrackedWin();

      expect(getDecodedPayload().hadEids).to.equal(false);
    });

    it('hadEids per auction with eidt between two asts', function () {
      const firstWon = getWonRequest();
      const secondWon = { ...getWonRequest(), auctionId: firstWon.auctionId + '-second' };
      window[identityName].eidt = AUCTION_START + 100;
      setAuctionStart(firstWon.auctionId, AUCTION_START);
      setAuctionStart(secondWon.auctionId, AUCTION_START + 200);
      events.emit(EVENTS.BID_WON, firstWon);
      events.emit(EVENTS.BID_WON, secondWon);

      expect(getDecodedPayload(0).hadEids).to.equal(false);
      expect(getDecodedPayload(1).hadEids).to.equal(true);
    });

    it('hadEids undefined when auction untracked', function () {
      window[identityName].eidt = AUCTION_START;
      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(getDecodedPayload()).to.not.have.property('hadEids');
    });
  });

  describe('ast/hadEids for manual win (reportExternalWin)', function () {
    const AUCTION_START = 1700000000100;
    const AUCTION_ID = 'manual-win-auction';
    const setAuctionStart = stubAuctionStartTimes();

    beforeEach(function () {
      enableAnalyticWithSpecialOptions({ manualWinReportEnabled: true });
      setAuctionStart(AUCTION_ID, AUCTION_START);
    });

    const reportManualWin = (auctionId) => {
      window[`intentIqAnalyticsAdapter_${partner}`].reportExternalWin({ cpm: 1, currency: 'USD', prebidAuctionId: auctionId });
    };

    it('ast is the auction start from auctionManager and hadEids is computed', function () {
      window[identityName].eidt = AUCTION_START;
      reportManualWin(AUCTION_ID);

      const payload = getDecodedPayload();
      expect(payload.ast).to.equal(AUCTION_START);
      expect(payload.hadEids).to.equal(true);
    });

    it('hadEids false when eids came after the auction start from auctionManager', function () {
      window[identityName].eidt = AUCTION_START + 1;
      reportManualWin(AUCTION_ID);

      const payload = getDecodedPayload();
      expect(payload.ast).to.equal(AUCTION_START);
      expect(payload.hadEids).to.equal(false);
    });

    it('unknown auctionId: ast 0 and no hadEids', function () {
      window[identityName].eidt = AUCTION_START;
      reportManualWin('unknown-auction');

      const payload = getDecodedPayload();
      expect(payload.ast).to.equal(0);
      expect(payload).to.not.have.property('hadEids');
    });
  });

  describe('eidl (eids length)', function () {
    it('eidl reported from window global', function () {
      window[identityName].eidl = 3;
      events.emit(EVENTS.BID_WON, getWonRequest());

      const payload = getDecodedPayload();
      expect(payload.aeidln).to.equal(3);
      expect(payload.idls).to.equal(true);
    });

    describe('LS-only page (getId without VR call -> BID_WON)', function () {
      const lsEids = [{ source: 'a.com', uids: [{ id: '1' }] }, { source: 'b.com', uids: [{ id: '2' }] }];
      let clock;

      const runLsOnlyGetId = (extraPartnerData = {}) => {
        const now = Date.now();
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'test_pcid', pcidDate: now, sCal: now }));
        localStorage.setItem(FIRST_PARTY_KEY + '_' + partner, JSON.stringify({
          date: now,
          cttl: 9999999999999,
          data: encryptData(JSON.stringify({ eids: lsEids })),
          ...extraPartnerData
        }));
        delete window[identityName]; // new page: the ID module creates the global object
        const result = intentIqIdSubmodule.getId({ params: { partner } });
        expect(result.callback).to.be.undefined;
        expect(server.requests.length).to.equal(0);
      };

      beforeEach(function () {
        clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(function () {
        clock.restore(); // drops getId's pending callback timer
      });

      it('idls true on LS-only page', function () {
        runLsOnlyGetId();
        events.emit(EVENTS.BID_WON, getWonRequest());

        const payload = getDecodedPayload();
        expect(payload.idls).to.equal(true);
        expect(payload.aeidln).to.equal(lsEids.length);
      });

      it('stale eidl in partnerData from LS is ignored, eidl is computed from the current eids', function () {
        runLsOnlyGetId({ eidl: 5 });
        events.emit(EVENTS.BID_WON, getWonRequest());

        const payload = getDecodedPayload();
        expect(payload.aeidln).to.equal(lsEids.length);
        expect(payload.idls).to.equal(true);
      });
    });

    describe('VR page with LS eids (getId with VR call -> BID_WON)', function () {
      const lsEids = [{ source: 'a.com', uids: [{ id: '1' }] }, { source: 'b.com', uids: [{ id: '2' }] }];
      let clock;
      const CH_WAIT_MS = 20; // client hints wait (chTimeout is 10ms)
      const VR_RESPONSE_DELAY_MS = 70;

      // LS has eids, but there is no sCal in FPD, so VR is called on this page
      const runGetIdWithVrCall = async () => {
        const now = Date.now();
        localStorage.setItem(FIRST_PARTY_KEY, JSON.stringify({ pcid: 'test_pcid', pcidDate: now }));
        localStorage.setItem(FIRST_PARTY_KEY + '_' + partner, JSON.stringify({
          date: now,
          cttl: 9999999999999,
          data: encryptData(JSON.stringify({ eids: lsEids }))
        }));
        delete window[identityName]; // new page: the ID module creates the global object
        intentIqIdSubmodule.getId({ params: { partner } }).callback(() => {}); // VR start time is taken here
        await clock.tickAsync(CH_WAIT_MS);
        expect(server.requests.length).to.equal(1);
        return server.requests[0];
      };

      beforeEach(function () {
        clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      });

      afterEach(function () {
        clock.restore(); // drops getId's pending callback timer
      });

      it('BID_WON before VR response reports wsrvcll=true, rtt=0, idls from LS', async function () {
        await runGetIdWithVrCall();
        events.emit(EVENTS.BID_WON, getWonRequest());

        const payload = getDecodedPayload(1);
        expect(payload.wsrvcll).to.equal(true);
        expect(payload.rtt).to.equal(0);
        expect(payload.idls).to.equal(true);
        expect(payload.aeidln).to.equal(lsEids.length);
      });

      [
        { name: 'network error', fail: (vrRequest) => vrRequest.respond(500, {}, ''), rtt: CH_WAIT_MS + VR_RESPONSE_DELAY_MS },
        // what fetch rejects with when the ajax timeout aborts the request
        { name: 'timeout', fail: (vrRequest) => vrRequest.error(new DOMException('signal is aborted without reason', 'AbortError')), rtt: -1 }
      ].forEach(({ name, fail, rtt }) => {
        it(`eidl is kept from LS eids after VR ${name}`, async function () {
          const vrRequest = await runGetIdWithVrCall();
          clock.tick(VR_RESPONSE_DELAY_MS);
          fail(vrRequest);
          await clock.tickAsync(0);
          events.emit(EVENTS.BID_WON, getWonRequest());

          const payload = getDecodedPayload(1);
          expect(window[identityName].eidl).to.equal(lsEids.length);
          expect(payload.idls).to.equal(true);
          expect(payload.aeidln).to.equal(lsEids.length);
          expect(payload.wsrvcll).to.equal(true);
          expect(payload.rtt).to.equal(rtt);
        });
      });
    });
  });

  describe('BID_REQUESTED CMP mismatch detection', function () {
    let refreshUserIdsStub;
    let gppStub, uspStub, gdprStub;

    beforeEach(function () {
      getGlobal().refreshUserIds = sinon.stub();
      refreshUserIdsStub = getGlobal().refreshUserIds;
      gppStub = sinon.stub(gppDataHandler, 'getConsentData').returns(null);
      uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns(null);
      gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns(null);
    });

    afterEach(function () {
      delete getGlobal().refreshUserIds;
      gppStub.restore();
      uspStub.restore();
      gdprStub.restore();
    });

    it('should call refreshUserIds with intentIqId when gdprString changes', function () {
      window[identityName].firstPartyData.gdprString = 'oldConsent';
      gdprStub.returns({ consentString: 'newConsent', gdprApplies: true });

      events.emit(EVENTS.BID_REQUESTED);

      expect(refreshUserIdsStub.calledOnce).to.be.true;
      expect(refreshUserIdsStub.calledWith({ submoduleNames: ['intentIqId'] })).to.be.true;
    });

    it('should call refreshUserIds when uspString changes from valid to another valid value', function () {
      window[identityName].firstPartyData.uspString = '1YNN';
      uspStub.returns('1NNN');

      events.emit(EVENTS.BID_REQUESTED);

      expect(refreshUserIdsStub.calledOnce).to.be.true;
    });

    it('should not call refreshUserIds when CMP data matches stored firstPartyData', function () {
      window[identityName].firstPartyData.gdprString = 'sameConsent';
      window[identityName].firstPartyData.gppString = null;
      window[identityName].firstPartyData.uspString = null;
      gdprStub.returns({ consentString: 'sameConsent', gdprApplies: true });

      events.emit(EVENTS.BID_REQUESTED);

      expect(refreshUserIdsStub.called).to.be.false;
    });

    it('should not call refreshUserIds when null and empty string are compared (both invalid)', function () {
      window[identityName].firstPartyData.gdprString = null;
      window[identityName].firstPartyData.gppString = null;
      window[identityName].firstPartyData.uspString = null;

      events.emit(EVENTS.BID_REQUESTED);

      expect(refreshUserIdsStub.called).to.be.false;
    });

    it('should not call refreshUserIds when stored value is "undefined" string and current is null (both invalid)', function () {
      window[identityName].firstPartyData.gdprString = '';
      window[identityName].firstPartyData.gppString = 'undefined';
      window[identityName].firstPartyData.uspString = 'undefined';

      events.emit(EVENTS.BID_REQUESTED);

      expect(refreshUserIdsStub.called).to.be.false;
    });

    it('should call refreshUserIds when valid gdprString is replaced by null (invalid)', function () {
      window[identityName].firstPartyData.gdprString = 'validConsent';
      window[identityName].firstPartyData.gppString = null;
      window[identityName].firstPartyData.uspString = null;

      events.emit(EVENTS.BID_REQUESTED);

      expect(refreshUserIdsStub.calledOnce).to.be.true;
    });

    it('should not call refreshUserIds when firstPartyData is absent in global object', function () {
      delete window[identityName].firstPartyData;

      events.emit(EVENTS.BID_REQUESTED);

      expect(refreshUserIdsStub.called).to.be.false;
    });
  });

  describe('constructFullUrl CMP isValidValue filtering', function () {
    let gppStub, uspStub, gdprStub;

    afterEach(function () {
      if (gppStub) gppStub.restore();
      if (uspStub) uspStub.restore();
      if (gdprStub) gdprStub.restore();
    });

    it('should not include us_privacy when uspString is null', function () {
      uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns(null);
      gppStub = sinon.stub(gppDataHandler, 'getConsentData').returns(null);
      gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns(null);

      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(server.requests[0].url).to.not.include('us_privacy');
    });

    it('should not include us_privacy when uspString is the string "undefined"', function () {
      uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns('undefined');
      gppStub = sinon.stub(gppDataHandler, 'getConsentData').returns(null);
      gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns(null);

      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(server.requests[0].url).to.not.include('us_privacy');
    });

    it('should not include gpp when gppString is null', function () {
      uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns(null);
      gppStub = sinon.stub(gppDataHandler, 'getConsentData').returns(null);
      gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns(null);

      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(server.requests[0].url).to.not.include('&gpp=');
    });

    it('should not include gdpr_consent when gdprString is null', function () {
      uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns(null);
      gppStub = sinon.stub(gppDataHandler, 'getConsentData').returns(null);
      gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns(null);

      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(server.requests[0].url).to.not.include('gdpr_consent');
    });

    it('should not include gdpr_consent when gdprString is the string "undefined"', function () {
      uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns(null);
      gppStub = sinon.stub(gppDataHandler, 'getConsentData').returns(null);
      gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns({ consentString: 'undefined', gdprApplies: false });

      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(server.requests[0].url).to.not.include('gdpr_consent');
    });

    it('should include gdpr_consent and gdpr=1 when gdprString is valid', function () {
      const consentString = 'validConsent';
      uspStub = sinon.stub(uspDataHandler, 'getConsentData').returns(null);
      gppStub = sinon.stub(gppDataHandler, 'getConsentData').returns(null);
      gdprStub = sinon.stub(gdprDataHandler, 'getConsentData').returns({ consentString, gdprApplies: true });

      events.emit(EVENTS.BID_WON, getWonRequest());

      expect(server.requests[0].url).to.include(`gdpr_consent=${encodeURIComponent(consentString)}`);
      expect(server.requests[0].url).to.include('gdpr=1');
    });
  });
});
