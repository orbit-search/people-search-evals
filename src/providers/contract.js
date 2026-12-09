// Standardized provider adapter contract, validation, and shared execution helpers.
import { EnrichmentError } from './enrichment-error.js';
import { normalizePersonName } from './monid-inputs.js';

export const INPUT_TYPES = /** @type {const} */ ([
  'name', 'email', 'phone', 'linkedin', 'description', 'handle', 'address', 'face',
]);

/** @typedef {typeof INPUT_TYPES[number]} InputType */
/** @typedef {'orbit' | 'monid' | 'direct'} RoutingKind */
/** @typedef {import('./monid-inputs.js').LookupContact} LookupContact */
/** @typedef {import('./provider-search.js').Request} Request */
/** @typedef {import('./provider-search.js').ReturnedProfile} ReturnedProfile */
/** @typedef {import('./provider-search.js').ObserveProfiles} ObserveProfiles */
/** @typedef {import('../scoring/cost-receipt.js').LookupCharge} LookupCharge */
/** @typedef {import('../scoring/response-profile.js').ProfileValue} ProfileValue */
/** @typedef {import('../scoring/response-profile.js').ProfileRecord} ProfileRecord */
/** @typedef {import('../scoring/response-profile.js').ResponseContext} ResponseContext */
/** @typedef {import('../scoring/response-profile.js').SharedFields} SharedFields */
/** @typedef {import('../scoring/profile-depth.js').AdditionalFieldKey} AdditionalFieldKey */

/** @typedef {{
 *   kind: 'credits',
 *   label: string,
 *   url: string,
 *   usdPerCredit: number,
 *   matched?: number,
 *   no_match?: number,
 *   matchedByType?: Partial<Record<InputType, number>>,
 *   billedLabel?: string,
 * }} CreditPricing */

/** @typedef {{
 *   kind: 'flat',
 *   cost: number,
 *   label: string,
 *   url: string,
 *   billedLabel?: string,
 *   acceptUsdReceipt?: boolean,
 * }} FlatPricing */

/** @typedef {CreditPricing | FlatPricing} ProviderPricing */
/** @typedef {{ description: string, action: string, url: string }} ProviderDirectory */
/** @typedef {{ status: 'matched', person: { name: string, bio: string } } | { status: 'no_match' | 'ambiguous' | 'redacted' | 'incomplete' | 'webmail_unsupported' | 'unsupported' | 'not_configured' }} LookupOutcome */
/** @typedef {(evidence: unknown, profile: Record<string, unknown>) => void} ObserveProfile */
/** @typedef {{ contact: LookupContact, key: string, state: Record<string, unknown>, save: () => Promise<void>, request: Request }} DirectLookupContext */
/** @typedef {{ contact: LookupContact, output: unknown, observeProfile?: ObserveProfile, observeProfiles?: ObserveProfiles }} SummarizeContext */
/** @typedef {{ contact: LookupContact, raw: Record<string, unknown>, httpStatus: number, observeProfile?: ObserveProfile, observeProfiles?: ObserveProfiles }} FirstMatchContext */

/** @typedef {{
 *   take: (...path: string[]) => ProfileValue | undefined,
 *   record: (value: ProfileValue | undefined) => ProfileRecord,
 *   list: (value: ProfileValue | undefined) => ProfileValue[],
 *   distinctValues: (...values: (ProfileValue | undefined)[]) => ProfileValue | undefined,
 *   contactValues: (details: ProfileValue | undefined, key: string, ...values: (ProfileValue | undefined)[]) => ProfileValue | undefined,
 *   emailValues: (details: ProfileValue | undefined, key: string, personal: ProfileValue | undefined, ...others: (ProfileValue | undefined)[]) => ProfileValue | undefined,
 *   namedValues: (values: Record<string, ProfileValue | undefined>) => ProfileRecord | undefined,
 *   joinedLocation: (...parts: (ProfileValue | undefined)[]) => string | undefined,
 *   sectionValue: (section: ProfileValue | undefined, key: string) => ProfileValue | undefined,
 *   linkedInUrl: (value: ProfileValue | undefined, isHandle?: boolean) => string | undefined,
 *   linkedInHandleValue: (value: ProfileValue | undefined) => ProfileValue | undefined,
 * }} FieldHelpers */

/** @typedef {{
 *   content: (value: ProfileValue | undefined) => ProfileValue | undefined,
 *   record: (value: ProfileValue | undefined) => ProfileRecord,
 * }} AdditionalFieldHelpers */

/** @typedef {{
 *   id: string,
 *   name: string,
 *   routing: RoutingKind,
 *   envKey?: string,
 *   envKeys?: readonly string[],
 *   logoExt?: 'png' | 'svg',
 *   hideWhenUnconfigured?: boolean,
 *   columnPriority?: number,
 *   treatsWebmailAsNoMatch?: boolean,
 *   supportedInputs: readonly InputType[],
 *   directory: ProviderDirectory,
 *   pricing: ProviderPricing,
 *   parseCharge?: (url: URL, headers: Headers, body: Record<string, unknown>) => LookupCharge | null,
 *   lookup?: (ctx: DirectLookupContext) => Promise<LookupOutcome>,
 *   summarize?: (ctx: SummarizeContext) => LookupOutcome,
 *   extractFirstMatch?: (ctx: FirstMatchContext) => import('./first-match.js').FirstMatch | null,
 *   extractFields?: (profile: ProfileRecord, ctx: ResponseContext, helpers: FieldHelpers) => SharedFields,
 *   extractAdditionalFields?: (raw: ProfileRecord, helpers: AdditionalFieldHelpers) => Partial<Record<AdditionalFieldKey, ProfileValue | undefined>>,
 * }} ProviderDefinition */

