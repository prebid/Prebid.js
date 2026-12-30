import Adapter from '../adapter.js';
import adapterManager, {
  type BidderRequest,
  type BidRequest,
  type ClientBidderRequest
} from '../adapterManager.js';
import { config } from '../config.js';
import { BannerBid, Bid, BidResponse, createBid } from '../bidfactory.js';
import { type UserSync, userSync } from '../userSync.js';
import { nativeBidIsValid } from '../native.js';
import { isValidVideoBid } from '../video.js';
import { EVENTS, REJECTION_REASON, DEBUG_MODE } from '../constants.js';
import * as events from '../events.js';
import { parseUntrustedJSON } from '../utils/untrustedJson.js';

import {
  delayExecution,
  isArray,
  isPlainObject,
  logError,
  logWarn,
  memoize,
  parseQueryStringParameters,
  parseSizesInput,
  pick,
  uniques,
  isGzipCompressionSupported,
  compressDataWithGZip,
  getParameterByName,
  debugTurnedOn
} from '../utils.js';
import { hook } from '../hook.js';
import { auctionManager } from '../auctionManager.js';
import { bidderSettings } from '../bidderSettings.js';
import { useMetrics } from '../utils/perfMetrics.js';
import { isActivityAllowed } from '../activities/rules.js';
import { activityParams } from '../activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from '../activities/modules.js';
import { ACTIVITY_TRANSMIT_TID } from '../activities/activities.js';
import type { AnyFunction, Wraps } from "../types/functions.d.ts";
import type { BidderCode, StorageDisclosure } from "../types/common.d.ts";
import type { Ajax, AjaxOptions, XHR } from "../ajax.ts";
import type { AddBidResponse } from "../auction.ts";
import type { MediaType } from "../mediaTypes.ts";
import { CONSENT_GDPR, CONSENT_GPP, CONSENT_USP, coppaDataHandler, type ConsentDataForKey, type GVLIDs } from "../consentHandler.ts";

/**
 * This file aims to support Adapters during the Prebid 0.x -> 1.x transition.
 *
 * Prebid 1.x and Prebid 0.x will be in separate branches--perhaps for a long time.
 * This function defines an API for adapter construction which is compatible with both versions.
 * Adapters which use it can maintain their code in master, and only this file will need to change
 * in the 1.x branch.
 *
 * Typical usage looks something like:
 *
 * const adapter = registerBidder({
 *   code: 'myBidderCode',
 *   aliases: ['alias1', 'alias2'],
 *   supportedMediaTypes: ['video', 'native'],
 *   isBidRequestValid: function(paramsObject) { return true/false },
 *   buildRequests: function(bidRequests, bidderRequest) { return some ServerRequest(s) },
 *   interpretResponse: function(oneServerResponse) { return validBids; }
 * });
 *
 * Log and skip malformed bids; throwing discards every bid in the response.
 *
 * @see BidderSpec for the full API and more thorough descriptions.
 *
 */

/**
 * @typedef {object} ServerResponse
 *
 * @property {*} body The response body. If this is legal JSON, then it will be parsed. Otherwise it'll be a
 *   string with the body's content.
 * @property {{get: function(string): string}} headers The response headers.
 *   Call this like `ServerResponse.headers.get("Content-Type")`
 */

/**
 * @typedef {Object} SyncOptions
 *
 * An object containing information about usersyncs which the adapter should obey.
 *
 * @property {boolean} iframeEnabled True if iframe usersyncs are allowed, and false otherwise
 * @property {boolean} pixelEnabled True if image usersyncs are allowed, and false otherwise
 */

/**
 * TODO: Move this to the UserSync module after that PR is merged.
 *
 * @typedef {object} UserSync
 *
 * @property {('image'|'iframe')} type The type of user sync to be done.
 * @property {string} url The URL which makes the sync happen.
 * @property {function} [onCleanup] Releases work associated with an iframe when it is removed.
 */

// common params for all mediaTypes
const COMMON_BID_RESPONSE_KEYS = ['cpm', 'ttl', 'creativeId', 'netRevenue', 'currency'];
const TIDS = {
  auctionId: (request) => request.ortb2?.source?.tid,
  transactionId: (request) => request.ortb2Imp?.ext?.tid
};

