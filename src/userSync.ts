import {
  deepClone, isPlainObject, logError, shuffle, logMessage, isArray, isFn,
  logWarn, isStr, isSafariBrowser, isFirefoxBrowser, isChromeIOSBrowser,
  createInvisibleIframe, insertElement, runBackgroundTask, waitForElementToLoad
} from './utils.js';
import { config } from './config.js';

import { getCoreStorageManager } from './storageManager.js';
import { isActivityAllowed, registerActivityControl } from './activities/rules.js';
import { ACTIVITY_SYNC_USER } from './activities/activities.js';
import {
  ACTIVITY_PARAM_COMPONENT_NAME,
  ACTIVITY_PARAM_COMPONENT_TYPE,
  ACTIVITY_PARAM_SYNC_TYPE, ACTIVITY_PARAM_SYNC_URL
} from './activities/params.js';
import { MODULE_TYPE_BIDDER } from './activities/modules.js';
import { activityParams } from './activities/activityParams.js';
import { getReferrerPolicy } from './activities/pageDetail.js';
import { qualifiedPoliteTriggerPixel, qualifiedTriggerPixel } from './pixels.js';
import type { BidderCode } from "./types/common.d.ts";

export type SyncType = 'image' | 'iframe';
export type UserSync = {
  type: SyncType;
  url: string;
  onCleanup?: () => void;
};
type SyncConfig = {
  bidders: '*' | BidderCode[];
  filter: 'include' | 'exclude'
};
type FilterSettings = { [K in SyncType | 'all']?: SyncConfig };

export type RemoveUserSyncsOptions = {
  /**
   * If true, only remove sync iframes that have created frames of their own.
   */
  withChildFrames?: boolean;
};

export type IframeRemovalDelays = {
  withChildFrames?: number | false;
  all?: number | false;
};

// P is used by the userId module's augmentation.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface UserSyncConfig<P extends string = string> {
  /**
   * Enable/disable the user syncing feature. Default: true.
   */
  syncEnabled?: boolean;
  /**
   * Configure lists of adapters to include or exclude their user syncing based on the pixel type (image/iframe).
   */
  filterSettings?: FilterSettings;
  /**
   * Number of registered syncs allowed per adapter. Default: 5. To allow all, set to 0.
   */
  syncsPerBidder?: number;
  /**
   * Delay in milliseconds for user syncing (both bid adapter user sync pixels and userId module ID providers)
   * after the auction ends. Default: 3000. Ignored by the userId module if auctionDelay > 0.
   */
  syncDelay?: number;
  /**
   * Delay in milliseconds of the auction to retrieve user ids via the userId module before the auction starts.
   * Continues auction once all IDs are retrieved or delay times out. Does not apply to bid adapter user sync pixels. Default: 500.
   */
  auctionDelay?: number;
  /**
   * Use a regular timer for auctionDelay or also schedule a high-priority task to reduce overruns on busy pages.
   */
  auctionDelayScheduling?: 'timer' | 'urgent';
  /**
   * Enable/disable publisher to trigger user syncs by calling pbjs.triggerUserSyncs(). Default: false.
   */
  enableOverride?: boolean;
  /**
   * Enable/disable registered syncs for aliased adapters. Default: false.
   */
  aliasSyncEnabled?: boolean;
  /**
   * Use background-friendly user sync transport methods for both image and iframe syncs.
   * Can be toggled via `setConfig({userSync: {usePoliteSync: ...}})`. Default: false.
   */
  usePoliteSync?: boolean;
  /**
   * Remove sync iframes automatically, some time after each one is inserted; `false` keeps them for the life of the page.
   * An object sets the delays in milliseconds, or `false` to skip a step:
   * - `withChildFrames`: remove the iframe if it has created frames of its own. Default: 15000.
   * - `all`: remove the iframe regardless. Default: 15000.
   */
  removeIframes?: boolean | IframeRemovalDelays;
  /**
   * Bidders whose user syncs should fire as soon as consent data is available, without waiting for an auction;
   * '*' means every registered bidder that supports it. Only bidders whose spec sets `supportsPreloadSync` are synced.
   * Auctions never wait for these syncs.
   */
  preloadSyncBidders?: '*' | BidderCode[];
}

