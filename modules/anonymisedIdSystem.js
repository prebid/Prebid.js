// This file exists for backwards compatibility only.
// Anonymised has withdrawn the anonymisedId submodule. Kept as a no-op ID submodule so
// publishers building with --modules=anonymisedIdSystem still get a working bundle.
// This file will be removed in Prebid 12.
import { submodule } from '../src/hook.js';
import { logWarn } from '../src/utils.js';

export const anonymisedIdSubmodule = {
  name: 'anonymisedId',
  getId() {
    logWarn('anonymisedIdSystem has been removed and no longer provides an ID. Please remove it from your configuration.');
    return undefined;
  },
  decode() {
    return undefined;
  }
};

submodule('userId', anonymisedIdSubmodule);