export interface AdapterRequest {
  url: string;
  data: any;
  method?: 'GET' | 'POST';
  options?: Omit<AjaxOptions, 'method'> & { endpointCompression?: boolean };
}

export interface ServerResponse {
  body: any;
  headers: {
    get(header: string): string;
  }
}

export interface ExtendedResponse {
  bids?: BidResponse[]
}

export type AdapterResponse = BidResponse | BidResponse[] | ExtendedResponse;

export type BidderError<B extends BidderCode> = {
  error: XHR;
  bidderRequest: BidderRequest<B>;
};

/**
 * The user sync settings that apply to a bidder. Passed to `getUserSyncs`, and set on the bidder request
 * given to `buildRequests` as `bidderRequest.syncOptions`.
 */
export type SyncOptions = {
  /**
   * True if the bidder may register iframe syncs.
   */
  iframeEnabled: boolean;
  /**
   * True if the bidder may register image syncs.
   */
  pixelEnabled: boolean;
  /**
   * `userSync.syncEnabled`: false if the publisher turned user syncs off.
   */
  syncEnabled?: boolean;
  /**
   * `userSync.syncsPerBidder`: the most syncs a bidder may register per auction; 0 means no limit.
   */
  syncsPerBidder?: number;
  /**
   * `userSync.syncDelay`: how long after the auction syncs run, in milliseconds.
   */
  syncDelay?: number;
};

/**
 * User sync settings for `bidderCode`. The config is read in that bidder's context, so overrides set
 * with `setBidderConfig({ bidders: [bidderCode], config: { userSync } })` apply.
 */
function getSyncOptions(bidderCode: BidderCode): SyncOptions {
  const { syncEnabled, syncsPerBidder, syncDelay } = config.runWithBidder(bidderCode, () => config.getConfig('userSync')) ?? {};
  return {
    iframeEnabled: userSync.canBidderRegisterSync('iframe', bidderCode),
    pixelEnabled: userSync.canBidderRegisterSync('image', bidderCode),
    syncEnabled,
    syncsPerBidder,
    syncDelay,
  };
}

/**
 * A view on `bidderRequest` that adds `syncOptions`. Every other property is read from and written to
 * `bidderRequest` itself, so data an adapter stores on its bidder request reaches the request emitted
 * on `bidderDone`, while `syncOptions` stays off the request shared with events and other modules.
 */
function withSyncOptions<T extends object>(bidderRequest: T, syncOptions: SyncOptions): T & { syncOptions: SyncOptions } {
  return new Proxy(bidderRequest, {
    get: (target, prop, receiver) => prop === 'syncOptions' ? syncOptions : Reflect.get(target, prop, receiver),
    set: (target, prop, value, receiver) => prop === 'syncOptions' || Reflect.set(target, prop, value, receiver),
    has: (target, prop) => prop === 'syncOptions' || Reflect.has(target, prop),
    ownKeys: (target) => [...Reflect.ownKeys(target).filter(key => key !== 'syncOptions'), 'syncOptions'],
    getOwnPropertyDescriptor: (target, prop) => prop === 'syncOptions'
      ? { value: syncOptions, writable: false, enumerable: true, configurable: true }
      : Reflect.getOwnPropertyDescriptor(target, prop),
  }) as T & { syncOptions: SyncOptions };
}

export interface BidderSpec<BIDDER extends BidderCode> extends StorageDisclosure {
  code: BIDDER;
  supportedMediaTypes?: readonly MediaType[];

