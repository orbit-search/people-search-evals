#!/usr/bin/env node
// Automated conformance, asset safety, and smoke-test validator for all providers.
// Runs in CI on every PR and via `npm run check:providers`.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  firstProviderMatch,
  lookupCharge,
  lookupCost,
  matchFields,
  PROVIDER_LIST,
  providerResponses,
  providerSearchMethods,
} from '../src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTERS_DIR = path.join(ROOT, 'src', 'providers', 'adapters');
const LOGOS_DIR = path.join(ROOT, 'assets', 'providers');
const SOURCES_PATH = path.join(LOGOS_DIR, 'SOURCES.md');

const MAX_LOGO_BYTES = 256 * 1024;
const PNG_MAGIC = '89504e470d0a1a0a';
const UNSAFE_SVG = /<script|<foreignObject|javascript:|\bon\w+\s*=|(?:href|src)\s*=\s*["']https?:/i;
const LEGACY_ALWAYS_VISIBLE = new Set(['sixtyfour', 'pearch', 'exa']);

/** @param {string} raw @returns {boolean} */
function isHttpsUrl(raw) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export async function validateProviders() {
  /** @type {string[]} */
  const errors = [];

  const adapterFiles = (await readdir(ADAPTERS_DIR))
    .filter((file) => file.endsWith('.js'))
    .map((file) => file.slice(0, -3))
    .sort();
  const registeredIds = PROVIDER_LIST.map(({ id }) => id);
  const registeredSet = new Set(registeredIds);

  // 1. Every adapter file in src/providers/adapters/ must be registered.
  for (const fileId of adapterFiles) {
    if (!registeredSet.has(fileId)) {
      errors.push(`Unregistered adapter file: src/providers/adapters/${fileId}.js is not in src/providers/registry.js.`);
    }
  }

  // 2. Load logo attribution table.
  const sourcesText = await readFile(SOURCES_PATH, 'utf8').catch(() => '');

  // 3. Validate each registered provider.
  for (const def of PROVIDER_LIST) {
    const prefix = `[${def.id}]`;

    if (!adapterFiles.includes(def.id)) {
      errors.push(`${prefix} missing adapter module at src/providers/adapters/${def.id}.js.`);
    }

    if (!isHttpsUrl(def.directory.url)) {
      errors.push(`${prefix} directory.url must be a valid https:// URL.`);
    }
    if (!isHttpsUrl(def.pricing.url)) {
      errors.push(`${prefix} pricing.url must be a valid https:// URL.`);
    }

    if (def.routing === 'direct') {
      if (!def.envKey || !/^[A-Z][A-Z0-9_]+$/.test(def.envKey)) {
        errors.push(`${prefix} direct provider must declare an uppercase envKey (e.g. MYPROVIDER_API_KEY).`);
      }
      if (!LEGACY_ALWAYS_VISIBLE.has(def.id) && def.hideWhenUnconfigured !== true) {
        errors.push(`${prefix} direct provider must set hideWhenUnconfigured: true so it stays hidden until credentials are provisioned.`);
      }
    }

    // Logo asset safety & presence.
    const ext = def.logoExt ?? 'png';
    if (ext !== 'png' && ext !== 'svg') {
      errors.push(`${prefix} logoExt must be "png" or "svg" (got "${ext}").`);
    } else {
      const logoFile = `${def.id}.${ext}`;
      const logoPath = path.join(LOGOS_DIR, logoFile);
      try {
        const asset = await readFile(logoPath);
        if (asset.byteLength === 0 || asset.byteLength > MAX_LOGO_BYTES) {
          errors.push(`${prefix} logo assets/providers/${logoFile} must be between 1 B and ${MAX_LOGO_BYTES} B.`);
        } else if (ext === 'png') {
          if (asset.subarray(0, 8).toString('hex') !== PNG_MAGIC) {
            errors.push(`${prefix} logo assets/providers/${logoFile} is not a valid PNG file.`);
          }
        } else {
          const svg = asset.toString('utf8');
          if (!/<svg\b/i.test(svg)) {
            errors.push(`${prefix} logo assets/providers/${logoFile} does not contain an <svg> root element.`);
          }
          if (UNSAFE_SVG.test(svg)) {
            errors.push(`${prefix} logo assets/providers/${logoFile} contains forbidden SVG constructs (scripts, event handlers, foreignObject, or external URLs).`);
          }
        }
        if (!sourcesText.includes(`| ${logoFile} |`)) {
          errors.push(`${prefix} logo ${logoFile} must be attributed in assets/providers/SOURCES.md.`);
        }
      } catch {
        errors.push(`${prefix} missing self-hosted logo at assets/providers/${logoFile}.`);
      }
    }

    // Capability matrix parity.
    const methods = providerSearchMethods(def.id).filter((m) => m.supported).map((m) => m.id).sort();
    const expected = [...def.supportedInputs].sort();
    if (JSON.stringify(methods) !== JSON.stringify(expected)) {
      errors.push(`${prefix} providerSearchMethods() mismatch with supportedInputs.`);
    }

    // Smoke-test scoring & match hooks on empty/minimal inputs so malformed adapters cannot crash runtime.
    try {
      const contact = { type: def.supportedInputs[0], value: 'Ada Lovelace' };
      firstProviderMatch(def.id, contact, {}, 200);
      lookupCharge(new URL('https://example.invalid/test'), new Headers(), {});
      lookupCost(def.id, 'no_match', undefined, undefined, contact.type);
      lookupCost(def.id, 'matched', undefined, undefined, contact.type);
      matchFields({ provider: def.id, contact }, {});
      providerResponses([{ provider: def.id, contact, responseProfile: {} }]);
    } catch (error) {
      errors.push(`${prefix} threw during smoke test: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = await validateProviders();
  if (errors.length) {
    console.error(`Provider validation failed with ${errors.length} issue(s):\n`);
    for (const issue of errors) console.error(`  - ${issue}`);
    process.exit(1);
  }
  console.log(`Validated ${PROVIDER_LIST.length} providers (adapters, logos, pricing, security, smoke checks): OK`);
}
