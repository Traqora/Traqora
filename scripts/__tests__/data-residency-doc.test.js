const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DOC_PATH = path.join(REPO_ROOT, 'docs', 'privacy', 'DATA_RESIDENCY_OBLIGATIONS.md');

test('DATA_RESIDENCY_OBLIGATIONS.md maps service locations and launch/expansion markets', () => {
  assert.equal(fs.existsSync(DOC_PATH), true, 'Data residency doc must exist');
  const content = fs.readFileSync(DOC_PATH, 'utf8');

  for (const required of [
    'Service & Provider Data Location Inventory',
    'Launch & Expansion Market Residency Constraints',
    'Amadeus',
    'Stripe',
    'Stellar / Soroban',
    'EU / EEA',
    'United Kingdom',
    'United States',
    'Nigeria',
    'Canada',
    'Singapore',
  ]) {
    assert.ok(content.includes(required), `Missing required entry: ${required}`);
  }
});
