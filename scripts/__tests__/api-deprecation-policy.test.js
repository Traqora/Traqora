const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DOC_PATH = path.join(REPO_ROOT, 'docs', 'api', 'DEPRECATION_AND_COMPATIBILITY_POLICY.md');

test('DEPRECATION_AND_COMPATIBILITY_POLICY.md defines lifecycle, notice period, checks, and removal criteria', () => {
  assert.equal(fs.existsSync(DOC_PATH), true);
  const content = fs.readFileSync(DOC_PATH, 'utf8');
  for (const required of [
    'Version Support Lifecycle',
    'Deprecation Notice Period & Headers',
    '90 days',
    'Sunset',
    'Backward-Compatibility Rules',
    'Removal Criteria',
    'v1-journey-contract.test.ts',
  ]) {
    assert.ok(content.includes(required), `Missing policy requirement: ${required}`);
  }
});
