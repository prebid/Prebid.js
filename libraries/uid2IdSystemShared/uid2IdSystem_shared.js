import { qualifiedAjaxBuilder } from '../../src/ajax.js';
import { MODULE_TYPE_UID } from '../../src/activities/modules.js';
import { cyrb53Hash, logError } from '../../src/utils.js';

export const Uid2CodeVersion = '1.1';

function isValidIdentity(identity) {
  return !!(typeof identity === 'object' && identity !== null && identity.advertising_token && identity.identity_expires && identity.refresh_from && identity.refresh_token && identity.refresh_expires);
}

// Helper function to prepend message
function prependMessage(message) {
  return `UID2 shared library - ${message}`;
}

// Wrapper function for logInfo
function logInfoWrapper(logInfo, ...args) {
  logInfo(prependMessage(args[0]), ...args.slice(1));
}

// This is extracted from an in-progress API client. Once it's available via NPM, this class should be replaced with the NPM package.
/**
 * Normalize an email address as UID2 and EUID define it
 * (https://unifiedid.com/docs/getting-started/gs-normalization-encoding): trim it and lowercase it; for a gmail.com
 * address, also drop the dots and anything from a `+` in the part before the `@`. Also used by modules that hash an
 * email address themselves (idImportLibrary), so the same address typed differently gives the same hash.
 * @param {string} email the address
 * @returns {string|undefined} the normalized address, or undefined if it isn't one (empty, a space inside, not exactly
 * one `@`, or an empty part either side of it)
 */
export function normalizeEmail(email) {
  if (!email || !email.length) return;

  const parsedEmail = email.trim().toLowerCase();
  if (/\s/.test(parsedEmail)) return;

  const parts = parsedEmail.split('@');
  if (parts.length !== 2 || parts.some(part => part === '')) return;
  const [address, domain] = parts;

  const parsedAddress = domain === 'gmail.com' ? address.replaceAll('.', '').split('+')[0] : address;
  return parsedAddress ? `${parsedAddress}@${domain}` : undefined;
}

/**
 * Hash a value as UID2 and EUID hash a normalized email address or phone number
 * (https://unifiedid.com/docs/getting-started/gs-normalization-encoding): SHA-256, base64-encoded. Uses WebCrypto,
 * which is only there in a secure context (HTTPS).
 * @param {string} value the value to hash
 * @returns {Promise<string>} the base64-encoded SHA-256 digest
 */
export async function sha256Base64(value) {
  const hash = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return btoa(Array.from(new Uint8Array(hash), (x) => String.fromCodePoint(x)).join(''));
}

export class Uid2ApiClient {
  constructor(opts, clientId, logInfo, logWarn) {
    this._baseUrl = opts.baseUrl;
    this._ajax = qualifiedAjaxBuilder(MODULE_TYPE_UID, opts.moduleName);
    this._clientVersion = clientId;
    this._logInfo = (...args) => logInfoWrapper(logInfo, ...args);
    this._logWarn = logWarn;
  }

