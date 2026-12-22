'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const rootPackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('root build and test commands cover every workspace and fail on missing scripts', () => {
  assert.equal(rootPackage.scripts.build, 'npm run build --workspaces');
  assert.equal(rootPackage.scripts.test, 'npm run test --workspaces');
  assert.doesNotMatch(rootPackage.scripts.build, /--if-present/);
  assert.doesNotMatch(rootPackage.scripts.test, /--if-present/);

  const packageRoot = path.join(root, 'packages');
  const workspaceManifests = fs.readdirSync(packageRoot)
    .map((directory) => path.join(packageRoot, directory, 'package.json'))
    .filter((manifest) => fs.existsSync(manifest))
    .map((manifest) => JSON.parse(fs.readFileSync(manifest, 'utf8')));

  assert.ok(workspaceManifests.length > 0);
  for (const workspace of workspaceManifests) {
    assert.ok(workspace.scripts?.build, `${workspace.name} must define build`);
    assert.ok(workspace.scripts?.test, `${workspace.name} must define test`);
  }
});

test('check:v1 runs the full workspace build before the full workspace test suite', () => {
  assert.equal(rootPackage.scripts['check:v1'], 'npm run build && npm test');
});

test('npm workspace commands return failure when any workspace check fails', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'traqora-workspaces-'));
  try {
    fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({
      private: true,
      workspaces: ['packages/*'],
    }));
    for (const [name, script] of [
      ['passing', 'node -e "process.exit(0)"'],
      ['failing', 'node -e "process.exit(1)"'],
    ]) {
      const directory = path.join(fixture, 'packages', name);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({
        name: `fixture-${name}`,
        version: '1.0.0',
        scripts: { 'check:fixture': script },
      }));
    }

    const npmExecPath = process.env.npm_execpath;
    const command = npmExecPath ? process.execPath : 'npm';
    const args = npmExecPath ? [npmExecPath] : [];
    const result = spawnSync(command, [...args, 'run', 'check:fixture', '--workspaces', '--prefix', fixture], {
      encoding: 'utf8',
    });

    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /fixture-failing/);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});