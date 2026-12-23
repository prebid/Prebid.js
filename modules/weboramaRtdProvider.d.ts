// the augmentation in this file only applies where the spec is part of the program
import type {} from './rtdModule/spec.js';

/**
 * Profile from contextual, wam or sfbx lite: a map from key to its values.
 */
export type WeboramaProfile = Record<string, (string | number)[]>;

export interface WeboramaDataCallbackMetadata {
  /** True if it is user-centric data. */
  user: boolean;
  source: 'contextual' | 'wam' | 'lite';
  /** True if it is the `defaultProfile` of the configuration. */
  isDefault: boolean;
}

export type WeboramaDataCallback = (data: WeboramaProfile, metadata: WeboramaDataCallbackMetadata) => void;

export type WeboramaSetPrebidTargetingCallback = (
  adUnitCode: string,
  data: WeboramaProfile,
  metadata: WeboramaDataCallbackMetadata
) => boolean;

export type WeboramaSendToBiddersCallback = (
  bid: Record<string, any>,
  adUnitCode: string,
  data: WeboramaProfile,
  metadata: WeboramaDataCallbackMetadata
) => boolean;

/**
 * `true`/`false` for every ad unit, one ad unit code, a list of ad unit codes, or a callback.
 */
export type WeboramaSetPrebidTargeting = boolean | string | string[] | WeboramaSetPrebidTargetingCallback;

/**
 * `true`/`false` for every bidder, one bidder code, a list of bidder codes, a map from bidder code to
 * the ad units allowed for that bidder, or a callback.
 */
export type WeboramaSendToBidders =
  | boolean
  | string
  | string[]
  | Record<string, boolean | string | string[] | ((adUnitCode: string) => boolean)>
  | WeboramaSendToBiddersCallback;

interface WeboramaCommonConf {
  /** Defaults to the module-level `setPrebidTargeting`. */
  setPrebidTargeting?: WeboramaSetPrebidTargeting;
  /** Defaults to the module-level `sendToBidders`. */
  sendToBidders?: WeboramaSendToBidders;
  /** Defaults to the module-level `onData`. */
  onData?: WeboramaDataCallback;
  /** Used when no profile is found. Defaults to `{}`. */
  defaultProfile?: WeboramaProfile;
  /** If false, the section is ignored. Defaults to `true` when the section is present. */
  enabled?: boolean;
}

export interface WeboramaCtxConf extends WeboramaCommonConf {
  /** Contextual API token provided by Weborama. */
  token: string;
  /** URL to profile instead of the URL of the frame Prebid runs in. */
  targetURL?: string;
  /** Asset identifier (`datasource:docId`), or a callback returning it. */
  assetID?: string | (() => string);
  /** Contextual API domain. Defaults to `ctx.weborama.com`. */
  baseURLProfileAPI?: string;
  /**
   * Also send the profile to the `siteKeywordsBidders` as ortb2 `site.keywords`.
   * Defaults to the module-level `useSiteKeywords`.
   */
  useSiteKeywords?: boolean;
  /** Bidder codes or adapter names for `useSiteKeywords`. Defaults to the module-level `siteKeywordsBidders`. */
  siteKeywordsBidders?: string[];
}

export interface WeboramaUserDataConf extends WeboramaCommonConf {
  /** WAM account id. */
  accountId?: number;
  /** Defaults to `webo_wam2gam_entry`. */
  localStorageProfileKey?: string;
  /**
   * Also send the profile to the `siteKeywordsBidders` as ortb2 `site.keywords`.
   * Defaults to the module-level `useSiteKeywords`.
   */
  useSiteKeywords?: boolean;
  /** Bidder codes or adapter names for `useSiteKeywords`. Defaults to the module-level `siteKeywordsBidders`. */
  siteKeywordsBidders?: string[];
}

export interface WeboramaSfbxLiteDataConf extends WeboramaCommonConf {
  /** Defaults to `_lite`. */
  localStorageProfileKey?: string;
}

export interface WeboramaRtdProviderParams {
  /** Default of every section. Defaults to `true`. */
  setPrebidTargeting?: WeboramaSetPrebidTargeting;
  /** Default of every section. Defaults to `true`. */
  sendToBidders?: WeboramaSendToBidders;
  /** Default of the `weboCtxConf` and `weboUserDataConf` sections. Defaults to `false`. */
  useSiteKeywords?: boolean;
  /** Default of the `weboCtxConf` and `weboUserDataConf` sections. Defaults to `['equativ']`. */
  siteKeywordsBidders?: string[];
  /** Default of every section. */
  onData?: WeboramaDataCallback;
  /** Site-centric contextual configuration. */
  weboCtxConf?: WeboramaCtxConf;
  /** User-centric WAM configuration. */
  weboUserDataConf?: WeboramaUserDataConf;
  /** Site-centric Sfbx LiTE configuration. */
  sfbxLiteDataConf?: WeboramaSfbxLiteDataConf;
}

declare module './rtdModule/spec' {
  interface ProviderConfig {
    weborama: {
      params?: WeboramaRtdProviderParams;
    }
  }
}