  createArrayBuffer(text) {
    const arrayBuffer = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      arrayBuffer[i] = text.charCodeAt(i);
    }
    return arrayBuffer;
  }

  hasStatusResponse(response) {
    return typeof (response) === 'object' && response && response.status;
  }

  isValidRefreshResponse(response) {
    return this.hasStatusResponse(response) && (
      response.status === 'optout' || response.status === 'expired_token' || (response.status === 'success' && response.body && isValidIdentity(response.body))
    );
  }

  ResponseToRefreshResult(response) {
    if (this.isValidRefreshResponse(response)) {
      if (response.status === 'success') { return { status: response.status, identity: response.body }; }
      if (response.status === 'optout') { return { status: response.status, identity: 'optout' }; }
      return response;
    } else { return prependMessage(`Response didn't contain a valid status`); }
  }

  callRefreshApi(refreshDetails) {
    const url = this._baseUrl + '/v2/token/refresh';
    let resolvePromise;
    let rejectPromise;
    const promise = new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    this._logInfo('Sending refresh request', refreshDetails);
    this._ajax(url, {
      success: (responseText) => {
        try {
          if (!refreshDetails.refresh_response_key) {
            this._logInfo('No response decryption key available, assuming unencrypted JSON');
            const response = JSON.parse(responseText);
            const result = this.ResponseToRefreshResult(response);
            if (typeof result === 'string') { rejectPromise(prependMessage(result)); } else { resolvePromise(result); }
          } else {
            this._logInfo('Decrypting refresh API response');
            const encodeResp = this.createArrayBuffer(atob(responseText));
            window.crypto.subtle.importKey('raw', this.createArrayBuffer(atob(refreshDetails.refresh_response_key)), { name: 'AES-GCM' }, false, ['decrypt'])
              .then((key) => {
                this._logInfo('Imported decryption key');
                return window.crypto.subtle.decrypt({
                  name: 'AES-GCM',
                  iv: encodeResp.slice(0, 12),
                  tagLength: 128, // The tagLength you used to encrypt (if any)
                }, key, encodeResp.slice(12));
              })
              .then((decrypted) => {
                const decryptedResponse = String.fromCharCode(...new Uint8Array(decrypted));
                this._logInfo('Decrypted to:', decryptedResponse);
                const response = JSON.parse(decryptedResponse);
                const result = this.ResponseToRefreshResult(response);
                if (typeof result === 'string') { rejectPromise(prependMessage(result)); } else { resolvePromise(result); }
              })
              .catch((reason) => {
                this._logWarn(prependMessage(`Call to UID2 API failed`), reason);
                rejectPromise(prependMessage('Call to UID2 API failed'));
              });
          }
        } catch (_err) {
          rejectPromise(prependMessage(responseText));
        }
      },
      error: (error, xhr) => {
        try {
          this._logInfo('Error status, assuming unencrypted JSON');
          const response = JSON.parse(xhr.responseText);
          const result = this.ResponseToRefreshResult(response);
          if (typeof result === 'string') { rejectPromise(prependMessage(result)); } else { resolvePromise(result); }
        } catch (_e) {
          rejectPromise(prependMessage(error));
        }
      }
    }, refreshDetails.refresh_token, {
      method: 'POST',
      withCredentials: false,
      customHeaders: {
        'X-UID2-Client-Version': this._clientVersion
      }
    });
    return promise;
  }
}
export class Uid2StorageManager {
  constructor(storage, preferLocalStorage, storageName, logInfo) {
    this._storage = storage;
    this._preferLocalStorage = preferLocalStorage;
    this._storageName = storageName;
    this._logInfo = (...args) => logInfoWrapper(logInfo, ...args);
  }

  readCookie(cookieName) {
    return this._storage.cookiesAreEnabled() ? this._storage.getCookie(cookieName) : null;
  }

  readLocalStorage(key) {
    return this._storage.localStorageIsEnabled() ? this._storage.getDataFromLocalStorage(key) : null;
  }

  readModuleCookie() {
    return this.parseIfContainsBraces(this.readCookie(this._storageName));
  }

  writeModuleCookie(value) {
    const expires = new Date(Date.now() + 60 * 60 * 24 * 1000).toUTCString();
    this._storage.setCookie(this._storageName, JSON.stringify(value), expires);
  }

  readModuleStorage() {
    return this.parseIfContainsBraces(this.readLocalStorage(this._storageName));
  }

  writeModuleStorage(value) {
    this._storage.setDataInLocalStorage(this._storageName, JSON.stringify(value));
  }

  readProvidedCookie(cookieName) {
    return JSON.parse(this.readCookie(cookieName));
  }

  parseIfContainsBraces(value) {
    return (value?.includes('{')) ? JSON.parse(value) : value;
  }

  storeValue(value) {
    if (this._preferLocalStorage) {
      this.writeModuleStorage(value);
    } else {
      this.writeModuleCookie(value);
    }
  }

