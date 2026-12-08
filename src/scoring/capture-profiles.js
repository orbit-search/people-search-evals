import { MAX_PROVIDER_PROFILES } from '../providers/profile-limit.js';
/** @typedef {import('./response-profile.js').ProfileRecord} ProfileRecord */
/** @typedef {{ name: string, profile: ProfileRecord }} CapturedCandidate */

const MAX_PROFILE_BYTES = 512 * 1024;
const secretFields = /^(?:authorization|apikey|accesstoken|refreshtoken|password|clientsecret|requestheaders|responseheaders)$/i;

/** @param {Record<string, unknown>} profile @param {string} [provider] @param {number} [budget] @returns {ProfileRecord | undefined} */
export function captureProfile(profile, provider, budget = MAX_PROFILE_BYTES) {
  /** @param {string} key @param {unknown} value @returns {unknown} */
  function removeCredentials(key, value) {
    return secretFields.test(key.replace(/[-_]/g, '')) ? undefined : value;
  }
  const json = JSON.stringify(profile, removeCredentials);
  if (Buffer.byteLength(json) <= budget) return JSON.parse(json);
  if (provider !== 'orbit') return undefined;

  // Retain examples from every section instead of dropping a rich profile entirely.
  const reduced = JSON.parse(json);
  if (Array.isArray(reduced.sources) && reduced.sources.length &&
      (!Array.isArray(reduced.keyFindings) || !reduced.keyFindings.some((/** @type {ProfileRecord} */ finding) => finding?.kind === 'globalWebPresence'))) {
    reduced.keyFindings = [{ kind: 'globalWebPresence', itemCount: reduced.sources.length }, ...(Array.isArray(reduced.keyFindings) ? reduced.keyFindings : [])];
  }
  for (const limit of [16, 8, 4, 1]) {
    const compact = JSON.stringify(reduced, (key, value) => {
      if (key === 'keyFindings' && Array.isArray(value)) return value;
      if (Array.isArray(value)) return value.slice(0, limit);
      if (typeof value === 'string' && value.length > 2048) return value.slice(0, 2048);
      return value;
    });
    if (Buffer.byteLength(compact) <= budget) return JSON.parse(compact);
  }
  return undefined;
}

/** @param {Record<string, unknown>} profile @returns {string} */
function profileIdentity(profile) {
  return typeof profile.id === 'string' || typeof profile.id === 'number'
    ? JSON.stringify(['id', profile.id]) : JSON.stringify(profile);
}

/** @param {import('../../src/provider-search.js').ReturnedProfile[]} profiles
 * @param {Record<string, unknown> | undefined} accepted @param {string} [provider] @returns {CapturedCandidate[]} */
export function captureCandidates(profiles, accepted, provider) {
  let remaining = MAX_PROFILE_BYTES;
  /** @type {CapturedCandidate[]} */
  const captured = [];
  const seen = new Set(accepted ? [profileIdentity(accepted)] : []);
  for (const { name, profile } of profiles) {
    if (captured.length >= MAX_PROVIDER_PROFILES - Number(Boolean(accepted))) break;
    if (profile === accepted) continue;
    const identity = profileIdentity(profile);
    if (seen.has(identity)) continue;
    const candidateName = name.slice(0, 150);
    const overhead = Buffer.byteLength(JSON.stringify({ name: candidateName, profile: null })) - 4;
    const safe = captureProfile(profile, provider, remaining - overhead);
    if (!safe) continue;
    const candidate = { name: candidateName, profile: safe };
    const bytes = Buffer.byteLength(JSON.stringify(candidate));
    // shortcut: cap extra profile storage per provider, paginate if the retained results outgrow this budget.
    if (bytes > remaining) continue;
    seen.add(identity);
    captured.push(candidate);
    remaining -= bytes;
  }
  return captured;
}
