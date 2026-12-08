// Aggregate Coverage, Depth, Cost, and Latency across recorded provider comparisons.
import { providerNames } from '../providers/enrichment.js';
import { isSuccessfulMatch, normalizeProfileFields } from './profile-model.js';

export const DEFAULT_PROVIDERS = Object.freeze(['orbit', ...Object.keys(providerNames)]);

/** @typedef {{ results?: string, staff?: number, full?: number, input_type?: string, provider?: string, found?: number }} ComparisonRow */
/** @typedef {{ id: string, status: import('./profile-model.js').ResultStatus, failure: import('./profile-model.js').Failure | null, seconds: number | null, fields: import('./profile-model.js').StoredProfileField[] | null, cost: number | null, costDetail?: { kind?: string } }} StoredResult */
/** @typedef {{ provider: string, found: number, matches: number, attempts: number, timedMatches: number, measuredDepths: number, recordedCosts: number, medianSeconds: number | null, medianFields: number | null, medianCost: number | null }} ProviderMetric */

/** @param {number[]} values @returns {number | null} */
function median(values) {
  if (!values.length) return null;
  values.sort((first, second) => first - second);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

/** @typedef {{provider: string, found: number, attempts: number, matches: number, times: number[], fieldCounts: number[], costs: number[]}} Measurements */
/** @param {ComparisonRow[]} visitorFinds @param {ComparisonRow[]} comparisons @param {readonly string[]} [providerIds] @returns {Measurements[]} */
function measurements(visitorFinds, comparisons, providerIds = DEFAULT_PROVIDERS) {
  const counts = new Map(visitorFinds.map((row) => [String(row.provider), Number(row.found)]));
  const providers = new Map(providerIds.map((provider) => [
    provider, {
      provider, found: counts.get(provider) ?? 0, attempts: 0, matches: 0,
      times: /** @type {number[]} */ ([]), fieldCounts: /** @type {number[]} */ ([]),
      costs: /** @type {number[]} */ ([]),
    },
  ]));
  for (const { results, staff, full } of comparisons) {
    if (typeof results !== 'string') continue;
    const entries = /** @type {StoredResult[]} */ (JSON.parse(results));
    const seen = new Set();
    for (const result of entries) {
      const provider = providers.get(result.id);
      if (!provider) continue;
      seen.add(result.id);
      if (staff === 1 && isSuccessfulMatch(result)) provider.found++;
      if (result.status === 'matched' || result.status === 'no_match' || result.status === 'failed' || result.status === 'unavailable') {
        provider.attempts++;
      }
      if (!isSuccessfulMatch(result)) continue;
      provider.matches++;
      if (result.seconds != null) provider.times.push(result.seconds);
      if (result.fields != null) provider.fieldCounts.push(normalizeProfileFields(result.fields).length);
      if (result.cost != null && result.costDetail?.kind !== 'pending') provider.costs.push(result.cost);
    }
    // Unsupported inputs that a provider could not run count as misses (negative coverage).
    if (full !== 0) {
      for (const [id, provider] of providers) {
        if (!seen.has(id)) provider.attempts++;
      }
    }
  }
  return [...providers.values()];
}

/** @param {ComparisonRow[]} visitorFinds @param {ComparisonRow[]} comparisons @param {readonly string[]} [providerIds] @returns {ProviderMetric[]} */
export function providerMetrics(visitorFinds, comparisons, providerIds = DEFAULT_PROVIDERS) {
  return measurements(visitorFinds, comparisons, providerIds).map(({ provider, found, matches, attempts, times, fieldCounts, costs }) => ({
    provider, found, matches, attempts, timedMatches: times.length, measuredDepths: fieldCounts.length, recordedCosts: costs.length,
    medianSeconds: median(times), medianFields: median(fieldCounts), medianCost: median(costs),
  })).sort((first, second) => second.found - first.found);
}

/** @param {number[]} values @returns {number | null} */
function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

/** @param {ComparisonRow[]} comparisons @param {readonly string[]} [providerIds] @returns {{provider: string, seconds: number | null, cost: number | null, fields: number | null, matches: number, attempts: number, foundRate: number | null}[]} */
export function providerAverages(comparisons, providerIds = DEFAULT_PROVIDERS) {
  return measurements([], comparisons, providerIds).map(({ provider, times, costs, fieldCounts, matches, attempts }) => ({
    provider, matches, attempts, foundRate: attempts ? matches / attempts : null, seconds: mean(times), cost: mean(costs), fields: mean(fieldCounts),
  }));
}