export const USERSYNC_DEFAULT_CONFIG: UserSyncConfig = {
  syncEnabled: true,
  filterSettings: {
    image: {
      bidders: '*',
      filter: 'include'
    }
  },
  syncsPerBidder: 5,
  syncDelay: 3000,
  auctionDelay: 500,
  auctionDelayScheduling: 'timer',
  usePoliteSync: false
};

// Set userSync default values
config.setDefaults({
  'userSync': deepClone(USERSYNC_DEFAULT_CONFIG)
});

const DEFAULT_IFRAME_REMOVAL_DELAYS = { withChildFrames: 15000, all: 15000 };

type SyncIframe = {
  onCleanup?: () => void;
  done?: () => void;
  removalTimer?: ReturnType<typeof setTimeout>;
};

/**
 * Tracked by element, so that several Prebid instances on the same page do not remove each other's iframes.
 */
const OWN_SYNC_IFRAMES = new WeakMap<HTMLIFrameElement, SyncIframe>();

/**
 * Insert an invisible iframe that loads `url`, for cookie sync.
 * @param url URL to load
 * @param done called once the iframe loads or is removed, or after `timeout`
 * @param timeout maximum time in milliseconds to wait for the iframe to load before calling `done`
 * @param onCleanup called before the iframe is removed, manually or automatically
 * @param referrerPolicy referrer policy for the iframe; if omitted, the page's applies
 */
export function insertUserSyncIframe(url: string, done?: () => void, timeout?: number, onCleanup?: () => void, referrerPolicy?: ReferrerPolicy) {
  if (!url) return;
  const iframe = createInvisibleIframe(document, {
    sandbox: 'allow-scripts allow-same-origin',
    ...(referrerPolicy ? { referrerPolicy } : {}),
    src: url,
  });
  const entry: SyncIframe = { onCleanup: isFn(onCleanup) ? onCleanup : undefined };
  if (isFn(done)) {
    let settled = false;
    entry.done = () => {
      if (!settled) {
        settled = true;
        done();
      }
    };
    waitForElementToLoad(iframe, timeout).then(entry.done);
  }
  OWN_SYNC_IFRAMES.set(iframe, entry);
  // not on load: a sync whose nested frames never finish loading would never fire it
  scheduleIframeRemoval(iframe);
  insertElement(iframe, document, 'html', true);
}

export function politeInsertUserSyncIframe(url: string, done?: () => void, timeout?: number, onCleanup?: () => void, referrerPolicy?: ReferrerPolicy) {
  runBackgroundTask(() => internal.insertUserSyncIframe(url, done, timeout, onCleanup, referrerPolicy));
}

const loggedRemovalWarnings = new Set<string>();

function warnOnce(message: string) {
  if (!loggedRemovalWarnings.has(message)) {
    loggedRemovalWarnings.add(message);
    logWarn(message);
  }
}

function iframeRemovalDelays(): { withChildFrames?: number; all?: number } {
  const setting = config.getConfig('userSync.removeIframes');
  if (setting === false) return {};
  if (setting != null && setting !== true && !isPlainObject(setting)) {
    warnOnce(`Invalid userSync.removeIframes setting: ${setting}; using defaults`);
  }
  const delays = {};
  Object.entries(DEFAULT_IFRAME_REMOVAL_DELAYS).forEach(([step, defaultDelay]) => {
    const delay = isPlainObject(setting) ? (setting[step] ?? defaultDelay) : defaultDelay;
    if (delay === false) return;
    if (typeof delay === 'number' && Number.isFinite(delay) && delay >= 0) {
      delays[step] = delay;
    } else {
      warnOnce(`Invalid userSync.removeIframes.${step} setting: ${delay}; using ${defaultDelay}`);
      delays[step] = defaultDelay;
    }
  });
  return delays;
}

