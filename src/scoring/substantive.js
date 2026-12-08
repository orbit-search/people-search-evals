// Filter out empty or non-substantive refusal/placeholder values so they never count as filled profile fields.

const PLACEHOLDER_TEXT = new Set([
  'n/a', 'na', 'none', 'null', 'nil', 'unknown', 'unavailable',
  'not available', 'not found', 'not applicable', 'not specified',
  'not disclosed', 'not listed', 'not provided', 'not publicly listed',
  'not publicly available', 'no data', 'no info', 'no information',
  'no results', 'no result', 'no public information', 'undisclosed',
  'redacted', 'private', '-', '—', '–',
]);

const REFUSAL_PATTERNS = [
  /^(?:i\s+|we\s+)?(?:could\s*n['’]?t|cannot|can['’]?t|was\s+unable\s+to|am\s+unable\s+to|were\s+unable\s+to|unable\s+to|failed\s+to|did\s+not|didn['’]?t)\s+(?:find|locate|identify|determine|verify|retrieve|obtain|confirm)\b/i,
  /^no\s+(?:publicly\s+available\s+|public\s+|verified\s+|available\s+)?(?:information|data|record|records|details|result|results|email|emails|phone|phones|profile|profiles|work\s+history|education|certifications?|social\s+profiles?|languages?)\b/i,
  /^(?:there\s+(?:is|are|was|were)\s+)?no\s+(?:public|publicly\s+available|available|verified)\s+/i,
  /^(?:information|data|details)\s+(?:is|are)\s+(?:not\s+available|unavailable|unknown|not\s+found)\b/i,
  /^none\s+(?:found|available|listed|provided|disclosed|publicly\s+available)\b/i,
];

/** Return true when a string carries substantive profile content rather than a refusal or placeholder.
 * @param {string} value @returns {boolean} */
export function isSubstantiveText(value) {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const normalized = trimmed.toLowerCase().replace(/[.!?:;]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!normalized || PLACEHOLDER_TEXT.has(normalized)) return false;
  return !REFUSAL_PATTERNS.some((pattern) => pattern.test(normalized));
}

/** Recursively strip non-substantive strings and empty arrays/objects from a profile value.
 * @template T
 * @param {T} value @returns {T | undefined} */
export function substantiveValue(value) {
  if (value == null) return undefined;
  if (typeof value === 'string') return isSubstantiveText(value) ? /** @type {T} */ (value.trim()) : undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    const items = value.map(substantiveValue).filter((item) => item !== undefined);
    return items.length ? /** @type {T} */ (items) : undefined;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .map(([key, item]) => [key, substantiveValue(item)])
      .filter(([, item]) => item !== undefined);
    return entries.length ? /** @type {T} */ (Object.fromEntries(entries)) : undefined;
  }
  return undefined;
}
