import type { newAuction } from './auction.js';
import type { Identifier, ORTBFragments } from './types/common.d.ts';
import type { MediaTypes } from './mediaTypes.ts';

type Auction = ReturnType<typeof newAuction>;
type AuctionAdUnit = ReturnType<Auction['getAdUnits']>[number];
type AuctionBidderRequest = ReturnType<Auction['getBidRequests']>[number];
type AuctionBidRequest = AuctionBidderRequest['bids'][number];

type IndexQuery = {
  auctionId?: Identifier;
  adUnitId?: Identifier;
  requestId?: Identifier;
  /**
   * Set by the multibid module, which replaces `requestId` with a fresh identifier.
   * When present, it is used in place of `requestId` to look up the bid's request.
   */
  originalRequestId?: Identifier;
  bidderRequestId?: Identifier;
};

type RequestQuery = Pick<IndexQuery, 'auctionId' | 'requestId' | 'originalRequestId'>;

function resolveRequestId({ requestId, originalRequestId }: RequestQuery): Identifier | undefined {
  return originalRequestId ?? requestId;
}

/**
 * Retrieves request-related bid data.
 * All methods are designed to work with Bid (response) objects returned by bid adapters.
 */
export class AuctionIndex {
  #getAuctions: () => Auction[];

  constructor(getAuctions: () => Auction[]) {
    this.#getAuctions = getAuctions;
  }

  /**
   * Returns auction instance for `auctionId`.
   * Publishers can supply the auctionId, so several auctions may share one: when they do and the query
   * has a `requestId` (or `originalRequestId`), the auction holding that bid request is returned.
   * Otherwise the first auction with a matching id is returned.
   */
  getAuction(query: RequestQuery): Auction | undefined {
    const { auctionId } = query;
    if (auctionId != null) {
      const auctions = this.#getAuctions().filter(auction => auction.getAuctionId() === auctionId);
      if (auctions.length > 1) {
        const requestId = resolveRequestId(query);
        if (requestId != null) {
          const owner = auctions.find(auction => auction.getBidRequests()
            .some(ber => ber.bids?.some(br => br?.bidId === requestId)));
          if (owner != null) return owner;
        }
      }
      return auctions[0];
    }
  }

  /**
   * Returns `adUnit` object for `adUnitId`.
   * You should prefer `getMediaTypes` for looking up bid media types.
   */
  getAdUnit({ adUnitId }: Pick<IndexQuery, 'adUnitId'>): AuctionAdUnit | undefined {
    if (adUnitId != null) {
      return this.#getAuctions()
        .flatMap(a => a.getAdUnits())
        .find(au => au.adUnitId === adUnitId);
    }
  }

  /**
   * Returns mediaTypes object from bidRequest (through `requestId`) falling back to the adUnit (through `adUnitId`).
   * The bidRequest is given precedence because its mediaTypes can differ from the adUnit's (if bidder-specific labels
   * are in use). Bids that have no associated request do not have labels either, and use the adUnit's mediaTypes.
   */
  getMediaTypes(query: Pick<IndexQuery, 'adUnitId'> & RequestQuery): MediaTypes | undefined {
    const { adUnitId } = query;
    const requestId = resolveRequestId(query);
    if (requestId != null) {
      const req = this.getBidRequest({ requestId, auctionId: query.auctionId });
      if (req != null && (adUnitId == null || req.adUnitId === adUnitId)) {
        return req.mediaTypes;
      }
    } else if (adUnitId != null) {
      const au = this.getAdUnit({ adUnitId });
      if (au != null) {
        return au.mediaTypes;
      }
    }
  }

  /**
   * Returns bidderRequest that matches both requestId and bidderRequestId (if either or both are provided).
   * Bid responses are not guaranteed to have a corresponding request.
   */
  getBidderRequest(query: Pick<IndexQuery, 'bidderRequestId'> & RequestQuery): AuctionBidderRequest | undefined {
    const { bidderRequestId } = query;
    const requestId = resolveRequestId(query);
    if (requestId != null || bidderRequestId != null) {
      return this.#findInAuctions(query, auctions => {
        let bers = auctions.flatMap(a => a.getBidRequests());
        if (bidderRequestId != null) {
          bers = bers.filter(ber => ber.bidderRequestId === bidderRequestId);
        }
        if (requestId == null) {
          return bers[0];
        } else {
          return bers.find(ber => ber.bids && ber.bids.find(br => br.bidId === requestId) != null);
        }
      });
    }
  }

  /**
   * Returns bidRequest object for requestId.
   * Bid responses are not guaranteed to have a corresponding request.
   */
  getBidRequest(query: RequestQuery): AuctionBidRequest | undefined {
    const requestId = resolveRequestId(query);
    if (requestId != null) {
      return this.#findInAuctions(query, auctions => auctions
        .flatMap(a => a.getBidRequests())
        .flatMap(ber => ber.bids)
        .find(br => br && br.bidId === requestId));
    }
  }

  /**
   * Returns ortb2 object for bid
   */
  getOrtb2(bid: Pick<IndexQuery, 'bidderRequestId' | 'auctionId'> & RequestQuery): ORTBFragments['global'] | undefined {
    return this.getBidderRequest(bid)?.ortb2 || this.getAuction(bid)?.getFPD()?.global;
  }

  /**
   * Looks for a request in the query's own auction first, then in every auction.
   * Lookups run several times per bid response, and auctions are kept in memory for minutes:
   * scanning all of them each time grows with the number of auctions on the page.
   */
  #findInAuctions<T>(query: Pick<IndexQuery, 'auctionId'>, find: (auctions: Auction[]) => T | undefined): T | undefined {
    const auction = this.getAuction(query);
    return (auction == null ? undefined : find([auction])) ?? find(this.#getAuctions());
  }
}
