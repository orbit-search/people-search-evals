#!/usr/bin/env node
// Scaffold a new community provider adapter, register it, and create an isolated test file.
// Usage:
//   npm run new-provider -- acme --name "Acme People" --mode sync --inputs name,email,linkedin --logo svg
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INPUT_TYPES } from '../src/providers/contract.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VALID_INPUTS = new Set(INPUT_TYPES);

/** @param {string[]} argv */
function parseArgs(argv) {
  const args = { id: '', name: '', mode: 'sync', inputs: ['name', 'email', 'linkedin', 'description'], logo: 'png', envKey: '' };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--') && !args.id) {
      args.id = token.toLowerCase();
    } else if (token === '--name' && argv[i + 1]) {
      args.name = argv[++i];
    } else if (token === '--mode' && argv[i + 1]) {
      args.mode = argv[++i];
    } else if (token === '--inputs' && argv[i + 1]) {
      args.inputs = argv[++i].split(',').map((item) => item.trim()).filter(Boolean);
    } else if (token === '--logo' && argv[i + 1]) {
      args.logo = argv[++i];
    } else if (token === '--env-key' && argv[i + 1]) {
      args.envKey = argv[++i];
    }
  }
  return args;
}

/** @param {string} value */
function titleCase(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** @param {ReturnType<typeof parseArgs>} opts */
function renderAdapter({ id, name, mode, inputs, logo, envKey }) {
  const fnName = `summarize${titleCase(id)}`;
  const isAsync = mode === 'async';
  const helpersImport = isAsync ? 'runAsyncJob' : 'runSingleStep';
  const lookupBody = isAsync
    ? `  async lookup({ contact, key, state, save, request }) {
    const headers = { Authorization: \`Bearer \${key}\` };
    const output = await runAsyncJob(state, save, {
      submit: () => request(\`\${API_BASE}/jobs\`, headers, { type: contact.type, query: contact.value, company: contact.company }, true),
      poll: (taskId) => request(\`\${API_BASE}/jobs/\${encodeURIComponent(taskId)}\`, headers),
      readTaskId: (snapshot) => asText(snapshot.id),
      resolve: async (snapshot, _taskId, submitted) => {
        const status = asText(snapshot.status);
        if (status === 'completed') return snapshot;
        if ((submitted && !status) || ['pending', 'queued', 'running', 'processing'].includes(status)) return 'pending';
        throw new EnrichmentError('enrichment_search_failed');
      },
    });
    const result = ${fnName}({ contact, output });
    state.result = result;
    await save();
    return result;
  },`
    : `  async lookup({ contact, key, state, save, request }) {
    const step = await runSingleStep(state, save, () =>
      request(\`\${API_BASE}/people/search\`, { Authorization: \`Bearer \${key}\` }, {
        type: contact.type,
        query: contact.value,
        ...(contact.company ? { company: contact.company } : {}),
      }, true),
    );
    if ('outcome' in step) return step.outcome;
    const result = ${fnName}({ contact, output: step.output });
    state.result = result;
    await save();
    return result;
  },`;

  return `// ${name} provider definition.
import { EnrichmentError } from '../enrichment-error.js';
import { MAX_PROVIDER_PROFILES } from '../profile-limit.js';
import {
  asRecord,
  asText,
  defineProvider,
  isValidChargeAmount,
  personSummary,
  ${helpersImport},
  sameNormalizedName,
} from '../contract.js';

const API_BASE = 'https://api.${id}.example/v1';

/** @param {import('../contract.js').SummarizeContext} ctx */
function ${fnName}({ contact, output, observeProfile, observeProfiles }) {
  const body = asRecord(output);
  const rows = Array.isArray(body.results) ? body.results : [];
  const candidates = rows.slice(0, MAX_PROVIDER_PROFILES).flatMap((entry) => {
    const profile = asRecord(entry);
    const fullName = asText(profile.name);
    return fullName ? [{ name: fullName, profile }] : [];
  });
  observeProfiles?.(candidates);
  if (!candidates.length) return { status: 'no_match' };
  if (contact.type === 'description') return { status: 'ambiguous' };
  const qualifying = contact.type === 'name' && !contact.company
    ? candidates.filter(({ name: candidateName }) => sameNormalizedName(candidateName, contact.value))
    : candidates;
  if (!qualifying.length) return { status: 'no_match' };
  const [chosen] = qualifying;
  const summary = personSummary(chosen.name, chosen.profile.bio ?? chosen.profile.title);
  if (!summary) return { status: 'no_match' };
  observeProfile?.(chosen.profile, chosen.profile);
  return { status: 'matched', person: summary };
}

export default defineProvider({
  id: '${id}',
  name: '${name.replace(/'/g, "\\'")}',
  routing: 'direct',
  envKey: '${envKey}',
  logoExt: '${logo}',
  hideWhenUnconfigured: true,
  supportedInputs: [${inputs.map((i) => `'${i}'`).join(', ')}],
  directory: {
    description: 'Describe what ${name.replace(/'/g, "\\'")} does in one concise sentence.',
    action: 'Read API docs',
    url: 'https://${id}.example/docs',
  },
  pricing: {
    kind: 'credits',
    label: '${name.replace(/'/g, "\\'")} standard rate',
    url: 'https://${id}.example/pricing',
    usdPerCredit: 0.01,
    matched: 1,
    no_match: 0,
  },
  parseCharge(url, _headers, body) {
    if (url.hostname !== 'api.${id}.example') return null;
    return isValidChargeAmount(body.credits_used)
      ? { unit: 'credits', amount: body.credits_used }
      : null;
  },
${lookupBody}
  summarize: ${fnName},
  extractFields(_profile, _ctx, { take, linkedInUrl, distinctValues }) {
    return {
      Name: take('name'),
      Location: take('location'),
      'Current role': take('title'),
      Company: take('company'),
      Bio: take('bio'),
      Email: distinctValues(take('email'), take('emails')),
      'Phone number': distinctValues(take('phone'), take('phones')),
      'LinkedIn profile': linkedInUrl(take('linkedin_url')),
      'Work history': take('experience'),
      Education: take('education'),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return {
      'Employer domains': content(raw.company_domain),
    };
  },
});
`;
}

/** @param {ReturnType<typeof parseArgs>} opts */
function renderTest({ id, name, mode }) {
  const isAsync = mode === 'async';
  const lookupTest = isAsync
    ? `  const state = {};
  let polls = 0;
  const client = new Enrichment({ ${id}: 'test-key' }, undefined, async (_url, options) => {
    if (options.method === 'POST') return Response.json({ id: 'job-1', status: 'queued' });
    polls++;
    if (polls === 1) return Response.json({ id: 'job-1', status: 'processing' });
    return Response.json(payload);
  });
  await assert.rejects(client.lookup('${id}', contact, state, async () => {}), { code: 'enrichment_pending', retryable: true });
  await assert.rejects(client.lookup('${id}', contact, state, async () => {}), { code: 'enrichment_pending', retryable: true });
  const result = await client.lookup('${id}', contact, state, async () => {});`
    : `  const client = new Enrichment({ ${id}: 'test-key' }, undefined, async () => Response.json(payload));
  const result = await client.lookup('${id}', contact, {}, async () => {});`;

  return `import assert from 'node:assert/strict';
import test from 'node:test';
import { Enrichment, lookupCharge, lookupCost, providerResponses } from '../../src/index.js';

test('${name} adapter looks up profiles, parses charges, and extracts fields', async () => {
  const contact = { type: 'name', value: 'Ada Lovelace' };
  const payload = {
    ${isAsync ? "status: 'completed',\n    " : ''}credits_used: 1,
    results: [{
      name: 'Ada Lovelace',
      title: 'Chief Analyst',
      company: 'Analytical Engine Co',
      company_domain: 'analytical.example',
      location: 'London, UK',
      linkedin_url: 'https://www.linkedin.com/in/ada-lovelace',
    }],
  };

${lookupTest}
  assert.equal(result.status, 'matched');
  assert.equal(result.person.name, 'Ada Lovelace');

  const charge = lookupCharge(new URL('https://api.${id}.example/v1/people/search'), new Headers(), payload);
  assert.deepEqual(charge, { unit: 'credits', amount: 1 });
  assert.equal(lookupCost('${id}', 'matched', charge, undefined, 'name').cost, 0.01);

  const [view] = providerResponses([{ provider: '${id}', responseProfile: payload.results[0] }]);
  assert.equal(view.fields.Name, 'Ada Lovelace');
  assert.equal(view.fields.Company, 'Analytical Engine Co');
  assert.equal(view.fields['Employer domains'], 'analytical.example');
});
`;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.id || !/^[a-z0-9]+$/.test(opts.id)) {
  console.error('Usage: npm run new-provider -- <id> [--name "Display Name"] [--mode sync|async] [--inputs name,email,...] [--logo png|svg] [--env-key MY_API_KEY]');
  console.error('  <id> must be lowercase alphanumeric (/^[a-z0-9]+$/), e.g. "acme"');
  process.exit(1);
}
if (!['sync', 'async'].includes(opts.mode)) {
  console.error('--mode must be "sync" or "async".');
  process.exit(1);
}
if (!['png', 'svg'].includes(opts.logo)) {
  console.error('--logo must be "png" or "svg".');
  process.exit(1);
}
if (!opts.inputs.length || opts.inputs.some((input) => !VALID_INPUTS.has(input))) {
  console.error(`--inputs must be a comma-separated subset of: ${INPUT_TYPES.join(', ')}`);
  process.exit(1);
}
opts.name ||= titleCase(opts.id);
opts.envKey ||= `${opts.id.toUpperCase()}_API_KEY`;

const adapterPath = path.join(ROOT, 'src', 'providers', 'adapters', `${opts.id}.js`);
const testDir = path.join(ROOT, 'test', 'adapters');
const testPath = path.join(testDir, `${opts.id}.test.js`);
const registryPath = path.join(ROOT, 'src', 'providers', 'registry.js');

const exists = await access(adapterPath).then(() => true, () => false);
if (exists) {
  console.error(`Adapter already exists: ${path.relative(ROOT, adapterPath)}`);
  process.exit(1);
}

await writeFile(adapterPath, renderAdapter(opts), 'utf8');
await mkdir(testDir, { recursive: true });
await writeFile(testPath, renderTest(opts), 'utf8');

let registry = await readFile(registryPath, 'utf8');
const importLine = `import ${opts.id} from './adapters/${opts.id}.js';`;
if (!registry.includes(importLine)) {
  registry = registry.replace(
    '// @provider-imports-end',
    `${importLine}\n// @provider-imports-end`,
  );
  registry = registry.replace(
    '  // @provider-list-end',
    `  ${opts.id},\n  // @provider-list-end`,
  );
  await writeFile(registryPath, registry, 'utf8');
}

console.log(`Scaffolded provider "${opts.id}" (${opts.name}):
  1. Edit adapter:     src/providers/adapters/${opts.id}.js
  2. Edit unit tests:  test/adapters/${opts.id}.test.js
  3. Add brand logo:   assets/providers/${opts.id}.${opts.logo} (and credit it in assets/providers/SOURCES.md)
  4. Verify locally:   npm test && npm run check:providers
  5. Open a PR against orbit-search/people-search-evals!`);