  /**
   * General Vendorlist ID.
   * Required, if you want to handle bid requests under the GDPR legislation with the TCF (Transparency and Consent Framework).
   * May be a list, for adapters that act on behalf of several vendors; all of them then need a legal basis.
   * @see https://iabeurope.eu/tcf-for-vendors/
   */
  gvlid?: GVLIDs;
  /**
   * Google Additional Consent provider ID, for vendors that are not on the GVL.
   * Used by the TCF control module to check vendor consent against the CMP's Additional Consent string
   * when the module has no GVL ID. This is a different ID space from GVL IDs.
   * @see https://support.google.com/admanager/answer/9681920
   */
  acpId?: number;
  aliases?: readonly (BidderCode | { code: BidderCode, gvlid?: GVLIDs, acpId?: number, skipPbsAliasing?: boolean })[];
  isBidRequestValid(request: BidRequest<BIDDER>): boolean;
  buildRequests(validBidRequests: BidRequest<BIDDER>[], bidderRequest: ClientBidderRequest<BIDDER>): AdapterRequest | AdapterRequest[];
  interpretResponse(response: ServerResponse, request: AdapterRequest): AdapterResponse;
  onBidWon?: (bid: Bid) => void;
  onBidBillable?: (bid: Bid) => void;
  onBidderError?: (error: BidderError<BIDDER>) => void;
  onBidViewable?: (bid: Bid) => void;
  onSetTargeting?: (bid: Bid) => void;
  onAdRenderSucceeded?: (bid: Bid) => void;
  onDataDeletionRequest?: (bidderRequests: BidderRequest<BIDDER>[], cmpRegisterDeletionResponse: any) => void;
  onTimeout?: (bidRequests: (BidRequest<BIDDER> & { timeout: number })[]) => void;
  getUserSyncs?: (
    syncOptions: SyncOptions,
    responses: ServerResponse[],
    gdprConsent: null | ConsentDataForKey<typeof CONSENT_GDPR>,
    uspConsent: null | ConsentDataForKey<typeof CONSENT_USP>,
    gppConsent: null | ConsentDataForKey<typeof CONSENT_GPP>,
    coppa: boolean
  ) => UserSync[];
  alwaysHasCapacity?: boolean;
}

export type BidAdapter = {
  callBids: ReturnType<typeof newBidder>['callBids']
};

/**
 * Register a bidder with prebid, using the given spec.
 *
 * If possible, Adapter modules should use this function instead of adapterManager.registerBidAdapter().
 *
 * @param {BidderSpec} spec An object containing the bare-bones functions we need to make a Bidder.
 */
export function registerBidder<B extends BidderCode>(spec: BidderSpec<B>) {
  const mediaTypes = Array.isArray(spec.supportedMediaTypes)
    ? { supportedMediaTypes: spec.supportedMediaTypes }
    : undefined;
  function putBidder(spec) {
    const bidder = newBidder(spec);
    adapterManager.registerBidAdapter(bidder, spec.code, mediaTypes);
  }

  putBidder(spec);
  if (Array.isArray(spec.aliases)) {
    spec.aliases.forEach(alias => {
      let aliasCode: string = alias as any;
      let gvlid;
      let acpId;
      let skipPbsAliasing;
      if (isPlainObject(alias)) {
        aliasCode = alias.code as string;
        gvlid = alias.gvlid;
        acpId = alias.acpId;
        skipPbsAliasing = alias.skipPbsAliasing;
      }
      adapterManager.aliasRegistry[aliasCode] = spec.code;
      putBidder(Object.assign({}, spec, { code: aliasCode, gvlid, acpId, skipPbsAliasing }));
    });
  }
}

function makeTidGuard({ bidderCode }) {
  const tidsAllowed = isActivityAllowed(ACTIVITY_TRANSMIT_TID, activityParams(MODULE_TYPE_BIDDER, bidderCode));
  function get(target, prop, receiver) {
    if (TIDS.hasOwnProperty(prop)) {
      return tidsAllowed ? TIDS[prop](target) : null;
    }
    return Reflect.get(target, prop, receiver);
  }
  function privateAccessProxy(target, handler) {
    const proxy = new Proxy(target, handler);
    // always allow methods (such as getFloor) private access to TIDs
    Object.entries(target)
      .filter(([_, v]) => typeof v === 'function')
      .forEach(([prop, fn]: [string, AnyFunction]) => {
        proxy[prop] = fn.bind(target);
      });
    return proxy;
  }
  const bidRequest = memoize((br) => privateAccessProxy(br, { get }), (arg) => arg.bidId);
  /**
   * Return a view on bidd(er) requests where auctionId/transactionId are nulled if the bidder is not allowed `transmitTid`.
   *
   * Because both auctionId and transactionId are used for Prebid's own internal bookkeeping, we cannot simply erase them
   * from request objects; and because request objects are quite complex and not easily cloneable, we hide the IDs
   * with a proxy instead. This should be used only around the adapter logic.
   */
  return {
    bidRequest,
    bidderRequest: (br) => privateAccessProxy(br, {
      get(target, prop, receiver) {
        if (prop === 'bids') return br.bids.map(bidRequest);
        return get(target, prop, receiver);
      }
    })
  };
}

