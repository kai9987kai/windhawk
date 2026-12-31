// The checksums are computed over exact, unmodified files from the archives
// listed in portable-inputs.json. All paths use "/" and are case-sensitive.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const pins = JSON.parse(
  readFileSync(new URL('./portable-inputs.json', import.meta.url), 'utf8'),
);
const buffer = Buffer.alloc(1024 * 1024);

function digestFile(path) {
  assert.ok(lstatSync(path).isFile(), 'Expected a regular file ' + path);
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    let bytes;
    while ((bytes = readSync(fd, buffer, 0, buffer.length, null))) {
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function inventory(root, omit) {
  const files = new Map();
  function visit(prefix) {
    const full = join(root, prefix);
    assert.ok(
      lstatSync(full).isDirectory(),
      'Expected a real directory ' + full,
    );
    for (const item of readdirSync(full, { withFileTypes: true })) {
      const name = prefix + item.name;
      if (item.isDirectory()) {
        if (name !== omit) visit(name + '/');
      } else {
        assert.ok(item.isFile(), 'Unexpected linked or special file ' + name);
        files.set(name, digestFile(join(root, name)));
      }
    }
  }
  visit('');
  return files;
}

// Hash UTF-8 filename, NUL, lowercase SHA-256 and LF in filename byte order.
export function treeHash(files) {
  const hash = createHash('sha256');
  const keys = [...files.keys()].sort((a, b) =>
    Buffer.compare(Buffer.from(a), Buffer.from(b)),
  );
  for (const key of keys) hash.update(`${key}\0${files.get(key)}\n`);
  return hash.digest('hex');
}

export function verifyWorkbench(ui, version, pin) {
  assert.equal(version, pins.vscodiumVersion, 'Unreviewed VSCodium release');
  assert.equal(pin, pins.electronVersion, 'Unreviewed Electron release');
  // The Windhawk extension is built and checked separately. No other
  // third-party extension, script or runtime file is exempt from this digest.
  const exe = digestFile(join(ui, 'VSCodium.exe'));
  const platform = Object.values(pins.architectures).find(
    (entry) => entry.exeSha256 === exe,
  );
  assert.ok(platform, 'Expected the pinned Electron executable for VSCodium');
  const files = inventory(ui, 'resources/app/extensions/windhawk');
  assert.equal(
    files.size,
    platform.editorFiles,
    'Unexpected VSCodium file count',
  );
  assert.equal(
    treeHash(files),
    platform.editorTreeSha256,
    'VSCodium files differ from the reviewed archives',
  );
  console.log(`Verified ${files.size} VSCodium, Electron and clangd files.`);
  return pins.electronVersion;
}

export function verifyToolchain(root) {
  const compiler = inventory(join(root, 'Compiler'));
  assert.equal(
    compiler.size,
    pins.compilerFiles,
    'Unexpected compiler file count',
  );
  assert.equal(
    treeHash(compiler),
    pins.compilerTreeSha256,
    'Compiler differs from the reviewed archive',
  );
  const support = new Map();
  for (const name of ['windhawk-x64-helper.exe', 'command-line.txt']) {
    support.set(name, digestFile(join(root, name)));
  }
  const engine = inventory(join(root, 'Engine'));
  for (const [name, digest] of engine) {
    const [version, ...rest] = name.split('/');
    assert.equal(version, pins.upstreamVersion, 'Unexpected engine folder');
    const path = rest.join('/');
    // The seven locally built files are covered by check-native-release.ps1.
    if (
      path === 'engine.ini' ||
      /^(?:32|64|arm64)\/windhawk\.(?:dll|lib)$/.test(path)
    )
      continue;
    support.set('Engine/' + name, digest);
  }
  assert.equal(
    support.size,
    pins.supportFiles,
    'Unexpected runtime support file count',
  );
  assert.equal(
    treeHash(support),
    pins.supportTreeSha256,
    'Runtime support files differ from the reviewed archive',
  );
  console.log(
    `Verified ${compiler.size} compiler files and ${support.size} runtime support files.`,
  );
}

// The installer owns the program tree. It must leave user Data alone.
export function compareInstallation(staging, installed) {
  const expected = inventory(staging, 'Data');
  const actual = inventory(installed, 'Data');
  assert.ok(expected.size, 'Empty staging tree');
  for (const [file, hash] of expected) {
    assert.equal(actual.get(file), hash, 'Missing or changed file ' + file);
  }
  for (const file of actual.keys()) {
    assert.ok(expected.has(file), 'Unexpected installed file ' + file);
  }
  return { files: actual.size, sha256: treeHash(actual) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 3 && args[0] === '--compare') {
    const result = compareInstallation(resolve(args[1]), resolve(args[2]));
    console.log(`Matched ${result.files} installed files, SHA-256 ${result.sha256}.`);
  } else {
    assert.ok(args.length === 1 && args[0], 'Pass the prepared portable root');
    verifyToolchain(resolve(args[0]));
  }
}
