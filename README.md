# People Search Evals — Core Evaluation Engine

The open-source core evaluation engine that powers [peoplesearchevals.com](https://peoplesearchevals.com).

The live site imports this package directly (`@orbit-search/people-search-evals`), so every provider API call, match verification check, profile field count, cost calculation, and coverage aggregate on `peoplesearchevals.com` runs this exact code.

## What's included

### 1. Live provider adapters (`src/providers/`)
- **`orbit.js`** — Orbit Search (`/v3/search`, `/v3/faces/detect`, candidate ranking, and exact identifier checks)
- **`enrichment.js`** — Unified router and supported-input capability matrix across all evaluated engines
- **`monid.js` & `monid-inputs.js`** — Request builders and response parsers for Apollo, Hunter, People Data Labs, Data Legion, and ContactOut
- **`people-search.js`** — Exa People and Perplexity People Search adapters
- **`provider-search.js`** — Sixtyfour and Pearch ranked search adapters
- **`first-match.js`** — Captures the first usable match and candidate pool from each provider response

### 2. Match verification (`src/verification/`)
- **`provider-confidence.js`** — Uniform match verification across every evaluated provider (including Orbit):
  - **Bare name lookups (`name` without company):** exact normalized name matches only
  - **Unique identifiers (`email`, `phone`, `linkedin`, `handle`, `address`):** deterministic identifier checks and conflict rejection
  - **Descriptions and company-qualified lookups (`description`, `name` + `company`):** scored with `perplexity/pplx-decider-v1.2` via the OpenRouter Decisions API

### 3. Profile normalization, pricing & scoring (`src/scoring/`)
- **`profile-model.js` & `profile-depth.js`** — 35 standardized profile fields and field extraction across providers
- **`substantive.js`** — Filters out empty placeholders and refusal text (e.g. `"I couldn't find..."`, `"N/A"`) so non-substantive text never counts as a filled field
- **`capture-profiles.js` & `response-profile.js`** — Normalizes raw provider payloads into comparable structured profiles
- **`cost-receipt.js` & `pricing.js`** — Extracts settled USD/credit receipts from provider responses and falls back to Monid's exposed USD pricing table (for Monid-routed providers) or documented public API rates
- **`result.js`** — Produces per-provider lookup results (status, latency, depth, cost)
- **`provider-methods.js`** — Derives each provider's supported search methods directly from the live adapter matrix
- **`provider-metrics.js` & `input-rates.js`** — Computes aggregate **Coverage** (including unsupported inputs as misses), **Depth**, **Cost**, **Latency**, and per-input match rates

## Running tests

Requires Node.js 24+ (zero runtime dependencies):

```bash
npm test
```

## License

MIT
