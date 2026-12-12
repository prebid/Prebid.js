import type { BidRequest } from '../../src/adapterManager.ts';

export type ORTB2 = BidRequest<any>['ortb2'];

/**
 * All EIDs in `ortb2.user` (both `user.eids` and `user.ext.eids`).
 */
export function getEids(ortb2: ORTB2): any[] {
  const user: any = ortb2?.user;
  return [...(user?.eids ?? []), ...(user?.ext?.eids ?? [])];
}

/**
 * List of unique sources across the EIDs in `ortb2.user` (both `user.eids` and `user.ext.eids`).
 */
export function eidsSources(ortb2: ORTB2): string[] {
  return [...new Set(getEids(ortb2).map(eid => eid?.source).filter(source => source != null))] as string[];
}

/**
 * The first ID (`uids[0].id`) of the first EID in `ortb2.user` (`user.eids` or `user.ext.eids`) with the given source.
 */
export function eidValue(ortb2: ORTB2, source: string): string | undefined {
  const id = getEids(ortb2).find(eid => eid?.source === source)?.uids?.[0]?.id;
  return id == null ? undefined : id;
}
