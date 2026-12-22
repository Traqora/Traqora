'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('production env example is distinct and contains fail-closed placeholders', () => {
  const local = read('env.example');
  const production = read('env.production.example');

  assert.match(local, /^NODE_ENV=development$/m);
  assert.match(local, /^DATABASE_URL=sqlite::memory:$/m);
  assert.match(production, /^NODE_ENV=production$/m);
  assert.match(production, /^DATABASE_URL=postgresql:\/\//m);
  assert.match(production, /^REDIS_URL=rediss:\/\//m);
  assert.match(production, /^JWT_SECRET=your-secret-change-in-production/m);
  assert.match(production, /^BOOKING_CONTRACT_ID=DEFAULT_ID$/m);
  assert.match(production, /Do not copy this file into a live/);
});

test('identity docs distinguish wallet account identity from passenger email', () => {
  const docs = read('docs/IDENTITY_AND_ACCOUNTS.md');

  assert.match(docs, /users\.walletAddress.*primary key/s);
  assert.match(docs, /passengers\.email.*not a user account identifier/s);
  assert.match(docs, /Email matching does not merge\s+accounts/);
  assert.match(docs, /email values in logs/);
});

test('local recovery docs warn before volume deletion and explain migrations', () => {
  const docs = read('docs/operations/LOCAL_RESET_RECOVERY.md');

  assert.match(docs, /Never run\s+destructive reset commands against staging or production/);
  assert.match(docs, /docker compose down --volumes/);
  assert.match(docs, /is destructive and cannot be undone without a\s+backup/);
  assert.match(docs, /npm run migration:run --workspace=packages\/backend/);
  assert.match(docs, /db:seed:dev/);
});