// Guards are cached per bidderRequest, so every use of the same request sees
// the same guard: stable proxy identity, and one transmitTid activity check
// per bidder request. The cache is keyed weakly, so an entry cannot outlive
// the bidderRequest it guards.
const tidGuards = new WeakMap<object, ReturnType<typeof makeTidGuard>>();
export function guardTids<B extends BidderCode>(bidderRequest: ClientBidderRequest<B>) {
  let guard = tidGuards.get(bidderRequest);
  if (guard == null) {
    guard = makeTidGuard(bidderRequest);
    tidGuards.set(bidderRequest, guard);
  }
  return guard;
}

declare module '../events' {
  interface Events {
    /**
     * Fired once for each bidder in each auction (or twice if the bidder is configured for both client and s2s),
     * after processing for that bidder (for that auction) is complete.
     */
    [EVENTS.BIDDER_DONE]: [BidderRequest<BidderCode>];
    /**
     * Fired just before a client bid adapter makes an HTTP request to its exchange.
     */
    [EVENTS.BEFORE_BIDDER_HTTP]: [BidderRequest<BidderCode>, AdapterRequest]
    /**
     * Fired when a bid adapter's HTTP request results in something other than HTTP 2xx or 304.
     * In the case of Prebid Server, this is repeated for each s2s bidder.
     */
    [EVENTS.BIDDER_ERROR]: [BidderError<BidderCode>];
  }
}

/**
 * Make a new bidder from the given spec. This is exported mainly for testing.
 * Adapters will probably find it more convenient to use registerBidder instead.
 *
 * @param {BidderSpec} spec
 */
