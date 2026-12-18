## Yahoo ConnectID User ID Submodule

Yahoo ConnectID user ID Module.

*Note: The storage config should be ommited as the module handles the storage of the needed information.

### Prebid Params

```
pbjs.setConfig({
    userSync: {
        userIds: [{
            name: 'connectId',
            params: {
                pixelId: 58776,
                he: '0bef996248d63cea1529cb86de31e9547a712d9f380146e98bbd39beec70355a'
            }
        }]
    }
});
```
## Parameter Descriptions for the `usersync` Configuration Section
The below parameters apply only to the Yahoo ConnectID user ID Module.

| Param under usersync.userIds[] | Scope | Type | Description | Example |
| --- | --- | --- | --- | --- |
| name | Required | String | The name of this module. | `"connectId"` |
| params | Required | Object | Container of all module params. ||
| params.pixelId | Required unless `endpoint` is set | Number or String | The Yahoo-supplied publisher-specific pixel ID. Used in the default endpoint URL (`https://ups.analytics.yahoo.com/ups/<pixelId>/fed`) and sent as the `pixelId` query parameter. | `"0000"` |
| params.endpoint | Required unless `pixelId` is set | String | ID endpoint URL. Replaces the default pixel URL; the query string is appended after a `?`. | `"https://example.com/ups/fed"` |
| params['1p'] | Optional | Boolean, Number or String | Flags the request as first-party. `1`, `'1'` or `true` sends `1p=1`; anything else, including omitting it, sends `1p=0`. | `true` |
| params.he | Optional | String | The SHA-256 hashed user email address which has been lowercased prior to hashing. |`"ed8ddbf5a171981db8ef938596ca297d5e3f84bcc280041c5880dba3baf9c1d4"`|
| params.puid | Optional | String | A domain-specific user identifier such as a first-party cookie. If not passed, a puid value will be auto-generated and stored in local and / or cookie storage. | `"ab9iibf5a231ii1db8ef911596ca297d5e3f84biii00041c5880dba3baf9c1da"` |

## Storage

The module stores the ID itself, as a JSON object under the `connectId` key, in a cookie on the site's registrable domain (for 365 days) and in localStorage. The object changes only when the ID is fetched. The time the ID was last used is stored separately, under the `connectId_lastUsed` key, in the same places; it is updated on every page view.

`storage.type` (`"cookie"`, `"html5"` or `"cookie&html5"`) limits where the module stores the ID; by default it uses both. When `storage` is set, the User ID module requires `storage.name` and `storage.type` too, and, without `serverSet`, also keeps its own copy of the ID under `storage.name`, which it uses instead of asking the module until that copy expires or needs a refresh (for example, because consent changed).

| Param under usersync.userIds[] | Scope | Type | Description | Example |
| --- | --- | --- | --- | --- |
| storage.serverSet | Optional | Boolean | Set to `true` only when a first-party server re-sets the `connectId` cookie on your registrable domain, for example to give it a longer expiry than browsers allow cookies written from script. The module then doesn't write the `connectId` cookie again when it already holds the value the module would write, so the server's expiry stands; a new or changed ID is written as usual. `connectId_lastUsed` and localStorage are written as usual. With `serverSet` the User ID module keeps no copy of its own (and removes one stored earlier), so the module checks the ID on every page view and refreshes it on its own schedule. | `true` |

**Only enable `serverSet` if a first-party server renews the `connectId` cookie.** Without the flag, the module rewrites the cookie on every page view, which restarts Safari's 7-day limit on cookies written from script; with it, an unchanged cookie keeps the expiry it was last given, so without such a server it can expire sooner.
