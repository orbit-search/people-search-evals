## Adding a Provider to People Search Evals

Thanks for contributing to [peoplesearchevals.com](https://peoplesearchevals.com)! Once merged and released, your provider automatically populates across the site as soon as an API key is provisioned for your `envKey`.

### Provider Summary
- **Provider name & ID:** <!-- e.g. Acme People (`acme`) -->
- **API docs URL:**
- **Public pricing URL:**
- **Supported inputs:** <!-- subset of: name, email, phone, linkedin, description, handle, address -->
- **Env var (`envKey`):** <!-- e.g. ACME_API_KEY -->

### Checklist
- [ ] Adapter created at `src/providers/adapters/<id>.js` using `defineProvider({ ... })` with `hideWhenUnconfigured: true`
- [ ] Registered in `src/providers/registry.js`
- [ ] Self-hosted brand logo added at `assets/providers/<id>.(png|svg)` and attributed in `assets/providers/SOURCES.md`
- [ ] Isolated unit tests added at `test/adapters/<id>.test.js` covering lookup, no-match, charge receipt/pricing, and field extraction
- [ ] `npm test` and `npm run check:providers` both pass locally on Node 24+

### Provisioning a Live Key for peoplesearchevals.com
Never commit API keys or secrets to this PR. After this PR is reviewed, our team will reach out (or you can email `evals@orbitsearch.com` with your PR link) to securely provision a key for `<envKey>` so your provider goes live automatically.