export function newBidder<B extends BidderCode>(spec: BidderSpec<B>) {
  return Object.assign(Adapter(spec.code), {
    getSpec: function(): BidderSpec<B> {
      return Object.freeze(Object.assign({}, spec));
    },
    registerSyncs,
    callBids: function(
      bidderRequest: ClientBidderRequest<B>,
      addBidResponse: AddBidResponse,
      done: () => void,
      ajax: Ajax,
      onTimelyResponse: (bidder: BidderCode) => void,
      configEnabledCallback: <T extends AnyFunction>(fn: T) => Wraps<T>
    ) {
      if (!Array.isArray(bidderRequest.bids)) {
        return;
      }
      const tidGuard = guardTids(bidderRequest);

      const adUnitCodesHandled = {};
      function addBidWithCode(adUnitCode: string, bid: Bid, responseMediaType = null) {
        const metrics = useMetrics(bid.metrics);
        metrics.checkpoint('addBidResponse');
        adUnitCodesHandled[adUnitCode] = true;
        if (metrics.measureTime('addBidResponse.validate', () => isValid(adUnitCode, bid, { responseMediaType }))) {
          addBidResponse(adUnitCode, bid);
        } else {
          addBidResponse.reject(adUnitCode, bid, REJECTION_REASON.INVALID);
        }
      }

      // After all the responses have come back, call done() and
      // register any required usersync pixels.
      const responses = [];
      function afterAllResponses() {
        done();
        config.runWithBidder(spec.code, () => {
          events.emit(EVENTS.BIDDER_DONE, bidderRequest);
          // a bidder-level `coppa` reaches the request (as `regs.coppa`), but not the global COPPA handler
          registerSyncs(responses, bidderRequest.gdprConsent, bidderRequest.uspConsent, bidderRequest.gppConsent,
            coppaDataHandler.getCoppa() || bidderRequest.ortb2?.regs?.coppa === 1);
        });
      }

      const validBidRequests = adapterMetrics(bidderRequest)
        .measureTime('validate', () => bidderRequest.bids.filter((br) => filterAndWarn(tidGuard.bidRequest(br))));

      if (validBidRequests.length === 0) {
        afterAllResponses();
        return;
      }
      const bidRequestMap = {};
      validBidRequests.forEach(bid => {
        bidRequestMap[bid.bidId] = bid;
      });

      const bidderRequestWithSyncs: typeof bidderRequest = withSyncOptions(bidderRequest, getSyncOptions(spec.code));
      // the view shares the bidder request's guard, so validation and buildRequests see one transmitTid decision
      tidGuards.set(bidderRequestWithSyncs, tidGuard);

      processBidderRequests(spec, validBidRequests as any, bidderRequestWithSyncs, ajax, configEnabledCallback, {
        onRequest: requestObject => events.emit(EVENTS.BEFORE_BIDDER_HTTP, bidderRequest, requestObject),
        onResponse: (resp) => {
          onTimelyResponse(spec.code);
          responses.push(resp);
        },
        // If the server responds with an error, there's not much we can do beside logging.
        onError: (errorMessage, error) => {
          if (!error.timedOut) {
            onTimelyResponse(spec.code);
          }
          adapterManager.callBidderError(spec.code, error, bidderRequest);
          events.emit(EVENTS.BIDDER_ERROR, { error, bidderRequest });
          logError(`Server call for ${spec.code} failed: ${errorMessage} ${error.status}. Continuing without bids.`, { bidRequests: validBidRequests });
        },
        onBid: (bidResponse) => {
          const bidRequest = bidRequestMap[bidResponse.requestId];
          const bid = bidResponse as Bid;
          if (bidRequest) {
            bid.adapterCode = bidRequest.bidder;
            if (isInvalidAlternateBidder(bidResponse.bidderCode, bidRequest.bidder)) {
              logWarn(`${bidResponse.bidderCode} is not a registered partner or known bidder of ${bidRequest.bidder}, hence continuing without bid. If you wish to support this bidder, please mark allowAlternateBidderCodes as true in bidderSettings.`);
              addBidResponse.reject(bidRequest.adUnitCode, bidResponse, REJECTION_REASON.BIDDER_DISALLOWED);
              return;
            }
            // creating a copy of original values as cpm and currency are modified later
            bid.originalCpm = bidResponse.cpm;
            bid.originalCurrency = bidResponse.currency;
            bid.meta = bidResponse.meta || Object.assign({}, bidResponse[bidRequest.bidder]);
            bid.deferBilling = bidRequest.deferBilling;
            bid.deferRendering = bid.deferBilling && (bidResponse.deferRendering ?? typeof spec.onBidBillable !== 'function');
            const prebidBid: Bid = Object.assign(createBid(bidRequest), bid, pick(bidRequest, Object.keys(TIDS)));
            const responseMediaType = Object.prototype.hasOwnProperty.call(bidResponse, 'mediaType')
              ? bidResponse.mediaType
              : null;
            addBidWithCode(bidRequest.adUnitCode, prebidBid, responseMediaType);
          } else {
            logWarn(`Bidder ${spec.code} made bid for unknown request ID: ${bidResponse.requestId}. Ignoring.`);
            addBidResponse.reject(null, bidResponse, REJECTION_REASON.INVALID_REQUEST_ID);
          }
        },
        onCompletion: afterAllResponses,
      });
    }
  });

  function isInvalidAlternateBidder(responseBidder, requestBidder) {
    const allowAlternateBidderCodes = bidderSettings.get(requestBidder, 'allowAlternateBidderCodes') || false;
    let alternateBiddersList = bidderSettings.get(requestBidder, 'allowedAlternateBidderCodes');
    if (!!responseBidder && !!requestBidder && requestBidder !== responseBidder) {
      alternateBiddersList = isArray(alternateBiddersList) ? alternateBiddersList.map(val => val.trim().toLowerCase()).filter(val => !!val).filter(uniques) : alternateBiddersList;
      if (!allowAlternateBidderCodes || (isArray(alternateBiddersList) && (alternateBiddersList[0] !== '*' && !alternateBiddersList.includes(responseBidder)))) {
        return true;
      }
    }

    return false;
  }

  function registerSyncs(responses, gdprConsent, uspConsent, gppConsent, coppa) {
    registerSyncInner(spec, responses, gdprConsent, uspConsent, gppConsent, coppa);
  }

  function filterAndWarn(bid) {
    if (!spec.isBidRequestValid(bid)) {
      logWarn(`Invalid bid sent to bidder ${spec.code}: ${JSON.stringify(bid)}`);
      return false;
    }
    return true;
  }
}

