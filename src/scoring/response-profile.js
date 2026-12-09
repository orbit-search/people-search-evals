import { MAX_PROVIDER_PROFILES } from '../providers/profile-limit.js';
import { getProvider } from '../providers/registry.js';
import { linkedInProfile } from './linkedin.js';
import { hasProfileValue, PROFILE_FIELDS } from './profile-model.js';
import { additionalProfileValues } from './profile-depth.js';
import { isSubstantiveText, substantiveValue } from './substantive.js';

/** @typedef {null | string | number | boolean | ProfileValue[] | ProfileRecord} ProfileValue */
/** @typedef {{ [key: string]: ProfileValue }} ProfileRecord */
/** @typedef {{ provider: string, contact?: { type: string }, responseProfile?: ProfileRecord, responseCandidates?: import('./capture-profiles.js').CapturedCandidate[], firstPerson?: { name: string }, result?: { person?: { name: string } } }} Job */
/** @typedef {import('./profile-model.js').ProfileField} ProfileField */
/** @typedef {import('./profile-model.js').OmittedProfileField} OmittedProfileField */
/** @typedef {{ provider: string, contact?: { type: string } }} ResponseContext */
/** @typedef {Partial<Record<ProfileField | OmittedProfileField | 'First name' | 'Last name', ProfileValue | undefined>>} SharedFields */
/** @typedef {{ fields: SharedFields, extraFields: ProfileRecord, unconfirmed?: true }} ProfileResponse */
/** @typedef {ProfileResponse & { id: string, alternatives?: ProfileResponse[] }} ProviderResponse */

/** @param {ProfileValue | undefined} value @returns {ProfileRecord} */
function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** @param {ProfileValue | undefined} value @returns {ProfileValue[]} */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** @param {(ProfileValue | undefined)[]} values @returns {ProfileValue | undefined} */
function distinctValues(...values) {
  const items = values.flat().map(substantiveValue).filter((value) => value !== undefined);
  const unique = [...new Set(items)];
  return unique.length > 1 ? unique : unique[0];
}

/** @param {ProfileValue | undefined} details @param {string} key @param {(ProfileValue | undefined)[]} values @returns {ProfileValue | undefined} */
function contactValues(details, key, ...values) {
  const cleanDetails = substantiveValue(details);
  const represented = new Set(list(cleanDetails).map((entry) => record(entry)[key]));
  return distinctValues(cleanDetails, ...values.flat().map(substantiveValue).filter((value) => value !== undefined && !represented.has(value)));
}

/** @param {ProfileValue | undefined} details @param {string} key @param {ProfileValue | undefined} personal
 * @param {(ProfileValue | undefined)[]} others @returns {ProfileValue | undefined} */
function emailValues(details, key, personal, ...others) {
  const isEmail = (/** @type {ProfileValue | undefined} */ value) => typeof value === 'string' && isSubstantiveText(value) && value.includes('@');
  const addresses = new Set([personal].flat().filter(isEmail));
  const combined = contactValues(details, key, ...others, personal);
  if (!addresses.size) return combined;
  return distinctValues(...[combined].flat().map((value) => {
    const address = typeof value === 'string' ? value : record(value)[key];
    if (typeof address !== 'string' || !addresses.has(address)) return value;
    return { ...record(value), [key]: address, type: 'personal' };
  }));
}

/** @param {Record<string, ProfileValue | undefined>} values @returns {ProfileRecord | undefined} */
function namedValues(values) {
  const entries = Object.entries(values).filter(([, value]) => distinctValues(value) !== undefined);
  return entries.length ? /** @type {ProfileRecord} */ (Object.fromEntries(entries)) : undefined;
}

/** @param {(ProfileValue | undefined)[]} parts @returns {string | undefined} */
function joinedLocation(...parts) {
  return parts.filter((part) => typeof part === 'string' && isSubstantiveText(part)).map((part) => part.trim()).join(', ') || undefined;
}

/** @param {ProfileRecord} profile @param {string[]} path @returns {ProfileValue | undefined} */
function takeField(profile, [key, ...rest]) {
  if (!key || !Object.hasOwn(profile, key)) return undefined;
  const value = profile[key];
  if (!rest.length) {
    delete profile[key];
    return value;
  }
  const child = record(value);
  const field = takeField(child, rest);
  if (field !== undefined && !Object.keys(child).length) delete profile[key];
  return field;
}