  getStoredValueWithFallback() {
    const preferredStorageLabel = this._preferLocalStorage ? 'local storage' : 'cookie';
    const preferredStorageGet = (this._preferLocalStorage ? this.readModuleStorage : this.readModuleCookie).bind(this);
    const preferredStorageSet = (this._preferLocalStorage ? this.writeModuleStorage : this.writeModuleCookie).bind(this);
    const fallbackStorageGet = (this._preferLocalStorage ? this.readModuleCookie : this.readModuleStorage).bind(this);

    const storedValue = preferredStorageGet();

    if (!storedValue) {
      const fallbackValue = fallbackStorageGet();
      if (fallbackValue) {
        this._logInfo(`${preferredStorageLabel} was empty, but found a fallback value.`);
        if (typeof fallbackValue === 'object') {
          this._logInfo(`Copying the fallback value to ${preferredStorageLabel}.`);
          preferredStorageSet(fallbackValue);
        }
        return fallbackValue;
      }
    } else if (typeof storedValue === 'string') {
      const fallbackValue = fallbackStorageGet();
      if (fallbackValue && typeof fallbackValue === 'object') {
        this._logInfo(`${preferredStorageLabel} contained a basic token, but found a refreshable token fallback. Copying the fallback value to ${preferredStorageLabel}.`);
        preferredStorageSet(fallbackValue);
        return fallbackValue;
      }
    }
    return storedValue;
  }
}

// The parts of a stored value that say whose identity it is: the token the publisher supplied, or the (hashed) DII used
// for client-side token generation. Refreshing a token changes latestToken but none of these.
function storedIdentityKey(storedValue) {
  if (!storedValue || typeof storedValue !== 'object') return JSON.stringify(storedValue ?? null);
  return JSON.stringify([
    storedValue.originalToken?.advertising_token ?? null,
    storedValue.originalIdentity?.identity ?? null,
    storedValue.originalIdentity?.salt ?? null,
  ]);
}

// For each storage name, the identity of the most recent refresh started on this page. A refresh that resolves after a
// refresh for a different identity was started is out of date, even if neither has written to storage yet.
const latestRefreshIdentity = {};

/**
 * Refresh `token` and store the result.
 * @param {string} baseUrl
 * @param {object} token the token to refresh
 * @param {string} clientId
 * @param {string} moduleName
 * @param {Uid2StorageManager} storageManager
 * @param {function} _logInfo
 * @param {function} _logWarn
 * @param {object} [original] what the refreshed token was originally derived from, kept in storage so later page
 * loads can tell whether it still belongs to the current user: `originalToken` (the token the publisher supplied,
 * defaults to `token`) and `originalIdentity` (for client-side token generation).
 * @returns {Promise<object>} the refreshed tokens, which are stored. If a refresh for a different identity was started
 * on this page since, the result is discarded, and the tokens in storage are returned if they belong to that newer
 * refresh, otherwise null, so that tokens Uid2GetId ignored are not used. If storage was given a different identity
 * while the request was in flight (by another tab, or because another user logged in), the refreshed tokens are
 * returned but not stored, so that neither user's tokens are handed to the other.
 */
function refreshTokenAndStore(baseUrl, token, clientId, moduleName, storageManager, _logInfo, _logWarn, original = {}) {
  _logInfo('UID2 base url provided: ', baseUrl);
  const client = new Uid2ApiClient({ baseUrl, moduleName }, clientId, _logInfo, _logWarn);
  const tokens = {
    originalToken: original.originalToken ?? token,
  };
  if (original.originalIdentity) tokens.originalIdentity = original.originalIdentity;
  const requestIdentity = storedIdentityKey(tokens);
  const storageName = storageManager._storageName;
  latestRefreshIdentity[storageName] = requestIdentity;
  const identityAtRequest = storedIdentityKey(storageManager.getStoredValueWithFallback());
  return client.callRefreshApi(token).then((response) => {
    _logInfo('Refresh endpoint responded with:', response);
    const storedTokens = storageManager.getStoredValueWithFallback();
    const latestIdentity = latestRefreshIdentity[storageName];
    if (latestIdentity !== requestIdentity) {
      _logWarn('UID2 shared library - Stored identity changed while a token refresh was in flight; discarding the refreshed token.');
      // Storage may still hold tokens that Uid2GetId ignored for this page (e.g. another user's from an earlier visit).
      // Only hand them on if they belong to the newer refresh; otherwise leave the ID to that refresh.
      return storedTokens && storedIdentityKey(storedTokens) === latestIdentity ? storedTokens : null;
    }
    tokens.latestToken = response.identity;
    const storedIdentity = storedTokens ? storedIdentityKey(storedTokens) : identityAtRequest;
    if (storedIdentity !== identityAtRequest && storedIdentity !== requestIdentity) {
      _logWarn('UID2 shared library - Stored identity changed while a token refresh was in flight; not storing the refreshed token.');
      // Another page (e.g. a different tab, with its own user) or a later invocation on this page stored a different
      // identity while the request was in flight. Its tokens are left in storage, and this page gets the tokens of the
      // identity it refreshed. The userId module ignores the callback of an invocation superseded on this page.
      return tokens;
    }
    storageManager.storeValue(tokens);
    return tokens;
  });
}

