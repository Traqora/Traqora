const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DOC_PATH = path.join(REPO_ROOT, 'docs', 'architecture', 'PRICING_CALCULATION_OWNERSHIP.md');

test('PRICING_CALCULATION_OWNERSHIP.md documents component owners and investigation steps', () => {
  assert.equal(fs.existsSync(DOC_PATH), true, 'Pricing ownership doc must exist');
  const content = fs.readFileSync(DOC_PATH, 'utf8');

  const requiredSections = [
    'Price Component Ownership Matrix',
    'Non-Negotiable Ownership Invariants',
    'Discrepancy Investigation Runbook',
  ];
  for (const section of requiredSections) {
    assert.ok(content.includes(section), `Missing section: ${section}`);
  }

  const referencedPaths = [
    'packages/backend/src/services/supplierOfferStore.ts',
    'packages/backend/src/services/bookingOrchestrationService.ts',
    'packages/backend/src/services/itineraryRepricing.ts',
    'packages/backend/src/services/itinerarySnapshot.ts',
    'packages/client/lib/pricing/fare-breakdown.ts',
    'packages/client/lib/wallet-transaction.ts',
    'packages/backend/src/db/entities/Booking.ts',
  ];

  for (const relPath of referencedPaths) {
    assert.ok(content.includes(relPath), `Doc must specify owner file: ${relPath}`);
    assert.equal(
      fs.existsSync(path.join(REPO_ROOT, relPath)),
      true,
      `Referenced implementation file does not exist: ${relPath}`,
    );
  }
});