const RESPONSE_PROPS = [
  'bids',
  // allow bid adapters to still reply with paapi (which will be ignored).
  'paapi',
];

/**
 * Run a set of bid requests - that entails converting them to HTTP requests, sending
 * them over the network, and parsing the responses.
 *
 * @param spec bid adapter spec
 * @param bids bid requests to run
 * @param bidderRequest the bid request object that `bids` is connected to
 * @param ajax ajax method to use
 * @param wrapCallback a function used to wrap every callback (for the purpose of `config.currentBidder`)
 */
export const processBidderRequests = hook('async', function<B extends BidderCode>(
  spec: BidderSpec<B>,
  bids: BidRequest<B>[],
  bidderRequest: ClientBidderRequest<B>,
  ajax: Ajax,
  wrapCallback: <T extends AnyFunction>(fn: T) => Wraps<T>,
  { onRequest, onResponse, onError, onBid, onCompletion }: {
    /**
     * invoked once for each HTTP request built by the adapter - with the raw request
     */
    onRequest: (request: AdapterRequest) => void;
    /**
     * invoked once on each successful HTTP response - with the raw response
     */
    onResponse: (response: ServerResponse) => void;
    /**
     * invoked once for each HTTP error - with status description and response
     */
    onError: (errorMessage: string, xhr: XHR) => void;
    /**
     *  invoked once for each bid in the response - with the bid as returned by interpretResponse
     */
    onBid: (bid: BidResponse) => void;
    /**
     * invoked once when all bid requests have been processed
     */
    onCompletion: () => void;
  }) {
  const metrics = adapterMetrics(bidderRequest);
  onCompletion = metrics.startTiming('total').stopBefore(onCompletion);
  const tidGuard = guardTids(bidderRequest);
  let requests = metrics.measureTime('buildRequests', () => spec.buildRequests(bids.map(tidGuard.bidRequest), tidGuard.bidderRequest(bidderRequest))) as AdapterRequest[];
  if (!Array.isArray(requests)) {
    requests = [requests];
  }

  if (!requests || requests.length === 0) {
    onCompletion();
    return;
  }

  const requestDone = delayExecution(onCompletion, requests.length);

  requests.forEach((request) => {
    const requestMetrics = metrics.fork();
    function addBid(bid) {
      if (bid != null) bid.metrics = requestMetrics.fork().renameWith();
      onBid(bid);
    }
    // If the server responds successfully, use the adapter code to unpack the Bids from it.
    // If the adapter code fails, no bids should be added. After all the bids have been added,
    // make sure to call the `requestDone` function so that we're one step closer to calling onCompletion().
    const onSuccess = wrapCallback(function(response, responseObj) {
      networkDone?.();
      try {
        response = parseUntrustedJSON(response);
      } catch (e) { /* response might not be JSON... that's ok. */ }

      // Make response headers available for #1742. These are lazy-loaded because most adapters won't need them.
      response = {
        body: response,
        headers: headerParser(responseObj)
      };
      onResponse(response);

      try {
        response = requestMetrics.measureTime('interpretResponse', () => spec.interpretResponse(response, request));
      } catch (err) {
        logError(`Bidder ${spec.code} failed to interpret the server's response. Continuing without bids`, null, err);
        requestDone();
        return;
      }

      // adapters can reply with:
      // a single bid
      // an array of bids
      // a BidderAuctionResponse object

      let bids;
      if (response && !Object.keys(response).some(key => !RESPONSE_PROPS.includes(key))) {
        bids = response.bids;
      } else {
        bids = response;
      }
      if (bids) {
        if (isArray(bids)) {
          bids.forEach(addBid);
        } else {
          addBid(bids);
        }
      }
      requestDone();

      function headerParser(xmlHttpResponse) {
        return {
          get: responseObj.getResponseHeader.bind(responseObj)
        };
      }
    });

    const onFailure = wrapCallback(function (errorMessage, error) {
      networkDone?.();
      onError(errorMessage, error);
      requestDone();
    });

    onRequest(request);

    let networkDone;

    const debugMode = getParameterByName(DEBUG_MODE).toUpperCase() === 'TRUE' || debugTurnedOn();

    function getOptions(defaults) {
      return Object.assign(defaults, request.options);
    }

    // start network timer here so we do not include the compression time in `net` metric
    const doAjax = (url: string, payload: unknown, options: AjaxOptions) => {
      networkDone = requestMetrics.startTiming('net');
      ajax(
        url,
        {
          success: onSuccess,
          error: onFailure
        },
        payload,
        options
      );
    };

    switch (request.method) {
      case 'GET':
        doAjax(
          `${request.url}${formatGetParameters(request.data)}`,
          undefined,
          getOptions({
            method: 'GET',
            withCredentials: true
          })
        );
        break;
      case 'POST':
        const enableGZipCompression = request.options?.endpointCompression &&
          !bidderSettings.get(bidderRequest.bidderCode, 'disableGzipCompression');
        const callAjax = ({ url, payload }) => {
          doAjax(
            url,
            payload,
            getOptions({
              method: 'POST',
              contentType: 'text/plain',
              withCredentials: true
            })
          );
        };

        if (enableGZipCompression && debugMode) {
          logWarn(`Skipping GZIP compression for ${spec.code} as debug mode is enabled`);
        }

        const sendUncompressed = wrapCallback(() => callAjax({ url: request.url, payload: typeof request.data === 'string' ? request.data : JSON.stringify(request.data) }));

        if (enableGZipCompression && !debugMode) {
          isGzipCompressionSupported().then(wrapCallback((supported) => {
            if (supported) {
              return compressDataWithGZip(request.data)
                .then(wrapCallback(compressedPayload => {
                  const url = new URL(request.url);
                  if (!url.searchParams.has('gzip')) {
                    url.searchParams.set('gzip', '1');
                  }
                  callAjax({ url: url.href, payload: compressedPayload });
                }));
            } else {
              sendUncompressed();
            }
          })).catch(sendUncompressed);
        } else {
          sendUncompressed();
        }
        break;
      default:
        logWarn(`Skipping invalid request from ${spec.code}. Request type ${request.method} must be GET or POST`);
        requestDone();
    }

    function formatGetParameters(data) {
      if (data) {
        return `?${typeof data === 'object' ? parseQueryStringParameters(data) : data}`;
      }

      return '';
    }
  });
}, 'processBidderRequests');