let clientSideTokenGenerator;
if (FEATURES.UID2_CSTG) {
  const SERVER_PUBLIC_KEY_PREFIX_LENGTH = 9;

  clientSideTokenGenerator = {
    isCSTGOptionsValid(maybeOpts, _logWarn) {
      if (typeof maybeOpts !== 'object' || maybeOpts === null) {
        _logWarn('CSTG is not being used, but is included in the Prebid.js bundle. You can reduce the bundle size by passing "--disable UID2_CSTG" to the Prebid.js build.');
        return false;
      }

      const opts = maybeOpts;
      if (!opts.serverPublicKey && !opts.subscriptionId) {
        _logWarn('CSTG has been enabled but its parameters have not been set.');
        return false;
      }
      if (typeof opts.serverPublicKey !== 'string') {
        _logWarn('CSTG opts.serverPublicKey must be a string');
        return false;
      }
      const serverPublicKeyPrefix = /^(UID2|EUID)-X-[A-Z]-.+/;
      if (!serverPublicKeyPrefix.test(opts.serverPublicKey)) {
        _logWarn(
          `CSTG opts.serverPublicKey must match the regular expression ${serverPublicKeyPrefix}`
        );
        return false;
      }
      // We don't do any further validation of the public key, as we will find out
      // later if it's valid by using importKey.

      if (typeof opts.subscriptionId !== 'string') {
        _logWarn('CSTG opts.subscriptionId must be a string');
        return false;
      }
      if (opts.subscriptionId.length === 0) {
        _logWarn('CSTG opts.subscriptionId is empty');
        return false;
      }
      return true;
    },

    getValidIdentity(opts, _logWarn) {
      if (opts.emailHash) {
        if (!UID2DiiNormalization.isBase64Hash(opts.emailHash)) {
          _logWarn('CSTG opts.emailHash is invalid');
          return;
        }
        return { email_hash: opts.emailHash };
      }

      if (opts.phoneHash) {
        if (!UID2DiiNormalization.isBase64Hash(opts.phoneHash)) {
          _logWarn('CSTG opts.phoneHash is invalid');
          return;
        }
        return { phone_hash: opts.phoneHash };
      }

      if (opts.email) {
        const normalizedEmail = UID2DiiNormalization.normalizeEmail(opts.email);
        if (normalizedEmail === undefined) {
          _logWarn('CSTG opts.email is invalid');
          return;
        }
        return { email: normalizedEmail };
      }

      if (opts.phone) {
        if (!UID2DiiNormalization.isNormalizedPhone(opts.phone)) {
          _logWarn('CSTG opts.phone is invalid');
          return;
        }
        return { phone: opts.phone };
      }
    },

    // Whether opts names an identity (valid or not) for getValidIdentity to check.
    hasSuppliedIdentity(opts) {
      return ['emailHash', 'phoneHash', 'email', 'phone'].some((key) => opts[key]);
    },

    isStoredTokenInvalid(cstgIdentity, storedTokens, _logInfo, _logWarn) {
      if (storedTokens) {
        if (storedTokens.latestToken === 'optout') {
          return true;
        }
        const identity = Object.values(cstgIdentity)[0];
        if (!this.isStoredTokenFromSameIdentity(storedTokens, identity)) {
          _logInfo(
            'CSTG supplied new identity - ignoring stored value.',
            storedTokens.originalIdentity,
            cstgIdentity
          );
          // Stored token wasn't originally sourced from the provided identity - ignore the stored value. A new user has logged in?
          return true;
        }
      }
      return false;
    },

    async generateTokenAndStore(
      baseUrl,
      cstgOpts,
      cstgIdentity,
      moduleName,
      storageManager,
      _logInfo,
      _logWarn
    ) {
      _logInfo('UID2 cstg opts provided: ', JSON.stringify(cstgOpts));
      const client = new UID2CstgApiClient(
        { baseUrl, moduleName, cstg: cstgOpts },
        _logInfo,
        _logWarn
      );
      const response = await client.generateToken(cstgIdentity);
      _logInfo('CSTG endpoint responded with:', response);
      const tokens = {
        originalIdentity: this.encodeOriginalIdentity(cstgIdentity),
        latestToken: response.identity,
      };
      storageManager.storeValue(tokens);
      return tokens;
    },

    isStoredTokenFromSameIdentity(storedTokens, identity) {
      if (!storedTokens.originalIdentity) return false;
      return (
        cyrb53Hash(identity, storedTokens.originalIdentity.salt) ===
        storedTokens.originalIdentity.identity
      );
    },

    encodeOriginalIdentity(identity) {
      const identityValue = Object.values(identity)[0];
      const salt = Math.floor(Math.random() * Math.pow(2, 32));
      return {
        identity: cyrb53Hash(identityValue, salt),
        salt,
      };
    },
  };

  class UID2DiiNormalization {
    static isBase64Hash(value) {
      if (!(value && value.length === 44)) {
        return false;
      }

      try {
        // A SHA-256 hash is 32 bytes. 44 Base64 characters can also encode 33 bytes (with no padding), so check the
        // decoded length too.
        const decoded = atob(value);
        return decoded.length === 32 && btoa(decoded) === value;
      } catch (err) {
        return false;
      }
    }

    static isNormalizedPhone(phone) {
      return /^\+[0-9]{10,15}$/.test(phone);
    }

    static normalizeEmail(email) {
      return normalizeEmail(email);
    }
  }

  class UID2CstgApiClient {
    constructor(opts, logInfo, logWarn) {
      this._baseUrl = opts.baseUrl;
      this._ajax = qualifiedAjaxBuilder(MODULE_TYPE_UID, opts.moduleName);
      this._serverPublicKey = opts.cstg.serverPublicKey;
      this._subscriptionId = opts.cstg.subscriptionId;
      this._logInfo = (...args) => logInfoWrapper(logInfo, ...args);
      this._logWarn = logWarn;
    }

    hasStatusResponse(response) {
      return typeof response === 'object' && response && response.status;
    }

    isCstgApiSuccessResponse(response) {
      return (
        this.hasStatusResponse(response) &&
        response.status === 'success' &&
        isValidIdentity(response.body)
      );
    }

    isCstgApiOptoutResponse(response) {
      return (
        this.hasStatusResponse(response) &&
        response.status === 'optout');
    }

    isCstgApiClientErrorResponse(response) {
      return (
        this.hasStatusResponse(response) &&
        response.status === 'client_error' &&
        typeof response.message === 'string'
      );
    }

    isCstgApiForbiddenResponse(response) {
      return (
        this.hasStatusResponse(response) &&
        response.status === 'invalid_http_origin' &&
        typeof response.message === 'string'
      );
    }

    stripPublicKeyPrefix(serverPublicKey) {
      return serverPublicKey.substring(SERVER_PUBLIC_KEY_PREFIX_LENGTH);
    }

    async generateCstgRequest(cstgIdentity) {
      if ('email_hash' in cstgIdentity || 'phone_hash' in cstgIdentity) {
        return cstgIdentity;
      }
      if ('email' in cstgIdentity) {
        const emailHash = await UID2CstgCrypto.hash(cstgIdentity.email);
        return { email_hash: emailHash };
      }
      if ('phone' in cstgIdentity) {
        const phoneHash = await UID2CstgCrypto.hash(cstgIdentity.phone);
        return { phone_hash: phoneHash };
      }
    }

    async generateToken(cstgIdentity) {
      const request = await this.generateCstgRequest(cstgIdentity);
      this._logInfo('Building CSTG request for', request);
      const box = await UID2CstgBox.build(
        this.stripPublicKeyPrefix(this._serverPublicKey)
      );
      const encoder = new TextEncoder();
      const now = Date.now();
      const { iv, ciphertext } = await box.encrypt(
        encoder.encode(JSON.stringify(request)),
        encoder.encode(JSON.stringify([now]))
      );

      const exportedPublicKey = await UID2CstgCrypto.exportPublicKey(
        box.clientPublicKey
      );
      const requestBody = {
        payload: UID2CstgCrypto.bytesToBase64(new Uint8Array(ciphertext)),
        iv: UID2CstgCrypto.bytesToBase64(new Uint8Array(iv)),
        public_key: UID2CstgCrypto.bytesToBase64(
          new Uint8Array(exportedPublicKey)
        ),
        timestamp: now,
        subscription_id: this._subscriptionId,
      };
      return this.callCstgApi(requestBody, box);
    }

    async callCstgApi(requestBody, box) {
      const url = this._baseUrl + '/v2/token/client-generate';
      let resolvePromise;
      let rejectPromise;
      const promise = new Promise((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
      });

      this._logInfo('Sending CSTG request', requestBody);
      this._ajax(
        url,
        {
          success: async (responseText, xhr) => {
            try {
              const encodedResp = UID2CstgCrypto.base64ToBytes(responseText);
              const decrypted = await box.decrypt(
                encodedResp.slice(0, 12),
                encodedResp.slice(12)
              );
              const decryptedResponse = new TextDecoder().decode(decrypted);
              const response = JSON.parse(decryptedResponse);
              if (this.isCstgApiSuccessResponse(response)) {
                resolvePromise({
                  status: 'success',
                  identity: response.body,
                });
              } else if (this.isCstgApiOptoutResponse(response)) {
                resolvePromise({
                  status: 'optout',
                  identity: 'optout',
                });
              } else {
                // A 200 should always be a success response.
                // Something has gone wrong.
                rejectPromise(
                  prependMessage(`API error: Response body was invalid for HTTP status 200: ${decryptedResponse}`)
                );
              }
            } catch (err) {
              rejectPromise(prependMessage(err));
            }
          },
          error: (error, xhr) => {
            try {
              if (xhr.status === 400) {
                const response = JSON.parse(xhr.responseText);
                if (this.isCstgApiClientErrorResponse(response)) {
                  rejectPromise(prependMessage(`Client error: ${response.message}`));
                } else {
                  // A 400 should always be a client error.
                  // Something has gone wrong.
                  rejectPromise(
                    prependMessage(`UID2 API error: Response body was invalid for HTTP status 400: ${xhr.responseText}`)
                  );
                }
              } else if (xhr.status === 403) {
                const response = JSON.parse(xhr.responseText);
                if (this.isCstgApiForbiddenResponse(response)) {
                  rejectPromise(prependMessage(`Forbidden: ${response.message}`));
                } else {
                  // A 403 should always be a forbidden response.
                  // Something has gone wrong.
                  rejectPromise(
                    prependMessage(`UID2 API error: Response body was invalid for HTTP status 403: ${xhr.responseText}`)
                  );
                }
              } else {
                rejectPromise(
                  prependMessage(`UID2 API error: Unexpected HTTP status ${xhr.status}: ${error}`)
                );
              }
            } catch (_e) {
              rejectPromise(prependMessage(error));
            }
          },
        },
        JSON.stringify(requestBody),
        { method: 'POST', withCredentials: false }
      );
      return promise;
    }
  }

  class UID2CstgBox {
    static _namedCurve = 'P-256';
    constructor(clientPublicKey, sharedKey) {
      this._clientPublicKey = clientPublicKey;
      this._sharedKey = sharedKey;
    }

    static async build(serverPublicKey) {
      const clientKeyPair = await UID2CstgCrypto.generateKeyPair(
        UID2CstgBox._namedCurve
      );
      const importedServerPublicKey = await UID2CstgCrypto.importPublicKey(
        serverPublicKey,
        this._namedCurve
      );
      const sharedKey = await UID2CstgCrypto.deriveKey(
        importedServerPublicKey,
        clientKeyPair.privateKey
      );
      return new UID2CstgBox(clientKeyPair.publicKey, sharedKey);
    }

    async encrypt(plaintext, additionalData) {
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await window.crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData,
        },
        this._sharedKey,
        plaintext
      );
      return { iv, ciphertext };
    }

    async decrypt(iv, ciphertext) {
      return window.crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv,
        },
        this._sharedKey,
        ciphertext
      );
    }

    get clientPublicKey() {
      return this._clientPublicKey;
    }
  }

  class UID2CstgCrypto {
    static base64ToBytes(base64) {
      const binString = atob(base64);
      return Uint8Array.from(binString, (m) => m.codePointAt(0));
    }

    static bytesToBase64(bytes) {
      const binString = Array.from(bytes, (x) => String.fromCodePoint(x)).join(
        ''
      );
      return btoa(binString);
    }

    static async generateKeyPair(namedCurve) {
      const params = {
        name: 'ECDH',
        namedCurve: namedCurve,
      };
      return window.crypto.subtle.generateKey(params, false, ['deriveKey']);
    }

    static async importPublicKey(publicKey, namedCurve) {
      const params = {
        name: 'ECDH',
        namedCurve: namedCurve,
      };
      return window.crypto.subtle.importKey(
        'spki',
        this.base64ToBytes(publicKey),
        params,
        false,
        []
      );
    }

    static exportPublicKey(publicKey) {
      return window.crypto.subtle.exportKey('spki', publicKey);
    }

    static async deriveKey(serverPublicKey, clientPrivateKey) {
      return window.crypto.subtle.deriveKey(
        {
          name: 'ECDH',
          public: serverPublicKey,
        },
        clientPrivateKey,
        {
          name: 'AES-GCM',
          length: 256,
        },
        false,
        ['encrypt', 'decrypt']
      );
    }

    static async hash(value) {
      return sha256Base64(value);
    }
  }
}

