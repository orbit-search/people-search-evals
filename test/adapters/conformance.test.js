// Validation test ensuring every registered provider passes automated conformance, logo safety, and smoke checks.
import assert from 'node:assert/strict';
import test from 'node:test';
import { validateProviders } from '../../scripts/validate-providers.js';

test('all registered providers pass automated conformance, logo safety, and smoke checks', async () => {
  const errors = await validateProviders();
  assert.deepEqual(errors, []);
});
