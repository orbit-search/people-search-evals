import { MAX_PROVIDER_PROFILES } from './profile-limit.js';
export class OrbitError extends Error {
  /** @param {string} code @param {boolean} [retryable] */
  constructor(code, retryable = false) {
    super(code);
    this.code = code;
    this.retryable = retryable;
  }
}

/** @param {unknown} value @returns {Record<string, unknown>} */
const record = (value) => value && typeof value === 'object' && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : {};
/** @param {unknown} value @returns {string} */
const string = (value) => typeof value === 'string' ? value.trim() : '';
/** @param {unknown} value @returns {value is string} */
export const isOrbitApiKey = (value) => typeof value === 'string' && /^sk_orb_[a-f0-9]{32}$/.test(value);

/** @typedef {{image_url: string, bbox: [number, number, number, number]}} FaceSource */

/** A face query value is the photo reference from POST /v3/faces/detect and the picked box: `face-source:<sha>.jpg#x0,y0,x1,y1`.
 * @param {string} value @returns {FaceSource | null} */
export function parseFaceSource(value) {
  const match = /^(face-source:[a-f0-9]{64}\.(?:jpg|png|webp|gif))#(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5})$/.exec(value);
  if (!match) return null;
  const [x0, y0, x1, y1] = match.slice(2).map(Number);
  return x1 > x0 && y1 > y0 ? { image_url: match[1], bbox: [x0, y0, x1, y1] } : null;
}

/** @param {{ type: string, value: string, company?: string }} contact
 * @returns {{ intent: { names: string[], experiences?: {organization: string, temporalScope: 'current'}[] } } | { query: string } | { signals: Record<string, string | string[] | FaceSource> }} */
function searchInput({ type, value, company }) {
  if (type === 'face') {
    const face = parseFaceSource(value);
    if (!face) throw new OrbitError('orbit_invalid_face');
    return { signals: { face_source: face } };
  }
  if (type === 'name') return { intent: { names: [value], ...(company ? { experiences: [{ organization: company, temporalScope: 'current' }] } : {}) } };
  if (type === 'description') return { query: value };
  if (type === 'linkedin') return { signals: { linkedin_url: value } };
  return { signals: type === 'handle' ? { usernames: [value] } : { [type]: value } };
}

/** @typedef {Parameters<typeof searchInput>[0]} Contact */
/** @typedef {Record<string, unknown> & {status: string, results: unknown[]}} OrbitSnapshot */
/** @typedef {{name: string, bio: string, url?: string}} OrbitPerson */

export class Orbit {
  /** @param {{orbitUrl: string, orbitAppId: string, orbitAppVersion: string, trace?: boolean, quickContact?: boolean, respondAsync?: boolean}} config @param {string} apiKey @param {typeof fetch} [fetcher] */
  constructor(config, apiKey, fetcher = fetch) {
    if (!isOrbitApiKey(apiKey)) throw new OrbitError('orbit_invalid_key');
    this.config = config;
    this.apiKey = apiKey;
    this.fetch = fetcher;
  }

