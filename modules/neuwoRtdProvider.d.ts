// the augmentation in this file only applies where the spec is part of the program
import type {} from './rtdModule/spec.js';

/**
 * Publisher configuration for the Neuwo RTD provider.
 *
 * The content taxonomy, the OpenRTB 2.5 category fields, the taxonomy filters, the URL cleaning and the enrichment
 * share are set per token on the Neuwo portal, not here.
 */
export interface NeuwoRtdProviderParams {
  /**
   * The Neuwo Edge API endpoint: an absolute URL whose path ends in `/edge/v2/iab`, such as
   * `https://ctx.neuwo.ai/api/aitopics/edge/v2/iab`. Any other URL logs a warning.
   */
  neuwoApiUrl: string;
  /**
   * The API token provided by Neuwo.
   */
  neuwoApiToken: string;
  /**
   * A URL to analyse instead of the current page.
   */
  websiteToAnalyseUrl?: string;
  /**
   * Keeps the final answer for a page URL for later auctions. Defaults to `true`. With `false`, only the request
   * started at `setConfig` is shared, and only with the first auction.
   */
  enableCache?: boolean;
}

declare module './rtdModule/spec' {
  interface ProviderConfig {
    NeuwoRTDModule: {
      params: NeuwoRtdProviderParams;
    };
  }
}

export {};
