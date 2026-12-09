/** @typedef {import('./response-profile.js').ProfileValue} Value */
/** @typedef {import('./response-profile.js').ProfileRecord} Profile */
import { getProvider } from '../providers/registry.js';
import { isSubstantiveText } from './substantive.js';

export const ADDITIONAL_PROFILE_FIELDS = /** @type {const} */ ([
  'Also known as', 'Birthday', 'Address history', 'Employer domains', 'Profile category', 'Sources', 'Web presence',
  'Background', 'Personal life', 'Interests', 'Preferences', 'Worldview', 'Strengths',
  'Controversies', 'Estimated net worth', 'Estimated annual income', 'Family', 'Connections', 'Photo gallery',
]);

/** @typedef {typeof ADDITIONAL_PROFILE_FIELDS[number]} AdditionalFieldKey */

const contentKeys = new Set(['title', 'description', 'summary', 'name', 'displayName', 'relationship', 'location',
  'range', 'year', 'years', 'street', 'city', 'region', 'country', 'postalCode', 'domain', 'companyName',
  'imageUrl', 'url', 'link', 'sourceName', 'birthday', 'relationshipStatus', 'status', 'school', 'company',
  'street_address', 'locality', 'postal_code']);

// A section can carry IDs, sources, or display settings even when it has no profile content.
/** @param {Value | undefined} value @returns {Value | undefined} */
function content(value) {
  if (typeof value === 'string') return isSubstantiveText(value) ? value.trim() : undefined;
  if (typeof value === 'number') return value;
  if (!value || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    const items = value.map(content).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  const details = Object.fromEntries(Object.entries(value).filter(([key]) => contentKeys.has(key))
    .map(([key, item]) => [key, content(item)]).filter(([, item]) => item !== undefined));
  return Object.keys(details).length ? /** @type {Profile} */ (details) : undefined;
}

/** @param {Value | undefined} value @returns {Profile} */
function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** @param {string} provider @param {Profile} raw */
export function additionalProfileValues(provider, raw) {
  const def = getProvider(provider);
  if (!def?.extractAdditionalFields) return {};
  return def.extractAdditionalFields(raw, { content, record });
}
