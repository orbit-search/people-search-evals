<div align="center">

<h1>People Search Evals</h1>

<p><strong>The open-source evaluation engine powering <a href="https://peoplesearchevals.com">peoplesearchevals.com</a></strong></p>

<p>Live benchmarking across 12 people-search APIs — uniform match verification, 35-field depth scoring, and transparent per-call pricing.</p>

<p>
  <a href="https://peoplesearchevals.com"><img src="https://img.shields.io/badge/Live%20Benchmark-peoplesearchevals.com-0f172a?style=flat-square" alt="Live Benchmark" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-24%2B-16a34a?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 24+" /></a>
  <img src="https://img.shields.io/badge/Dependencies-Zero-0284c7?style=flat-square" alt="Zero Dependencies" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-4f46e5?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#how-the-benchmark-works">How It Works</a> &nbsp;·&nbsp;
  <a href="#evaluated-providers">Providers</a> &nbsp;·&nbsp;
  <a href="#add-your-provider">Add Your Provider</a> &nbsp;·&nbsp;
  <a href="#powered-by-monid">Powered by Monid</a> &nbsp;·&nbsp;
  <a href="#running-tests">Tests</a> &nbsp;·&nbsp;
  <a href="#repository-layout">Repository Layout</a>
</p>

</div>

---

