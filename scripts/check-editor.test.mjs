import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkEditorBinary, selectEditor } from './check-editor.mjs';

const pin = '45.8.3';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'windhawk editor '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Header-only samples with no machine code. The real binaries are checked
// during the two Windows extension builds and portable installation.
function header(file, machine, version) {
  const isDll = file.endsWith('.node');
  const buffer = Buffer.alloc(256);
  buffer.write('MZ');
  buffer.writeUInt32LE(128, 60);
  buffer.write('PE\0\0', 128);
  buffer.writeUInt16LE(machine, 132);
  buffer.writeUInt16LE(isDll ? 0x2002 : 2, 150);
  mkdirSync(dirname(file), { recursive: true });
  const token = Buffer.from(version ? `Electron/${version}\0` : '');
  writeFileSync(file, Buffer.concat([buffer, token]));
  return file;
}

test('requires a launcher-compatible filename and prefers VSCodium', (t) => {
  const dir = fixture(t);
  header(join(dir, 'electron.exe'), 0x8664, pin);
  assert.throws(() => selectEditor(dir), /Missing VSCodium/);
  const fallback = header(join(dir, 'Code.exe'), 0x8664, pin);
  assert.equal(selectEditor(dir), fallback);
  const preferred = header(join(dir, 'VSCodium.exe'), 0x8664, pin);
  assert.equal(selectEditor(dir), preferred);
});

test('rejects invalid files and missing, stale or contradictory Electron versions', async (t) => {
  const dir = fixture(t);
  const file = join(dir, 'Code.exe');
  writeFileSync(file, 'not an editor');
  await assert.rejects(checkEditorBinary(file, pin), /Invalid Windows/);
  for (const version of [null, '19.1.8', '43.7.7', pin + '\0Electron/19.1.8']) {
    header(file, 0x8664, version);
    await assert.rejects(
      checkEditorBinary(file, pin),
      /Expected embedded Electron/,
    );
  }
});

test('reads a version string spanning two input chunks', async (t) => {
  const dir = fixture(t);
  const file = header(join(dir, 'Code.exe'), 0x8664, null);
  appendFileSync(file, Buffer.alloc(1024 * 1024 - 256 - 10));
  appendFileSync(file, `Electron/${pin}\0`);
  assert.equal(await checkEditorBinary(file, pin), 'x64');
});

for (const [arch, machine] of [
  ['x64', 0x8664],
  ['arm64', 0xaa64],
]) {
  test(`checks both packaged native modules against the ${arch} editor`, async (t) => {
    const dir = fixture(t);
    const editor = header(join(dir, 'VSCodium.exe'), machine, pin);
    const lock = join(dir, 'dist/fs-ext/build/Release/fs_ext.node');
    const registry = join(dir, `prebuilds/win32-${arch}/node.napi.node`);
    const mismatch = machine === 0xaa64 ? 0x8664 : 0xaa64;
    header(lock, machine);
    await assert.rejects(checkEditorBinary(editor, pin, dir), /ENOENT/);
    header(registry, machine);
    assert.equal(await checkEditorBinary(editor, pin, dir), arch);
    for (const file of [lock, registry]) {
      header(file, mismatch);
      await assert.rejects(
        checkEditorBinary(editor, pin, dir),
        /architecture mismatch/,
      );
      header(file, machine);
    }
  });
}
