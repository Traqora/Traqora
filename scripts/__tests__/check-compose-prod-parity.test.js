'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkComposeProdParity } = require('../check-compose-prod-parity');

const ROOT = path.join(__dirname, '..', '..');

describe('compose prod parity', () => {
  it('gates the local backend on healthy database and cache dependencies', () => {
    const text = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
    const serviceBlock = (name) => {
      const start = text.search(new RegExp(`^  ${name}:`, 'm'));
      assert.notEqual(start, -1, `missing ${name} service`);
      const rest = text.slice(start + 1);
      const next = rest.search(/^  [A-Za-z0-9_-]+:/m);
      return text.slice(start, next === -1 ? undefined : start + 1 + next);
    };

    for (const name of ['db', 'redis']) {
      assert.match(serviceBlock(name), /healthcheck:/);
      assert.match(serviceBlock('backend'), new RegExp(`${name}:\\s*\\n\\s+condition: service_healthy`));
    }
  });

  it('accepts docker-compose.prod.yml', () => {
    const result = checkComposeProdParity(path.join(ROOT, 'docker-compose.prod.yml'));
    assert.equal(result.ok, true, result.errors.join('; '));
  });

  it('fails when a production compose publishes database ports', () => {
    const tmp = path.join(os.tmpdir(), `compose-prod-${Date.now()}.yml`);
    fs.writeFileSync(
      tmp,
      `
services:
  api:
    environment:
      - NODE_ENV=production
      - JWT_SECRET=\${JWT_SECRET}
    healthcheck:
      test: ["CMD", "true"]
  frontend:
    environment:
      - NODE_ENV=production
    healthcheck:
      test: ["CMD", "true"]
  postgres:
    ports:
      - "5432:5432"
    healthcheck:
      test: ["CMD", "true"]
  redis:
    healthcheck:
      test: ["CMD", "true"]
`,
    );
    const result = checkComposeProdParity(tmp);
    fs.unlinkSync(tmp);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /postgres.*host ports/.test(error)));
  });
});
