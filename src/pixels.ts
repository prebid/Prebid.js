import { activityParams } from './activities/activityParams.js';
import type { ModuleType } from './activities/modules.js';
import { getReferrerPolicy } from './activities/pageDetail.js';
import { sendPixel, sendPolitePixel, writeHtmlIntoIframe } from './utils/pixels.js';

function referrerPolicyFor(moduleType: ModuleType, moduleName: string) {
  if (!moduleType || !moduleName) {
    throw new Error('moduleType and moduleName are required');
  }
  return () => getReferrerPolicy(activityParams(moduleType, moduleName));
}

/**
 * A version of triggerPixel for requests made by the given component. Bid adapters should use the bidder code they
 * are running as (which may be an alias).
 */
export function qualifiedTriggerPixel(moduleType: ModuleType, moduleName: string) {
  const getPolicy = referrerPolicyFor(moduleType, moduleName);
  return function triggerPixel(url: string, done?: () => void, timeout?: number) {
    sendPixel(url, { done, timeout, referrerPolicy: getPolicy() });
  };
}

/**
 * A version of politeTriggerPixel for requests made by the given component.
 */
export function qualifiedPoliteTriggerPixel(moduleType: ModuleType, moduleName: string) {
  const getPolicy = referrerPolicyFor(moduleType, moduleName);
  return function politeTriggerPixel(url: string, credentials?: RequestCredentials, immediate?: boolean) {
    sendPolitePixel(url, { credentials, immediate, referrerPolicy: getPolicy() });
  };
}

/**
 * A version of insertHtmlIntoIframe for markup inserted by the given component.
 */
export function qualifiedInsertHtmlIntoIframe(moduleType: ModuleType, moduleName: string) {
  const getPolicy = referrerPolicyFor(moduleType, moduleName);
  return function insertHtmlIntoIframe(htmlCode: string) {
    writeHtmlIntoIframe(htmlCode, getPolicy());
  };
}
