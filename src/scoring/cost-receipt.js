/** @typedef {{ unit: 'usd' | 'credits', amount: number, pending?: boolean }} LookupCharge */

/** @param {unknown} value @returns {Record<string, unknown>} */
function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value) : {};
}

/** @param {unknown} value @returns {value is number} */
function valid(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** @param {URL} url @param {Headers} headers @param {unknown} payload @returns {LookupCharge | null} */
export function lookupCharge(url, headers, payload) {
  const body = object(payload);
  if (url.hostname === 'api.exa.ai' && url.pathname === '/search' && Array.isArray(body.results)) {
    const total = object(body.costDollars).total;
    return valid(total) ? { unit: 'usd', amount: total } : null;
  }
  if (url.hostname === 'api.monid.ai' && typeof body.status === 'string' &&
      ['COMPLETED', 'FAILED', 'BLOCKED', 'STOPPED', 'TIMED_OUT'].includes(body.status)) {
    const { currency, value } = object(body.cost);
    return currency === 'USD' && valid(value) ? { unit: 'usd', amount: value } : null;
  }
  if (url.hostname === 'api.orbitsearch.com') {
    const { status, consumedCredits } = object(body.billing);
    if (!valid(consumedCredits) || (status !== 'open' && status !== 'settled')) return null;
    return { unit: 'credits', amount: consumedCredits, pending: status === 'open' };
  }
  if (url.hostname === 'api.sixtyfour.ai' && url.pathname.startsWith('/job-status/') && body.status === 'completed') {
    const credits = body.charge_credits ?? object(body.result).cost_credits;
    return valid(credits) ? { unit: 'credits', amount: credits } : null;
  }
  if (url.hostname === 'api.sixtyfour.ai' && (url.pathname.startsWith('/v1/jobs/') ||
      ['/v1/people/search', '/v1/people/intelligence'].includes(url.pathname)) &&
      typeof body.status === 'string' && ['succeeded', 'failed', 'canceled'].includes(body.status)) {
    return valid(body.charge_credits) ? { unit: 'credits', amount: body.charge_credits } : null;
  }
  if (url.hostname === 'api.pearch.ai' && url.pathname.startsWith('/v2/search')) {
    const result = body.status === 'completed' ? object(body.result) : body;
    if (result.status === 'Done' && valid(result.credits_charged)) return { unit: 'credits', amount: result.credits_charged };
  }
  return null;
}
