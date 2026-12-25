# Overview

Module Name: Teads Id System
Module Type: User Id System
Maintainer: innov-ssp@teads.com

# Description

Teads user identification system. GDPR & CCPA compliant.

## Example configuration for publishers:

    pbjs.setConfig({
        userSync: {
            userIds: [{
                name: 'teadsId',
                params: {
                    pubId: 1234
                }
            }]
        }
    });

## Storage

The module stores the Teads ID itself, in the `_tfpvi` cookie, host-only (no `Domain` attribute), for 365 days, and
writes it whenever Teads returns an ID; it deletes it when Teads returns none. It sends the stored value to Teads.

| Param under userSync.userIds[] | Scope | Type | Description | Example |
| --- | --- | --- | --- | --- |
| storage.serverSet | Optional | Boolean | Set to `true` only when a first-party server re-sets the `_tfpvi` cookie on your site's host, for example to give it a longer expiry than browsers allow cookies written from script. The module then doesn't write `_tfpvi` again when it already holds the ID Teads returns, so the server's expiry stands; a new or changed ID is written as usual, and the cookie is still deleted when Teads returns no ID. With `serverSet` the User ID module keeps no copy of its own (and removes one stored earlier), so the module still asks Teads on every page view. | `true` |

When `storage` is set, the User ID module also requires `storage.name` and `storage.type`: use a name the module
doesn't store itself, such as `"teadsId"`, not `_tfpvi`.

**Only enable `serverSet` if a first-party server renews `_tfpvi`.** Without the flag, the module rewrites the cookie
on every page view, which restarts Safari's 7-day limit on cookies written from script; with it, an unchanged cookie
keeps the expiry it was last given, so without such a server it can expire sooner.

    pbjs.setConfig({
        userSync: {
            userIds: [{
                name: 'teadsId',
                params: {
                    pubId: 1234
                },
                storage: { type: 'cookie', name: 'teadsId', serverSet: true }
            }]
        }
    });
