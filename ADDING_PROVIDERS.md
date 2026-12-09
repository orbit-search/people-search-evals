# Adding a New Provider

People Search Evals uses a standardized, self-contained provider adapter contract so any developer can submit a new people-search or enrichment provider in a **single PR to this repository** and have it populate automatically on [peoplesearchevals.com](https://peoplesearchevals.com) once credentials are configured.

## Quick Start (Recommended)

Run the built-in scaffolder:

```bash
npm run new-provider -- acme \
  --name "Acme People" \
  --mode sync \
  --inputs name,email,linkedin,description \
  --logo png
```

This creates and wires up:
1. `src/providers/adapters/acme.js` — your self-contained adapter definition (`defineProvider({ ... })`)
2. `src/providers/registry.js` — automatic registration in `PROVIDER_LIST`
3. `test/adapters/acme.test.js` — isolated unit test file (zero merge conflicts with other PRs)

Then:
4. Add your self-hosted logo at `assets/providers/acme.png` (or `.svg`, matching `logoExt`) and attribute it in [`assets/providers/SOURCES.md`](assets/providers/SOURCES.md).
5. Run both checks before opening your PR:
   ```bash
   npm test
   npm run check:providers
   ```

Everything else on `peoplesearchevals.com` — routing, supported-input tooltips, match verification (`pplx-decider-v1.2` and deterministic identifier checks), 35-field depth extraction, billing receipts, USD pricing, `/learn-more` directory cards, logo assets, environment key loading, visibility gating, and coverage aggregation — populates automatically from this package.

## Requirements for Community PRs

- **ID format**: lowercase alphanumeric only (`/^[a-z0-9]+$/`, e.g. `acme`, `contextdev`, `firecrawl`).
- **Safe rollout**: set `hideWhenUnconfigured: true` so the provider remains hidden until its `envKey` is provisioned in production.
- **Self-hosted logo**: `assets/providers/<id>.(png|svg)` (`<= 256 KB`). SVGs must contain no `<script>`, `<foreignObject>`, `javascript:`, inline `on*=` handlers, or external `http(s):` references.
- **Transparent pricing**: declare either `{ kind: 'credits', usdPerCredit, ... }` or `{ kind: 'flat', cost, ... }` with a public `https://` pricing URL, plus `parseCharge()` when your API returns per-call credit or USD receipts.
- **No secrets**: never commit API keys or live credentials. Mock HTTP responses in `test/adapters/<id>.test.js`.

## Adapter Reference

See [`src/providers/adapters/contextdev.js`](src/providers/adapters/contextdev.js) (sync single-request search + enrich) and [`src/providers/adapters/firecrawl.js`](src/providers/adapters/firecrawl.js) (async submit-and-poll job) for complete production examples.

### Shared Helpers in `src/providers/contract.js`

- **`defineProvider(spec)`**: Validates the adapter schema at import time and freezes metadata.
- **`runSingleStep(state, save, submit, onError?)`**: Handles paid-request idempotency (`state.submitting`), safe retry reset on HTTP `429`, and optional status-code mapping (e.g. `404 -> no_match`, `422 -> webmail_unsupported`).
- **`runAsyncJob(state, save, { submit, poll, readTaskId, resolve })`**: Handles async job submission, persisting `state.taskId`, polling, and `enrichment_pending` backoff retries.
- **`personSummary(name, bio)` / `splitPersonName(fullName)` / `sameNormalizedName(a, b)`**: Shared normalization utilities.