export const registerSyncInner = hook('async', function(spec: BidderSpec<BidderCode>, responses, gdprConsent, uspConsent, gppConsent, coppa: boolean = coppaDataHandler.getCoppa()) {
  const aliasSyncEnabled = config.getConfig('userSync.aliasSyncEnabled');
  if (spec.getUserSyncs && (aliasSyncEnabled || !adapterManager.aliasRegistry[spec.code])) {
    let syncs = spec.getUserSyncs(getSyncOptions(spec.code), responses, gdprConsent, uspConsent, gppConsent, coppa);
    if (syncs) {
      if (!Array.isArray(syncs)) {
        syncs = [syncs];
      }
      syncs.forEach((sync) => {
        userSync.registerSync(sync.type, spec.code, sync.url, sync.onCleanup);
      });
      userSync.bidderDone(spec.code);
    }
  }
}, 'registerSyncs');

declare module '../bidfactory' {
  interface BannerBidProperties {
    width?: number;
    height?: number;
    wratio?: number;
    hratio?: number;
  }
}

// check that the bid has a width and height set (non-negative numbers, 0x0 allowed) or a ratio; a bid accepted on its ratio
// gets the 0x0 size that createBid starts with. Without either, a banner impression with a single size gives the bid its size
function validBidSize(adUnitCode, bid: BannerBid, { index = auctionManager.index } = {}) {
  const width = parseInt(bid.width, 10);
  const height = parseInt(bid.height, 10);
  if (width >= 0 && height >= 0) {
    bid.width = width;
    bid.height = height;
    return true;
  }

  if (bid.wratio != null && bid.hratio != null) {
    bid.width = 0;
    bid.height = 0;
    bid.wratio = parseInt(bid.wratio, 10);
    bid.hratio = parseInt(bid.hratio, 10);
    return true;
  }

  const bidRequest = index.getBidRequest(bid);
  const mediaTypes = index.getMediaTypes(bid);

  const sizes = (bidRequest && bidRequest.sizes) || (mediaTypes && mediaTypes.banner && mediaTypes.banner.sizes);
  const parsedSizes = parseSizesInput(sizes);

  // if a banner impression has one valid size, we assign that size to any bid
  // response that does not explicitly set width or height
  if (parsedSizes.length === 1) {
    const [width, height] = parsedSizes[0].split('x');
    bid.width = parseInt(width, 10);
    bid.height = parseInt(height, 10);
    return true;
  }

  return false;
}

