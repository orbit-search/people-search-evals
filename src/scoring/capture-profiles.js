import { MAX_PROVIDER_PROFILES } from '../providers/profile-limit.js';
/** @typedef {import('./response-profile.js').ProfileRecord} ProfileRecord */
/** @typedef {{ name: string, profile: ProfileRecord }} CapturedCandidate */

const secretFields = /^(?:authorization|apikey|accesstoken|refreshtoken|password|clientsecret|requestheaders|responseheaders)$/i;

/** Sanitize and clone a provider's returned profile uniformly across all providers.
 * @param {Record<string, unknown>} profile @returns {ProfileRecord | undefined} */
export function captureProfile(profile) {
  /** @param {string} key @param {unknown} value @returns {unknown} */
  function removeCredentials(key, value) {
    return secretFields.test(key.replace(/[-_]/g, '')) ? undefined : value;
  }
  const json = JSON.stringify(profile, removeCredentials);
  return json ? JSON.parse(json) : undefined;
}

/** @param {Record<string, unknown>} profile @returns {string} */
function profileIdentity(profile) {
  return typeof profile.id === 'string' || typeof profile.id === 'number'
    ? JSON.stringify(['id', profile.id]) : JSON.stringify(profile);
}

/** @param {import('../providers/provider-search.js').ReturnedProfile[]} candidates
 * @param {Record<string, unknown> | undefined} accepted @returns {CapturedCandidate[] | undefined} */
export function captureCandidates(candidates, accepted) {
  const acceptedKey = accepted ? profileIdentity(accepted) : null;
  /** @type {CapturedCandidate[]} */
  const captured = [];
  const seen = new Set();
  for (const { name, profile } of candidates) {
    const key = profileIdentity(profile);
    if (key === acceptedKey || seen.has(key)) continue;
    seen.add(key);
    const saved = captureProfile(profile);
    if (saved) captured.push({ name, profile: saved });
    if (captured.length >= MAX_PROVIDER_PROFILES) break;
  }
  return captured.length ? captured : undefined;
}
