import type { BidderCode, StorageDisclosure } from "../../src/types/common";
import { STORAGE_TYPE_COOKIES, STORAGE_TYPE_LOCALSTORAGE, type StorageType } from "../../src/storageManager.ts";
import type { AllConsentData, GVLIDs, VENDORLESS_GVLID } from "../../src/consentHandler.ts";
import type { Ext } from '../../src/types/ortb/common';
import type { ORTBRequest } from "../../src/types/ortb/request";

export type UserIdProvider = string;

export type EID = NonNullable<NonNullable<ORTBRequest['user']>['eids']>[number];

export interface UserId {
  [idName: string]: unknown;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ProvidersToId {
  /**
   * Map from ID provider name to the key they provide in .userId.
   */
}

export type UserIdKeyFor<P extends UserIdProvider> = P extends keyof ProvidersToId ? ProvidersToId[P] : unknown;
export type UserIdFor<P extends UserIdProvider> = P extends keyof ProvidersToId ? UserId[UserIdKeyFor<P>] : unknown;

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ProviderParams {
  /**
   * Map from ID provider name to the type of their configuration params.
   */
}

export interface UserIdConfig<P extends UserIdProvider> {
  /**
   * User ID provider name.
   */
  name: P;
  /**
   * Module specific configuration parameters.
   */
  params?: P extends keyof ProviderParams ? ProviderParams[P] : Record<string, unknown>;
  /**
   * An array of bidder codes to which this user ID may be sent.
   */
  bidders?: BidderCode[];
  /**
   * Where the user ID will be stored.
   */
  storage?: {
    /**
     * Storage method.
     */
    type: StorageType | `${typeof STORAGE_TYPE_COOKIES}&${typeof STORAGE_TYPE_LOCALSTORAGE}` | `${typeof STORAGE_TYPE_LOCALSTORAGE}&${typeof STORAGE_TYPE_COOKIES}`;
    /**
     * The name of the cookie or html5 local storage where the user ID will be stored.
     */
    name: string;
    /**
     * How long (in days) the user ID information will be stored. If this parameter isn’t specified,
     * session cookies are used in cookie-mode, and local storage mode will create new IDs on every page.
     */
    expires?: number;
    /**
     * The amount of time (in seconds) the user ID should be cached in storage before calling the provider again
     * to retrieve a potentially updated value for their user ID.
     * If set, this value should equate to a time period less than the number of days defined in storage.expires.
     * By default the ID will not be refreshed until it expires.
     */
    refreshInSeconds?: number;
    /**
     * Set to true when a first-party server sets or renews this ID's cookie (for example to give it a longer
     * expiry than browsers allow cookies written from script). The User ID module then doesn't write the cookie
     * again when getId returns the ID it already holds; it only renews the cookies that record consent and
     * the last refresh. Applies to cookie storage only.
     */
    serverSet?: boolean;
  }
  /**
   * Used only if the page has a separate mechanism for storing a User ID.
   * The value is an object containing the values to be sent to the adapters.
   */
  value?: DecodedId<P>;
}

export type SerializableId = string | Record<string, unknown>;

/**
 * If your module can provide ID data synchronously it should set id directly; otherwise it should provide a callback that calls its first argument setId passing it ID data.
 *
 * In both cases ID data should be a string or a plain, serializable JS object;
 * this data is what may then get stored, passed to decode and, on later sessions, to getId or extendId as the storedId argument.
 */
export type ProviderResponse = {
  /**
   * Serializable ID data. Objects will be passed through JSON.stringify
   */
  id?: SerializableId;
  /**
   * If provided, will be invoked at a later point. Its first `setId` call completes it; later calls still update
   * the ID.
   */
  callback?: (
    setId: (id?: SerializableId) => void,
    /**
     * @deprecated use the `handle` passed to getId / extendId
     */
    getStoredValue: (key?: string) => SerializableId | undefined
  ) => void;
};

/**
 * Storage access passed to getId / extendId, usable until the invocation completes: when getId / extendId returns
 * without a callback, or when its callback first calls `setId`.
 *
 * By default the User ID module stores the ID data a submodule reports (as `id`, or through the callback's
 * `setId`), and reporting none keeps the current ID. A submodule that calls `manage`, `set`, `touch` or `remove`
 * manages storage itself instead: the ID data it reports then only updates the ID in memory, and reporting none
 * clears it.
 */
export type IdHandle = {
  /**
   * The stored ID data, if any.
   */
  get(): SerializableId | undefined;
  /**
   * Manage storage for this invocation without writing anything (yet).
   */
  manage(): void;
  /**
   * Store ID data, as the User ID module does with the ID data a submodule reports.
   */
  set(value: SerializableId): void;
  /**
   * Mark the stored ID data as current (for consent and refresh checks, and html5 expiry) without writing it,
   * for example because something else, such as a server's Set-Cookie, wrote it.
   */
  touch(): void;
  /**
   * Delete the stored ID data.
   */
  remove(): void;
};

type DecodedId<P extends UserIdProvider> = P extends keyof ProvidersToId ? { [K in UserIdKeyFor<P>]: UserIdFor<P> } & Partial<UserId> : Partial<UserId>;

type IdValue<K extends keyof UserId> = UserId[K] extends any[] ? UserId[K][number] : UserId[K];

type EIDConfig<K extends keyof UserId> = {
  /**
   * Value for eid.source.
   * Required if getSource is not provided.
   */
  source?: string;
  /**
   * Returns a string to use for eid.source.
   * Required if source is not provided.
   */
  getSource?: (id: IdValue<K>) => string;
  /**
   * Returns an object to use for eid.ext
   */
  getEidExt?: (id: IdValue<K>) => Ext;
  /**
   * Returns a string to use for eid.uid.id.
   * If not provided, IDs returned by decode must be strings, and will be used as-is
   */
  getValue?: (id: IdValue<K>) => string;
  /**
   * Value for eid.uid.atype
   */
  atype?: EID['uids'][number]['atype'];
  /**
   * Returns an object to use for eids.uid.ext
   */
  getUidExt?: (id: IdValue<K>) => Ext;
};

type EIDFn<K extends keyof UserId, P extends UserIdProvider> = (ids: IdValue<K>[], config: UserIdConfig<P>) => EID | EID[];

export type IdProviderSpec<P extends UserIdProvider> = StorageDisclosure & {
  /**
   * Name of your ID provider, used to match your module with the publisher’s userIds configuration
   */
  name: P;
  aliasName?: UserIdProvider;
  /**
   * GVL ID to use for TCF. If omitted your module may be excluded when TCF is in scope.
   * May be a list, for modules that act on behalf of several vendors; all of them then need a legal basis.
   */
  gvlid?: GVLIDs | typeof VENDORLESS_GVLID;
  /**
   * Google Additional Consent provider ID, for vendors that are not on the GVL.
   * Used by the TCF control module to check vendor consent against the CMP's Additional Consent string
   * when the module has no GVL ID. This is a different ID space from GVL IDs.
   * @see https://support.google.com/admanager/answer/9681920
   */
  acpId?: number;
  disclosureURL?: string;
  /**
   * Invoked when:
   *  - Prebid.js did not previously store your ID, or
   *  - your previously stored ID has expired (depending on the publisher’s expires and/or refreshInSeconds storage configuration), or
   *  - consent data has changed since the last time it was stored, or
   *  - the publisher explicitly asked for a refresh using refreshUserIds.
   * @param config Configuration for your module as provided by the publisher
   * @param consentData available consent data (when the relevant modules are present)
   * @param storedId Your previously stored ID data, if any
   * @param handle Storage access for this invocation
   */
  getId: (config: UserIdConfig<P>, consentData: AllConsentData, storedId: SerializableId | undefined, handle: IdHandle) => ProviderResponse;
  /**
   * If provided, it’s invoked when getId is not; namely:
   *
   *   - Prebid.js previously stored your ID, and
   *   - the stored ID has not expired, and
   *   - consent data has not changed since it was stored, and
   *   - the publisher is not asking for a refresh.
   *
   * Takes the same arguments and should return an object in the same format as getId.
   */
  extendId?: IdProviderSpec<P>['getId'];
  /**
   * Decode ID data. Invoked every time data from your module is available, either from storage or getId / extendId.
   */
  decode: (id: SerializableId, config: UserIdConfig<P>) => DecodedId<P>;
  onDataDeletionRequest?: (config: UserIdConfig<P>, userId: UserId[P], ...cmpArgs: any[]) => void;
  /**
   * Domain to use for cookie storage.
   */
  domainOverride?: () => string;
  /**
   * Return the topmost parent of `fullDomain` (which defaults to the current page) that will allow cookie writes.
   * This method is attached by the base ID module on submodule registration.
   */
  findRootDomain?: (fullDomain?: string) => string;
  eids?: {
    [K in keyof UserId]?: K extends string ? EIDConfig<K> | EIDFn<K, P> : never;
  }
  /**
   * The ID keys this provider treats as primary, when it exposes several. Used to order the providers of an ID key
   * when `idPriority` does not.
   */
  primaryIds?: (keyof UserId & string)[];
};

declare module '../../src/hook' {
  interface Submodules {
    userId: [IdProviderSpec<UserIdProvider>];
  }
}
