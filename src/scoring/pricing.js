/** @typedef {import('./cost-receipt.js').LookupCharge} LookupCharge */
/** @typedef {{ kind: 'billed' | 'estimate' | 'credits' | 'pending', label: string, credits?: number, url?: string }} CostDetail */
/** @typedef {{ cost: number | null, costDetail?: CostDetail }} CostResult */
/** @typedef {{ label: string, url: string, usdPerCredit: number, matched?: number, no_match?: number, matchedByType?: Record<string, number> }} Plan */

// Public rates checked 2026-11-19; Orbit rates updated 2026-12-04. Quoted account prices take precedence over these estimates.
/** @type {Readonly<Record<string, Plan>>} */
const plans = {
  orbit: {
    label: 'Orbit base search rate',
    url: 'https://developer.orbitsearch.com/pricing',
    usdPerCredit: 100 / 10000,
    matched: 0.5,
    matchedByType: { face: 10.5 },
  },
  apollo: {
    label: 'Apollo Organization annual plan',
    url: 'https://www.apollo.io/insights/how-many-apollo-credits-do-i-have-left-before-i-run-a-large-enrichment-batch',
    usdPerCredit: 119 * 12 / 72000,
    matched: 1, no_match: 0,
  },
  hunterio: {
    label: 'Hunter Scale annual plan',
    url: 'https://hunter.io/pricing',
    usdPerCredit: 2508 / 300000,
    matched: 0.2, no_match: 0,
  },
  pdl: {
    label: 'People Data Labs Pro public starting rate',
    url: 'https://www.peopledatalabs.com/pricing/person',
    usdPerCredit: 98 / 350,
    matched: 1, no_match: 0,
  },
  sixtyfour: {
    label: 'Sixtyfour public top-up rate',
    url: 'https://www.sixtyfour.ai/blog/people-research-mcp-server#what-does-it-cost',
    usdPerCredit: 0.3,
    matched: 0.5, no_match: 0, matchedByType: { phone: 3, name: 0.1, linkedin: 1, description: 0.1 },
  },
  pearch: {
    label: 'Pearch Scale with Us upper published rate',
    url: 'https://pearch.ai/pricing',
    usdPerCredit: 0.03,
    matched: 7, no_match: 0, matchedByType: { name: 1, linkedin: 1, description: 1 },
  },
  datalegion: {
    label: 'Data Legion base profile via Monid',
    url: 'https://www.datalegion.ai/docs/api-reference/person-enrichment',
    usdPerCredit: 0.013,
    matched: 1, no_match: 0,
  },
  contactout: {
    label: 'ContactOut base profile via Monid',
    url: 'https://api.contactout.com/#people-enrich-api',
    usdPerCredit: 0.02,
    matched: 1, no_match: 0,
  },
};

// Standard people search requests, up to three profiles. Rates checked 2026-11-30.
const searchPrices = {
  exa: { cost: 0.007, label: 'Exa Auto search rate', url: 'https://exa.ai/pricing' },
  perplexity: { cost: 0.005, label: 'Perplexity Search API rate', url: 'https://docs.perplexity.ai/docs/getting-started/pricing' },
};

/** @param {string} provider @param {string | undefined} outcome @param {LookupCharge | undefined} charge
 * @param {{ matched?: number, no_match?: number } | undefined} override @param {string} [inputType] @returns {CostResult} */
export function lookupCost(provider, outcome, charge, override, inputType = 'email') {
  const matched = outcome === 'matched';
  const settled = charge && !charge.pending ? charge : undefined;
  if (provider === 'exa' || provider === 'perplexity') {
    const { cost, label, url } = searchPrices[provider];
    if (provider === 'exa' && settled?.unit === 'usd') return { cost: settled.amount, costDetail: { kind: 'billed', label: 'Reported by Exa', url } };
    if (outcome !== 'matched' && outcome !== 'no_match' && outcome !== 'ambiguous') return { cost: null };
    const configured = override?.[outcome === 'matched' ? 'matched' : 'no_match'];
    if (configured !== undefined) return { cost: configured };
    return { cost, costDetail: { kind: 'estimate', label, url } };
  }
  if (settled?.unit === 'usd') {
    return { cost: settled.amount, costDetail: { kind: 'billed', label: 'Billed by Monid', url: 'https://docs.monid.ai/api/runs.html' } };
  }

  const plan = Object.hasOwn(plans, provider) ? plans[provider] : undefined;
  if (charge?.pending && !matched) return { cost: null, costDetail: { kind: 'pending', label: 'Waiting for the final billing receipt' } };
  if (settled?.amount === 0) {
    return { cost: 0, costDetail: { kind: 'billed', label: 'No credits charged', credits: 0, url: plan?.url } };
  }

  if (matched || outcome === 'no_match') {
    const configured = override?.[outcome];
    if (configured !== undefined) return { cost: configured };
  }

  const rate = matched ? plan?.matchedByType?.[inputType] ?? plan?.matched
    : outcome === 'no_match' ? plan?.no_match : undefined;
  const credits = settled?.amount ?? rate;
  if (credits === undefined || !plan) return { cost: null };
  return {
    cost: credits * plan.usdPerCredit,
    costDetail: { kind: 'estimate', label: plan.label, credits, url: plan.url },
  };
}
