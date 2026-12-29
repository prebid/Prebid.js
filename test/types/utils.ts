import {
  getBidIdParameter, getSafeframeGeometry, parseGPTSingleSizeArrayToRtbSize,
  parseSizesInput, parseUrl, sizesToSizeTuples, sizeTupleToRtbSize,
  type ParseUrlOptions
} from '../../src/utils.js';

const params = { bidfloor: 1.25, site: 'example' };
export const floor: number | '' = getBidIdParameter('bidfloor', params);
export const site: string = getBidIdParameter('site', params);
// @ts-expect-error A nonzero bid floor stays numeric.
getBidIdParameter('bidfloor', params).trim();

export const parsed: [number, number][] = sizesToSizeTuples('300x250');
export const numeric: [number, number][] = sizesToSizeTuples([[300, 250]]);
export const strings: [string, string][] = sizesToSizeTuples(['300', '250']);
export const mixed: string[] = parseSizesInput([[300, '250']]);
export const width: string = sizeTupleToRtbSize(strings[0]).w;
export const mixedHeight: string = sizeTupleToRtbSize([300, '250']).h;
export const height: number | undefined = parseGPTSingleSizeArrayToRtbSize([300, 250])?.h;
// @ts-expect-error The RTB helper does not convert numeric strings.
parseGPTSingleSizeArrayToRtbSize(['300', '250'])?.w.toFixed();

const rect = getSafeframeGeometry()?.self;
export const edges = [rect?.t, rect?.r, rect?.b, rect?.l, window.$sf?.ext.geom().self?.t];
// @ts-expect-error SafeFrame reports edges.
export const x = rect?.x;

declare const options: ParseUrlOptions;
export const query: string = parseUrl('/', { decodeSearchAsString: true }).search;
export const map: Record<string, any> = parseUrl('/', { decodeSearchAsString: false }).search;
export const defaultMap: Record<string, any> = parseUrl('/').search;
// @ts-expect-error With a dynamic option the search may be a string.
export const dynamicMap: Record<string, any> = parseUrl('/', options).search;