export function Uid2GetId(config, prebidStorageManager, _logInfo, _logWarn) {
  // eslint-disable-next-line no-restricted-syntax
  const logInfo = (...args) => logInfoWrapper(_logInfo, ...args);

  let suppliedToken = null;
  const preferLocalStorage = (config.storage !== 'cookie');
  const storageManager = new Uid2StorageManager(prebidStorageManager, preferLocalStorage, config.internalStorage, logInfo);
  logInfo(`Module is using ${preferLocalStorage ? 'local storage' : 'cookies'} for internal storage.`);

  const isCstgEnabled =
  clientSideTokenGenerator &&
  clientSideTokenGenerator.isCSTGOptionsValid(config.cstg, _logWarn);
  if (isCstgEnabled) {
    logInfo(`Module is using client-side token generation.`);
    // Ignores config.paramToken and config.serverCookieName if any is provided
    suppliedToken = null;
  } else if (config.paramToken) {
    suppliedToken = config.paramToken;
    logInfo('Read token from params', suppliedToken);
  } else if (config.serverCookieName) {
    suppliedToken = storageManager.readProvidedCookie(config.serverCookieName);
    logInfo('Read token from server-supplied cookie', suppliedToken);
  }
  let storedTokens = storageManager.getStoredValueWithFallback();
  logInfo('Loaded module-stored tokens:', storedTokens);

  if (storedTokens && typeof storedTokens === 'string') {
    // Stored value is a plain token - if no token is supplied, just use the stored value.

    if (!suppliedToken && !isCstgEnabled) {
      logInfo('Returning legacy cookie value.');
      return { id: storedTokens };
    }
    // Otherwise, ignore the legacy value - it should get over-written later anyway.
    logInfo('Discarding superseded legacy cookie.');
    storedTokens = null;
  }

  if (suppliedToken && storedTokens) {
    if (storedTokens.originalToken?.advertising_token !== suppliedToken.advertising_token) {
      logInfo('Server supplied new token - ignoring stored value.', storedTokens.originalToken?.advertising_token, suppliedToken.advertising_token);
      // Stored token wasn't originally sourced from the provided token - ignore the stored value. A new user has logged in?
      storedTokens = null;
    }
  }

  if (FEATURES.UID2_CSTG && isCstgEnabled) {
    const cstgIdentity = clientSideTokenGenerator.getValidIdentity(config.cstg, _logWarn);
    if (!cstgIdentity && clientSideTokenGenerator.hasSuppliedIdentity(config.cstg)) {
      // The publisher supplied an identity, but it is invalid. The stored tokens may belong to a different user, so
      // no ID is returned.
      logInfo('CSTG supplied identity is invalid - ignoring stored value.');
      return { id: null };
    }
    if (cstgIdentity) {
      if (storedTokens && clientSideTokenGenerator.isStoredTokenInvalid(cstgIdentity, storedTokens, logInfo, _logWarn)) {
        storedTokens = null;
      }

      if (!storedTokens || Date.now() > storedTokens.latestToken.refresh_expires) {
        const promise = clientSideTokenGenerator.generateTokenAndStore(config.apiBaseUrl, config.cstg, cstgIdentity, config.moduleName, storageManager, logInfo, _logWarn);
        // The request starts now, but with auctionDelay 0 the userId module runs the callback (and its catch)
        // only after AUCTION_END + syncDelay. Mark the promise handled now, so a failure before then isn't an
        // unhandled rejection. The callback still sees the rejection and logs it.
        promise.catch(() => {});
        logInfo('Generate token using CSTG');
        return {
          callback: (cb) => {
            promise.then((result) => {
              logInfo('Token generation responded, passing the new token on.', result);
              cb(result);
            }).catch((e) => { logError('error generating token: ', e); });
          }
        };
      }
    }
  }

  const useSuppliedToken = !(storedTokens?.latestToken) || (suppliedToken && suppliedToken.identity_expires > storedTokens.latestToken.identity_expires);
  const newestAvailableToken = useSuppliedToken ? suppliedToken : storedTokens.latestToken;
  logInfo('UID2 module selected latest token', useSuppliedToken, newestAvailableToken);
  // Whatever we store keeps pointing at the token the publisher supplied (or the CSTG identity), across any number of
  // refreshes, so that the originalToken / originalIdentity checks above keep accepting it on later page loads.
  const original = {
    originalToken: suppliedToken ?? storedTokens?.originalToken,
    originalIdentity: storedTokens?.originalIdentity,
  };
  if ((!newestAvailableToken || Date.now() > newestAvailableToken.refresh_expires)) {
    logInfo('Newest available token is expired and not refreshable.');
    return { id: null };
  }
  if (Date.now() > newestAvailableToken.identity_expires) {
    const promise = refreshTokenAndStore(config.apiBaseUrl, newestAvailableToken, config.clientId, config.moduleName, storageManager, logInfo, _logWarn, original);
    promise.catch(() => {});
    logInfo('Token is expired but can be refreshed, attempting refresh.');
    return {
      callback: (cb) => {
        promise.then((result) => {
          logInfo('Refresh reponded, passing the updated token on.', result);
          cb(result);
        }).catch((e) => { logError('error refreshing token: ', e); });
      }
    };
  }
  const tokens = {
    originalToken: original.originalToken,
    latestToken: newestAvailableToken,
  };
  if (FEATURES.UID2_CSTG && isCstgEnabled) {
    tokens.originalIdentity = original.originalIdentity;
  }
  storageManager.storeValue(tokens);

  // If should refresh (but don't need to), refresh in the background.
  // Return both immediate id and callback so idObj gets updated when refresh completes.
  if (Date.now() > newestAvailableToken.refresh_from) {
    logInfo(`Refreshing token in background with low priority.`);
    const refreshPromise = refreshTokenAndStore(config.apiBaseUrl, newestAvailableToken, config.clientId, config.moduleName, storageManager, logInfo, _logWarn, original);
    refreshPromise.catch(() => {});
    return {
      id: tokens,
      callback: (cb) => {
        refreshPromise.then((refreshedTokens) => {
          logInfo('Background token refresh completed, updating ID.', refreshedTokens);
          cb(refreshedTokens);
        }).catch((e) => { logError('error refreshing token in background: ', e); });
      }
    };
  }

  return { id: tokens };
}

export function extractIdentityFromParams(params) {
  const keysToCheck = ['emailHash', 'phoneHash', 'email', 'phone'];

  for (const key of keysToCheck) {
    if (params.hasOwnProperty(key)) {
      return { [key]: params[key] };
    }
  }

  return {};
}
