const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DOC_PATH = path.join(
  REPO_ROOT,
  'docs',
  'privacy',
  'PRIVACY_INCIDENT_NOTIFICATION_WORKFLOW.md',
);

test('PRIVACY_INCIDENT_NOTIFICATION_WORKFLOW.md defines ownership, evidence, deadlines, and approvals', () => {
  assert.equal(fs.existsSync(DOC_PATH), true);
  const content = fs.readFileSync(DOC_PATH, 'utf8');
  for (const required of [
    'Incident Ownership & Roles',
    'Decision Evidence Checklist',
    'Statutory Notification Deadlines',
    'Within 72 hours',
    'Customer Communication Approval Steps',
    'DPO',
    'Legal Counsel',
  ]) {
    assert.ok(content.includes(required), `Missing required workflow element: ${required}`);
  }
});