function scheduleIframeRemoval(iframe: HTMLIFrameElement) {
  const entry = OWN_SYNC_IFRAMES.get(iframe);
  if (entry == null) return;
  const { withChildFrames, all } = iframeRemovalDelays();
  const schedule = (delay: number, task: () => void) => {
    entry.removalTimer = setTimeout(task, delay);
  };
  if (withChildFrames != null && (all == null || withChildFrames < all)) {
    schedule(withChildFrames, () => {
      if (childFrameCount(iframe) > 0) {
        removeIframeAutomatically(iframe);
      } else if (all != null) {
        schedule(all - withChildFrames, () => removeIframeAutomatically(iframe));
      }
    });
  } else if (all != null) {
    schedule(all, () => removeIframeAutomatically(iframe));
  }
}

function removeIframeAutomatically(iframe: HTMLIFrameElement) {
  const frames = childFrameCount(iframe);
  if (frames > 0) {
    logWarn(`Removing user sync iframe that created ${frames} frame(s) of its own: ${iframe.src}`);
  }
  removeSyncIframe(iframe);
}

function removeSyncIframe(iframe: HTMLIFrameElement) {
  const entry = OWN_SYNC_IFRAMES.get(iframe);
  if (entry == null) return;
  OWN_SYNC_IFRAMES.delete(iframe);
  clearTimeout(entry.removalTimer);
  try {
    entry.onCleanup?.();
  } catch (error) {
    logError('Error cleaning up user sync iframe', error);
  }
  iframe.parentNode?.removeChild(iframe);
  entry.done?.();
}

/**
 * `length` can be read on a cross-origin window, so this needs no cooperation from the sync page.
 */
function childFrameCount(iframe: HTMLIFrameElement): number {
  try {
    return iframe.contentWindow?.length ?? 0;
  } catch (e) {
    return 0;
  }
}

/**
 * Remove the sync iframes inserted by this Prebid instance, and return how many were removed.
 */
export function removeUserSyncIframes({ withChildFrames = false }: RemoveUserSyncsOptions = {}): number {
  const iframes = Array.from(document.querySelectorAll('iframe'))
    .filter(iframe => OWN_SYNC_IFRAMES.has(iframe))
    .filter(iframe => !withChildFrames || childFrameCount(iframe) > 0);
  iframes.forEach(removeSyncIframe);
  return iframes.length;
}

export const internal = {
  insertUserSyncIframe,
  politeInsertUserSyncIframe,
  removeUserSyncIframes,
};

const storage = getCoreStorageManager('usersync');

export function browserSupportsUserSyncCookies() {
  return !isSafariBrowser() && !isFirefoxBrowser() && !isChromeIOSBrowser() && storage.cookiesAreEnabled();
}

/**
 * Factory function which creates a new UserSyncPool.
 *
 * @param {} deps Configuration options and dependencies which the
 *   UserSync object needs in order to behave properly.
 */
