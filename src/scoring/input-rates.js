// Per-search-input match rate aggregation across recorded provider comparisons.
import { DEFAULT_PROVIDERS, providerAverages } from './provider-metrics.js';

export const INPUT_LABELS = /** @type {const} */ ({
  name: 'Name', email: 'Email', phone: 'Phone', description: 'Description',
  face: 'Face Search', address: 'Address', handle: 'Handle',
});

/** @param {{type?: string} | undefined} query @param {Record<string, string>} [labels] */
export function chartInput(query, labels = INPUT_LABELS) {
  if (query?.type === 'linkedin') return 'handle';
  return query?.type && Object.hasOwn(labels, query.type) ? query.type : null;
}

/** @param {import('./provider-metrics.js').ComparisonRow[]} rows
 * @param {readonly string[]} [providerIds]
 * @param {(first: string, second: string) => number} [tieBreak]
 * @param {Record<string, string>} [labels] */
export function inputRates(rows, providerIds = DEFAULT_PROVIDERS, tieBreak = (a, b) => a.localeCompare(b), labels = INPUT_LABELS) {
  return Object.entries(labels).map(([id, label]) => {
    const groupRows = rows.filter(row => row.input_type === id);
    if (!groupRows.length) return { id, label, rates: [] };
    const participated = new Set();
    for (const row of groupRows) {
      if (typeof row.results !== 'string') continue;
      for (const result of JSON.parse(row.results)) {
        if (result.status === 'matched' || result.status === 'no_match' || result.status === 'failed') {
          participated.add(result.id);
        }
      }
    }
    const rates = providerAverages(groupRows, providerIds)
      .filter(row => participated.has(row.provider) && row.attempts > 0)
      .sort((a, b) => b.matches / b.attempts - a.matches / a.attempts || tieBreak(a.provider, b.provider));
    return { id, label, rates };
  });
}
