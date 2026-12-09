// Per-lookup pricing resolution backed by registered provider pricing definitions.
import { getProvider } from '../providers/registry.js';

/** @typedef {import('./cost-receipt.js').LookupCharge} LookupCharge */
/** @typedef {{ kind: 'billed' | 'estimate' | 'credits' | 'pending', label: string, credits?: number, url?: string }} CostDetail */
/** @typedef {{ cost: number | null, costDetail?: CostDetail }} CostResult */

/** @param {string} provider @param {string | undefined} outcome @param {LookupCharge | undefined} charge
 * @param {{ matched?: number, no_match?: number } | undefined} override @param {string} [inputType] @returns {CostResult} */
export function lookupCost(provider, outcome, charge, override, inputType = 'email') {
  const matched = outcome === 'matched';
  const settled = charge && !charge.pending ? charge : undefined;
  const def = getProvider(provider);
  const pricing = def?.pricing;

  if (pricing?.kind === 'flat') {
    if (pricing.acceptUsdReceipt && settled?.unit === 'usd') {
      return { cost: settled.amount, costDetail: { kind: 'billed', label: pricing.billedLabel ?? `Reported by ${def.name}`, url: pricing.url } };
    }
    if (outcome !== 'matched' && outcome !== 'no_match' && outcome !== 'ambiguous') return { cost: null };
    const configured = override?.[outcome === 'matched' ? 'matched' : 'no_match'];
    if (configured !== undefined) return { cost: configured };
    return { cost: pricing.cost, costDetail: { kind: 'estimate', label: pricing.label, url: pricing.url } };
  }

  if (settled?.unit === 'usd') {
    const isMonid = def?.routing === 'monid';
    return {
      cost: settled.amount,
      costDetail: {
        kind: 'billed',
        label: isMonid ? 'Billed by Monid' : pricing?.billedLabel ?? `Reported by ${def?.name ?? provider}`,
        url: isMonid ? 'https://docs.monid.ai/api/runs.html' : pricing?.url,
      },
    };
  }

  const plan = pricing?.kind === 'credits' ? pricing : undefined;
  if (charge?.pending && !matched) return { cost: null, costDetail: { kind: 'pending', label: 'Waiting for the final billing receipt' } };
  if (settled?.amount === 0) {
    return { cost: 0, costDetail: { kind: 'billed', label: 'No credits charged', credits: 0, url: plan?.url } };
  }

  if (matched || outcome === 'no_match') {
    const configured = override?.[outcome];
    if (configured !== undefined) return { cost: configured };
  }

  const rate = matched
    ? plan?.matchedByType?.[/** @type {import('../providers/contract.js').InputType} */ (inputType)] ?? plan?.matched
    : outcome === 'no_match' ? plan?.no_match : undefined;
  const credits = settled?.amount ?? rate;
  if (credits === undefined || !plan) return { cost: null };
  return {
    cost: credits * plan.usdPerCredit,
    costDetail: { kind: 'estimate', label: plan.label, credits, url: plan.url },
  };
}
