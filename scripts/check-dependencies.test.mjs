import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkLock,
  checkRuntime,
  checkTrackedFiles,
} from './check-dependencies.mjs';

const pin = '45.8.3';
const manifest = {
  name: 'demo',
  version: '1.0.0',
  dependencies: { demo: '^2.0.0' },
};
const runtime = { devDependencies: { electron: pin } };

function fixture() {
  return {
    lockfileVersion: 3,
    packages: {
      '': structuredClone(manifest),
      'node_modules/demo': {
        version: '2.0.0',
        resolved: 'https://registry.npmjs.org/demo/-/demo-2.0.0.tgz',
        integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
      },
    },
  };
}

test('accepts complete v3 locks, rejects missing entries and drift', () => {
  const lock = fixture();
  assert.equal(checkLock(manifest, lock), 1);
  assert.throws(() => checkLock(manifest, {}), /v3/);
  assert.throws(
    () => checkLock({ ...manifest, version: '2' }, lock),
    /version/,
  );
  delete lock.packages['node_modules/demo'];
  assert.throws(() => checkLock(manifest, lock), /Missing locked dependency/);
});

test('checks nested and optional tarballs for registry origin and integrity format', () => {
  for (const override of [
    { resolved: 'https://registry.npmjs.org.invalid/demo.tgz' },
    { resolved: 'file:other-package' },
    { integrity: 'sha512-invalid' },
    { version: undefined },
    { version: [] },
    { resolved: ['https://registry.npmjs.org/demo/-/demo-2.0.0.tgz'] },
    { integrity: ['sha512-' + Buffer.alloc(64).toString('base64')] },
  ]) {
    const lock = fixture();
    lock.packages['node_modules/demo/node_modules/other'] = {
      ...lock.packages['node_modules/demo'],
      optional: true,
      ...override,
    };
    assert.throws(() => checkLock(manifest, lock), /SHA-512/);
  }
});

test('generated modules, staging and installers stay outside the tracked tree', () => {
  checkTrackedFiles([
    'src/vscode-windhawk-ui/package-lock.json',
    'artifacts/installer-build/build_custom_portable.ps1',
  ]);
  for (const file of [
    'node_modules/lib/index.js',
    'src/vscode-windhawk-ui/node_modules/demo/package.json',
    'src/vscode-windhawk/webview/main.js',
    'src/vscode-windhawk-ui/.nx/state',
    'src/vscode-windhawk/dist/index.js',
    'artifacts/portable-build/staging/UI/resources/app/package.json',
    'artifacts/windhawk-custom-portable-installer.EXE',
  ]) {
    assert.throws(() => checkTrackedFiles([file]), /Generated/);
  }
});

test('accepts the matching audited target and supported dependency lower bounds', () => {
  checkRuntime(runtime, null, pin);
  checkRuntime(
    { ...runtime, dependencies: { cookie: '^0.7.0', xml2js: '~0.5.0' } },
    { devDependencies: { esbuild: '0.25.0' } },
    pin,
  );
});

test('rejects mismatched, ambiguous and retired Electron declarations', () => {
  for (const electron of [
    undefined,
    '^45.8.3',
    '19.1.8',
    '45.8.2',
    '46.0.0',
    [pin],
  ]) {
    assert.throws(
      () => checkRuntime({ dependencies: { electron } }, null, pin),
      /Electron/,
    );
  }
  assert.throws(
    () =>
      checkRuntime(
        { ...runtime, dependencies: { electron: '19.1.8' } },
        null,
        pin,
      ),
    /Electron/,
  );
  assert.throws(
    () =>
      checkRuntime({ dependencies: { electron: '19.1.8' } }, null, '19.1.8'),
    /Electron/,
  );
});

test('rejects vulnerable and ambiguous ranges even in optional manifests', () => {
  for (const cookie of [
    '^0.4.0',
    '0.6.99',
    '*',
    '0.7.0-beta.1',
    '0.7.0 || 0.1.0',
    '01.0.0',
    ['1.0.0'],
  ]) {
    assert.throws(
      () =>
        checkRuntime(
          { ...runtime, optionalDependencies: { cookie } },
          null,
          pin,
        ),
      /cookie/,
    );
  }
  assert.throws(
    () =>
      checkRuntime(
        { ...runtime, dependencies: { xml2js: '^0.4.17' } },
        null,
        pin,
      ),
    /xml2js/,
  );
  assert.throws(
    () =>
      checkRuntime(runtime, { devDependencies: { esbuild: '^0.14.13' } }, pin),
    /esbuild/,
  );
});

// The fixture contains JSON and the standalone checker only. The checker gets
// read access to the temporary directory and no permission to run children.
function runtimeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'windhawk audit '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ui = join(root, 'UI');
  const app = join(ui, 'resources', 'app');
  const clangd = join(app, 'extensions', 'clangd');
  const extension = join(root, 'src', 'vscode-windhawk');
  const scripts = join(root, 'scripts');
  const entry = join(scripts, 'check-dependencies.mjs');
  mkdirSync(scripts);
  mkdirSync(extension, { recursive: true });
  for (const file of [
    'check-dependencies.mjs',
    'check-portable-inputs.mjs',
    'portable-inputs.json',
  ]) {
    copyFileSync(
      fileURLToPath(new URL(file, import.meta.url)),
      join(scripts, file),
    );
  }
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'fixture', version: '1.0.0', ...runtime },
      'node_modules/electron': {
        version: pin,
        resolved: `https://registry.npmjs.org/electron/-/electron-${pin}.tgz`,
        integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
      },
    },
  };
  const lockPath = join(extension, 'package-lock.json');
  writeFileSync(
    join(extension, 'package.json'),
    JSON.stringify(lock.packages['']),
  );
  writeFileSync(lockPath, JSON.stringify(lock));
  function check(script = entry) {
    const result = spawnSync(
      process.execPath,
      ['--permission', `--allow-fs-read=${root}`, script, '--runtime', ui],
      { encoding: 'utf8', cwd: root, timeout: 15000 },
    );
    assert.ifError(result.error);
    return result;
  }
  return { root, app, clangd, scripts, lock, lockPath, check };
}

