import { logWarn } from '../utils.js';
import type { ORTBFragments } from '../types/common.d.ts';

type FPD = ORTBFragments['global'];

// mutually exclusive ORTB sections in order of priority - 'dooh' beats 'app' & 'site' and 'app' beats 'site';
// if one is set, the others will be removed
export const CLIENT_SECTIONS = ['dooh', 'app', 'site'];

export function clientSectionChecker(logPrefix: string): (ortb2: FPD) => FPD {
  return function onlyOneClientSection(ortb2) {
    CLIENT_SECTIONS.reduce<string | null>((found, section) => {
      if (hasSection(ortb2, section)) {
        if (found != null) {
          logWarn(`${logPrefix} specifies both '${found}' and '${section}'; dropping the latter.`);
          delete ortb2[section];
        } else {
          found = section;
        }
      }
      return found;
    }, null);
    return ortb2;
  };
}

export function hasSection(ortb2: FPD, section: string): boolean {
  return ortb2[section] != null && Object.keys(ortb2[section]).length > 0;
}