/** @param {ProfileValue | undefined} section @param {string} key @returns {ProfileValue | undefined} */
function sectionValue(section, key) {
  const properties = record(section);
  return Object.keys(properties).length === 1 && Object.hasOwn(properties, key) ? properties[key] : section;
}

/** @param {ProfileValue | undefined} value @param {boolean} [isHandle] @returns {string | undefined} */
function linkedInUrl(value, isHandle = false) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const handle = value.trim();
  const url = URL.parse(/^https?:\/\//i.test(handle) ? handle : 'https://' + handle);
  if (url && /(?:^|\.)linkedin\.com$/i.test(url.hostname) && !url.username && !url.password &&
      /^\/(?:in\/[^/]+|pub\/[^/]+(?:\/[^/]+){3})\/?$/i.test(url.pathname)) return url.href;
  if (!isHandle) return undefined;
  const path = handle.replace(/^@|^\/+|\/+$/g, '');
  return /^pub\//i.test(path) ? linkedInUrl('https://www.linkedin.com/' + path)
    : linkedInProfile('https://www.linkedin.com/in/' + path.replace(/^in\//i, '')) ?? undefined;
}

/** @param {ProfileValue | undefined} value @returns {ProfileValue | undefined} */
function linkedInHandleValue(value) {
  return linkedInUrl(value, true) ?? value;
}

/** @param {ResponseContext} job @param {ProfileRecord} profile @returns {SharedFields} */
function sharedFields(job, profile) {
  const def = getProvider(job.provider);
  if (!def?.extractFields) return {};
  /** @param {string[]} path @returns {ProfileValue | undefined} */
  const take = (...path) => takeField(profile, path);
  return def.extractFields(profile, job, {
    take, record, list, distinctValues, contactValues, emailValues,
    namedValues, joinedLocation, sectionValue, linkedInUrl, linkedInHandleValue,
  });
}

/** Clean every projected field value so refusals and placeholders never count as filled fields.
 * @param {SharedFields} fields @returns {SharedFields} */
function cleanFields(fields) {
  /** @type {SharedFields} */
  const cleaned = {};
  for (const [key, value] of Object.entries(fields)) {
    const next = substantiveValue(value);
    if (next !== undefined) cleaned[/** @type {keyof SharedFields} */ (key)] = next;
  }
  return cleaned;
}

/** @param {ResponseContext} job @param {Record<string, unknown>} profile @returns {ProfileField[]} */
export function matchFields(job, profile) {
  const raw = /** @type {ProfileRecord} */ (profile);
  const fields = cleanFields({ ...additionalProfileValues(job.provider, raw), ...sharedFields(job, structuredClone(raw)) });
  // The accepted match supplies the name if the profile does not have a full-name field.
  return PROFILE_FIELDS.filter((field) => field === 'Name' || hasProfileValue(fields[field]));
}

/** @param {Job} job @param {ProfileRecord} profile @param {string} [name] @returns {ProfileResponse} */
function profileResponse(job, profile, name) {
  const extraFields = structuredClone(profile);
  const fields = cleanFields({ ...additionalProfileValues(job.provider, profile), ...sharedFields(job, extraFields) });
  if (!hasProfileValue(fields.Name)) fields.Name = name;
  return { fields, extraFields };
}

/** @param {Job[]} jobs @returns {ProviderResponse[]} */
export function providerResponses(jobs) {
  return jobs.flatMap((job) => {
    const profiles = (job.responseCandidates ?? []).slice(0, MAX_PROVIDER_PROFILES - Number(Boolean(job.responseProfile))).map(({ name, profile }) => ({
      ...profileResponse(job, profile, name), unconfirmed: /** @type {const} */ (true),
    }));
    if (job.responseProfile) {
      const accepted = profileResponse(job, job.responseProfile, job.firstPerson?.name ?? job.result?.person?.name);
      return [{ id: job.provider, ...accepted, alternatives: profiles }];
    }
    const [first, ...alternatives] = profiles;
    return first ? [{ id: job.provider, ...first, alternatives }] : [];
  });
}