test('editor metadata alone cannot claim the pinned workbench', (t) => {
  const { root, app, check } = runtimeFixture(t);
  mkdirSync(app, { recursive: true });
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      name: 'VSCodium',
      version: '1.143.17232',
    }),
  );
  writeFileSync(join(root, 'UI', 'VSCodium.exe'), 'Not the reviewed runtime');
  const bad = check();
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /pinned Electron executable/);
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      name: 'VSCodium',
      version: '1.143.17232',
      devDependencies: { electron: '43.7.7' },
    }),
  );
  const old = check();
  assert.equal(old.status, 1);
  assert.match(old.stderr, /Expected Electron 45/);
});

test('CLI rejects a missing or old runtime without running its scripts', (t) => {
  const { app, clangd, check } = runtimeFixture(t);
  assert.equal(check().status, 1);
  mkdirSync(clangd, { recursive: true });
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      devDependencies: {
        electron: '19.1.8',
        cookie: '^0.4.0',
        xml2js: '^0.4.17',
      },
    }),
  );
  writeFileSync(
    join(clangd, 'package.json'),
    JSON.stringify({ devDependencies: { esbuild: '^0.14.13' } }),
  );
  const invalid = check();
  assert.equal(invalid.status, 1);
  for (const name of ['Electron', 'cookie', 'xml2js', 'esbuild'])
    assert.ok(invalid.stderr.includes(name));
});

test('CLI checks the extension lock before trusting a matching runtime declaration', (t) => {
  const { app, lock, lockPath, check } = runtimeFixture(t);
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify(runtime));
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /Runtime manifest checks passed/);

  const record = lock.packages['node_modules/electron'];
  record.version = '19.1.8';
  writeFileSync(lockPath, JSON.stringify(lock));
  const drift = check();
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /Electron/);

  record.version = pin;
  const resolved = record.resolved;
  record.resolved = resolved.replace(pin, '19.1.8');
  writeFileSync(lockPath, JSON.stringify(lock));
  const wrongArchive = check();
  assert.equal(wrongArchive.status, 1);
  assert.match(wrongArchive.stderr, /Electron/);

  record.resolved = resolved;
  record.integrity = '';
  writeFileSync(lockPath, JSON.stringify(lock));
  const incomplete = check();
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, /SHA-512/);
});

test('only a genuinely absent clangd directory is optional', (t) => {
  const { app, clangd, check } = runtimeFixture(t);
  mkdirSync(join(app, 'extensions'), { recursive: true });
  writeFileSync(join(app, 'package.json'), '\uFEFF' + JSON.stringify(runtime));
  assert.equal(check().status, 0);
  mkdirSync(clangd);
  const missing = check();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /clangd/);
  const file = join(clangd, 'package.json');
  for (const content of ['{', 'null', '[]', '{"dependencies":false}']) {
    writeFileSync(file, content);
    assert.equal(check().status, 1, content);
  }
  writeFileSync(file, JSON.stringify({ dependencies: { esbuild: '^0.25.0' } }));
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);
});

test('malformed dependency groups cannot hide additional declarations', () => {
  for (const dependencies of [null, 0, false, [], 'invalid']) {
    assert.throws(
      () => checkRuntime({ ...runtime, dependencies }, null, pin),
      /dependencies/,
    );
    assert.throws(
      () => checkRuntime(runtime, { optionalDependencies: dependencies }, pin),
      /optionalDependencies/,
    );
  }
});

test('the same lower bounds apply to both runtime manifests in every dependency group', () => {
  for (const field of [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
  ]) {
    for (const name of ['cookie', 'xml2js', 'esbuild']) {
      const deps = { [field]: { [name]: '0.1.0' } };
      const app = { [field]: { electron: pin, ...deps[field] } };
      assert.throws(() => checkRuntime(app, null, pin), new RegExp(name));
      assert.throws(() => checkRuntime(runtime, deps, pin), new RegExp(name));
    }
  }
});

test('rejects a linked component even if its target has a valid manifest', (t) => {
  const { root, app, clangd, check } = runtimeFixture(t);
  mkdirSync(join(app, 'extensions'), { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify(runtime));
  const other = join(root, 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'package.json'), '{}');
  symlinkSync(other, clangd, process.platform === 'win32' ? 'junction' : 'dir');
  const invalid = check();
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Expected a directory: .*clangd/);
});

test('invoking the checker through a directory link still runs the checks', (t) => {
  const { root, scripts, check } = runtimeFixture(t);
  const alias = join(root, 'linked scripts');
  symlinkSync(
    scripts,
    alias,
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const invalid = check(join(alias, 'check-dependencies.mjs'));
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /ENOENT/);
});
