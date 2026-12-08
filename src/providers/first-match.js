import {
  allExactOrbitNameMatches,
  compareOrbitCandidates,
  hasOrbitIdentifierConflict,
  isExactOrbitIdentifierMatch,
  orbitConfidenceLevel,
  orbitConfidenceScore,
  orbitProfile,
  orbitSourceCount,
  rankOrbitCandidates,
  summarizePerson,
} from './orbit.js';
import { monidProfiles, summarizeMonidPerson } from './monid.js';
import { summarizeEnrichment } from './enrichment.js';
import { supportsRankedSearch } from './provider-search.js';

const monidProviders = ['apollo', 'hunterio', 'pdl', 'datalegion', 'contactout'];
const terminalOrbit = ['completed', 'completed_with_errors', 'failed'];

/** Return true once an Orbit profile contains at least one populated section.
 * @param {unknown} profile @returns {boolean} */
function hasOrbitProfileSections(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return false;
  const sections = /** @type {Record<string, unknown>} */ (profile).sections;
  if (!sections || typeof sections !== 'object' || Array.isArray(sections)) return false;
  for (const value of Object.values(sections)) {
    if (typeof value === 'string' && value.trim()) return true;
    if (Array.isArray(value) && value.length > 0) return true;
    if (value && typeof value === 'object') {
      const obj = /** @type {Record<string, unknown>} */ (value);
      if (Array.isArray(obj.items) && obj.items.length > 0) return true;
      if (typeof obj.bio === 'string' && obj.bio.trim()) return true;
      if (typeof obj.summary === 'string' && obj.summary.trim()) return true;
    }
  }
  return false;
}

/** @typedef {{person: {name: string, bio: string, url?: string}, confidence?: unknown,
 * confidenceStatus?: unknown, responseStatus?: string, runComplete?: boolean,
 * candidateStatus?: string, profileId?: string, generationLevel?: number | null}} FirstMatch */

// Capture the first usable response independently of billing settlement.
/**
 * @param {string} provider @param {{type: string, value: string}} contact
 * @param {unknown} rawResponse @param {number} httpStatus
 * @param {(evidence: unknown, profile: Record<string, unknown>) => void} [observeProfile]
 * @param {import('./provider-search.js').ObserveProfiles} [observeProfiles]
 * @returns {FirstMatch | null}
 */
export function firstProviderMatch(provider, contact, rawResponse, httpStatus, observeProfile, observeProfiles) {
  let raw = rawResponse;
  if (!(httpStatus >= 200 && httpStatus < 300) || !raw || typeof raw !== 'object') return null;
  try {
    if (provider === 'orbit') {
      if (!['running', ...terminalOrbit].includes(raw.status) || !Array.isArray(raw.results)) return null;
      const isRunning = !terminalOrbit.includes(raw.status);
      const isContactLookup = contact.type === 'email' || contact.type === 'phone';
      /** @type {{candidate: Record<string, unknown>, person: {name: string, bio: string, url?: string}, profile: Record<string, unknown>, score: number | null, level: string | null, exact: boolean, conflict: boolean}[]} */
      const usable = [];
      /** @type {{candidate: Record<string, unknown>}[]} */
      const pending = [];
      for (const candidate of raw.results) {
        if (!candidate || typeof candidate !== 'object') continue;
        const exact = isExactOrbitIdentifierMatch(candidate, contact.type);
        const conflict = hasOrbitIdentifierConflict(candidate, contact.type);
        const score = orbitConfidenceScore(candidate);
        const level = orbitConfidenceLevel(candidate);
        const hasSections = hasOrbitProfileSections(candidate.profile);
        // Stop clocking Orbit latency as soon as the first profile sections arrive (or when ready).
        const enrichingWithSections = candidate.status === 'enriching' && hasSections && !conflict;
        const ready = enrichingWithSections || candidate.status === 'ready' ||
          (!isRunning && candidate.status === undefined) ||
          (candidate.status === 'failed' && candidate.generation_level === 2 && candidate.profile?.generationLevel === 2);
        if (!ready) {
          if (isRunning && (candidate.status === 'generating' || candidate.status === 'enriching') && !conflict) {
            pending.push({ candidate });
          }
          continue;
        }
        const person = summarizePerson(candidate);
        if (!person) continue;
        if (candidate.status === 'enriching' &&
            ['deep search result', 'deepfind profile', 'candidate discovery result', 'unknown profile']
              .includes(person.name.toLowerCase().replace(/\s+/g, ' '))) {
          if (isRunning && !conflict) pending.push({ candidate });
          continue;
        }
        usable.push({ candidate, person, profile: orbitProfile(candidate), score, level, exact, conflict });
      }
      if (!usable.length) return null;
      const allExactNameBySources = allExactOrbitNameMatches(
        [...usable, ...pending].map(({ candidate }) => candidate),
        contact,
      );
      const ranked = rankOrbitCandidates(usable, contact, ({ candidate }) => candidate);
      const top = ranked[0];
      if (isRunning) {
        if (top.conflict) return null;
        if (top.score === 0 && !top.exact) return null;
        if (isContactLookup && top.level === 'low' && !top.exact) return null;
        const higherPending = allExactNameBySources
          ? pending.some(({ candidate }) => orbitSourceCount(candidate) > orbitSourceCount(top.candidate))
          : pending.some(({ candidate }) => compareOrbitCandidates(candidate, top.candidate, contact.type) < 0);
        if (higherPending) return null;
      }
      observeProfile?.(top.candidate, top.profile);
      const first = {
        person: top.person,
        confidence: top.candidate.confidence ?? null,
        confidenceStatus: top.candidate.confidence_status ?? null,
        responseStatus: raw.status,
        candidateStatus: typeof top.candidate.status === 'string' ? top.candidate.status : undefined,
        profileId: typeof top.profile.id === 'string' && top.profile.id
          ? top.profile.id
          : typeof top.candidate.profile_id === 'string' && top.candidate.profile_id
            ? top.candidate.profile_id : undefined,
        generationLevel: typeof top.candidate.generation_level === 'number'
          ? top.candidate.generation_level
          : typeof top.profile.generationLevel === 'number' ? top.profile.generationLevel : null,
      };
      if (observeProfiles) {
        const hasPositiveConfidence = ranked.some((entry) => entry.score !== null && entry.score > 0);
        const kept = ranked.filter((entry, index) => {
          if (index === 0) return true;
          if (entry.conflict) return false;
          if (isContactLookup && top.exact && !entry.exact && entry.level === 'low') return false;
          if (hasPositiveConfidence && entry.score === 0) return false;
          return true;
        });
        observeProfiles(kept.map(({ person, profile }) => ({ name: person.name, profile })));
      }
      return first;
    }
    if (monidProviders.includes(provider)) {
      const status = raw.providerResponse?.httpStatus;
      if (!['READY', 'RUNNING', 'COMPLETED'].includes(raw.status) || !(status >= 200 && status < 300)) return null;
      observeProfiles?.(monidProfiles(provider, raw.output));
      const person = summarizeMonidPerson(provider, raw.output, contact,
        (profile) => observeProfile?.(raw.output, profile));
      if (!person) return null;
      return { person, responseStatus: raw.status };
    }
    if (provider === 'sixtyfour' && !supportsRankedSearch(provider, contact.type)) {
      if (!['pending', 'queued', 'running', 'processing', 'completed'].includes(raw.status)) return null;
      raw = raw.result;
    }
    const result = summarizeEnrichment(provider, contact, raw, observeProfile, observeProfiles);
    if (result.status !== 'matched') return null;
    return { person: result.person };
  } catch { return null; } // An incomplete/invalid response is not a usable match.
}
