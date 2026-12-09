// Single source of truth for all evaluated people-search providers.
// To add a new provider:
//   1. Create `src/providers/adapters/<id>.js` exporting `defineProvider({ ... })`
//   2. Import and append it to `PROVIDER_LIST` below.
import orbit from './adapters/orbit.js';
import apollo from './adapters/apollo.js';
import hunterio from './adapters/hunterio.js';
import pdl from './adapters/pdl.js';
import sixtyfour from './adapters/sixtyfour.js';
import pearch from './adapters/pearch.js';
import datalegion from './adapters/datalegion.js';
import contactout from './adapters/contactout.js';
import exa from './adapters/exa.js';
import perplexity from './adapters/perplexity.js';
import contextdev from './adapters/contextdev.js';
import firecrawl from './adapters/firecrawl.js';
// @provider-imports-end

/** @typedef {import('./contract.js').ProviderDefinition} ProviderDefinition */

/** Ordered list of every registered provider.
 * @type {readonly Readonly<ProviderDefinition>[]} */
export const PROVIDER_LIST = Object.freeze([
  orbit,
  apollo,
  hunterio,
  pdl,
  sixtyfour,
  pearch,
  datalegion,
  contactout,
  exa,
  perplexity,
  contextdev,
  firecrawl,
  // @provider-list-end
]);

/** Fast lookup map by provider ID.
 * @type {ReadonlyMap<string, Readonly<ProviderDefinition>>} */
export const PROVIDER_MAP = new Map(PROVIDER_LIST.map((provider) => {
  if (PROVIDER_LIST.filter((entry) => entry.id === provider.id).length > 1) {
    throw new Error(`Duplicate provider id "${provider.id}" in registry.`);
  }
  return [provider.id, provider];
}));

/** Ordered array of all provider IDs (including Orbit). */
export const PROVIDER_IDS = Object.freeze(PROVIDER_LIST.map(({ id }) => id));

/** Map of every provider ID to its display name.
 * @type {Readonly<Record<string, string>>} */
export const PROVIDER_NAMES = Object.freeze(
  Object.fromEntries(PROVIDER_LIST.map(({ id, name }) => [id, name])),
);

/** Map of non-Orbit enrichment provider IDs to display names.
 * @type {Readonly<Record<string, string>>} */
export const ENRICHMENT_PROVIDER_NAMES = Object.freeze(
  Object.fromEntries(PROVIDER_LIST.filter(({ routing }) => routing !== 'orbit').map(({ id, name }) => [id, name])),
);

/** IDs of providers routed through Monid. */
export const MONID_PROVIDER_IDS = Object.freeze(
  PROVIDER_LIST.filter(({ routing }) => routing === 'monid').map(({ id }) => id),
);

/** IDs of direct non-Orbit providers (each with its own API key env var). */
export const DIRECT_PROVIDER_IDS = Object.freeze(
  PROVIDER_LIST.filter(({ routing }) => routing === 'direct').map(({ id }) => id),
);

/** Return the registered definition for a provider ID, or undefined.
 * @param {string} id @returns {Readonly<ProviderDefinition> | undefined} */
export function getProvider(id) {
  return PROVIDER_MAP.get(id);
}

/** Return true when `id` is a registered provider.
 * @param {string} id @returns {boolean} */
export function hasProvider(id) {
  return PROVIDER_MAP.has(id);
}

/** Return true when `provider` supports `inputType`.
 * @param {string} provider @param {string} inputType @returns {boolean} */
export function providerSupportsInput(provider, inputType) {
  const def = PROVIDER_MAP.get(provider);
  return def ? def.supportedInputs.includes(/** @type {import('./contract.js').InputType} */ (inputType)) : false;
}

/** Extract provider API keys from an environment object using registered `envKey` metadata.
 * @param {Record<string, string | undefined>} [env] */
export function providerKeysFromEnv(env = {}) {
  /** @type {Record<string, string>} */
  const keys = {
    orbitKey: env.ORBIT_API_KEY || '',
    orbitAppId: env.ORBIT_APP_ID || '',
    monidKey: env.MONID_API_KEY || '',
    openrouterKey: env.OPENROUTER_API_KEY?.trim() || '',
  };
  for (const provider of PROVIDER_LIST) {
    if (provider.routing === 'direct' && provider.envKey) {
      keys[provider.id] = env[provider.envKey]?.trim() || '';
    }
  }
  return keys;
}

/** Determine whether a provider is configured given a keys object.
 * @param {string} id @param {Record<string, string | undefined>} keys
 * @param {(key: string | undefined) => boolean} [validOrbitKey] @returns {boolean} */
export function isProviderConfigured(id, keys, validOrbitKey = (key) => Boolean(key?.trim())) {
  const def = PROVIDER_MAP.get(id);
  if (!def) return false;
  if (def.routing === 'orbit') return Boolean(validOrbitKey(keys.orbitKey) && keys.orbitAppId);
  if (def.routing === 'monid') return Boolean(keys.monidKey);
  return Boolean(keys[id]?.trim());
}

/** Filter provider IDs to those visible for the current key configuration.
 * Providers marked `hideWhenUnconfigured` are hidden unless their credential is set.
 * @param {Record<string, string | undefined>} keys
 * @param {(key: string | undefined) => boolean} [validOrbitKey] @returns {readonly string[]} */
export function visibleProviderIds(keys, validOrbitKey) {
  return PROVIDER_LIST
    .filter((provider) => !provider.hideWhenUnconfigured || isProviderConfigured(provider.id, keys, validOrbitKey))
    .map(({ id }) => id);
}

/** Compare two provider IDs by display column priority (Orbit first, then featured engines, then default).
 * @param {string} first @param {string} second @returns {number} */
export function compareProviderPriority(first, second) {
  return (PROVIDER_MAP.get(first)?.columnPriority ?? 3) - (PROVIDER_MAP.get(second)?.columnPriority ?? 3);
}
