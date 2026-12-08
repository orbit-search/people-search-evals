import { normalizeProfileFields } from './profile-model.js';
import { lookupCost } from './pricing.js';
import { matchFields } from './response-profile.js';

/** @typedef {Record<string, { matched?: number, no_match?: number }>} Rates */
/** @typedef {import('./profile-model.js').StoredProfileField} StoredProfileField */
/** @typedef {import('./response-profile.js').ProfileRecord} ProfileRecord */
/** @typedef {import('./profile-model.js').Result} Result */
/** @typedef {import('./profile-model.js').ResultStatus} ResultStatus */
/** @typedef {import('./profile-model.js').Failure} Failure */
/** @typedef {{ provider: string, state: string, contact?: {type: string}, startedAt?: number | null, completedAt?: number | null,
 * firstMatchAt?: number | null, progress?: { orbitStage?: string, firstProfileAt?: number }, orbitTrace?: { at: number, event: { kind: string } }[], matchedFields?: StoredProfileField[], firstFields?: StoredProfileField[], responseProfile?: ProfileRecord,
 * responseCandidates?: import('./capture-profiles.js').CapturedCandidate[],
 * charge?: import('./cost-receipt.js').LookupCharge, result?: { status: string } }} Job */

/** @param {Job} job @returns {ResultStatus} */
function statusFor(job) {
  if (job.firstMatchAt != null) return 'matched';
  if (job.state === 'queued' || job.state === 'running') return job.startedAt == null ? 'queued' : 'searching';
  if (job.result?.status === 'no_match' || (job.provider === 'hunterio' && job.result?.status === 'webmail_unsupported')) return 'no_match';
  if (['unsupported', 'webmail_unsupported', 'not_configured', 'redacted'].includes(job.result?.status ?? '')) return 'unavailable';
  return 'failed';
}

/** @param {Job} job @param {ResultStatus} status @returns {Failure | null} */
function failureFor(job, status) {
  if (job.result?.status === 'timed_out') return 'timeout';
  if (status === 'matched') return null;
  if (job.result?.status === 'ambiguous') return 'ambiguous';
  return job.result?.status === 'incomplete' || status === 'failed' ? 'lookup' : null;
}

/** @param {Job} job @param {Rates} rates @param {ResultStatus} [status] @returns {import('./pricing.js').CostResult} */
export function providerCost(job, rates, status = statusFor(job)) {
  const outcome = job.result?.status;
  const providerRates = Object.hasOwn(rates, job.provider) ? rates[job.provider] : undefined;
  return (job.charge && !job.charge.pending) || job.state === 'done' || status === 'matched'
    ? lookupCost(job.provider, outcome ?? status, job.charge, providerRates, job.contact?.type) : { cost: null };
}

/** @param {Job} job @param {number} createdAt @param {Rates} rates @returns {Result} */
export function providerResult(job, createdAt, rates) {
  const status = statusFor(job);
  const price = providerCost(job, rates, status);
  const firstResultAt = job.firstMatchAt ?? null;
  const seconds = firstResultAt != null && job.startedAt != null && firstResultAt >= job.startedAt
    ? (firstResultAt - job.startedAt) / 1000 : null;
  const durationSeconds = job.completedAt != null && job.startedAt != null && job.completedAt >= job.startedAt
    ? (job.completedAt - job.startedAt) / 1000 : null;
  const arrivalMs = firstResultAt == null ? null : Math.max(0, firstResultAt - createdAt);
  let fields = null;
  if (status === 'matched') {
    if (job.responseProfile) fields = normalizeProfileFields([...(job.matchedFields ?? []), ...matchFields(job, job.responseProfile)]);
    else if (job.matchedFields) fields = normalizeProfileFields(job.matchedFields);
    else fields = normalizeProfileFields(job.firstFields ?? ['Name']);
  }
  const enriching = status === 'matched' && (job.state === 'queued' || job.state === 'running');
  const stage = (status === 'queued' || status === 'searching' || enriching) &&
    typeof job.progress?.orbitStage === 'string' && job.progress.orbitStage
    ? job.progress.orbitStage : undefined;
  return {
    id: job.provider, status, arrivalMs, seconds, durationSeconds, ...price, fields,
    ...(enriching ? { enriching: true } : {}),
    ...(stage ? { stage } : {}),
    ...(status === 'queued' || status === 'searching'
      ? { pendingSince: job.orbitTrace?.findLast(({ event }) => event.kind === 'retry')?.at ?? createdAt } : {}),
    failure: failureFor(job, status),
  };
}

/** Displayed search duration in seconds, or undefined when the provider status has no search time.
 * @param {Pick<Result, 'id' | 'status' | 'failure' | 'seconds' | 'durationSeconds'>} result
 * @param {boolean} [captured] @returns {number | null | undefined} */
export function displayedSearchSeconds(result, captured = false) {
  if (result.status !== 'matched' && result.status !== 'no_match' && result.failure !== 'ambiguous') return undefined;
  const durationSeconds = result.id === 'orbit' && !captured ? null : result.durationSeconds;
  return result.seconds ?? durationSeconds ?? null;
}
