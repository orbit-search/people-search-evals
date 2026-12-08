import { MAX_PROVIDER_PROFILES } from '../providers/profile-limit.js';
import { supportsRankedSearch } from '../providers/provider-search.js';
import { linkedInProfile } from './linkedin.js';
import { hasProfileValue, PROFILE_FIELDS } from './profile-model.js';
import { additionalProfileValues } from './profile-depth.js';
import { isSubstantiveText, substantiveValue } from './substantive.js';

/** @typedef {null | string | number | boolean | ProfileValue[] | ProfileRecord} ProfileValue */
/** @typedef {{ [key: string]: ProfileValue }} ProfileRecord */
/** @typedef {{ provider: string, contact?: { type: string }, responseProfile?: ProfileRecord, responseCandidates?: import('./capture-profiles.js').CapturedCandidate[] }} Job */
/** @typedef {import('./profile-model.js').ProfileField} ProfileField */
/** @typedef {import('./profile-model.js').OmittedProfileField} OmittedProfileField */
/** @typedef {{ provider: string, contact?: { type: string } }} ResponseContext */
/** @typedef {Partial<Record<ProfileField | OmittedProfileField | 'First name' | 'Last name', ProfileValue | undefined>>} SharedFields */
/** @typedef {{ fields: SharedFields, extraFields: ProfileRecord, unconfirmed?: true }} ProfileResponse */
/** @typedef {ProfileResponse & { id: string, alternatives?: ProfileResponse[] }} ProviderResponse */

/** @param {ProfileValue | undefined} value @returns {ProfileRecord} */
function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** @param {ProfileValue | undefined} value @returns {ProfileValue[]} */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** @param {(ProfileValue | undefined)[]} values @returns {ProfileValue | undefined} */
function distinctValues(...values) {
  const items = values.flat().map(substantiveValue).filter((value) => value !== undefined);
  const unique = [...new Set(items)];
  return unique.length > 1 ? unique : unique[0];
}

/** @param {ProfileValue | undefined} details @param {string} key @param {(ProfileValue | undefined)[]} values @returns {ProfileValue | undefined} */
function contactValues(details, key, ...values) {
  const cleanDetails = substantiveValue(details);
  const represented = new Set(list(cleanDetails).map((entry) => record(entry)[key]));
  return distinctValues(cleanDetails, ...values.flat().map(substantiveValue).filter((value) => value !== undefined && !represented.has(value)));
}

/** @param {ProfileValue | undefined} details @param {string} key @param {ProfileValue | undefined} personal
 * @param {(ProfileValue | undefined)[]} others @returns {ProfileValue | undefined} */
function emailValues(details, key, personal, ...others) {
  const isEmail = (/** @type {ProfileValue | undefined} */ value) => typeof value === 'string' && isSubstantiveText(value) && value.includes('@');
  const addresses = new Set([personal].flat().filter(isEmail));
  const combined = contactValues(details, key, ...others, personal);
  if (!addresses.size) return combined;
  return distinctValues(...[combined].flat().map((value) => {
    const address = typeof value === 'string' ? value : record(value)[key];
    if (typeof address !== 'string' || !addresses.has(address)) return value;
    return { ...record(value), [key]: address, type: 'personal' };
  }));
}

/** @param {Record<string, ProfileValue | undefined>} values @returns {ProfileRecord | undefined} */
function namedValues(values) {
  const entries = Object.entries(values).filter(([, value]) => distinctValues(value) !== undefined);
  return entries.length ? /** @type {ProfileRecord} */ (Object.fromEntries(entries)) : undefined;
}

/** @param {(ProfileValue | undefined)[]} parts @returns {string | undefined} */
function joinedLocation(...parts) {
  return parts.filter((part) => typeof part === 'string' && isSubstantiveText(part)).map((part) => part.trim()).join(', ') || undefined;
}

