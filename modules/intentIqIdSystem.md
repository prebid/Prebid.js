```
Module Name: IntentIQ Id System
Module Type: Id System
Maintainer: julian@intentiq.com, dmytro.piskun@intentiq.com
usp_supported: true
gpp_sids: usnat
```

# Intent IQ Universal ID module

By leveraging the Intent IQ identity graph, our module helps publishers, SSPs, and DSPs overcome the challenges of monetizing cookie-less inventory and preparing for a future without 3rd-party cookies. Our solution implements 1st-party data clustering and provides Intent IQ person IDs with over 90% coverage and unmatched accuracy in supported countries while remaining privacy-friendly and CCPA compliant. This results in increased CPMs, higher fill rates, and, ultimately, lifting overall revenue

# All you need is a few basic steps to start using our solution

## Registration

Navigate to [our portal](https://www.intentiq.com/) and contact our team for partner ID.
check our [documentation](https://be.documents.intentiq.com/intent-iq-prebid-module) to get more information about our solution and how to utilze it's full potential

## Integration

```bash
gulp build –modules=intentIqIdSystem
```

We recommend including the Intent IQ Analytics adapter module for improved visibility

## Configuration

### Parameters

Please find below list of parameters that could be used in configuring Intent IQ Universal ID module

{: .table .table-bordered .table-striped }
| Param under userSync.userIds[] | Scope    | Type     | Description                                                                                                                                                                                                                                                                                                                               | Example                                       |
| ------------------------------ | -------- |----------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------|
| name                           | Required | String   | The name of this module: "intentIqId"                                                                                                                                                                                                                                                                                                     | `"intentIqId"`                                |
| params                         | Required | Object   | Details for IntentIqId initialization.                                                                                                                                                                                                                                                                                                    |                                               |
| params.partner                 | Required | Number   | This is the partner ID value obtained from registering with IntentIQ.                                                                                                                                                                                                                                                                     | `1177538`                                     |
| params.partnerClientId | Optional | String | A user identifier provided by the partner. Its meaning is set by `partnerClientIdType`. | `"client-id"` |
| params.partnerClientIdType | Optional | Number | Type of `partnerClientId`: `0` – partner's own first-party user ID (default, used when omitted); `1` – IDFV (iOS Identifier for Vendor); `3` – IDFV sent together with a MAID (IDFV in `partnerClientId`, MAID in `partnerClientMaid`); `4` – MAID / AAID. | `0` |
| params.partnerClientMaid | Optional | String | MAID / AAID. Used only with `partnerClientIdType: 3`. Without it, the ID is sent as IDFV only (type `1`). | `"maid-value"` |
| params.partnerClientIdSource | Optional | String | EID `source` of another User ID module whose ID is sent as `partnerClientId`, e.g. `"pubcid.org"` for SharedID. Read when the request to IntentIQ is built, so that module must be configured too; if it has no ID yet, or EIDs may not be transmitted to IntentIQ under the consent / activity controls in place, no partner client ID is sent. `partnerClientIdType` applies as usual (default `0`, first-party). Ignored when `partnerClientId` is set. | `"pubcid.org"` |
| params.thirdPartyIds | Optional | Array | User IDs of other IntentIQ partners: `[{ "3rddpi": <partner's IntentIQ dummy ID>, "3rdpcid": "<user ID>" }]`. `3rddpi` is a number or a string of digits. Contact IntentIQ for the dummy ID. Pairs with a missing value and repeated pairs are skipped. | `[{ "3rddpi": 53, "3rdpcid": "xyz789" }]` |
| params.pai                     | Optional | String   | This is the partner customer ID / advertiser ID, it is a dynamic value attached to the request.                                                                                                                                                                                                                                           | `"advertiser1"`                               |
| params.callback                | Optional | Function | This is a callback which is triggered with data                                                                                                                                                                                                                                                                               | `(data) => console.log({ data })` |
| params.timeoutInMillis         | Optional | Number   | This is the timeout in milliseconds, which defines the maximum duration before the callback is triggered. The default value is 500.                                                                                                                                                                                                       | `450`                                         |
| params.browserBlackList        | Optional | String   | This is the name of a browser that can be added to a blacklist.                                                                                                                                                                                                                                                                           | `"chrome"`                                    |
| params.domainName              | Optional | String   | Specifies the domain of the page in which the IntentIQ object is currently running and serving the impression. This domain will be used later in the revenue reporting breakdown by domain. For example, cnn.com. It identifies the primary source of requests to the IntentIQ servers, even within nested web pages.                     | `"currentDomain.com"`                         |
| params.gamObjectReference      | Optional | Object   | This is a reference to the Google Ad Manager (GAM) object, which will be used to set targeting. If this parameter is not provided, the group reporting will not be configured.                                                                                                                                                            | `googletag`                                   |
| params.gamParameterName        | Optional | String   | The name of the targeting parameter that will be used to pass the group. If not specified, the default value is `intent_iq_group`.                                                                                                                                                                                                        | `"intent_iq_group"`                           |
| params.sourceMetaData          | Optional | String   | This metadata can be provided by the partner and will be included in the requests URL as a query parameter                                                                                                                                                                                                                                | `"123.123.123.123"`                           |
| params.sourceMetaDataExternal  | Optional | Number   | This metadata can be provided by the partner and will be included in the requests URL as a query parameter                                                                                                                                                                                                                                | `123456`                                      |
| params.iiqServerAddress        | Optional | String   | The base URL for the IntentIQ API server. If parameter is provided in `configParams`, it will be used.                                                                                                                                                                                                                                    | `"https://domain.com"`                        |
| params.iiqPixelServerAddress   | Optional | String   | The base URL for the IntentIQ pixel synchronization server. If parameter is provided in `configParams`, it will be used.                                                                                                                                                                                                                  | `"https://domain.com"`                        |
| params.siloEnabled             | Optional | Boolean  | Determines if first-party data is stored in a siloed storage key. When set to `true`, first-party data is stored under a modified key that appends `_p_` plus the partner value rather than using the default storage key. The default value is `false`.                                                                          | `true`                                        |
| params.groupChanged            | Optional | Function | A callback that is triggered every time the user’s A/B group is set or updated.                                                                                         |`(group) => console.log('Group changed:', group)` |
| params.chTimeout | Optional | Number | Maximum time (in milliseconds) to wait for Client Hints from the browser before sending request. Default value is `10ms` | `30` |
| params. ABTestingConfigurationSource| Optional | String | Determines how AB group will be defined. Possible values: `"IIQServer"` – group defined by IIQ server, `"percentage"` – generated group based on abPercentage, `"group"` – define group based on value provided by partner. | `IIQServer` |
| params.abPercentage | Optional | Number | Percentage for A/B testing group. Default value is `95` | `95` |
| params.group | Optional | String | Define group provided by partner, possible values: `"A"`, `"B"` | `"A"` |
| params.region  | Optional | String | Optional region identifier used to automatically build server endpoints. When specified, region-specific endpoints will be used. (`gdpr`,`emea`, `apac`) | `"gdpr"` |
| params.additionalParams | Optional | Array | This parameter allows sending additional custom key-value parameters with specific destination logic (sync, VR, winreport). Each custom parameter is defined as an object in the array. | `[ { parameterName: “abc”, parameterValue: 123, destination: [1,1,0] } ]` |
| params.additionalParams [0].parameterName | Optional | String | Name of the custom parameter. This will be sent as a query parameter. | `"abc"` |
| params.additionalParams [0].parameterValue | Optional | String / Number | Value to assign to the parameter. | `123` |
| params.additionalParams [0].destination | Optional | Array | Array of numbers either `1` or `0`. Controls where this parameter is sent `[sendWithSync, sendWithVr, winreport]`. | `[1, 0, 0]` |

### Configuration example

```javascript
pbjs.setConfig({
    userSync: {
        userIds: [{
            name: "intentIqId",
            params: {
                partner: 123456,     // valid partner id
                timeoutInMillis: 500,
                browserBlackList: "chrome",
                ABTestingConfigurationSource: 'IIQServer',
                callback: (data) => {...}, // your logic here
                groupChanged: (group) => console.log('Group is', group),
                domainName: "currentDomain.com",
                gamObjectReference: googletag, // Optional parameter
                gamParameterName: "intent_iq_group", // Optional parameter
                sourceMetaData: "123.123.123.123", // Optional parameter
                sourceMetaDataExternal: 123456, // Optional parameter
                chTimeout: 10, // Optional parameter
                abPercentage: 95, // Optional parameter
                region: "gdpr", // Optional parameter 
                additionalParams: [ // Optional parameter
                    {
                      parameterName: "abc",
                      parameterValue: 123,
                      destination: [1, 1, 0] // sendWithSync: true, sendWithVr: true, winreport: false
                    },
                    {
                      parameterName: "xyz",
                      parameterValue: 111,
                      destination: [0, 1, 1] // sendWithSync: false, sendWithVr: true, winreport: true
                    }
                ]
            },
            storage: {
                type: "html5",
                name: "intentIqId",    // set localstorage with this name
                expires: 0,
                refreshInSeconds: 0
            }
        }]
    }
});
```

#### Using another ID module's ID as the partner client ID

`partnerClientIdSource` anchors IntentIQ on an ID another User ID module already provides, such as SharedID, without reading its cookie yourself:

```javascript
pbjs.setConfig({
    userSync: {
        userIds: [{
            name: "sharedId",
            storage: { type: "cookie", name: "_pubcid", expires: 365 }
        }, {
            name: "intentIqId",
            params: {
                partner: 123456,
                partnerClientIdSource: "pubcid.org" // sent as partnerClientId with partnerClientIdType 0 (first-party)
            },
            storage: { type: "html5", name: "intentIqId", expires: 0, refreshInSeconds: 0 }
        }]
    }
});
```
