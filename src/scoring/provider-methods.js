// Search-method capability helpers for all evaluated providers.
import { supportsPersonLookup } from '../providers/enrichment.js';

export const SEARCH_METHODS = /** @type {const} */ ([
  { id: 'name', label: 'Name' },
  { id: 'email', label: 'Email' },
  { id: 'phone', label: 'Phone' },
  { id: 'description', label: 'Description' },
  { id: 'face', label: 'Face Search' },
  { id: 'address', label: 'Address' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'handle', label: 'Social handle' },
]);

/** @typedef {{ id: typeof SEARCH_METHODS[number]['id'], label: string, supported: boolean }} ProviderMethodSupport */

/** Return each search method with whether a given provider supports it.
 * @param {string} provider @returns {ProviderMethodSupport[]} */
export function providerSearchMethods(provider) {
  return SEARCH_METHODS.map(({ id, label }) => ({
    id,
    label,
    supported: provider === 'orbit' || supportsPersonLookup(provider, id),
  }));
}
