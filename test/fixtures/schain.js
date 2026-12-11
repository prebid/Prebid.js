/**
 * SupplyChain 1.1 chain with technical (hp: 0) nodes both before and after the first payment (hp: 1) node.
 */
export function getSchain11() {
  return {
    ver: '1.1',
    complete: 2,
    nodes: [
      { asi: 'wrapper.example', sid: 'w1', hp: 0 },
      { asi: 'network.example', sid: 'n1', hp: 1, rid: 'req-1' },
      { asi: 'pbs.example', sid: 'p1', hp: 0 },
      { asi: 'ssp.example', sid: 's1', hp: 1, name: 'SSP', domain: 'ssp.example' }
    ]
  };
}

export function getSchain10() {
  return {
    ver: '1.0',
    complete: 1,
    nodes: [
      { asi: 'network.example', sid: 'n1', hp: 1, rid: 'req-1' },
      { asi: 'ssp.example', sid: 's1', hp: 1, name: 'SSP', domain: 'ssp.example' }
    ]
  };
}

export function getIncompleteSchain() {
  return {
    ver: '1.0',
    complete: 0,
    nodes: [
      { asi: 'network.example', sid: 'n1', hp: 1 }
    ]
  };
}

/**
 * `getSchain11()` serialized as `ver,complete!asi,sid,hp,rid,name,domain!...`.
 */
export const SCHAIN_11_SERIALIZED = '1.1,2!wrapper.example,w1,0,,,!network.example,n1,1,req-1,,!pbs.example,p1,0,,,!ssp.example,s1,1,,SSP,ssp.example';
