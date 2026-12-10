import * as utils from '../../src/utils.js';

/**
 * get BidFloor
 * @param {*} bid
 * @returns
 */
export function getBidFloor(bid) {
  if (!utils.isFn(bid.getFloor)) {
    return utils.deepAccess(bid, 'params.bidfloor', 0);
  }

  try {
    const bidFloor = bid.getFloor({
      currency: 'USD',
      mediaType: '*',
      size: '*',
    });
    return bidFloor?.floor;
  } catch (_) {
    return 0;
  }
}

/**
 * The lowest floor the floors module returns for the given media types present on `impObj`, in `impObj.bidfloorcur`;
 * -1 if there is none. Floors in another currency or that are not numbers are ignored.
 * @param {*} bid bid request with `getFloor`
 * @param {*} impObj ORTB imp
 * @param {string[]} mediaTypes media types to look up
 * @returns {number}
 */
export function getLowestMediaTypeFloor(bid, impObj, mediaTypes) {
  let bidFloor = -1;
  mediaTypes.forEach(mediaType => {
    if (impObj.hasOwnProperty(mediaType)) {
      const floorInfo = bid.getFloor({ currency: impObj.bidfloorcur, mediaType: mediaType, size: '*' });
      if (utils.isPlainObject(floorInfo) && floorInfo.currency === impObj.bidfloorcur && !isNaN(parseInt(floorInfo.floor))) {
        const mediaTypeFloor = parseFloat(floorInfo.floor);
        bidFloor = (bidFloor === -1 ? mediaTypeFloor : Math.min(mediaTypeFloor, bidFloor));
      }
    }
  });
  return bidFloor;
}
