const MAX_SIGNAL_LENGTH = 4096;
const MAX_CHAIN_NODES = 16;
const tcPattern = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
const gppPattern = /^[A-Za-z0-9_-]+(?:[.~][A-Za-z0-9_-]+)*$/;

export const isConsentString = (value, gpp = false) => typeof value === 'string' &&
    value.length <= MAX_SIGNAL_LENGTH && (gpp ? gppPattern : tcPattern).test(value);

function explicitGdpr(request, regs) {
  const values = [request.gdprConsent?.gdprApplies, regs.gdpr, regs.ext?.gdpr].filter(value => value != null);
  if (values.length && values.every(value => value === false || value === 0)) return 0;
  if (values.length && values.every(value => value === true || value === 1)) return 1;
}

function readTcf(request, gdpr, gvlId) {
  if (gdpr === 0) return {};
  const cmp = request.gdprConsent;
  const consent = cmp?.consentString;
  if (gdpr !== 1 || cmp?.gdprApplies !== true || !isConsentString(consent)) return;
  if (!Number.isInteger(gvlId) || gvlId < 1 || cmp.vendorData?.vendor?.consents?.[gvlId] !== true ||
      cmp.vendorData?.purpose?.consents?.[2] !== true) return;
  const user = request.ortb2?.user;
  if ([user?.consent, user?.ext?.consent].some(value => value != null && value !== consent)) return;
  return { consent };
}

function sameSections(value, expected) {
  return Array.isArray(value) && value.length === expected.size &&
    new Set(value).size === expected.size && value.every(id => expected.has(id));
}

function readGpp(request, regs, gdpr) {
  const cmp = request.gppConsent;
  const gpp = cmp?.gppString || undefined;
  const sections = cmp?.applicableSections ?? [];
  if (!Array.isArray(sections) || sections.length > 16) return;
  const expected = new Set(sections);
  if (expected.size !== sections.length ||
      [regs.gpp, regs.ext?.gpp].some(value => value != null && value !== '' && value !== gpp) ||
      [regs.gpp_sid, regs.ext?.gpp_sid].some(value => value != null && !sameSections(value, expected))) return;
  if (!gpp && (!sections.length || (sections.length === 1 && sections[0] === -1))) return {};
  if (!isConsentString(gpp, true)) return;
  if (sections.length === 1 && sections[0] === -1) return {};
  if (!sections.length || sections.some(id => !Number.isSafeInteger(id) || id < 1 || id > 1023 ||
      (id === 2 && gdpr !== 1))) return;
  return { gpp, gppSid: sections };
}

export function privacySignals(request, { coppa, gvlId }) {
  const regs = request.ortb2?.regs || {};
  const dsa = regs.ext?.dsa;
  if (coppa || regs.coppa || [true, 1, '1'].some(value => [regs.gpc, regs.ext?.gpc].includes(value)) ||
      request.uspConsent || regs.us_privacy || regs.ext?.us_privacy ||
      dsa?.dsarequired >= 2 || dsa?.datatopub === 2) return;
  const gdpr = explicitGdpr(request, regs);
  const tc = readTcf(request, gdpr, gvlId);
  const gpp = readGpp(request, regs, gdpr);
  if (tc && gpp) return { gdpr, ...tc, ...gpp };
}

function wireChain(chain) {
  const levels = chain?.ver === '1.1' ? [0, 1, 2] : [0, 1];
  if (!['1.0', '1.1'].includes(chain?.ver) || !levels.includes(chain.complete) ||
      !Array.isArray(chain.nodes) || !chain.nodes.length || chain.nodes.length > MAX_CHAIN_NODES) return null;
  const nodes = [];
  for (const node of chain.nodes) {
    if (typeof node?.asi !== 'string' || !node.asi || node.asi.length > 253 ||
        typeof node.sid !== 'string' || !node.sid || node.sid.length > 256 || ![0, 1].includes(node.hp)) return null;
    const { rid } = node;
    const validRid = typeof rid === 'string' && rid.length <= 256 && rid.trim().length > 0;
    nodes.push({ asi: node.asi.toLowerCase(), sid: node.sid, hp: node.hp, ...(validRid ? { rid } : {}) });
  }
  return { ver: chain.ver, complete: chain.complete, nodes };
}

export function supplyChain(ortb) {
  // Prebid's standard source field takes precedence over the legacy module alias.
  const source = ortb?.source;
  const chain = source?.schain === undefined ? source?.ext?.schain : source.schain;
  return chain === undefined ? undefined : wireChain(chain);
}