const VALID_ID = /^[a-z0-9]+$/;
const VALID_INPUTS = new Set(INPUT_TYPES);

/** @param {unknown} value @returns {Record<string, unknown>} */
export function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value) : {};
}

/** @param {unknown} value @returns {string} */
export function asText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** @param {unknown} value @returns {value is number} */
export function isValidChargeAmount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Build a bounded `{ name, bio }` summary or null when name is blank.
 * @param {unknown} name @param {unknown} [bio] @returns {{ name: string, bio: string } | null} */
export function personSummary(name, bio) {
  const cleanName = asText(name);
  if (!cleanName) return null;
  const cleanBio = asText(bio).replace(/\s+/g, ' ').slice(0, 300);
  return { name: cleanName.slice(0, 150), bio: cleanBio || 'No short bio available.' };
}

/** Run a single-request paid lookup with safe submission guard and 429 retry reset.
 * @param {Record<string, unknown>} state @param {() => Promise<void>} save
 * @param {() => Promise<unknown>} submit
 * @param {(error: EnrichmentError) => LookupOutcome | null | undefined} [onError]
 * @returns {Promise<{ outcome: LookupOutcome } | { output: unknown }>} */
export async function runSingleStep(state, save, submit, onError) {
  if (state.submitting) throw new EnrichmentError('enrichment_submission_unknown');
  state.submitting = true;
  await save();
  try {
    return { output: await submit() };
  } catch (error) {
    if (error instanceof EnrichmentError) {
      if (error.code === 'enrichment_http_429') {
        state.submitting = false;
        await save();
        error.retryable = true;
      }
      const handled = onError?.(error);
      if (handled) {
        state.result = handled;
        await save();
        return { outcome: handled };
      }
    }
    throw error;
  }
}

/** Run an async submit-then-poll job with safe idempotent state tracking.
 * @param {Record<string, unknown>} state @param {() => Promise<void>} save
 * @param {{
 *   submit: () => Promise<unknown>,
 *   poll: (taskId: string) => Promise<unknown>,
 *   readTaskId: (snapshot: Record<string, unknown>) => string,
 *   resolve: (snapshot: Record<string, unknown>, taskId: string, submitted: boolean) => Promise<unknown | 'pending'>,
 * }} hooks
 * @returns {Promise<unknown>} */
export async function runAsyncJob(state, save, { submit, poll, readTaskId, resolve }) {
  const submitted = !state.taskId;
  let snapshot;
  if (typeof state.taskId === 'string' && state.taskId) {
    snapshot = asRecord(await poll(state.taskId));
  } else {
    if (state.submitting) throw new EnrichmentError('enrichment_submission_unknown');
    state.submitting = true;
    await save();
    try {
      snapshot = asRecord(await submit());
    } catch (error) {
      if (error instanceof EnrichmentError && error.code === 'enrichment_http_429') {
        state.submitting = false;
        await save();
        error.retryable = true;
      }
      throw error;
    }
    const immediate = await resolve(snapshot, '', true);
    if (immediate !== 'pending') return immediate;
    const taskId = readTaskId(snapshot);
    if (!taskId) throw new EnrichmentError('enrichment_invalid_response');
    state.taskId = taskId;
    await save();
    throw new EnrichmentError('enrichment_pending', true);
  }
  const resolved = await resolve(snapshot, String(state.taskId), submitted);
  if (resolved === 'pending') throw new EnrichmentError('enrichment_pending', true);
  return resolved;
}

/** Split a full name string into `{ first, last }` when it has at least two whitespace-separated words.
 * @param {string} fullName @returns {{ first: string, last: string } | null} */
export function splitPersonName(fullName) {
  const parts = asText(fullName).split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/** Match normalized person names safely.
 * @param {string} a @param {string} b @returns {boolean} */
export function sameNormalizedName(a, b) {
  const left = normalizePersonName(a);
  const right = normalizePersonName(b);
  return Boolean(left && left === right);
}

/** Validate and freeze a standardized provider definition.
 * @param {ProviderDefinition} spec @returns {Readonly<ProviderDefinition>} */
export function defineProvider(spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError('Provider spec must be an object.');
  if (!VALID_ID.test(spec.id)) throw new TypeError(`Invalid provider id "${spec.id}": must match /^[a-z0-9]+$/.`);
  if (!asText(spec.name)) throw new TypeError(`Provider "${spec.id}" must define a non-empty name.`);
  if (!['orbit', 'monid', 'direct'].includes(spec.routing)) {
    throw new TypeError(`Provider "${spec.id}" has invalid routing "${spec.routing}".`);
  }
  if (!Array.isArray(spec.supportedInputs) || !spec.supportedInputs.length ||
      spec.supportedInputs.some((input) => !VALID_INPUTS.has(input))) {
    throw new TypeError(`Provider "${spec.id}" must declare valid supportedInputs.`);
  }
  if (spec.routing === 'direct' && (!spec.envKey || typeof spec.lookup !== 'function' || typeof spec.summarize !== 'function')) {
    throw new TypeError(`Direct provider "${spec.id}" must define envKey, lookup(), and summarize().`);
  }
  if (!spec.pricing || (spec.pricing.kind !== 'credits' && spec.pricing.kind !== 'flat')) {
    throw new TypeError(`Provider "${spec.id}" must define a valid pricing block.`);
  }
  if (!spec.directory || !asText(spec.directory.description) || !asText(spec.directory.action) || !asText(spec.directory.url)) {
    throw new TypeError(`Provider "${spec.id}" must define directory metadata.`);
  }
  return Object.freeze({
    ...spec,
    supportedInputs: Object.freeze([...new Set(spec.supportedInputs)]),
    directory: Object.freeze({ ...spec.directory }),
    pricing: Object.freeze({ ...spec.pricing }),
  });
}
