import { flattenObj, formatQS as mnFormatQS, pick } from './utils.js';
import { formatQS, triggerPixel, isPlainObject } from '../../src/utils.js';
import {
  ANALYTICS_VERSION, BID_SUCCESS,
  EVENT_PIXEL_URL, LOG_APPR,
  LOGGING_TOPICS,
  MEDIANET, mnetGlobals, POST_ENDPOINT,
  PREBID_VERSION
} from './constants.js';
import { qualifiedAjaxBuilder, qualifiedSendBeacon } from '../../src/ajax.js';
import { getRefererInfo } from '../../src/refererDetection.js';
import { activityParams } from '../../src/activities/activityParams.js';
import { MODULE_TYPE_ANALYTICS, MODULE_TYPE_BIDDER } from '../../src/activities/modules.js';
import { getGlobal } from '../../src/prebidGlobal.js';

const ANALYTICS_CALLER = [MODULE_TYPE_ANALYTICS, 'medianetAnalytics'];
const sendBeacon = qualifiedSendBeacon(...ANALYTICS_CALLER);

export function shouldLogAPPR(auctionData, adUnitId) {
  const adSlot = auctionData.adSlots[adUnitId];
  return (
    (
      mnetGlobals.configuration.shouldLogAPPR
    ) &&
    !adSlot.logged[LOG_APPR]
  );
}

// common error logger for medianet analytics and bid adapter
export function errorLogger(event, data = undefined, analytics = true, loggingEndpoint = POST_ENDPOINT, bidder = MEDIANET) {
  const caller = analytics ? ANALYTICS_CALLER : [MODULE_TYPE_BIDDER, bidder];
  const { name, cid, value, relatedData, logData, project } = isPlainObject(event) ? { ...event, logData: data } : { name: event, relatedData: data };
  const refererInfo = mnetGlobals.refererInfo || getRefererInfo(activityParams(...caller));
  const errorData = Object.assign({},
    {
      logid: 'kfk',
      evtid: LOGGING_TOPICS.PROJECT_EVENTS,
      project: project || (analytics ? 'prebidanalytics' : 'prebid'),
      dn: refererInfo.domain || '',
      requrl: refererInfo.topmostLocation || '',
      pbav: getGlobal().medianetGlobals.analyticsEnabled ? ANALYTICS_VERSION : '',
      pbver: PREBID_VERSION,
      // To handle media.net alias bidderAdapter (params.cid) code errors
      cid: cid || mnetGlobals.configuration.cid || '',
      event: name || '',
      value: value || '',
      rd: relatedData || '',
    },
    logData);
  const loggingHost = analytics ? EVENT_PIXEL_URL : loggingEndpoint;
  const payload = analytics ? mnFormatQS(errorData) : formatQS(errorData);

  function send() {
    if (!analytics) {
      fireAjaxLog(caller, loggingHost, payload, pick(errorData, ['cid', 'project', 'name as value']));
      return;
    }
    const pixelUrl = getUrl();
    mnetGlobals.errorQueue.push(pixelUrl);
    triggerPixel(pixelUrl);
  }

  function getUrl() {
    return loggingHost + '?' + payload;
  }

  return {
    send,
    getUrl
  };
}

// Log generation for APPR & RA
export function getLoggingPayload(queryParams, logType) {
  const loggingTopic = LOGGING_TOPICS[logType];
  return `logid=kfk&evtid=${loggingTopic}&${queryParams}`;
}

export function firePostLog(loggingHost, payload) {
  try {
    mnetGlobals.logsQueue.push(loggingHost + '?' + payload);
    const isSent = sendBeacon(loggingHost, payload);
    if (!isSent) {
      fireAjaxLog(ANALYTICS_CALLER, loggingHost, payload);
      errorLogger('sb_log_failed').send();
    }
  } catch (e) {
    fireAjaxLog(ANALYTICS_CALLER, loggingHost, payload);
    errorLogger('sb_not_supported').send();
  }
}

function fireAjaxLog(caller, loggingHost, payload, errorData = {}) {
  qualifiedAjaxBuilder(...caller)(loggingHost,
    {
      success: () => undefined,
      error: (_, { reason }) => errorLogger(Object.assign(errorData, { name: 'ajax_log_failed', relatedData: reason })).send()
    },
    payload,
    {
      method: 'POST',
      withCredentials: false,
    }
  );
}

export function mergeFieldsToLog(objParams) {
  const logParams = Object.keys(objParams).map((param) => {
    const value = objParams[param];
    return `${param}=${value === undefined ? '' : value}`;
  });
  return logParams.join('||');
}

export function getProcessedParams(params, status) {
  if (params === undefined || status !== BID_SUCCESS) return '';
  const clonedFlattenParams = flattenObj(params, '', {});
  return JSON.stringify(clonedFlattenParams);
}
