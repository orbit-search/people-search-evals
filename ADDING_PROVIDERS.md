# Adding a New Provider

People Search Evals uses a standardized, self-contained provider adapter contract so adding a new people-search or enrichment provider requires touching only **one adapter file** and **one registry line** in `@orbit-search/people-search-evals` (plus its logo asset in `orbit-evals`).

## Quick Checklist

1. **Create an adapter** in [`src/providers/adapters/<id>.js`](src/providers/adapters/) using `defineProvider({ ... })` from [`src/providers/contract.js`](src/providers/contract.js).
2. **Register it** by importing and appending it to `PROVIDER_LIST` in [`src/providers/registry.js`](src/providers/registry.js).
3. **Add unit tests** in [`test/provider-registry.test.js`](test/provider-registry.test.js) covering request routing, response summarization, receipts/pricing, and profile field mapping.
4. **In `orbit-evals` (the web app):**
   - Add the provider's logo at `public/providers/<id>.png` or `public/providers/<id>.svg` (matching `logoExt` on the adapter) and record its source in `public/providers/SOURCES.md`.
   - Add `<ENV_KEY>=` to `.env.example` (matching `envKey` on the adapter).

Everything else — routing, supported-input tooltips, match verification (`pplx-decider-v1.2` and deterministic identifier checks), 35-field depth extraction, billing receipts, USD pricing, `/learn-more` directory cards, environment key loading, visibility gating, and coverage aggregation — is wired automatically from the registry.

## Adapter Template

```js
// Example provider adapter (`src/providers/adapters/acme.js`).
import {
  asRecord,
  asText,
  defineProvider,
  isValidChargeAmount,
  personSummary,
  runSingleStep, // or runAsyncJob for submit-then-poll APIs
} from '../contract.js';

function summarizeAcme({ contact, output, observeProfile, observeProfiles }) {
  const body = asRecord(output);
  const rows = Array.isArray(body.results) ? body.results : [];
  const candidates = rows.slice(0, 3).flatMap((entry) => {
    const profile = asRecord(entry);
    const name = asText(profile.name);
    return name ? [{ name, profile }] : [];
  });
  observeProfiles?.(candidates);
  if (!candidates.length) return { status: 'no_match' };
  if (contact.type === 'description') return { status: 'ambiguous' };
  const [chosen] = candidates;
  const summary = personSummary(chosen.name, chosen.profile.headline);
  if (!summary) return { status: 'no_match' };
  observeProfile?.(chosen.profile, chosen.profile);
  return { status: 'matched', person: summary };
}

export default defineProvider({
  id: 'acme',                         // lowercase alphanumeric only: /^[a-z0-9]+$/
  name: 'Acme People',                // display label shown in tables and charts
  routing: 'direct',                  // 'direct' | 'monid' | 'orbit'
  envKey: 'ACME_API_KEY',             // server-side environment variable
  logoExt: 'png',                     // matches public/providers/acme.png
  hideWhenUnconfigured: true,         // hide on the web app until envKey is set
  supportedInputs: ['name', 'email', 'linkedin', 'description'],
  directory: {
    description: 'Search and enrich professional profiles via Acme.',
    action: 'Read API docs',
    url: 'https://docs.acme.example/people',
  },
  pricing: {
    kind: 'credits',                  // or { kind: 'flat', cost: 0.01, ... }
    label: 'Acme standard rate',
    url: 'https://acme.example/pricing',
    usdPerCredit: 0.01,
    matched: 1,
    no_match: 0,
  },
  parseCharge(url, _headers, body) {
    if (url.hostname !== 'api.acme.example') return null;
    return isValidChargeAmount(body.credits_used)
      ? { unit: 'credits', amount: body.credits_used }
      : null;
  },
  async lookup({ contact, key, state, save, request }) {
    const step = await runSingleStep(state, save, () =>
      request('https://api.acme.example/v1/people', { Authorization: `Bearer ${key}` }, { query: contact.value }, true),
    );
    if ('outcome' in step) return step.outcome;
    const result = summarizeAcme({ contact, output: step.output });
    state.result = result;
    await save();
    return result;
  },
  summarize: summarizeAcme,
  extractFields(_profile, _ctx, { take, linkedInUrl }) {
    return {
      Name: take('name'),
      Location: take('location'),
      'Current role': take('title'),
      Company: take('company'),
      Bio: take('headline'),
      Email: take('email'),
      'LinkedIn profile': linkedInUrl(take('linkedin_url')),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return {
      'Employer domains': content(raw.company_domain),
    };
  },
});
```

## Shared Helpers in `src/providers/contract.js`

- **`runSingleStep(state, save, submit, onError?)`**: Handles paid-request idempotency (`state.submitting`), safe retry reset on HTTP `429`, and optional status-code mapping (e.g. `404 -> no_match`, `422 -> webmail_unsupported`).
- **`runAsyncJob(state, save, { submit, poll, readTaskId, resolve })`**: Handles async job submission, persisting `state.taskId`, polling, and `enrichment_pending` backoff retries.
- **`defineProvider(spec)`**: Validates the adapter schema at import time and freezes metadata.
