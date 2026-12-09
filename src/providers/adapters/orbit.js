// Orbit Search provider definition (direct v3 API, progressive enrichment, and face search).
import { asRecord, defineProvider, isValidChargeAmount } from '../contract.js';

const ORBIT_SECTIONS = /** @type {const} */ ({
  Background: 'basic',
  'Personal life': 'personalLife',
  Interests: 'passions',
  Preferences: 'tastes',
  Worldview: 'worldview',
  Strengths: 'bestQualities',
  Controversies: 'controversies',
  'Estimated net worth': 'netWorth',
  'Estimated annual income': 'annualIncome',
  Family: 'families',
  Connections: 'connections',
  'Photo gallery': 'images',
});

/** @param {import('../contract.js').ProfileValue | undefined} socials @param {import('../contract.js').FieldHelpers} helpers */
function orbitSocialFields(socials, { record, linkedInUrl }) {
  const { items, ...metadata } = record(socials);
  if (!Array.isArray(items)) return { 'Social handles': socials };
  /** @type {import('../contract.js').ProfileValue[]} */
  const profiles = [];
  const other = items.filter((item) => {
    const { media, handle, ...details } = record(item);
    const url = linkedInUrl(handle, typeof media === 'string' && media.trim().toLowerCase() === 'linkedin');
    if (!url) return true;
    if (Object.keys(details).length) {
      profiles.push({
        url,
        ...details,
        ...(media === undefined ? {} : { media }),
        ...(handle === url ? {} : { handle }),
      });
    } else if (!profiles.includes(url)) {
      profiles.push(url);
    }
    return false;
  });
  return {
    'LinkedIn profile': profiles.length > 1 ? profiles : profiles[0],
    'Social handles': Object.keys(metadata).length ? { ...metadata, items: other } : other.length ? other : undefined,
  };
}

export default defineProvider({
  id: 'orbit',
  name: 'Orbit Search',
  routing: 'orbit',
  envKeys: ['ORBIT_API_KEY', 'ORBIT_APP_ID'],
  logoExt: 'png',
  columnPriority: 0,
  supportedInputs: ['name', 'email', 'phone', 'linkedin', 'description', 'handle', 'address', 'face'],
  directory: {
    description: 'Explore a person’s career, interests, and timeline.',
    action: 'Open playground',
    url: 'https://developer.orbitsearch.com/dashboard/playground?mode=search',
  },
  pricing: {
    kind: 'credits',
    label: 'Orbit base search rate',
    url: 'https://developer.orbitsearch.com/pricing',
    usdPerCredit: 100 / 10000,
    matched: 0.5,
    matchedByType: { face: 10.5 },
  },
  parseCharge(url, _headers, body) {
    if (url.hostname !== 'api.orbitsearch.com') return null;
    const { status, consumedCredits } = asRecord(body.billing);
    if (!isValidChargeAmount(consumedCredits) || (status !== 'open' && status !== 'settled')) return null;
    return { unit: 'credits', amount: consumedCredits, pending: status === 'open' };
  },
  extractFields(profile, _ctx, helpers) {
    const { take, record, list, distinctValues, contactValues, namedValues, joinedLocation, sectionValue, linkedInUrl } = helpers;
    const name = take('displayName') || take('personName');
    if (profile.personName === name) take('personName');
    const bio = take('sections', 'bio');
    const timeline = take('sections', 'eventsTimeline');
    for (const event of list(record(timeline).items)) delete record(event).datePrecision;
    /** @param {string} key */
    const section = (key) => sectionValue(take('sections', key), 'items');
    const socials = orbitSocialFields(take('sections', 'socials'), helpers);
    // Orbit also states the matched LinkedIn profile as a basic fact, often without repeating it under socials.
    const basicLinkedIn = list(record(record(profile.sections).basic).items)
      .map(record)
      .filter((item) => item.kind === 'linkedin')
      .map((item) => linkedInUrl(item.title))
      .find(Boolean);
    return {
      Name: name,
      Location: joinedLocation(take('location', 'city'), take('location', 'region'), take('location', 'country')) ?? take('city'),
      'Current role': take('headline', 'jobTitle'),
      Company: take('headline', 'companyName'),
      Bio: sectionValue(sectionValue(bio, 'bio'), 'summary'),
      'Work history': section('jobs'),
      Education: section('education') ?? take('headline', 'schoolName'),
      Certifications: section('certifications'),
      Email: contactValues(take('emailDetails'), 'email', take('emails')),
      'Phone number': distinctValues(take('phoneNumbers')),
      'Profile photo': take('avatarUrl'),
      ...socials,
      'LinkedIn profile': socials['LinkedIn profile'] ?? basicLinkedIn,
      'Timeline events': sectionValue(timeline, 'items'),
      Achievements: section('accomplishments'),
      'Also known as': distinctValues(take('aliases'), section('Aliases') ?? section('aliases'))
        ?? (typeof profile.personName === 'string' && profile.personName.trim().toLowerCase() !== String(name).trim().toLowerCase()
          ? profile.personName : undefined),
      'Public work': namedValues({
        Portfolio: section('portfolio'),
        'Research papers': section('researchPapers'),
        'GitHub repos': section('githubRepos'),
        Books: section('books'),
        'Media credits': section('mediaCredits'),
        'Music credits': section('musicCredits'),
      }),
    };
  },
  extractAdditionalFields(raw, { content, record }) {
    /** @type {Partial<Record<import('../contract.js').AdditionalFieldKey, import('../contract.js').ProfileValue | undefined>>} */
    const values = {};
    const groups = record(raw.sections);
    for (const [label, key] of Object.entries(ORBIT_SECTIONS)) {
      const section = groups[key];
      values[/** @type {keyof typeof ORBIT_SECTIONS} */ (label)] = content(Array.isArray(section) ? section : record(section).items);
    }
    const basic = Array.isArray(groups.basic) ? groups.basic : record(groups.basic).items;
    if (Array.isArray(basic)) {
      const isBirthday = (/** @type {import('../contract.js').ProfileValue} */ item) =>
        Boolean(record(item).birthday) || ['birthday', 'birthdate'].includes(String(record(item).kind));
      const birthday = record(basic.find(isBirthday));
      values.Birthday = content(birthday.birthday ?? birthday.title);
      values.Background = content(basic.filter((item) => !isBirthday(item) && record(item).kind !== 'linkedin'));
    }
    values['Also known as'] = content(raw.aliases ?? groups.Aliases);
    values['Address history'] = content(raw.addresses);
    values['Employer domains'] = content(raw.employmentDomains);
    values['Profile category'] = content(record(raw.category).label);
    values.Sources = content(raw.sources);
    const findings = Array.isArray(raw.keyFindings) ? raw.keyFindings.map(record) : [];
    const presence = findings.find((item) => item.kind === 'globalWebPresence');
    values['Web presence'] = content(presence?.displayValue) ?? content(presence?.webPresenceTier);
    const income = record(groups.annualIncome ?? groups.annual_income);
    const incomeItem = record(Array.isArray(income.items) ? income.items[0] : undefined);
    values['Estimated annual income'] ??= content(findings.find((item) => item.kind === 'annualIncome')?.displayValue)
      ?? content(income.summary) ?? content(income.items) ?? content(incomeItem.displayValue)
      ?? content(incomeItem.value) ?? content(incomeItem.amount);
    return values;
  },
});
