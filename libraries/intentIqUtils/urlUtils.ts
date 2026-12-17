import { isValidValue } from './getCmpData.ts';

interface PartnerData {
  spd?: string | Record<string, unknown>;
}

export function appendSPData(
  url: string,
  partnerData?: PartnerData
): string {
  const spdParam = partnerData?.spd
    ? encodeURIComponent(
      typeof partnerData.spd === 'object' ? JSON.stringify(partnerData.spd) : partnerData.spd
    )
    : '';

  if (!spdParam) {
    return url;
  }

  return `${url}&spd=${spdParam}`;
}

export function appendFirstPartyData(url: string, firstPartyData: any): string {
  url += firstPartyData.pid ? '&pid=' + encodeURIComponent(firstPartyData.pid) : '';
  url += firstPartyData.pcid ? '&iiqidtype=2&iiqpcid=' + encodeURIComponent(firstPartyData.pcid) : '';
  url += firstPartyData.pcidDate ? '&iiqpciddate=' + encodeURIComponent(firstPartyData.pcidDate) : '';
  return url;
}

export function appendCMPData(url: string, cmpData: any): string {
  url += isValidValue(cmpData.uspString) ? '&us_privacy=' + encodeURIComponent(cmpData.uspString) : '';
  url += isValidValue(cmpData.gppString) ? '&gpp=' + encodeURIComponent(cmpData.gppString) : '';
  if (cmpData.gdprApplies) {
    url += isValidValue(cmpData.gdprString) ? '&gdpr_consent=' + encodeURIComponent(cmpData.gdprString) : '';
    url += '&gdpr=1';
    url += isValidValue(cmpData.tcfApiVersion) ? '&tcfv=' + encodeURIComponent(cmpData.tcfApiVersion) : '';
  } else {
    url += '&gdpr=0';
  }
  return url;
}
