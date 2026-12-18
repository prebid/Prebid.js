import type { ClientBidderRequest } from '../../src/adapterManager.js';
import type { DSARequest } from '../../src/types/ortb/ext/dsa.d.ts';

type Auction = ClientBidderRequest<'nexus'>;
type Regulations = NonNullable<Auction['ortb2']['regs']> & {
  gpc?: unknown;
  ext?: { dsa?: DSARequest };
};
type Gdpr = 0 | 1;

export interface Privacy {
  gdpr: Gdpr;
  consent?: string;
  gpp?: string;
  gppSid?: number[];
}

interface ChainNode {
  asi: string;
  sid: string;
  hp: 0 | 1;
  rid?: string;
}

const MAX_SIGNAL_LENGTH = 4096;
const MAX_CHAIN_NODES = 16;
const tcPattern = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
const gppPattern = /^[A-Za-z0-9_-]+(?:[.~][A-Za-z0-9_-]+)*$/;

export const isConsentString = (value: unknown, gpp = false): value is string => typeof value === 'string' &&
    value.length <= MAX_SIGNAL_LENGTH && (gpp ? gppPattern : tcPattern).test(value);

function explicitGdpr(request: Auction, regs: Regulations): Gdpr | undefined {
  let scope: Gdpr | undefined;
  for (const value of [request.gdprConsent?.gdprApplies, regs.gdpr, regs.ext?.gdpr]) {
    if (value == null) continue;
    if (value !== true && value !== false && value !== 0 && value !== 1) return;
    const current = value ? 1 : 0;
    if (scope !== undefined && scope !== current) return;
    scope = current;
  }
  return scope;
}

function readTcf(request: Auction, gdpr: Gdpr, gvlId?: number): Pick<Privacy, 'consent'> | undefined {
  if (gdpr === 0) return {};
  const cmp = request.gdprConsent;
  const consent = cmp?.consentString;
  if (cmp?.gdprApplies !== true || !isConsentString(consent)) return;
  if (gvlId == null || !Number.isInteger(gvlId) || gvlId < 1 || cmp.vendorData?.vendor?.consents?.[gvlId] !== true ||
      cmp.vendorData?.purpose?.consents?.[2] !== true) return;
  const user = request.ortb2?.user;
  for (const other of [user?.consent, user?.ext?.consent]) {
    if (other != null && other !== consent) return;
  }
  return { consent };
}

function sameSections(value: unknown, expected: number[]): boolean {
  if (!Array.isArray(value) || value.length !== expected.length) return false;
  for (const id of expected) {
    if (value.indexOf(id) === -1) return false;
  }
  return true;
}

function readGpp(request: Auction, regs: Regulations, gdpr: Gdpr): Pick<Privacy, 'gpp' | 'gppSid'> | undefined {
  const cmp = request.gppConsent;
  const gpp = cmp?.gppString || undefined;
  const sections = cmp?.applicableSections ?? [];
  if (!Array.isArray(sections) || sections.length > 16) return;
  for (const other of [regs.gpp, regs.ext?.gpp]) {
    if (other != null && other !== '' && other !== gpp) return;
  }
  for (const ids of [regs.gpp_sid, regs.ext?.gpp_sid]) {
    if (ids != null && !sameSections(ids, sections)) return;
  }
  if (gpp && !isConsentString(gpp, true)) return;
  if (sections.length === 1 && sections[0] === -1) return {};
  if (!sections.length) return gpp ? undefined : {};
  if (!gpp) return;
  for (let i = 0; i < sections.length; i++) {
    const id = sections[i];
    if (!Number.isSafeInteger(id) || id < 1 || id > 1023 || (id === 2 && gdpr !== 1) || sections.indexOf(id) !== i) return;
  }
  return { gpp, gppSid: sections };
}

function optedOut(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function unsupportedDsa(dsa?: DSARequest): boolean {
  if (dsa === undefined) return false;
  if (!dsa || typeof dsa !== 'object' || Array.isArray(dsa)) return true;
  const { dsarequired, datatopub } = dsa;
  return (dsarequired !== undefined && dsarequired !== 0 && dsarequired !== 1) ||
    (datatopub !== undefined && datatopub !== 0 && datatopub !== 1);
}

export function privacySignals(request: Auction, { coppa, gvlId }: { coppa?: boolean; gvlId?: number }): Privacy | undefined {
  const regs: Regulations = request.ortb2?.regs || {};
  if (coppa || regs.coppa || optedOut(regs.gpc) || optedOut(regs.ext?.gpc) ||
      request.uspConsent || regs.us_privacy || regs.ext?.us_privacy ||
      unsupportedDsa(regs.ext?.dsa) || unsupportedDsa(request.ortb2?.ext?.dsa)) return;
  const gdpr = explicitGdpr(request, regs);
  if (gdpr === undefined) return;
  const tc = readTcf(request, gdpr, gvlId);
  const gpp = readGpp(request, regs, gdpr);
  if (tc && gpp) return { gdpr, ...tc, ...gpp };
}

function sellerDomain(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 253) return;
  const domain = value.toLowerCase();
  const labels = domain.split('.');
  if (labels.length < 2 || !/^[a-z]/.test(labels[labels.length - 1])) return;
  for (const label of labels) {
    if (!label || label.length > 63 || label.startsWith('-') || label.endsWith('-') || /[^a-z0-9-]/.test(label)) return;
  }
  return domain;
}

function wireChain(chain: unknown) {
  if (!chain || typeof chain !== 'object' || !('ver' in chain) || !('complete' in chain) || !('nodes' in chain)) return null;
  const { ver, complete } = chain;
  if ((ver !== '1.0' && ver !== '1.1') || (complete !== 0 && complete !== 1 && !(ver === '1.1' && complete === 2)) ||
      !Array.isArray(chain.nodes) || !chain.nodes.length || chain.nodes.length > MAX_CHAIN_NODES) return null;
  const nodes: ChainNode[] = [];
  for (let i = 0; i < chain.nodes.length; i++) {
    const node = chain.nodes[i];
    const asi = sellerDomain(node?.asi);
    if (!asi || typeof node.sid !== 'string' || !node.sid || node.sid.length > 256 ||
        /[\s,/#]/.test(node.sid) || (node.hp !== 0 && node.hp !== 1)) return null;
    const { rid } = node;
    const validRid = typeof rid === 'string' && rid.length <= 256 && rid.trim().length > 0;
    nodes[i] = { asi, sid: node.sid, hp: node.hp, ...(validRid ? { rid } : {}) };
  }
  return { ver, complete, nodes };
}

export function supplyChain(ortb?: Auction['ortb2']) {
  // Prebid's standard source field takes precedence over the legacy module alias.
  const source = ortb?.source;
  const chain = source?.schain === undefined ? source?.ext?.schain : source.schain;
  return chain === undefined ? undefined : wireChain(chain);
}
