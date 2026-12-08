/** @typedef {import('./response-profile.js').ProfileValue} Value */
/** @typedef {import('./response-profile.js').ProfileRecord} Profile */
import { isSubstantiveText } from './substantive.js';

const sections = /** @type {const} */ ({
  'Background': 'basic', 'Personal life': 'personalLife', 'Interests': 'passions',
  'Preferences': 'tastes', 'Worldview': 'worldview', 'Strengths': 'bestQualities',
  'Controversies': 'controversies', 'Estimated net worth': 'netWorth', 'Estimated annual income': 'annualIncome',
  'Family': 'families', 'Connections': 'connections', 'Photo gallery': 'images',
});

export const ADDITIONAL_PROFILE_FIELDS = /** @type {const} */ ([
  'Also known as', 'Birthday', 'Address history', 'Employer domains', 'Profile category', 'Sources', 'Web presence',
  .../** @type {(keyof typeof sections)[]} */ (Object.keys(sections)),
]);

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
    const items = value.map(content).filter(item => item !== undefined);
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
  /** @type {Partial<Record<typeof ADDITIONAL_PROFILE_FIELDS[number], Value | undefined>>} */
  const values = {};
  if (provider === 'orbit') {
    const groups = record(raw.sections);
    for (const [label, key] of Object.entries(sections)) {
      const section = groups[key];
      values[/** @type {keyof typeof sections} */ (label)] = content(Array.isArray(section) ? section : record(section).items);
    }
    const basic = Array.isArray(groups.basic) ? groups.basic : record(groups.basic).items;
    if (Array.isArray(basic)) {
      const isBirthday = (/** @type {Value} */ item) => Boolean(record(item).birthday) || ['birthday','birthdate'].includes(String(record(item).kind));
      const birthday = record(basic.find(isBirthday));
      values.Birthday = content(birthday.birthday ?? birthday.title);
      values.Background = content(basic.filter(item => !isBirthday(item) && record(item).kind !== 'linkedin'));
    }
    values['Also known as'] = content(raw.aliases ?? groups.Aliases);
    values['Address history'] = content(raw.addresses);
    values['Employer domains'] = content(raw.employmentDomains);
    values['Profile category'] = content(record(raw.category).label);
    values.Sources = content(raw.sources);
    const findings = Array.isArray(raw.keyFindings) ? raw.keyFindings.map(record) : [];
    const presence = findings.find(item => item.kind === 'globalWebPresence');
    values['Web presence'] = content(presence?.displayValue) ?? content(presence?.webPresenceTier);
    const income = record(groups.annualIncome ?? groups.annual_income);
    const incomeItem = record(Array.isArray(income.items) ? income.items[0] : undefined);
    values['Estimated annual income'] ??= content(findings.find(item => item.kind === 'annualIncome')?.displayValue)
      ?? content(income.summary) ?? content(income.items) ?? content(incomeItem.displayValue)
      ?? content(incomeItem.value) ?? content(incomeItem.amount);
  } else if (provider === 'pdl') {
    values.Interests = content(raw.interests);
    values.Birthday = content(raw.birth_date);
    values['Address history'] = content(raw.street_addresses);
    values['Also known as'] = content(raw.name_aliases);
    values['Employer domains'] = content(raw.job_company_website);
    values['Personal life'] = content(raw.languages);
  } else if (provider === 'apollo') {
    values['Employer domains'] = content(record(raw.organization).primary_domain);
  } else if (provider === 'hunterio') {
    values['Employer domains'] = content(record(raw.employment).domain);
  } else if (['datalegion', 'contactout', 'sixtyfour', 'pearch'].includes(provider)) {
    values['Personal life'] = content(raw.languages);
  }
  return values;
}
