export function parseNativeAdm(adm: string): any {
  try {
    return JSON.parse(adm);
  } catch (e) {
    return JSON.parse(adm.replace(/\\/g, ''));
  }
}
