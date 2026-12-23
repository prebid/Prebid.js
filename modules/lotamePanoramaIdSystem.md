# Overview

```
Module Name:  Lotame Panorama Id System
Module Type:  Id System
Maintainer:   prebid@lotame.com
```

# Description

Retrieve the Lotame Panorama Id

# Usage

```
 pbjs.que.push(function() {
    pbjs.setConfig({                
        usersync: {
            userIds: [
                {
                    name: 'lotamePanoramaId',
                    storage: {
                        name: 'panoramaId',
                        type: 'cookie&html5',
                        expires: 7
                    }
                }
            ],
        }
    });
```

| Parameters under `userSync.userIds[]` | Scope | Type | Description | Example |
| ---| --- | --- | --- | --- |
| name | Required | String | Name for the Lotame ID submodule | `"lotamePanoramaId"` |
| storage | Optional | Object | Configures how to cache User IDs locally in the browser | See [storage settings](#storage-settings) |


### Storage Settings

The following settings are available for the `storage` property in the `userSync.userIds[]` object. Please note that inclusion of the `storage` property is optional, but if provided, all three attributes listed below *must* be specified.

The module caches the ID itself, for as long as Lotame's server says it is valid, whether or not `storage` is configured. `storage.type` selects where it is cached; the User ID module does not store its own copy, so `expires` and `refreshInSeconds` have no effect (a copy stored by earlier versions is removed).

| Param name | Scope | Type | Description | Example   |
| --- | --- | --- | --- | --- |
| name | Required | String| Name of the cookie or localStorage where the user ID will be stored; *must* be `"panoramaId"` | `"panoramaId"` |
| type | Required | String | `"cookie&html5"` (preferred)  or `"cookie"` or `"html5"` | `"cookie&html5"` |
| expires | Required | Number | Has no effect: Lotame's server decides how long the ID is cached. Lotame recommends `7`. | `7` |
| serverSet | Optional | Boolean | Set to `true` only when a first-party server re-sets the `_cc_id` cookie (and optionally `panoramaId`) on your domain, for example to give it a longer expiry than browsers allow cookies written from script. The module then doesn't write those cookies again when the value it would write is the one they already hold, so the server's expiry stands; changed values are written as usual. `panoramaId_expiry` changes on every refresh, so it is always written. localStorage is not affected. See the warning below. | `true` |

**Warning: only enable `serverSet` if a first-party server renews `_cc_id`.** `_cc_id` is what lets Lotame return the same Panorama ID over time; in Safari it is the only continuity signal. Today the module rewrites `_cc_id` from script on each refresh, which restarts Safari's 7-day limit on script-set cookies. With `serverSet: true` an unchanged `_cc_id` is no longer rewritten, so its lifetime depends entirely on your server re-setting it. Without such a server, Safari continuity gets worse than with the flag off, so leave it off. With debug logging on, the module notes once per page that `serverSet` is enabled.

`serverSet` only takes effect when `storage` is configured, and then covers both `_cc_id` and `panoramaId`: the User ID module no longer writes its own copy of `panoramaId`. The server should set the cookies for the site's root domain (a `Domain` attribute), as the module does: on each refresh the module removes the copy of `panoramaId` that earlier versions of the User ID module stored as a host-only cookie, and a host-only cookie set by the server under that name would be removed with it.