export function newUserSync(deps) {
  const publicApi: any = {};
  // A queue of user syncs for each adapter
  // Let getDefaultQueue() set the defaults
  let queue = getDefaultQueue();

  // Whether or not user syncs have been trigger on this page load for a specific bidder
  const hasFiredBidder = new Set();
  // How many bids for each adapter
  let numAdapterBids = {};

  // for now - default both to false in case filterSettings config is absent/misconfigured
  const permittedPixels = {
    image: true,
    iframe: false
  };

  // Use what is in config by default
  let usConfig = deps.config;
  // Update if it's (re)set
  config.getConfig('userSync', (conf) => {
    // Added this logic for https://github.com/prebid/Prebid.js/issues/4864
    // if userSync.filterSettings does not contain image/all configs, merge in default image config to ensure image pixels are fired
    if (conf.userSync) {
      const fs = conf.userSync.filterSettings;
      if (isPlainObject(fs)) {
        if (!fs.image && !fs.all) {
          conf.userSync.filterSettings.image = {
            bidders: '*',
            filter: 'include'
          };
        }
      }
    }

    usConfig = Object.assign(usConfig, conf.userSync);
  });

  deps.regRule(ACTIVITY_SYNC_USER, 'userSync config', (params) => {
    if (!usConfig.syncEnabled) {
      return { allow: false, reason: 'syncs are disabled' };
    }
    if (params[ACTIVITY_PARAM_COMPONENT_TYPE] === MODULE_TYPE_BIDDER) {
      const syncType = params[ACTIVITY_PARAM_SYNC_TYPE];
      const bidder = params[ACTIVITY_PARAM_COMPONENT_NAME];
      if (!publicApi.canBidderRegisterSync(syncType, bidder)) {
        return { allow: false, reason: `${syncType} syncs are not enabled for ${bidder}` };
      }
    }
  });

  /**
   * @function getDefaultQueue
   * @summary Returns the default empty queue
   * @private
   * @return {object} A queue with no syncs
   */
  function getDefaultQueue() {
    return {
      image: [],
      iframe: []
    };
  }

  /**
   * @function fireSyncs
   * @summary Trigger all user syncs in the queue
   * @private
   */
  function fireSyncs() {
    if (!usConfig.syncEnabled || !deps.browserSupportsCookies) {
      return;
    }

    try {
      // Iframe syncs
      loadIframes();
      // Image pixels
      fireImagePixels();
    } catch (e) {
      return logError('Error firing user syncs', e);
    }
    // Reset the user sync queue
    queue = getDefaultQueue();
  }

  function forEachFire(queue, fn) {
    // Randomize the order of the pixels before firing
    // This is to avoid giving any bidder who has registered multiple syncs
    // any preferential treatment and balancing them out
    shuffle(queue).forEach(fn);
  }

  /**
   * @function fireImagePixels
   * @summary Loops through user sync pixels and fires each one
   * @private
   */
  function fireImagePixels() {
    if (!permittedPixels.image) {
      return;
    }
    forEachFire(queue.image, (sync) => {
      const [bidderName, trackingPixelUrl] = sync;
      logMessage(`Invoking image pixel user sync for bidder: ${bidderName}`);
      const firePixel = usConfig.usePoliteSync ? qualifiedPoliteTriggerPixel : qualifiedTriggerPixel;
      firePixel(MODULE_TYPE_BIDDER, bidderName)(trackingPixelUrl);
    });
  }

  /**
   * @function loadIframes
   * @summary Loops through iframe syncs and loads an iframe element into the page
   * @private
   */
  function loadIframes() {
    if (!(permittedPixels.iframe)) {
      return;
    }

    forEachFire(queue.iframe, (sync) => {
      const [bidderName, iframeUrl, onCleanup] = sync;
      logMessage(`Invoking iframe user sync for bidder: ${bidderName}`);
      const referrerPolicy = syncReferrerPolicy(bidderName);
      if (usConfig.usePoliteSync) {
        internal.politeInsertUserSyncIframe(iframeUrl, undefined, undefined, onCleanup, referrerPolicy);
      } else {
        internal.insertUserSyncIframe(iframeUrl, undefined, undefined, onCleanup, referrerPolicy);
      }
      // for a bidder, if iframe sync is present then remove image pixel
      removeImagePixelsForBidder(queue, bidderName);
    });
  }

  /**
   * The referrer policy for a bidder's iframe syncs: restrictive if `transmitPageDetail` is denied to the bidder,
   * otherwise undefined (the page's policy applies).
   */
  function syncReferrerPolicy(bidderName) {
    return getReferrerPolicy(activityParams(MODULE_TYPE_BIDDER, bidderName));
  }

  function removeImagePixelsForBidder(queue, iframeSyncBidderName) {
    queue.image = queue.image.filter(imageSync => {
      const imageSyncBidderName = imageSync[0];
      return imageSyncBidderName !== iframeSyncBidderName;
    });
  }

  /**
   * @function incrementAdapterBids
   * @summary Increment the count of user syncs queue for the adapter
   * @private
   * @param {object} numAdapterBids The object contain counts for all adapters
   * @param {string} bidder The name of the bidder adding a sync
   * @returns {object} The updated version of numAdapterBids
   */
  function incrementAdapterBids(numAdapterBids, bidder) {
    if (!numAdapterBids[bidder]) {
      numAdapterBids[bidder] = 1;
    } else {
      numAdapterBids[bidder] += 1;
    }
    return numAdapterBids;
  }

  /**
   * @function registerSync
   * @summary Add sync for this bidder to a queue to be fired later
   * @public
   * @param {string} type The type of the sync including image, iframe
   * @param {string} bidder The name of the adapter. e.g. "rubicon"
   * @param {string} url Either the pixel url or iframe url depending on the type
   * @param {function} [onCleanup] releases work associated with an iframe when it is removed
   * @example <caption>Using Image Sync</caption>
   * // registerSync(type, adapter, pixelUrl)
   * userSync.registerSync('image', 'rubicon', 'http://example.com/pixel')
   */
  publicApi.registerSync = (type, bidder, url, onCleanup) => {
    if (hasFiredBidder.has(bidder)) {
      return logMessage(`already fired syncs for "${bidder}", ignoring registerSync call`);
    }
    if (!usConfig.syncEnabled || !isArray(queue[type])) {
      return logWarn(`User sync type "${type}" not supported`);
    }
    if (!bidder) {
      return logWarn(`Bidder is required for registering sync`);
    }
    if (usConfig.syncsPerBidder !== 0 && Number(numAdapterBids[bidder]) >= usConfig.syncsPerBidder) {
      return logWarn(`Number of user syncs exceeded for "${bidder}"`);
    }

    if (deps.isAllowed(ACTIVITY_SYNC_USER, activityParams(MODULE_TYPE_BIDDER, bidder, {
      [ACTIVITY_PARAM_SYNC_TYPE]: type,
      [ACTIVITY_PARAM_SYNC_URL]: url
    }))) {
      // the bidder's pixel has passed all checks and is allowed to register
      queue[type].push([bidder, url, onCleanup]);
      numAdapterBids = incrementAdapterBids(numAdapterBids, bidder);
    }
  };

  /**
   * Mark a bidder as done with its user syncs - no more will be accepted from them in this session.
   * @param {string} bidderCode
   */
  publicApi.bidderDone = hasFiredBidder.add.bind(hasFiredBidder);

  /**
   * @function shouldBidderBeBlocked
   * @summary Check filterSettings logic to determine if the bidder should be prevented from registering their userSync tracker
   * @private
   * @param {string} type The type of the sync; either image or iframe
   * @param {string} bidder The name of the adapter. e.g. "rubicon"
   * @returns {boolean} true => bidder is not allowed to register; false => bidder can register
   */
  function shouldBidderBeBlocked(type, bidder) {
    const filterConfig = usConfig.filterSettings;

    // apply the filter check if the config object is there (eg filterSettings.iframe exists) and if the config object is properly setup
    if (isFilterConfigValid(filterConfig, type)) {
      permittedPixels[type] = true;

      const activeConfig = (filterConfig.all) ? filterConfig.all : filterConfig[type];
      const biddersToFilter = (activeConfig.bidders === '*') ? [bidder] : activeConfig.bidders;
      const filterType = activeConfig.filter || 'include'; // set default if undefined

      // return true if the bidder is either: not part of the include (ie outside the whitelist) or part of the exclude (ie inside the blacklist)
      const checkForFiltering = {
        'include': (bidders, bidder) => !bidders.includes(bidder),
        'exclude': (bidders, bidder) => bidders.includes(bidder)
      };
      return checkForFiltering[filterType](biddersToFilter, bidder);
    }
    return !permittedPixels[type];
  }

  /**
   * @function isFilterConfigValid
   * @summary Check if the filterSettings object in the userSync config is setup properly
   * @private
   * @param {object} filterConfig sub-config object taken from filterSettings
   * @param {string} type The type of the sync; either image or iframe
   * @returns {boolean} true => config is setup correctly, false => setup incorrectly or filterConfig[type] is not present
   */
  function isFilterConfigValid(filterConfig, type) {
    if (filterConfig.all && filterConfig[type]) {
      logWarn(`Detected presence of the "filterSettings.all" and "filterSettings.${type}" in userSync config.  You cannot mix "all" with "iframe/image" configs; they are mutually exclusive.`);
      return false;
    }

    const activeConfig = (filterConfig.all) ? filterConfig.all : filterConfig[type];
    const activeConfigName = (filterConfig.all) ? 'all' : type;

    // if current pixel type isn't part of the config's logic, skip rest of the config checks...
    // we return false to skip subsequent filter checks in shouldBidderBeBlocked() function
    if (!activeConfig) {
      return false;
    }

    const filterField = activeConfig.filter;
    const biddersField = activeConfig.bidders;

    if (filterField && filterField !== 'include' && filterField !== 'exclude') {
      logWarn(`UserSync "filterSettings.${activeConfigName}.filter" setting '${filterField}' is not a valid option; use either 'include' or 'exclude'.`);
      return false;
    }

    if (biddersField !== '*' && !(Array.isArray(biddersField) && biddersField.length > 0 && biddersField.every(bidderInList => isStr(bidderInList) && bidderInList !== '*'))) {
      logWarn(`Detected an invalid setup in userSync "filterSettings.${activeConfigName}.bidders"; use either '*' (to represent all bidders) or an array of bidders.`);
      return false;
    }

    return true;
  }

  /**
   * @function syncUsers
   * @summary Trigger all the user syncs based on publisher-defined timeout
   * @public
   * @param {number} timeout The delay in ms before syncing data - default 0
   */
  publicApi.syncUsers = (timeout = 0) => {
    if (timeout) {
      return setTimeout(fireSyncs, Number(timeout));
    }
    fireSyncs();
  };

  /**
   * @function triggerUserSyncs
   * @summary A `syncUsers` wrapper for determining if enableOverride has been turned on
   * @public
   */
  publicApi.triggerUserSyncs = () => {
    if (usConfig.enableOverride) {
      publicApi.syncUsers();
    }
  };

  /**
   * @function fireBidderSyncs
   * @summary Trigger the queued user syncs of the given bidders, leaving every other bidder's syncs in the queue
   * @public
   * @param {string[]} bidders The bidders whose syncs should fire now
   */
  publicApi.fireBidderSyncs = (bidders: BidderCode[]) => {
    const isSelected = ([bidder]) => bidders.includes(bidder);
    const pending = queue;
    queue = {
      image: pending.image.filter(isSelected),
      iframe: pending.iframe.filter(isSelected)
    };
    fireSyncs();
    queue = {
      image: pending.image.filter(sync => !isSelected(sync)),
      iframe: pending.iframe.filter(sync => !isSelected(sync))
    };
  };

  publicApi.removeUserSyncs = (options?: RemoveUserSyncsOptions) => internal.removeUserSyncIframes(options);

  publicApi.canBidderRegisterSync = (type, bidder) => {
    if (usConfig.filterSettings) {
      if (shouldBidderBeBlocked(type, bidder)) {
        return false;
      }
    }
    return true;
  };
  return publicApi;
}

export const userSync = newUserSync(Object.defineProperties({
  config: config.getConfig('userSync'),
  isAllowed: isActivityAllowed,
  regRule: registerActivityControl,
}, {
  browserSupportsCookies: {
    get: function() {
      // call storage lazily to give time for consent data to be available
      return browserSupportsUserSyncCookies();
    }
  }
}));

/**
 * @typedef {Object} UserSyncConfig
 *
 * @property {boolean} enableOverride
 * @property {boolean} syncEnabled
 * @property {number} syncsPerBidder
 * @property {string[]} enabledBidders
 * @property {Object} filterSettings
 */