/** @param {ProfileRecord} profile @param {string[]} path @returns {ProfileValue | undefined} */
function takeField(profile, [key, ...rest]) {
  if (!key || !Object.hasOwn(profile, key)) return undefined;
  const value = profile[key];
  if (!rest.length) {
    delete profile[key];
    return value;
  }
  const child = record(value);
  const field = takeField(child, rest);
  if (field !== undefined && !Object.keys(child).length) delete profile[key];
  return field;
}

/** @param {ProfileValue | undefined} section @param {string} key @returns {ProfileValue | undefined} */
function sectionValue(section, key) {
  const properties = record(section);
  return Object.keys(properties).length === 1 && Object.hasOwn(properties, key) ? properties[key] : section;
}

/** @param {ProfileValue | undefined} value @param {boolean} [isHandle] @returns {string | undefined} */
function linkedInUrl(value, isHandle = false) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const handle = value.trim();
  const url = URL.parse(/^https?:\/\//i.test(handle) ? handle : 'https://' + handle);
  if (url && /(?:^|\.)linkedin\.com$/i.test(url.hostname) && !url.username && !url.password &&
      /^\/(?:in\/[^/]+|pub\/[^/]+(?:\/[^/]+){3})\/?$/i.test(url.pathname)) return url.href;
  if (!isHandle) return undefined;
  const path = handle.replace(/^@|^\/+|\/+$/g, '');
  return /^pub\//i.test(path) ? linkedInUrl('https://www.linkedin.com/' + path)
    : linkedInProfile('https://www.linkedin.com/in/' + path.replace(/^in\//i, '')) ?? undefined;
}

/** @param {ProfileValue | undefined} socials @returns {SharedFields} */
function orbitSocialFields(socials) {
  const { items, ...metadata } = record(socials);
  if (!Array.isArray(items)) return { 'Social handles': socials };
  /** @type {ProfileValue[]} */
  const profiles = [];
  const other = items.filter((item) => {
    const { media, handle, ...details } = record(item);
    const url = linkedInUrl(handle, typeof media === 'string' && media.trim().toLowerCase() === 'linkedin');
    if (!url) return true;
    if (Object.keys(details).length) profiles.push({
      url, ...details, ...(media === undefined ? {} : { media }), ...(handle === url ? {} : { handle }),
    });
    else if (!profiles.includes(url)) profiles.push(url);
    return false;
  });
  return {
    'LinkedIn profile': profiles.length > 1 ? profiles : profiles[0],
    'Social handles': Object.keys(metadata).length ? { ...metadata, items: other } : other.length ? other : undefined,
  };
}

/** @param {ResponseContext} job @param {ProfileRecord} profile @returns {SharedFields} */
function sharedFields(job, profile) {
  /** @param {string[]} path @returns {ProfileValue | undefined} */
  const take = (...path) => takeField(profile, path);

  switch (job.provider) {
    case 'exa': {
      const source = profile.sourceUrl;
      const linkedin = linkedInUrl(source);
      if (linkedin) take('sourceUrl');
      return {
        Name: take('name'), 'First name': take('firstName'), 'Last name': take('lastName'), Location: take('location'),
        'Current role': take('role'), Company: take('company'), 'Work history': take('workHistory'),
        Education: take('educationHistory'), 'Public work': take('research', 'notableWorks'), 'LinkedIn profile': linkedin,
      };
    }
    case 'perplexity': {
      const title = typeof profile.title === 'string' ? profile.title : '';
      const parts = title.split('|').map((part) => part.trim()).filter((part) => part && !/^linkedin$/i.test(part));
      const headline = parts.length > 1 ? parts[1].replace(/\s*[-–]\s*LinkedIn$/i, '').trim() : '';
      const location = parts.length > 2 ? parts[2].replace(/\s*[-–]\s*LinkedIn$/i, '').trim() : undefined;
      const roleAtCompany = /^(.+?)\s+at\s+(.+)$/i.exec(headline);
      if (headline || location) take('title');
      const snippet = take('snippet');
      return {
        Name: take('name'),
        Location: location || undefined,
        'Current role': roleAtCompany ? roleAtCompany[1].trim() : headline || undefined,
        Company: roleAtCompany ? roleAtCompany[2].trim() : undefined,
        Bio: snippet,
        'LinkedIn profile': take('url'),
      };
    }
    case 'orbit': {
      const name = take('displayName') || take('personName');
      if (profile.personName === name) take('personName');
      const bio = take('sections', 'bio');
      const timeline = take('sections', 'eventsTimeline');
      for (const event of list(record(timeline).items)) delete record(event).datePrecision;
      /** @param {string} key @returns {ProfileValue | undefined} */
      const section = (key) => sectionValue(take('sections', key), 'items');
      const socials = orbitSocialFields(take('sections', 'socials'));
      // Orbit also states the matched LinkedIn profile as a basic fact, often without repeating it under socials.
      const basicLinkedIn = list(record(record(profile.sections).basic).items).map(record)
        .filter((item) => item.kind === 'linkedin').map((item) => linkedInUrl(item.title)).find(Boolean);
      return {
        Name: name, Location: joinedLocation(take('location', 'city'), take('location', 'region'), take('location', 'country')) ?? take('city'),
        'Current role': take('headline', 'jobTitle'), Company: take('headline', 'companyName'),
        Bio: sectionValue(sectionValue(bio, 'bio'), 'summary'),
        'Work history': section('jobs'), Education: section('education') ?? take('headline', 'schoolName'),
        Certifications: section('certifications'),
        Email: contactValues(take('emailDetails'), 'email', take('emails')), 'Phone number': distinctValues(take('phoneNumbers')),
        'Profile photo': take('avatarUrl'), ...socials, 'LinkedIn profile': socials['LinkedIn profile'] ?? basicLinkedIn,
        'Timeline events': sectionValue(timeline, 'items'), Achievements: section('accomplishments'),
        'Also known as': distinctValues(take('aliases'), section('Aliases') ?? section('aliases'))
          ?? (typeof profile.personName === 'string' && profile.personName.trim().toLowerCase() !== String(name).trim().toLowerCase() ? profile.personName : undefined),
        'Public work': namedValues({
          Portfolio: section('portfolio'), 'Research papers': section('researchPapers'), 'GitHub repos': section('githubRepos'),
          Books: section('books'), 'Media credits': section('mediaCredits'), 'Music credits': section('musicCredits'),
        }),
      };
    }
    case 'apollo':
      return {
        Name: take('name'), 'First name': take('first_name'), 'Last name': take('last_name'),
        Location: joinedLocation(take('city'), take('state'), take('country')),
        'Current role': take('title'), Company: take('organization', 'name'),
        'Work history': take('employment_history'), 'LinkedIn profile': take('linkedin_url'), 'Profile photo': take('photo_url'),
        Email: emailValues(take('emails'), 'email', take('personal_emails'), take('email')),
        'Phone number': distinctValues(take('phone_numbers')),
        'Social handles': namedValues({ Twitter: take('twitter_url'), GitHub: take('github_url'), Facebook: take('facebook_url') }),
      };
    case 'hunterio':
      return {
        Name: take('name', 'fullName'), 'First name': take('name', 'givenName'), 'Last name': take('name', 'familyName'),
        Location: take('location') || joinedLocation(take('geo', 'city'), take('geo', 'country')),
        'Current role': take('employment', 'title'), Company: take('employment', 'name'), Bio: take('bio'),
        'LinkedIn profile': linkedInHandleValue(take('linkedin', 'handle')),
        'Profile photo': take('avatar') ?? take('gravatar', 'avatar'),
        Email: take('email'), 'Phone number': take('phone'),
        'Social handles': namedValues({
          Twitter: take('twitter', 'handle'), GitHub: take('github', 'handle'), Facebook: take('facebook', 'handle'),
        }),
      };
    case 'pdl': {
      const profiles = list(take('profiles')).map(record);
      return {
        Name: take('full_name'), 'First name': take('first_name'), 'Middle name': take('middle_name'), 'Last name': take('last_name'),
        Location: take('location_name'), 'Current role': take('job_title'), Company: take('job_company_name'),
        Bio: take('summary'), 'Work history': take('experience'), Education: take('education'), Certifications: take('certifications'),
        Languages: take('languages'), 'LinkedIn profile': take('linkedin_url') ?? profiles.find((entry) => entry.network === 'linkedin')?.url,
        'Also known as': distinctValues(take('name_aliases')),
        Email: emailValues(take('emails'), 'address', distinctValues(take('personal_emails'), take('recommended_personal_email')), take('work_email')),
        'Phone number': contactValues(take('phones'), 'number', take('phone_numbers'), take('mobile_phone')),
        'Social handles': namedValues({
          Twitter: distinctValues(take('twitter_username'), take('twitter_url')), GitHub: distinctValues(take('github_username'), take('github_url')),
          Facebook: distinctValues(take('facebook_username'), take('facebook_url')), Profiles: profiles.filter((entry) => entry.network !== 'linkedin'),
        }),
      };
    }
    case 'datalegion':
      return {
        Name: take('full_name'), 'First name': take('first_name'), 'Last name': take('last_name'),
        Location: joinedLocation(take('city'), take('state'), take('country')),
        'Current role': take('job_title'), Company: take('company_name'), Bio: take('summary', 'cleaned'),
        'LinkedIn profile': take('linkedin_url'), Languages: take('languages'), 'Work history': take('experience'), Education: take('education'),
        Email: contactValues(take('emails'), 'address', take('work_email')),
        'Phone number': contactValues(take('phones'), 'number', take('mobile_phone')),
        'Social handles': distinctValues(take('social_profiles'), list(take('socials')).map(record).filter((entry) => entry.network !== 'linkedin')),
      };
    case 'contactout': {
      const current = list(profile.experience).map(record).find((role) => role.is_current === true);
      return {
        Name: take('full_name') || take('fullName'),
        Location: take('location'), 'Current role': take('title') ?? current?.title, Company: take('company', 'name'),
        Bio: take('summary'), 'Work history': take('experience'), Education: take('education'),
        Certifications: take('certifications'), Languages: take('languages'),
        'LinkedIn profile': take('url') ?? take('linkedinUrl'), 'Profile photo': take('profile_picture_url') ?? take('profilePictureUrl'),
        Email: emailValues(take('email'), 'email', take('personal_email'), take('workEmail'), take('work_email')),
        'Phone number': distinctValues(take('phone')),
        'Social handles': namedValues({ GitHub: take('github'), Twitter: take('twitter') }),
        'Public work': namedValues({ Publications: take('publications'), Projects: take('projects') }),
      };
    }
    case 'sixtyfour': {
      if (job.contact && supportsRankedSearch(job.provider, job.contact.type)) return {
        Name: take('fullName'), Location: joinedLocation(take('locationName'), take('locationCountry')),
        'Current role': take('currentPosition'), Company: take('currentCompany'), Bio: take('summary'),
        'Work history': take('workHistory') ?? take('experience') ?? take('experiences'),
        Education: take('education'), 'LinkedIn profile': take('linkedinUrl'), 'Profile photo': take('logoUrl'),
        Email: emailValues(take('emails'), 'email', take('email')),
        'Phone number': distinctValues(take('phones'), take('phoneNumbers'), take('phone')),
        'Social handles': take('socialProfiles') ?? take('socials'),
        Certifications: take('certifications'), Languages: take('languages'),
      };
      // Reverse lookups echo the submitted contact. Only reverse_email is an enrichment result.
      take('email');
      take('phone');
      take('reverse_phone_searched');
      return {
        Name: take('reverse_fullname'), 'First name': take('reverse_firstname'), 'Last name': take('reverse_lastname'),
        Location: take('reverse_location'), 'Current role': take('reverse_title'),
        Company: take('reverse_company_name'), Bio: take('reverse_summary'), 'LinkedIn profile': take('reverse_linkedin_url'),
        Email: take('reverse_email'),
      };
    }
    case 'pearch': {
      const history = take('experiences');
      const roles = list(history).flatMap((group) => list(record(group).company_roles));
      const current = roles.map(record).find((role) => role.is_current_experience === true);
      return {
        'First name': take('first_name'), 'Middle name': take('middle_name'), 'Last name': take('last_name'),
        Location: take('location'), 'Current role': take('title'), Company: current?.company,
        Bio: take('summary') ?? take('insights'),
        'Work history': Array.isArray(history) ? history.flatMap((group) => sectionValue(group, 'company_roles') ?? []) : history,
        Education: take('educations'), 'LinkedIn profile': linkedInHandleValue(take('linkedin_slug')), 'Profile photo': take('picture_url'),
        Certifications: take('certifications'), Languages: take('languages'),
        Email: emailValues(take('emails'), 'email', distinctValues(take('best_personal_email'), take('personal_emails')), take('best_business_email'), take('business_emails')),
        'Phone number': distinctValues(take('phone_numbers')),
        'Social handles': namedValues({ GitHub: distinctValues(take('github_handle'), take('github_url'), take('github', 'url')) }),
        Achievements: take('awards'), 'Public work': namedValues({ Publications: take('publications'), Patents: take('patents') }),
      };
    }
    default:
      return {};
  }
}

/** @param {ProfileValue | undefined} value @returns {ProfileValue | undefined} */
function linkedInHandleValue(value) {
  return linkedInUrl(value, true) ?? value;
}

/** Clean every projected field value so refusals and placeholders never count as filled fields.
 * @param {SharedFields} fields @returns {SharedFields} */
function cleanFields(fields) {
  /** @type {SharedFields} */
  const cleaned = {};
  for (const [key, value] of Object.entries(fields)) {
    const next = substantiveValue(value);
    if (next !== undefined) cleaned[/** @type {keyof SharedFields} */ (key)] = next;
  }
  return cleaned;
}

/** @param {ResponseContext} job @param {Record<string, unknown>} profile @returns {ProfileField[]} */
export function matchFields(job, profile) {
  const raw = /** @type {ProfileRecord} */ (profile);
  const fields = cleanFields({ ...additionalProfileValues(job.provider, raw), ...sharedFields(job, structuredClone(raw)) });
  // The accepted match supplies the name if the profile does not have a full-name field.
  return PROFILE_FIELDS.filter((field) => field === 'Name' || hasProfileValue(fields[field]));
}

/** @param {Job} job @param {ProfileRecord} profile @param {string} [name] @returns {ProfileResponse} */
function profileResponse(job, profile, name) {
  const extraFields = structuredClone(profile);
  const fields = cleanFields({ ...additionalProfileValues(job.provider, profile), ...sharedFields(job, extraFields) });
  if (!hasProfileValue(fields.Name)) fields.Name = name;
  return { fields, extraFields };
}

/** @param {Job[]} jobs @returns {ProviderResponse[]} */
export function providerResponses(jobs) {
  return jobs.flatMap((job) => {
    const profiles = (job.responseCandidates ?? []).slice(0, MAX_PROVIDER_PROFILES - Number(Boolean(job.responseProfile))).map(({ name, profile }) => ({
      ...profileResponse(job, profile, name), unconfirmed: /** @type {const} */ (true),
    }));
    if (job.responseProfile) {
      const accepted = profileResponse(job, job.responseProfile, job.firstPerson?.name ?? job.result?.person?.name);
      return [{ id: job.provider, ...accepted, alternatives: profiles }];
    }
    const [first, ...alternatives] = profiles;
    return first ? [{ id: job.provider, ...first, alternatives }] : [];
  });
}