// Validate the arguments sent to us by the adapter. If this returns false, the bid should be totally ignored.
export function isValid(adUnitCode: string, bid: Bid, { index = auctionManager.index, responseMediaType = bid.mediaType } = {}) {
  function hasValidKeys() {
    const bidKeys = Object.keys(bid);
    return COMMON_BID_RESPONSE_KEYS.every(key => bidKeys.includes(key) && ![undefined, null].includes(bid[key]));
  }

  function errorMessage(msg) {
    return `Invalid bid from ${bid.bidderCode}. Ignoring bid: ${msg}`;
  }

  if (!adUnitCode) {
    logWarn('No adUnitCode was supplied to addBidResponse.');
    return false;
  }

  if (!bid) {
    logWarn(`Some adapter tried to add an undefined bid for ${adUnitCode}.`);
    return false;
  }

  if (!hasValidKeys()) {
    logError(errorMessage(`Bidder ${bid.bidderCode} is missing required params. Check http://prebid.org/dev-docs/bidder-adapter-1.html for list of params.`));
    return false;
  }

  const auctionOptions = config.getConfig('auctionOptions') || {};
  const rejectUnknownMediaTypes = auctionOptions.rejectUnknownMediaTypes === true;
  const rejectInvalidMediaTypes = auctionOptions.rejectInvalidMediaTypes !== false;
  const mediaTypes = index.getMediaTypes(bid);
  if (mediaTypes && Object.keys(mediaTypes).length > 0) {
    if (responseMediaType == null && rejectUnknownMediaTypes) {
      logError(errorMessage(`Bid mediaType is required. Allowed: ${Object.keys(mediaTypes).join(', ')}`));
      return false;
    }
    if (responseMediaType != null && rejectInvalidMediaTypes && !mediaTypes.hasOwnProperty(responseMediaType)) {
      logError(errorMessage(`Bid mediaType '${responseMediaType}' is not supported by the ad unit. Allowed: ${Object.keys(mediaTypes).join(', ')}`));
      return false;
    }
  }

  if (FEATURES.NATIVE && bid.mediaType === 'native' && !nativeBidIsValid(bid, { index })) {
    logError(errorMessage('Native bid missing some required properties.'));
    return false;
  }
  if (FEATURES.VIDEO && bid.mediaType === 'video' && !isValidVideoBid(bid, { index })) {
    logError(errorMessage(`Video bid does not have required vastUrl or renderer property`));
    return false;
  }
  if (bid.mediaType === 'banner' && !validBidSize(adUnitCode, bid, { index })) {
    logError(errorMessage(`Banner bids require a width and height`));
    return false;
  }

  return true;
}

export function adapterMetrics(bidderRequest) {
  return useMetrics(bidderRequest.metrics).renameWith(n => [`adapter.client.${n}`, `adapters.client.${bidderRequest.bidderCode}.${n}`]);
}
