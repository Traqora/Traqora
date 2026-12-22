#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const MIN_NODE = [20, 19, 0];
const MIN_NPM = [10, 8, 2];
const MAX_NPM_MAJOR = 12;

function versionParts(value) {
  const match = /(?:^|v)(\d+)\.(\d+)\.(\d+)/.exec(value);
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(left, right) {
  for (let index = 0; index < right.length; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function parseEnvFile(contents) {
  const values = {};
  for (const line of contents.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;

    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    values[match[1]] = value;
  }
  return values;
}

function validateLocalConfig(env) {
  const missing = [];
  const invalid = [];
  const checks = {
    DATABASE_URL: (value) => {
      if (/^sqlite:/i.test(value)) return value.length > 'sqlite:'.length;
      try {
        const url = new URL(value);
        return ['postgres:', 'postgresql:'].includes(url.protocol) && Boolean(url.hostname);
      } catch {
        return false;
      }
    },
    REDIS_URL: (value) => {
      try {
        const url = new URL(value);
        return ['redis:', 'rediss:'].includes(url.protocol) && Boolean(url.hostname);
      } catch {
        return false;
      }
    },
    JWT_SECRET: (value) => value.length >= 32,
    JWT_REFRESH_SECRET: (value) => value.length >= 32,
    ADMIN_API_KEY: (value) => value.length >= 12,
    ENCRYPTION_KEY: (value) => value.length >= 32,
  };

  for (const [name, check] of Object.entries(checks)) {
    const value = env[name];
    if (typeof value !== 'string' || value.trim() === '') {
      missing.push(name);
    } else if (!check(value)) {
      invalid.push(name);
    }
  }

  return { missing, invalid };
}

function readEnvFile(filePath) {
  try {
    return parseEnvFile(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function hasBinary(name) {
  const binary = process.platform === 'win32' ? `${name}.cmd` : name;
  return [
    path.join(PROJECT_ROOT, 'node_modules', '.bin', binary),
    path.join(PROJECT_ROOT, 'packages/backend/node_modules/.bin', binary),
    path.join(PROJECT_ROOT, 'packages/client/node_modules/.bin', binary),
  ].some((candidate) => fs.existsSync(candidate));
}

function runCheck() {
  let failed = false;
  const report = (state, message) => {
    console.log(`${state} ${message}`);
    if (state === 'FAIL') failed = true;
  };

  const nodeVersion = versionParts(process.versions.node);
  if (nodeVersion && compareVersions(nodeVersion, MIN_NODE) >= 0) {
    report('PASS', `Node.js ${process.versions.node}`);
  } else {
    report('FAIL', 'Node.js >=20.19.0 is required (.nvmrc pins 20.19.0).');
  }

  const npmResult = spawnSync('npm', ['--version'], { encoding: 'utf8' });
  const npmVersion = npmResult.status === 0 ? versionParts(npmResult.stdout.trim()) : null;
  if (npmVersion && compareVersions(npmVersion, MIN_NPM) >= 0 && npmVersion[0] < MAX_NPM_MAJOR) {
    report('PASS', `npm ${npmResult.stdout.trim()}`);
  } else {
    report('FAIL', 'npm >=10.8.2 and <12 is required (packageManager pins npm@10.8.2).');
  }

  const missingBinaries = ['jest', 'next', 'ts-node-dev'].filter((name) => !hasBinary(name));
  if (missingBinaries.length === 0) {
    report('PASS', 'workspace dependencies are installed');
  } else {
    report('FAIL', `missing workspace dependencies: ${missingBinaries.join(', ')} (run npm ci)`);
  }

  const env = {
    ...readEnvFile(path.join(PROJECT_ROOT, '.env')),
    ...readEnvFile(path.join(PROJECT_ROOT, 'packages/backend/.env')),
    ...process.env,
  };
  const config = validateLocalConfig(env);
  if (config.missing.length === 0 && config.invalid.length === 0) {
    report('PASS', 'required local configuration is present and valid');
  } else {
    const details = [];
    if (config.missing.length > 0) details.push(`missing: ${config.missing.join(', ')}`);
    if (config.invalid.length > 0) details.push(`invalid: ${config.invalid.join(', ')}`);
    report('FAIL', `required local configuration ${details.join('; ')}`);
  }

  const compose = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' });
  if (compose.status === 0) {
    const composeConfig = spawnSync('docker', ['compose', 'config', '--quiet'], {
      cwd: PROJECT_ROOT,
      stdio: 'ignore',
    });
    if (composeConfig.status === 0) {
      report('PASS', 'Docker Compose configuration is valid');
    } else {
      report('FAIL', 'Docker Compose configuration is invalid (run docker compose config for details).');
    }
  } else {
    report('WARN', 'Docker Compose is unavailable; PostgreSQL and Redis must be started manually.');
  }

  return failed ? 1 : 0;
}

if (require.main === module) {
  try {
    process.exitCode = runCheck();
  } catch (error) {
    console.error(`FAIL local environment check could not complete: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { parseEnvFile, validateLocalConfig, runCheck };