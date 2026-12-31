import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

test('CLI rejects a missing or old runtime without running its scripts', (t) => {
  const ui = mkdtempSync(join(tmpdir(), 'windhawk-check-'));
  t.after(() => rmSync(ui, { recursive: true, force: true }));
  const app = join(ui, 'resources', 'app');
  const clangd = join(app, 'extensions', 'clangd');
  const check = () =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('./check-dependencies.mjs', import.meta.url)),
        '--runtime',
        ui,
      ],
      { encoding: 'utf8' },
    );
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
