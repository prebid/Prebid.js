const CHUNK_SIZE = 0x8000;

/**
 * Encodes VAST XML as a base64 data URI, for players that need a URL.
 */
export function vastXmlToDataUri(vastXml: string): string {
  // btoa only accepts Latin-1, so encode as UTF-8 bytes first; in chunks, to stay under the engine's argument limit
  const utf8Bytes = new TextEncoder().encode(vastXml);
  let binary = '';
  for (let offset = 0; offset < utf8Bytes.length; offset += CHUNK_SIZE) {
    binary += String.fromCharCode(...utf8Bytes.subarray(offset, offset + CHUNK_SIZE));
  }
  return 'data:text/xml;charset=utf-8;base64,' + btoa(binary);
}
