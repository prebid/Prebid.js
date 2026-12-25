/**
 * Helpers for User ID modules that store their own cookies and honour `storage.serverSet`: a first-party server sets
 * those cookies for longer than script can (Safari caps script-set cookies at 7 days), so rewriting an unchanged value
 * from script would shorten its expiry.
 */

/**
 * @param {Object} storage - The module's storage manager
 * @param {Object} [storageConfig] - The submodule's `storage` config
 * @param {string} key - The cookie's name
 * @param {*} value - The value about to be written
 * @returns {boolean} true if `storageConfig.serverSet` is `true` and the cookie already holds `value`, so it should not
 * be written again. A cookie that can't be read counts as different.
 */
export function keepServerSetCookie(storage, storageConfig, key, value) {
  if (storageConfig?.serverSet !== true) {
    return false;
  }
  try {
    return storage.getCookie(key) === String(value);
  } catch (e) {
    // e.g. a cookie that isn't valid URI encoding: writing the new value repairs it
    return false;
  }
}
