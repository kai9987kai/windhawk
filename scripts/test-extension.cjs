// Run the actual production bundle under the locked Electron runtime.
// The stub implements only the VS Code calls before the environment guard.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '../src/vscode-windhawk');
const manifest = require(path.join(project, 'package.json'));

async function testBundle() {
  const [electron, bundle = project] = process.argv.slice(2);
  assert.ok(electron, 'Pass the path to the locked Electron executable');
  const { checkEditorBinary } = await import('./check-editor.mjs');
  const arch = await checkEditorBinary(
    electron,
    manifest.devDependencies.electron,
    bundle,
  );
  console.log(
    `Verified the ${arch} editor and both native module architectures.`,
  );
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'windhawk extension '));
  try {
    const fixture = path.join(temp, 'windhawk');
    fs.mkdirSync(fixture);
    for (const entry of ['package.json', 'dist', 'prebuilds']) {
      fs.cpSync(path.join(bundle, entry), path.join(fixture, entry), {
        recursive: true,
      });
    }
    const mock = path.join(fixture, 'node_modules/vscode');
    fs.mkdirSync(mock, { recursive: true });
    fs.writeFileSync(
      path.join(mock, 'index.js'),
      `
      exports.env = { language: 'en' };
      exports.extensions = { getExtension: () => ({ packageJSON: require('../../package.json') }) };
      exports.window = { showErrorMessage: text => exports.message = text };
    `,
    );
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    delete env.WINDHAWK_UI_PATH;
    delete env.NODE_PATH;
    const child = spawnSync(path.resolve(electron), [__filename], {
      cwd: fixture,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 45000,
    });
    assert.ifError(child.error);
    process.stdout.write(child.stdout);
    process.stderr.write(
      child.stderr
        .split('\n')
        .map((line) => line.slice(0, 500))
        .join('\n'),
    );
    assert.equal(child.status, 0, 'Isolated extension smoke test failed');
    assert.match(child.stdout, /Verified packaged extension/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (!process.versions.electron) {
  testBundle().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
} else {
  assert.equal(process.versions.electron, manifest.devDependencies.electron);
  const root = process.cwd();
  const extension = require(path.join(root, 'dist/extension.js'));
  const vscode = require(path.join(root, 'node_modules/vscode'));
  assert.equal(typeof extension.activate, 'function');
  extension.activate({});
  assert.match(vscode.message, /Unsupported environment/);

  const prebuild = path.join(
    root,
    'prebuilds',
    'win32-' + process.arch,
    'node.napi.node',
  );
  const binding = path.join(root, 'dist/fs-ext/build/Release/fs_ext.node');
  assert.ok(
    require.cache[prebuild],
    'Registry binding was not loaded from this package',
  );
  assert.ok(
    require.cache[binding],
    'Native INI file locking was not loaded from this package',
  );
  const lock = require(path.join(root, 'dist/fs-ext/fs-ext.js'));
  const file = path.join(root, 'settings.ini');
  const fd = fs.openSync(file, 'w+');
  try {
    for (const mode of ['ex', 'sh']) {
      lock.flockSync(fd, mode);
      lock.flockSync(fd, 'un');
    }
  } finally {
    fs.closeSync(fd);
  }
  console.log(
    `Verified packaged extension, registry binding and file locks under Electron ${process.versions.electron} (${process.arch}, ABI ${process.versions.modules}).`,
  );
}
