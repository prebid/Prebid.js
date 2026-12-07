export function parseNativeAdm(adm) {
  try {
    return JSON.parse(adm);
  } catch (e) {
    return JSON.parse(adm.replace(/\\/g, ''));
  }
}
