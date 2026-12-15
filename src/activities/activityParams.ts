import adapterManager from '../adapterManager.js';
import { config } from '../config.js';
import { MODULE_TYPE_BIDDER, type ModuleType } from './modules.js';
import { activityParamsBuilder, type ActivityParams } from './params.js';

/**
 * Utility function for building common activity parameters - broken out to its own
 * file to avoid circular imports.
 */
export const activityParams = activityParamsBuilder((alias) => adapterManager.resolveAlias(alias));

/**
 * `activityParams` for the component that an action (such as a request) is made for. When that is a bidder, and the
 * bidder currently running (`config.getCurrentBidder()`) is the same bidder or an alias of it (directly or through a
 * chain of aliases), the params are for the current bidder: an adapter acting for an alias is subject to the rules
 * set for that alias. This is the same rule that the storage manager uses for device access.
 */
export function callerActivityParams(moduleType: ModuleType, moduleName: string, params?: Partial<ActivityParams>): ActivityParams {
  const currentBidder = config.getCurrentBidder();
  if (moduleType === MODULE_TYPE_BIDDER && currentBidder && adapterManager.resolveAlias(currentBidder) === moduleName) {
    moduleName = currentBidder;
  }
  return activityParams(moduleType, moduleName, params);
}