  /** @param {string} path @param {Record<string, unknown>} [body] @param {string} [requestId] @returns {Promise<Response>} */
  async send(path, body, requestId) {
    let response;
    try {
      response = await this.fetch(`${this.config.orbitUrl}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'App-Id': this.config.orbitAppId, 'App-Version': this.config.orbitAppVersion,
          'Content-Type': 'application/json',
          ...(requestId ? { 'Idempotency-Key': requestId } : {}),
          ...(path === '/v3/search' && body && this.config.respondAsync ? { Prefer: 'respond-async' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error', signal: AbortSignal.timeout(25_000),
      });
    } catch { throw new OrbitError('orbit_network_error', true); }
    return response;
  }

  /** @param {string} path @param {Record<string, unknown>} [body] @param {string} [requestId] @returns {Promise<OrbitSnapshot>} */
  async request(path, body, requestId) {
    const response = await this.send(path, body, requestId);
    if (!response.ok) {
      if (path === '/v3/search' && body?.trace === true && response.status === 400) {
        const { error } = record(await response.json().catch(() => null));
        const { code, message } = record(error);
        // The legacy API rejects unknown fields before admitting or charging a search.
        if (code === 'developer_v3_search_field_unsupported' && message === 'Search request contains unsupported field: trace') {
          throw new OrbitError('orbit_trace_unsupported');
        }
      } else await response.body?.cancel().catch(() => {});
      throw new OrbitError(`orbit_http_${response.status}`, response.status === 429 || response.status >= 500);
    }
    let text;
    try { text = await response.text(); } catch { throw new OrbitError('orbit_network_error', true); }
    let result;
    try { result = record(JSON.parse(text)); } catch { throw new OrbitError('orbit_invalid_response'); }
    if (typeof result.status !== 'string' || !Array.isArray(result.results)) {
      throw new OrbitError('orbit_invalid_response');
    }
    return /** @type {OrbitSnapshot} */ (result);
  }

  /** Stores a photo privately at Orbit and returns the faces in it.
   * @param {Blob} image @returns {Promise<{imageUrl: string, width: number, height: number, faces: [number, number, number, number][]}>} */
  async detectFaces(image) {
    const form = new FormData();
    form.append('image', image);
    let response;
    try {
      response = await this.fetch(`${this.config.orbitUrl}/v3/faces/detect`, {
        method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(25_000),
        headers: { Authorization: `Bearer ${this.apiKey}`, 'App-Id': this.config.orbitAppId, 'App-Version': this.config.orbitAppVersion },
      });
    } catch { throw new OrbitError('orbit_network_error', true); }
    const body = record(await response.json().catch(() => null));
    const payload = record(body.payload);
    const imageUrl = string(payload.image_url);
    if (!response.ok || !imageUrl || !Array.isArray(payload.faces)) {
      throw new OrbitError(string(record(body.error).code) || `orbit_http_${response.status}`, response.status === 429 || response.status >= 500);
    }
    const faces = payload.faces.map((face) => record(face).bbox)
      .filter((box) => Array.isArray(box) && box.length === 4 && box.every(Number.isFinite))
      .map((box) => /** @type {[number, number, number, number]} */ (box.map(Math.round)));
    return { imageUrl, width: Number(payload.image_width), height: Number(payload.image_height), faces };
  }

  /** @param {Contact} contact @param {string} requestId @param {string | undefined} searchId
   * @param {(id: string) => Promise<void>} saveSearchId @param {(snapshot: OrbitSnapshot) => void} [observeSnapshot]
   * @returns {Promise<{people: OrbitPerson[], partial: boolean, ambiguous?: boolean}>} */
  async lookup(contact, requestId, searchId, saveSearchId, observeSnapshot) {
    const snapshot = searchId
      ? await this.request(`/v3/search/${encodeURIComponent(searchId)}`)
      : await this.request('/v3/search', {
        ...searchInput(contact),
        request_id: requestId,
        ...(this.config.trace ? { trace: true } : {}),
        candidate_discovery: true, candidate_discovery_limit: MAX_PROVIDER_PROFILES,
        include_profile: true, profile_depth: this.config.quickContact ? 'quick' : 'partial', limit: MAX_PROVIDER_PROFILES,
      }, requestId);
    observeSnapshot?.(snapshot);
    if (!searchId) {
      if (typeof snapshot.search_id !== 'string' || !snapshot.search_id) throw new OrbitError('orbit_missing_search_id');
      await saveSearchId(snapshot.search_id);
    }
    if (!['completed', 'completed_with_errors', 'failed'].includes(snapshot.status)) {
      throw new OrbitError('orbit_still_running', true);
    }
    const eligible = snapshot.results.map(record).filter((result) => {
      return result.status !== 'failed' || (result.generation_level === 2 && record(result.profile).generationLevel === 2);
    });
    const ranked = rankOrbitCandidates(eligible, contact);
    const people = ranked.map(summarizePerson).filter((person) => person !== null).slice(0, MAX_PROVIDER_PROFILES);
    if (!people.length && (snapshot.status !== 'completed' || snapshot.results.length > 0 || snapshot.candidate_discovery_failure)) {
      if (!snapshot.candidate_discovery_failure && snapshot.results.length && snapshot.results.every((result) =>
        record(result).status === 'failed' && record(record(result).failure).code === 'candidate_profile_unavailable')) {
        throw new OrbitError('orbit_candidate_profiles_unavailable');
      }
      throw new OrbitError('orbit_search_failed');
    }
    return { people, partial: snapshot.status !== 'completed' };
  }
}

/** @param {unknown} result @returns {Record<string, unknown>} */
export function orbitProfile(result) {
  const candidate = record(result);
  const profile = record(candidate.profile);
  return Object.keys(profile).length ? profile : record(candidate.preview);
}

/** @param {unknown} candidate @returns {number | null} */
export function orbitConfidenceScore(candidate) {
  const value = record(candidate).confidence;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** @param {unknown} candidate @returns {'high' | 'medium' | 'low' | null} */
export function orbitConfidenceLevel(candidate) {
  const level = string(record(candidate).confidence_level).toLowerCase();
  if (level === 'high' || level === 'medium' || level === 'low') return level;
  const score = orbitConfidenceScore(candidate);
  if (score === null) return null;
  if (score >= 0.75) return 'high';
  if (score >= 0.35) return 'medium';
  return 'low';
}

/** @param {string} contactType @returns {string | null} */
function orbitIdentifierField(contactType) {
  if (contactType === 'email' || contactType === 'phone' || contactType === 'address') return contactType;
  if (contactType === 'linkedin') return 'linkedin_url';
  if (contactType === 'handle') return 'username';
  return null;
}

/** @param {unknown} candidate @param {string} contactType @returns {boolean} */
export function hasOrbitIdentifierConflict(candidate, contactType) {
  const field = orbitIdentifierField(contactType);
  if (!field) return false;
  const conflicts = record(record(candidate).match_summary).apparent_conflicts;
  return Array.isArray(conflicts) && conflicts.some((conflict) => string(record(conflict).field) === field);
}

/** @param {unknown} candidate @param {string} contactType @returns {boolean} */
export function isExactOrbitIdentifierMatch(candidate, contactType) {
  const field = orbitIdentifierField(contactType);
  if (!field || hasOrbitIdentifierConflict(candidate, contactType)) return false;
  const matches = record(record(candidate).match_summary).matches;
  return Array.isArray(matches) && matches.some((match) => {
    const entry = record(match);
    return string(entry.field) === field && ['exact', 'equivalent'].includes(string(entry.outcome));
  });
}

/** @param {unknown} candidate @returns {number} */
export function orbitSourceCount(candidate) {
  const entry = record(candidate);
  const preview = record(entry.preview);
  const profile = record(entry.profile);
  const previewCount = typeof preview.sourceCount === 'number' && Number.isFinite(preview.sourceCount) ? preview.sourceCount : 0;
  const profileCount = Array.isArray(profile.sources) ? profile.sources.length : 0;
  const candidateCount = Array.isArray(entry.candidate_sources) ? entry.candidate_sources.length : 0;
  return Math.max(previewCount, profileCount, candidateCount);
}

/** @param {unknown} candidate @returns {boolean} */
export function isExactOrbitNameMatch(candidate) {
  const matches = record(record(candidate).match_summary).matches;
  return Array.isArray(matches) && matches.some((match) => {
    const entry = record(match);
    return string(entry.field) === 'name' && string(entry.outcome) === 'exact';
  });
}

/** True when a bare-name search's candidates are all exact matches for that name.
 * @param {readonly unknown[]} candidates @param {{type: string, company?: string}} contact @returns {boolean} */
export function allExactOrbitNameMatches(candidates, contact) {
  return contact.type === 'name' && !contact.company && candidates.length > 0 && candidates.every(isExactOrbitNameMatch);
}

const CONFIDENCE_LEVEL_RANK = Object.freeze({ high: 3, medium: 2, low: 0 });

/** Order Orbit candidates from strongest to weakest match for the searched contact.
 * @param {unknown} first @param {unknown} second @param {string} contactType @returns {number} */
export function compareOrbitCandidates(first, second, contactType) {
  const exactDelta = Number(isExactOrbitIdentifierMatch(second, contactType)) - Number(isExactOrbitIdentifierMatch(first, contactType));
  if (exactDelta) return exactDelta;
  const conflictDelta = Number(hasOrbitIdentifierConflict(first, contactType)) - Number(hasOrbitIdentifierConflict(second, contactType));
  if (conflictDelta) return conflictDelta;
  const firstScore = orbitConfidenceScore(first);
  const secondScore = orbitConfidenceScore(second);
  if (firstScore !== null && secondScore !== null && firstScore !== secondScore) return secondScore - firstScore;
  const firstLevel = orbitConfidenceLevel(first);
  const secondLevel = orbitConfidenceLevel(second);
  const firstRank = firstLevel ? CONFIDENCE_LEVEL_RANK[firstLevel] : 1;
  const secondRank = secondLevel ? CONFIDENCE_LEVEL_RANK[secondLevel] : 1;
  if (firstRank !== secondRank) return secondRank - firstRank;
  return orbitSourceCount(second) - orbitSourceCount(first);
}

/** Count populated core substance signals on an Orbit candidate (0–5: bio, headline role/company, jobs, education, contacts/socials).
 * @param {unknown} candidate @returns {number} */
export function orbitProfileCompleteness(candidate) {
  const profile = orbitProfile(candidate);
  const sections = record(profile.sections);
  const headline = record(profile.headline);
  const hasBio = Boolean(
    string(sections.bio) || string(record(sections.bio).bio) || string(record(sections.bio).summary),
  );
  const hasHeadlineRoleOrCompany = Boolean(string(headline.jobTitle) || string(headline.companyName));
  const jobsItems = record(sections.jobs).items;
  const hasJobs = Array.isArray(jobsItems) && jobsItems.length > 0;
  const eduItems = record(sections.education).items;
  const hasEducation = Boolean(
    string(headline.schoolName) || (Array.isArray(eduItems) && eduItems.length > 0),
  );
  const socialItems = record(sections.socials).items;
  const hasContactOrSocials = Boolean(
    (Array.isArray(socialItems) && socialItems.length > 0) ||
    (Array.isArray(profile.emails) && profile.emails.length > 0) ||
    (Array.isArray(profile.phoneNumbers) && profile.phoneNumbers.length > 0),
  );
  return Number(hasBio) + Number(hasHeadlineRoleOrCompany) + Number(hasJobs) + Number(hasEducation) + Number(hasContactOrSocials);
}

/** True when an Orbit candidate has structured career/education context rather than being a thin stub.
 * @param {unknown} candidate @returns {boolean} */
export function isSubstantiveOrbitProfile(candidate) {
  const profile = orbitProfile(candidate);
  const sections = record(profile.sections);
  const headline = record(profile.headline);
  const jobsItems = record(sections.jobs).items;
  const eduItems = record(sections.education).items;
  const hasCareerOrEdu = Boolean(
    string(headline.jobTitle) ||
    string(headline.companyName) ||
    string(headline.schoolName) ||
    (Array.isArray(jobsItems) && jobsItems.length > 0) ||
    (Array.isArray(eduItems) && eduItems.length > 0),
  );
  return hasCareerOrEdu && orbitProfileCompleteness(candidate) >= 3;
}

/** Order exact-name candidates in a bare-name search: prefer substantive profiles (with career/education context)
 * over thin stubs, then break ties by source count, completeness, and confidence.
 * @param {unknown} first @param {unknown} second @returns {number} */
export function compareExactNameOrbitCandidates(first, second) {
  const substantiveDelta = Number(isSubstantiveOrbitProfile(second)) - Number(isSubstantiveOrbitProfile(first));
  if (substantiveDelta) return substantiveDelta;
  const sourceDelta = orbitSourceCount(second) - orbitSourceCount(first);
  if (sourceDelta) return sourceDelta;
  const completenessDelta = orbitProfileCompleteness(second) - orbitProfileCompleteness(first);
  if (completenessDelta) return completenessDelta;
  return (orbitConfidenceScore(second) ?? 0) - (orbitConfidenceScore(first) ?? 0);
}

/** Rank Orbit candidates, preferring substantive profiles then most sources when all results of a bare-name search are exact name matches.
 * @template T
 * @param {readonly T[]} candidates @param {{type: string, company?: string}} contact
 * @param {(item: T) => unknown} [extract] @returns {T[]} */
export function rankOrbitCandidates(candidates, contact, extract = (item) => item) {
  if (allExactOrbitNameMatches(candidates.map(extract), contact)) {
    return candidates.toSorted((first, second) => compareExactNameOrbitCandidates(extract(first), extract(second)));
  }
  return candidates.toSorted((first, second) => compareOrbitCandidates(extract(first), extract(second), contact.type));
}

/** Step labels matching Orbit Search Web's live generation ladder. */
const ORBIT_STEP_LABELS = Object.freeze({
  cluster_reverse_backfill_start: 'Getting started',
  cluster_reverse_backfill_candidate: 'Finding sources',
  cluster_reverse_backfill_dedup: 'Analyzing links',
  cluster_reverse_backfill_source_enrichment: 'Matching identity',
  cluster_reverse_backfill_linkedin: 'Downloading data',
  cluster_reverse_backfill_ai_search: 'Finding socials',
  cluster_reverse_backfill_web_search: 'Searching the web',
  cluster_reverse_backfill_persist: 'Verifying data',
  cluster_reverse_backfill_completed: 'Almost ready',
});

const ORBIT_PHASE_LABELS = Object.freeze({
  matching: 'Matching identity',
  discovering: 'Finding sources',
  enriching: 'Enriching profile',
});

/** Safe, non-PII live stage label for an active Orbit search snapshot.
 * @param {unknown} raw @returns {string | undefined} */
export function orbitStageLabel(raw) {
  const snapshot = record(raw);
  if (snapshot.status !== 'running') return undefined;
  const results = Array.isArray(snapshot.results) ? snapshot.results.map(record) : [];
  const active = results.find((entry) => entry.status === 'enriching' || entry.status === 'generating') ?? results[0];
  if (active) {
    const step = string(active.generation_step);
    const sourceCount = Array.isArray(active.candidate_sources) ? active.candidate_sources.length : 0;
    if (step && Object.hasOwn(ORBIT_STEP_LABELS, step)) {
      if (step === 'cluster_reverse_backfill_candidate' && sourceCount > 0) {
        return `Reading ${sourceCount === 1 ? '1 source' : `${sourceCount} sources`}`;
      }
      return ORBIT_STEP_LABELS[/** @type {keyof typeof ORBIT_STEP_LABELS} */ (step)];
    }
    if (sourceCount > 0) return `Reading ${sourceCount === 1 ? '1 source' : `${sourceCount} sources`}`;
    if (active.status === 'enriching') return 'Enriching profile';
  }
  const discovered = Array.isArray(snapshot.discovered_sources) ? snapshot.discovered_sources.length : 0;
  if (discovered > 0) return `Reading ${discovered === 1 ? '1 source' : `${discovered} sources`}`;
  const phase = string(record(snapshot.progress).phase);
  if (phase && Object.hasOwn(ORBIT_PHASE_LABELS, phase)) {
    return ORBIT_PHASE_LABELS[/** @type {keyof typeof ORBIT_PHASE_LABELS} */ (phase)];
  }
  return undefined;
}

/** @param {unknown} value @returns {OrbitPerson | null} */
export function summarizePerson(value) {
  const result = record(value);
  const preview = record(result.preview);
  const profile = orbitProfile(result);
  const name = string(profile.displayName) || string(profile.personName) || string(preview.displayName) || string(preview.personName);
  if (!name) return null;
  const sections = record(profile.sections);
  const bio = string(sections.bio) || string(record(sections.bio).bio) || string(record(sections.bio).summary);
  const headline = record(profile.headline);
  const job = string(headline.jobTitle);
  const company = string(headline.companyName);
  const summary = bio || string(profile.headline) || (job && company ? `${job} at ${company}` : job || company || string(headline.schoolName));
  let url;
  try {
    const parsed = new URL(string(profile.profileUrl));
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && (parsed.hostname === 'orbitsearch.com' || parsed.hostname.endsWith('.orbitsearch.com'))) url = parsed.href;
  } catch { /* Missing profile links are fine. */ }
  return { name, bio: summary ? summary.replace(/\s+/g, ' ').slice(0, 300) + (summary.length > 300 ? '…' : '') : 'No short bio available.', url };
}
