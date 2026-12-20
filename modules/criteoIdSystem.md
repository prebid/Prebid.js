# Overview

Module Name: Criteo ID System
Module Type: User ID System
Maintainer: prebid@criteo.com

# Description

Criteo ID for Exchanges. The module calls Criteo on every page view and needs no configuration parameters. It
stores the Criteo ID itself, in `cto_bidid`, and Criteo's bundle in `cto_bundle`: as cookies on the site's
registrable domain (for 390 days, counted from each write) and in localStorage.

## Example configuration for publishers

    pbjs.setConfig({
        userSync: {
            userIds: [{
                name: 'criteo'
            }]
        }
    });

## Storage

Criteo recommends not configuring `storage` for this module: it caches the ID itself. The module reads two settings
from it when it is set (the User ID module then also requires `storage.name` and `storage.type`):

| Param under userSync.userIds[] | Scope | Type | Description | Example |
| --- | --- | --- | --- | --- |
| storage.type | Required with `storage` | String | `"cookie"` or `"html5"` limits where the module stores `cto_bidid` and `cto_bundle`; `"cookie&html5"` uses both, as the module does without `storage`. The User ID module rejects the whole configuration when `storage` is set without a valid `type`. | `"cookie&html5"` |
| storage.serverSet | Optional | Boolean | Set to `true` only when a first-party server re-sets the `cto_bidid` and `cto_bundle` cookies on your registrable domain, for example to give them a longer expiry than browsers allow cookies written from script. The module then doesn't write a cookie again when it already holds the value the module would write, so the server's expiry stands; a new or changed value is written as usual, and a missing ID is still deleted. localStorage is written as usual. With `serverSet` the User ID module keeps no copy of its own (and removes one stored earlier), so the module still calls Criteo on every page view. | `true` |

When `storage` is set, the User ID module also requires `storage.name`: use a name the module doesn't store itself,
such as `"criteoId"`, not `cto_bidid` or `cto_bundle`.

**Only enable `serverSet` if a first-party server renews these cookies.** Without the flag, the module rewrites them
whenever Criteo returns them, which restarts Safari's 7-day limit on cookies written from script; with it, an
unchanged cookie keeps the expiry it was last given, so without such a server it can expire sooner. It helps only as
long as Criteo returns the same `bidId` and `bundle` for the ones the browser sent; a changed value is written from
script.

    pbjs.setConfig({
        userSync: {
            userIds: [{
                name: 'criteo',
                storage: { type: 'cookie&html5', name: 'criteoId', serverSet: true }
            }]
        }
    });
