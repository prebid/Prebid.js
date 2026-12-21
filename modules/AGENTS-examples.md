# Worked examples

These compile and pass lint and their specs on `master`. Replace `example`, the URLs and the GVL ID with your own.

They show what [`AGENTS.md`](AGENTS.md#what-reviewers-check) asks of a new module. Their specs are under
[Spec patterns](../test/AGENTS.md#spec-patterns) in `test/AGENTS.md`.

## A bidder adapter

`modules/exampleBidAdapter.ts`: typed params with `RequireAtLeastOne`, `ortbConverter`, validation, user syncs with
consent.

```ts
import { ortbConverter } from '../libraries/ortbConverter/converter.js';
import { getUserSyncParams } from '../libraries/userSyncUtils/userSyncUtils.js';
import { type BidderSpec, registerBidder } from '../src/adapters/bidderFactory.js';
import { BANNER, VIDEO } from '../src/mediaTypes.js';
import type { RequireAtLeastOne } from '../src/types/objects.d.ts';
import { deepSetValue, formatQS } from '../src/utils.js';

const BIDDER_CODE = 'example';
const GVLID = 1234; // your own ID on the IAB Global Vendor List
const ENDPOINT_URL = 'https://bid.example.com/openrtb2/prebid';
const SYNC_URL = 'https://sync.example.com/usersync';

export type ExampleBidParams = RequireAtLeastOne<{
  /**
   * Placement ID, assigned during onboarding.
   */
  placementId?: string;
  /**
   * Publisher ID, for publishers set up with one ID for every placement.
   */
  publisherId?: string;
}, 'placementId' | 'publisherId'>;

declare module '../src/adUnits' {
  interface BidderParams {
    [BIDDER_CODE]: ExampleBidParams;
  }
}

const converter = ortbConverter<typeof BIDDER_CODE>({
  context: {
    netRevenue: true,
    ttl: 300,
    currency: 'USD',
  },
  imp(buildImp, bidRequest, context) {
    const imp = buildImp(bidRequest, context);
    const { placementId, publisherId } = bidRequest.params;
    deepSetValue(imp, `ext.${BIDDER_CODE}`, { placementId, publisherId });
    return imp;
  },
});

const isNonEmptyString = (value: unknown): boolean => typeof value === 'string' && value.length > 0;

export const spec: BidderSpec<typeof BIDDER_CODE> = {
  code: BIDDER_CODE,
  gvlid: GVLID,
  supportedMediaTypes: [BANNER, VIDEO],
  isBidRequestValid(bid) {
    const { placementId, publisherId } = bid.params ?? {} as Partial<ExampleBidParams>;
    return isNonEmptyString(placementId) || isNonEmptyString(publisherId);
  },
  buildRequests(validBidRequests, bidderRequest) {
    return {
      method: 'POST',
      url: ENDPOINT_URL,
      data: converter.toORTB({ bidRequests: validBidRequests, bidderRequest }),
    };
  },
  interpretResponse(serverResponse, request) {
    if (!serverResponse?.body) {
      return [];
    }
    return converter.fromORTB({ response: serverResponse.body, request: request.data });
  },
  getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent, coppa) {
    if (!syncOptions.iframeEnabled || coppa) {
      return [];
    }
    const params = getUserSyncParams(gdprConsent, uspConsent, gppConsent);
    if (params.gpp_sid == null) delete params.gpp_sid;
    const query = formatQS(params);
    return [{ type: 'iframe', url: `${SYNC_URL}${query ? `?${query}` : ''}` }];
  },
};

registerBidder(spec);
```

Notes:

- `converter.toORTB` already carries the page, device, consent, `schain`, EIDs and first-party data. The Floors module
  supplies floors (`imp.bidfloor`), and the Currency module supplies `cur` and conversion. The `imp` hook adds only the
  bidder's own params. A configured ad server currency is also available through `getCurrencyFromBidderRequest` without
  the Currency module.
- `fromORTB` takes the media type from each bid's `mtype`. If the endpoint doesn't set it, set `context.mediaType` or a
  `bidResponse` hook (see the converter's `README.md`); otherwise the converter logs an error and skips the bid.
- The data is sent as `text/plain`, the default, so there is no preflight request.
- The module `.md` (`modules/exampleBidAdapter.md`) has the maintainer address and test params:

  ````md
  # Overview

  ```
  Module Name: Example Bidder Adapter
  Module Type: Bidder Adapter
  Maintainer: prebid@example.com
  ```

  # Description

  Connects to Example's OpenRTB endpoint for banner and video demand.

  # Test Parameters

  ```js
  var adUnits = [{
    code: 'test-div',
    mediaTypes: { banner: { sizes: [[300, 250]] } },
    bids: [{ bidder: 'example', params: { placementId: 'test-placement' } }]
  }];
  ```
  ````

## A User ID submodule

`modules/exampleIdSystem.ts`: typed params and ID, storage manager with the module type, a GVL ID, a local disclosure,
consent on the request, and EIDs. List it under `userId` in `modules/.submodules.json`.

```ts
import { MODULE_TYPE_UID } from '../src/activities/modules.js';
import { ajax } from '../src/ajax.js';
import { submodule } from '../src/hook.js';
import { getStorageManager } from '../src/storageManager.js';
import { formatQS, logWarn } from '../src/utils.js';
import { parseUntrustedJSON } from '../src/utils/untrustedJson.js';
import { getUserSyncParams } from '../libraries/userSyncUtils/userSyncUtils.js';

import type { IdProviderSpec } from './userId/spec.ts';

const MODULE_NAME = 'exampleId' as const;
const GVLID = 1234; // your own ID on the IAB Global Vendor List
const ENDPOINT_URL = 'https://id.example.com/v1/id';
const OPT_OUT_KEY = '_exid_optout';

export type ExampleIdParams = {
  /**
   * Partner ID, assigned during onboarding.
   */
  partnerId: number;
};

declare module './userId/spec' {
  interface UserId {
    exampleId: string;
  }
  interface ProvidersToId {
    exampleId: 'exampleId';
  }
  interface ProviderParams {
    exampleId: ExampleIdParams;
  }
}

export const storage = getStorageManager({ moduleType: MODULE_TYPE_UID, moduleName: MODULE_NAME });

function hasOptedOut() {
  return !!storage.getDataFromLocalStorage(OPT_OUT_KEY);
}

export const exampleIdSubmodule: IdProviderSpec<typeof MODULE_NAME> = {
  name: MODULE_NAME,
  gvlid: GVLID,
  disclosureURL: 'local://modules/exampleIdSystem.json',
  decode(value) {
    if (hasOptedOut()) {
      return undefined;
    }
    const id = typeof value === 'string' ? value : value?.id;
    return typeof id === 'string' && id.length > 0 ? { exampleId: id } : undefined;
  },
  getId(config, consentData) {
    if (typeof config.params?.partnerId !== 'number') {
      logWarn(`${MODULE_NAME}: params.partnerId must be a number`);
      return undefined;
    }
    if (hasOptedOut()) {
      return undefined;
    }
    const consent = getUserSyncParams(consentData?.gdpr, consentData?.usp, consentData?.gpp);
    if (consent.gpp_sid == null) delete consent.gpp_sid;
    const query = formatQS({
      partner: String(config.params.partnerId),
      ...consent,
    });
    return {
      callback(setId) {
        ajax(`${ENDPOINT_URL}?${query}`, {
          success(response) {
            try {
              setId(parseUntrustedJSON(response)?.id);
            } catch (e) {
              setId(undefined);
            }
          },
          error() {
            setId(undefined);
          },
        }, undefined, { method: 'GET' });
      },
    };
  },
  eids: {
    exampleId: {
      source: 'example.com',
      atype: '1',
    },
  },
};

submodule('userId', exampleIdSubmodule);
```

The module reads one key of its own, so it discloses it in `metadata/disclosures/modules/exampleIdSystem.json`, in the
IAB device storage disclosure format with `"*"` as the domain. The ID itself is stored by the User ID module under the
publisher's storage config. A module whose GVL entry already discloses the key needs no local file and no
`disclosureURL`.

```json
{
  "disclosures": [
    {
      "identifier": "_exid_optout",
      "type": "web",
      "domains": ["*"],
      "purposes": [1]
    }
  ],
  "domains": [
    {
      "domain": "*",
      "use": "Example ID reads an opt-out flag from first-party storage."
    }
  ]
}
```
