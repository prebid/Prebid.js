// a bid adapter's entry point: modules/<name>BidAdapter.js or .ts (shared code under libraries/ doesn't count)
const BID_ADAPTER_FILE = /^modules\/[^/]+BidAdapter\.(js|ts)$/;

/**
 * True if a PR file (an entry from the "list pull request files" API) adds a new bid adapter.
 */
function isNewBidAdapter({ filename, status }) {
  return status === 'added' && BID_ADAPTER_FILE.test(filename);
}

module.exports = { isNewBidAdapter };
