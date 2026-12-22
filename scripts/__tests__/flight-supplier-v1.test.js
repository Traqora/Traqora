'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const decision = fs.readFileSync(path.join(root, 'docs/FLIGHT_SUPPLIER_V1.md'), 'utf8');
const factory = fs.readFileSync(path.join(root, 'packages/backend/src/services/flightSearchService.ts'), 'utf8');

test('records Amadeus as the external v1 supplier and limits the scope to search/status', () => {
  assert.match(decision, /Amadeus Self-Service is the first external flight supplier/);
  assert.match(factory, /new AmadeusFlightDataProvider\(\)/);
  assert.match(factory, /name: 'amadeus'/);
  assert.match(decision, /does not create, hold, ticket, change, or cancel bookings/);
});

test('documents sandbox configuration, commercial prerequisites, and safe smoke command', () => {
  assert.match(decision, /AMADEUS_CLIENT_ID/);
  assert.match(decision, /AMADEUS_CLIENT_SECRET/);
  assert.match(decision, /https:\/\/test\.api\.amadeus\.com/);
  assert.match(decision, /production credentials\/approval/);
  assert.match(decision, /npm run smoke:providers --workspace=packages\/backend/);
});