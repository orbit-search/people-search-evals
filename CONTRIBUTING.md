# Contributing to People Search Evals

We welcome pull requests from people-search and enrichment API providers who want to be benchmarked live on [peoplesearchevals.com](https://peoplesearchevals.com).

## Adding Your Provider in 5 Minutes

Everything needed to populate your provider across the benchmark — adapter routing, supported-input tooltips, uniform match verification, 35-field depth scoring, billing receipts, USD pricing, directory listing, and brand logo — lives in this open-source repository.

1. **Scaffold your adapter and isolated test file:**
   ```bash
   npm run new-provider -- acme \
     --name "Acme People" \
     --mode sync \
     --inputs name,email,linkedin,description \
     --logo png
   ```
   Use `--mode async` if your API submits a job and polls for completion.
2. **Implement your API calls & field mapping** in `src/providers/adapters/acme.js`.
3. **Add your brand mark** at `assets/providers/acme.png` (or `.svg`) and record its official URL in `assets/providers/SOURCES.md`.
   - SVGs must be clean, self-contained `<svg>` icons (no `<script>`, event handlers, `<foreignObject>`, or external URLs).
   - PNGs should be square (e.g. `180x180` or `192x192`) and under `256 KB`.
4. **Write unit tests** in `test/adapters/acme.test.js` mocking your API responses (never hit live APIs or commit secrets in tests).
5. **Run all checks locally:**
   ```bash
   npm test
   npm run check:providers
   ```
6. **Open a Pull Request** using the PR template.

## How It Goes Live on peoplesearchevals.com

- Every new direct provider sets `hideWhenUnconfigured: true`, so merging your PR into `@orbit-search/people-search-evals` is immediately safe and zero-touch for the web app.
- When `peoplesearchevals.com` updates to the new package version, it automatically syncs your logo from `assets/providers/` and picks up your adapter, capability matrix, pricing, and `/learn-more` listing from `src/providers/registry.js`.
- As soon as a live API key for your declared `envKey` is provisioned in production, your provider automatically appears across live comparisons, Coverage/Depth/Cost/Latency charts, and `/learn-more`.

See [`ADDING_PROVIDERS.md`](ADDING_PROVIDERS.md) for the complete adapter specification and examples.
