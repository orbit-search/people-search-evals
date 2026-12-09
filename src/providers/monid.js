import { monidLookup, normalizePersonName } from './monid-inputs.js';

/** @param {unknown} value @returns {Record<string, unknown>} */
const record = (value) => value && typeof value === 'object' && !Array.isArray(value)
  ? /** @type {Record<string, unknown>} */ (value) : {};
/** @param {unknown} value @returns {string} */
const string = (value) => typeof value === 'string' ? value.trim() : '';
const terminal = ['COMPLETED', 'FAILED', 'BLOCKED', 'STOPPED', 'TIMED_OUT'];

export class MonidError extends Error {
  constructor(code, retryable = false) {
    super(code);
    this.code = code;
    this.retryable = retryable;
  }
}

export class Monid {
  constructor(apiKey, fetcher = fetch) {
    this.apiKey = apiKey;
    this.fetch = fetcher;
  }

  async request(path, body) {
    let response;
    try {
      response = await this.fetch(`https://api.monid.ai/v1${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error', signal: AbortSignal.timeout(25_000),
      });
    } catch { throw new MonidError(body ? 'monid_submission_unknown' : 'monid_network_error', !body); }
    let result;
    try { result = await response.json(); } catch { throw new MonidError('monid_invalid_response'); }
    if (!response.ok && result?.status !== 'COMPLETED') {
      throw new MonidError(`monid_http_${response.status}`, response.status === 429 || (!body && response.status >= 500));
    }
    if (!['READY', 'RUNNING', ...terminal].includes(result?.status) || !string(result.runId)) {
      throw new MonidError('monid_invalid_response');
    }
    return result;
  }

  async run(step, spec, input, save) {
    let snapshot;
    if (step.runId) snapshot = await this.request(`/runs/${encodeURIComponent(step.runId)}`);
    else {
      // Fail closed if a crash/timeout lost the submit response: Monid does not document submit idempotency.
      if (step.submitting) throw new MonidError('monid_submission_unknown');
      step.submitting = true;
      await save();
      try { snapshot = await this.request('/run', { provider: spec.provider, endpoint: spec.endpoint, input }); }
      catch (error) {
        if (error instanceof MonidError && error.code === 'monid_http_429') {
          step.submitting = false;
          await save();
        }
        throw error;
      }
      step.runId = snapshot.runId;
      await save();
    }
    if (!terminal.includes(snapshot.status)) throw new MonidError('monid_still_running', true);
    if (snapshot.status === 'BLOCKED') {
      const insufficientCredits = Array.isArray(snapshot.controls) && snapshot.controls.some((control) =>
        control?.controlType === 'WORKSPACE_WALLET_BALANCE');
      throw new MonidError(insufficientCredits ? 'monid_insufficient_credits' : 'monid_budget_blocked');
    }
    if (snapshot.providerResponse?.httpStatus === 402) throw new MonidError('monid_http_402');
    return snapshot;
  }

  async lookupProvider(provider, contact, state, save) {
    if (state.result) return state.result;
    const lookup = monidLookup(provider, contact);
    if (!lookup) return { status: 'unsupported' };
    if (contact.type === 'phone' && !/^\+[1-9]\d{1,14}$/.test(contact.value)) throw new MonidError('monid_invalid_phone');
    state.step ??= {};
    const result = await this.run(state.step, { provider, endpoint: lookup.endpoint }, lookup.input, save);
    const status = result.providerResponse?.httpStatus;
    const errors = record(result.providerResponse?.error).errors;
    if (provider === 'hunterio' && status === 400 && Array.isArray(errors) && errors.some((error) =>
      error?.id === 'invalid_email' && error.details === 'The supplied email address belongs to a webmail.')) {
      state.result = { status: 'webmail_unsupported' };
    } else if (result.status === 'COMPLETED' && status === 404) state.result = { status: 'no_match' };
    else if (result.status === 'COMPLETED' && status >= 200 && status < 300) {
      const found = summarizeMonidPerson(provider, result.output, contact);
      const hasCandidates = ['description', 'name', 'address'].includes(contact.type) &&
        monidProfiles(provider, result.output).length > 0;
      state.result = found ? { status: 'matched', person: found } : hasCandidates ? { status: 'ambiguous' }
        : { status: isNoMatch(provider, result.output) ? 'no_match' : 'incomplete' };
    } else state.result = { status: 'incomplete' };
    await save();
    return state.result;
  }
}

/** @param {string} provider @param {unknown} output @returns {boolean} */
function isNoMatch(provider, output) {
  output = record(output);
  if (provider === 'apollo') return (Array.isArray(output.people) && !output.people.length) || output.person === null || record(output.person).match_confidence === 'none';
  if (provider === 'pdl') return output.status === 404 || (output.status === 200 && output.total === 0 && Array.isArray(output.data) && !output.data.length);
  // Monid sends Data Legion results as `matches` alone; `total` is optional.
  if (provider === 'datalegion') return Array.isArray(output.matches) && output.matches.length === 0 && (output.total ?? 0) === 0;
  if (provider === 'hunterio' && output.data !== null) {
    const { fullName, givenName, familyName } = record(record(output.data).name);
    return [fullName, givenName, familyName].every((part) => part === null || (typeof part === 'string' && !part.trim()));
  }
  if (provider === 'contactout') {
    if (output.status_code === 404) return true;
    if (output.status_code !== undefined && output.status_code !== 200) return false;
    if (output.profiles && typeof output.profiles === 'object') return !Object.keys(output.profiles).length;
    return output.profile === null || (Array.isArray(output.profile) && output.profile.length === 0);
  }
  return output.data === null;
}

/** @param {string} provider @param {unknown} output @returns {import('./provider-search.js').ReturnedProfile[]} */
export function monidProfiles(provider, output) {
  const { status, data, matches, people, profiles: contactProfiles } = record(output);
  const profiles = provider === 'pdl' && status === 200 && Array.isArray(data) ? data.map(record)
    : provider === 'datalegion' && Array.isArray(matches) ? matches.map((match) => record(record(match).person))
    : provider === 'apollo' && Array.isArray(people) ? people.map(record)
    : provider === 'contactout' && contactProfiles && typeof contactProfiles === 'object' ? Object.values(contactProfiles).map(record) : [];
  return profiles.flatMap((profile) => {
    const name = provider === 'apollo'
      ? string(profile.name) || [string(profile.first_name), string(profile.last_name_obfuscated)].filter(Boolean).join(' ')
      : string(profile.full_name);
    return name ? [{ name, profile }] : [];
  });
}

/** @param {string} provider @param {unknown} output @param {import('./monid-inputs.js').LookupContact} [contact]
 * @param {(profile: Record<string, unknown>) => void} [observeProfile]
 * @returns {{name: string, bio: string} | null} */
export function summarizeMonidPerson(provider, output, contact, observeProfile) {
  output = record(output);
  if (contact?.type === 'description' || contact?.type === 'address') return null;
  let person, name, title, company, location, summary;
  if (provider === 'apollo') {
    person = record(output.person);
    if (person.match_confidence === 'none' || !string(person.id)) return null;
    name = string(person.name);
    title = string(person.title);
    company = string(record(person.organization).name);
    location = [person.city, person.state, person.country].map(string).filter(Boolean).join(', ');
  } else if (provider === 'pdl') {
    if (Array.isArray(output.data)) {
      if (output.status !== 200 || !output.data.length) return null;
      person = record(output.data[0]);
    } else {
      person = record(output.data);
      if (!Number.isFinite(output.likelihood) || output.likelihood < 6) return null;
    }
    name = string(person.full_name);
    title = string(person.job_title);
    company = string(person.job_company_name);
    location = string(person.location_name);
  } else if (provider === 'datalegion') {
    if (!Array.isArray(output.matches) || !output.matches.length) return null;
    const nameSearch = contact?.type === 'name' && !contact.company && !output.matches[0]?.match_metadata;
    if (!nameSearch && (output.matches.length !== 1 || (output.total ?? 1) !== 1)) return null;
    const match = record(output.matches[0]);
    const metadata = record(match.match_metadata);
    const signal = contact?.type === 'linkedin' ? 'social_url' : contact?.type ?? 'phone';
    if (!nameSearch && (metadata.match_confidence !== 'high' || !Array.isArray(metadata.matched_on) ||
        (signal !== 'name' && !metadata.matched_on.includes(signal)))) return null;
    person = record(match.person);
    name = string(person.full_name);
    summary = string(record(person.summary).cleaned) || string(record(person.headline).cleaned);
    title = string(person.job_title);
    company = string(person.company_name);
  } else if (provider === 'contactout') {
    if (output.status_code !== undefined && output.status_code !== 200) return null;
    person = record(output.profile ?? Object.values(record(output.profiles))[0]);
    name = string(person.full_name) || string(person.fullName) ||
      (contact?.type !== 'name' ? string(person.url) || string(person.linkedinUrl) : '');
    summary = string(person.headline) || string(person.summary);
    company = string(record(person.company).name);
    location = string(person.location);
  } else if (provider === 'hunterio') {
    person = record(output.data);
    name = string(record(person.name).fullName);
    title = string(record(person.employment).title);
    company = string(record(person.employment).name);
    location = string(person.location) || [record(person.geo).city, record(person.geo).country].map(string).filter(Boolean).join(', ');
  } else return null;
  if (!name || (contact?.type === 'name' && normalizePersonName(name) !== normalizePersonName(contact.value))) return null;
  observeProfile?.(person);
  const bio = summary || [title && company ? `${title} at ${company}` : title || company, location].filter(Boolean).join(' · ');
  return { name: name.slice(0, 150), bio: bio ? bio.slice(0, 300) : 'No short bio available.' };
}
