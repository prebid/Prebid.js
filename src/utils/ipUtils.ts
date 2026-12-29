const IPV4_PART = /^(?:0|[1-9]\d{0,2})$/;
const HEXTET = /^[0-9a-fA-F]{1,4}$/;

/**
 * Parses a dotted-quad IPv4 address into its 4 octets; null unless there are exactly 4 decimal parts in 0-255.
 */
function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4 || !parts.every(part => IPV4_PART.test(part))) {
    return null;
  }
  const octets = parts.map(Number);
  return octets.every(octet => octet <= 255) ? octets : null;
}

/**
 * Parses an IPv6 address into its 8 16-bit groups; null if it is malformed.
 *
 * Accepts the full form, `::` compression (at most once, standing for at least one zero group),
 * a dotted-quad IPv4 address in the last 32 bits (e.g. `::ffff:192.0.2.1`), and a zone ID
 * (e.g. `fe80::1%eth0`), which is discarded.
 */
function parseIPv6(ip: string): number[] | null {
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    if (zoneIdx === ip.length - 1) {
      return null;
    }
    ip = ip.slice(0, zoneIdx);
  }
  const halves = ip.split('::');
  if (halves.length > 2) {
    return null;
  }
  const compressed = halves.length === 2;
  const head = halves[0] === '' && compressed ? [] : halves[0].split(':');
  const tail = compressed ? (halves[1] === '' ? [] : halves[1].split(':')) : [];
  const last = compressed ? tail : head;

  let ipv4Groups: number[] = [];
  if (last.length > 0 && last[last.length - 1].includes('.')) {
    const octets = parseIPv4(last.pop());
    if (octets == null) {
      return null;
    }
    ipv4Groups = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
  }
  if (![...head, ...tail].every(hextet => HEXTET.test(hextet))) {
    return null;
  }
  const headGroups = head.map(hextet => parseInt(hextet, 16));
  const tailGroups = tail.map(hextet => parseInt(hextet, 16)).concat(ipv4Groups);
  const explicit = headGroups.length + tailGroups.length;
  if (compressed) {
    if (explicit > 7) {
      return null;
    }
    return [...headGroups, ...new Array(8 - explicit).fill(0), ...tailGroups];
  }
  return explicit === 8 ? headGroups.concat(tailGroups) : null;
}

function truncateIPv4(octets: number[]): number[] {
  return [octets[0], octets[1], octets[2], 0];
}

/**
 * Truncates an IPv4 address to its first 24 bits, e.g. '192.168.1.1' -> '192.168.1.0'.
 * Returns null if `ip` is not a dotted-quad IPv4 address.
 */
export function scrubIPv4(ip: string | null): string | null {
  if (typeof ip !== 'string') {
    return null;
  }
  const octets = parseIPv4(ip);
  return octets == null ? null : truncateIPv4(octets).join('.');
}

/**
 * Truncates an IPv6 address to its first 64 bits, e.g. '2001:db8::abcd:1' -> '2001:db8:0:0:0:0:0:0'.
 * IPv4-mapped addresses (`::ffff:a.b.c.d`, in either notation) keep the mapping and have the embedded
 * IPv4 address truncated like `scrubIPv4`, e.g. '::ffff:192.0.2.1' -> '0:0:0:0:0:ffff:c000:200'.
 * For 6to4 addresses, the IPv4 address embedded in the /64 is also truncated to /24.
 * Zone IDs are dropped. Returns null if `ip` is not a valid IPv6 address.
 */
export function scrubIPv6(ip: string | null): string | null {
  if (typeof ip !== 'string') {
    return null;
  }
  const groups = parseIPv6(ip);
  if (groups == null) {
    return null;
  }
  let masked: number[];
  if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff) {
    const octets = truncateIPv4([groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]);
    masked = [0, 0, 0, 0, 0, 0xffff, (octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
  } else {
    masked = groups.slice(0, 4).concat([0, 0, 0, 0]);
    if (groups[0] === 0x2002) {
      // 6to4 carries the IPv4 address in bits 16–47, inside the retained prefix.
      masked[2] &= 0xff00;
    }
  }
  return masked.map(group => group.toString(16)).join(':');
}
