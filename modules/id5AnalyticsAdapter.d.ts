export interface Id5AnalyticsAdapterOptions {
  /**
   * The ID5 Partner Number obtained from registering with ID5.
   */
  partnerId: number;

  /**
   * Overrides the set of tracked events.
   */
  eventsToTrack?: string[];

  /**
   * Sends every event uncompressed, whatever its size.
   */
  compressionDisabled?: boolean;

  /**
   * URL of the endpoint serving the ID5 analytics configuration.
   * Defaults to https://analytics.id5-tech.io/v1/config/pbjs/{partnerId}. Intended for debugging and testing.
   */
  configUrl?: string;
}

declare module '../libraries/analyticsAdapter/AnalyticsAdapter' {
  interface AnalyticsProviderConfig {
    id5Analytics: {
      options: Id5AnalyticsAdapterOptions
    }
  }
}