The live site at [peoplesearchevals.com](https://peoplesearchevals.com) imports `@orbit-search/people-search-evals` directly in production. Every provider API request, match verification check, profile field count, cost calculation, and coverage aggregate shown on the site executes this exact code.

## How the Benchmark Works

### 1. Live Multi-Provider Execution
Lookups run live against **12 people-search providers** across up to 8 input types — **Name**, **Email**, **Phone**, **LinkedIn**, **Description**, **Social handle**, **Address**, and **Face Search** — routed through each provider's live supported capability matrix.

### 2. Uniform Match Verification
Every evaluated provider (including Orbit) passes through the exact same verification pipeline before a response can be counted as a match:

- **Bare name lookups** (name without company): exact normalized name matches only.
- **Unique identifiers** (email, phone, LinkedIn, social handle, address): deterministic identifier verification with conflict rejection.
- **Descriptions and company-qualified lookups** (description, or name + company): adjudicated with `perplexity/pplx-decider-v1.2` via the OpenRouter Decisions API.

### 3. 35-Field Depth Scoring & Refusal Filtering
Raw payloads from every provider are normalized into **35 standardized profile fields** spanning core identity, contact details, work history, education, social and web presence, and background enrichment. Empty placeholders and refusal text (such as `"N/A"`, `"Unknown"`, or `"I couldn't find..."`) are stripped automatically so non-substantive responses never count as filled fields.

### 4. Transparent Pricing
Cost tracking prioritizes **settled USD and credit billing receipts** returned directly by provider APIs (including Monid billing receipts and Exa's reported request cost). When a settled receipt is unavailable, cost falls back to Monid's exposed per-call USD pricing table (for Monid-routed providers) or documented public API rates.

### 5. Headline Metrics

| Metric | How it is measured |
| :--- | :--- |
| **Coverage** | Verified matches divided by total attempted lookups. Unsupported inputs count as misses so narrow providers are not rewarded for skipping inputs they cannot run. |
| **Depth** | Count of populated fields (out of 35 standardized profile fields) across verified matches, after refusal and placeholder filtering. |
| **Cost** | Per-lookup USD cost on verified matches, derived from settled receipts or transparent per-call rates. |
| **Latency** | End-to-end wall-clock response time on verified matches. |

## Evaluated Providers

| Provider | Routing | Supported Inputs |
| :--- | :--- | :--- |
| **Orbit** | Direct API | Name, Email, Phone, LinkedIn, Description, Social handle, Address, Face Search |
| **People Data Labs** | [Monid](https://monid.ai) | Name, Email, Phone, LinkedIn, Description, Social handle, Address |
| **Data Legion** | [Monid](https://monid.ai) | Name, Email, Phone, LinkedIn, Description, Address |
| **ContactOut** | [Monid](https://monid.ai) | Name, Email, Phone, LinkedIn, Description |
| **Sixtyfour** | Direct API | Name, Email, Phone, LinkedIn, Description |
| **Apollo** | [Monid](https://monid.ai) | Name, Email, LinkedIn, Description |
| **Pearch** | Direct API | Name, Email, LinkedIn, Description |
| **Hunter** | [Monid](https://monid.ai) | Email, LinkedIn |
| **Exa** | Direct API | Name, Description |
| **Perplexity** | Direct API | Name, Description |
| **Context.dev** | Direct API | Name, Email, LinkedIn, Description |
| **Firecrawl Alexandria** | Direct API | Name, Email, Phone, LinkedIn, Description, Social handle, Address |

## Add Your Provider

Building a people-search or enrichment API? You can add your provider to [peoplesearchevals.com](https://peoplesearchevals.com) in a single pull request — no changes to the web app required:

```bash
npm run new-provider -- yourprovider --name "Your Provider" --mode sync --inputs name,email,linkedin,description --logo png
# Add your adapter logic, unit tests, and assets/providers/yourprovider.png, then verify:
npm test && npm run check:providers
```

Once merged and your API key is provisioned for your declared `envKey`, your provider automatically populates across live comparisons, charts, `/learn-more`, and 35-field depth scoring. See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`ADDING_PROVIDERS.md`](ADDING_PROVIDERS.md).

## Powered by Monid

People Search Evals uses **[Monid](https://monid.ai)** to execute **Apollo**, **Hunter**, **People Data Labs**, **Data Legion**, and **ContactOut** live through a single unified pay-per-call API — without managing five separate vendor subscriptions, seat minimums, or bespoke billing tiers. Each lookup runs against the live upstream provider and is accounted for using Monid's transparent per-call pricing and settled run receipts.

## Running Tests

Requires **Node.js 24+** with zero runtime dependencies:

```bash
npm test
```

## Repository Layout

| Path | Description |
| :--- | :--- |
| [`src/index.js`](src/index.js) | Public package entry point re-exporting all modules |
| **Provider Adapters & Registry** | |
| [`src/providers/contract.js`](src/providers/contract.js) | Standardized `defineProvider()` contract, validation, and sync/async execution helpers |
| [`src/providers/registry.js`](src/providers/registry.js) | Single source of truth for all registered providers, env keys, visibility, and column priority |
| [`src/providers/adapters/`](src/providers/adapters/) | One self-contained adapter module per provider (`orbit`, `apollo`, `hunterio`, `pdl`, `sixtyfour`, `pearch`, `datalegion`, `contactout`, `exa`, `perplexity`, `contextdev`, `firecrawl`) |
| [`src/providers/enrichment.js`](src/providers/enrichment.js) | Unified lookup router backed by the provider registry |
| [`src/providers/orbit.js`](src/providers/orbit.js) | Orbit Search (`/v3/search`, `/v3/faces/detect`, ranking, exact checks) |
| [`src/providers/monid.js`](src/providers/monid.js) | Monid live run client and status/receipt handling |
| [`src/providers/monid-inputs.js`](src/providers/monid-inputs.js) | Request builders for Apollo, Hunter, PDL, Data Legion, and ContactOut |
| [`src/providers/people-search.js`](src/providers/people-search.js) | Exa People and Perplexity People Search adapters |
| [`src/providers/provider-search.js`](src/providers/provider-search.js) | Sixtyfour and Pearch ranked search adapters |
| [`src/providers/first-match.js`](src/providers/first-match.js) | First usable match and candidate pool capture |
| [`src/providers/enrichment-error.js`](src/providers/enrichment-error.js) | Structured provider error and retryability primitives |
| [`src/providers/profile-limit.js`](src/providers/profile-limit.js) | Shared per-provider candidate cap |
| **Match Verification** | |
| [`src/verification/provider-confidence.js`](src/verification/provider-confidence.js) | Uniform verification across all providers (exact name, deterministic IDs, conflict rejection, `pplx-decider-v1.2`) |
| **Normalization, Pricing & Scoring** | |
| [`src/scoring/profile-model.js`](src/scoring/profile-model.js) | 35 standardized profile fields and result status primitives |
| [`src/scoring/profile-depth.js`](src/scoring/profile-depth.js) | Extended profile field extraction across providers |
| [`src/scoring/substantive.js`](src/scoring/substantive.js) | Empty placeholder and refusal-text filter |
| [`src/scoring/capture-profiles.js`](src/scoring/capture-profiles.js) | Raw provider payload normalization into comparable profiles |
| [`src/scoring/response-profile.js`](src/scoring/response-profile.js) | Structured profile value extraction and mapping |
| [`src/scoring/linkedin.js`](src/scoring/linkedin.js) | LinkedIn profile URL and slug normalization |
| [`src/scoring/cost-receipt.js`](src/scoring/cost-receipt.js) | Settled USD and credit receipt parsing |
| [`src/scoring/pricing.js`](src/scoring/pricing.js) | Monid USD pricing table and public API rate fallbacks |
| [`src/scoring/result.js`](src/scoring/result.js) | Per-provider lookup result assembly (status, latency, depth, cost) |
| [`src/scoring/provider-methods.js`](src/scoring/provider-methods.js) | Supported search-method matrix derived from live adapters |
| [`src/scoring/provider-metrics.js`](src/scoring/provider-metrics.js) | Aggregate Coverage, Depth, Cost, and Latency calculation |
| [`src/scoring/input-rates.js`](src/scoring/input-rates.js) | Per-input match rate aggregation |
| **Tests** | |
| [`test/`](test/) | Unit tests for [routing](test/provider-routing.test.js), [pricing](test/pricing.test.js), and [verification & metrics](test/verification-and-metrics.test.js) |

## License

[MIT](LICENSE)
