// Core profile field schema and result status primitives for People Search Evals.
import { ADDITIONAL_PROFILE_FIELDS } from './profile-depth.js';

export const PROFILE_FIELDS = /** @type {const} */ ([
  'Name', 'Location', 'Current role', 'Company', 'Bio',
  'Email', 'Phone number', 'LinkedIn profile', 'Social handles',
  'Work history', 'Education', 'Certifications', 'Profile photo', 'Achievements', 'Public work', 'Timeline events',
  ...ADDITIONAL_PROFILE_FIELDS,
]);

export const OMITTED_PROFILE_FIELDS = /** @type {const} */ (['Source count', 'Languages', 'Middle name']);

/** @typedef {typeof PROFILE_FIELDS[number]} ProfileField */
/** @typedef {typeof OMITTED_PROFILE_FIELDS[number]} OmittedProfileField */
/** @typedef {ProfileField | OmittedProfileField | 'Other social profiles'} StoredProfileField */
/** @typedef {{ id: string, name: string, logo?: string }} Provider */
/** @typedef {'idle' | 'queued' | 'searching' | 'matched' | 'no_match' | 'unavailable' | 'failed'} ResultStatus */
/** @typedef {'lookup' | 'timeout' | 'ambiguous'} Failure */
/** @typedef {{ id: string, status: ResultStatus, enriching?: boolean, stage?: string, pendingSince?: number, arrivalMs: number | null, seconds: number | null, durationSeconds?: number | null, cost: number | null, costDetail?: import('./pricing.js').CostDetail, fields: ProfileField[] | null, failure: Failure | null }} Result */
/** @typedef {'seconds' | 'cost' | 'fields'} Metric */

export const STATUS_LABELS = Object.freeze({
  idle: 'Ready', queued: 'Queued', searching: 'Searching', matched: 'Profile found',
  no_match: 'No match', unavailable: 'Unavailable', failed: 'Lookup failed',
});

export const FAILURE_LABELS = Object.freeze({
  lookup: STATUS_LABELS.failed, timeout: 'Timed out',
});

/** @param {StoredProfileField[]} fields @returns {ProfileField[]} */
export function normalizeProfileFields(fields) {
  return PROFILE_FIELDS.filter((field) =>
    fields.includes(field) || (field === 'Social handles' && fields.includes('Other social profiles')));
}

/** @param {import('./response-profile.js').ProfileValue | undefined} value @returns {boolean} */
export function hasProfileValue(value) {
  if (value == null) return false;
  if (typeof value === 'string') return Boolean(value.trim());
  return typeof value !== 'object' || Object.values(value).some(hasProfileValue);
}

/** @param {ResultStatus} status @returns {boolean} */
export function isPending(status) {
  return status === 'idle' || status === 'queued' || status === 'searching';
}

/** Whether a provider is still gathering or enriching profile data.
 * @param {Pick<Result, 'status' | 'enriching'> | undefined} result @returns {boolean} */
export function isUpdating(result) {
  return Boolean(result && (isPending(result.status) || result.enriching === true));
}

/** @param {string} id @returns {Result} */
export function emptyResult(id) {
  return { id, status: 'idle', arrivalMs: null, seconds: null, cost: null, fields: null, failure: null };
}

/** @param {Pick<Result, 'status' | 'failure'>} result @returns {boolean} */
export function isSuccessfulMatch(result) {
  return result.status === 'matched' && result.failure === null;
}
