// Static compatibility checks for the editor that app/ui_control.cpp selects.
// No package, DLL or executable in the inspected installation is run here.
import assert from 'node:assert/strict';
import {
  closeSync,
  createReadStream,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const architectures = new Map([
  [0x14c, 'ia32'],
  [0x8664, 'x64'],
  [0xaa64, 'arm64'],
]);

function peArchitecture(file, dll) {
  assert.ok(lstatSync(file).isFile(), `Expected an ordinary file at ${file}`);
  const fd = openSync(file, 'r');
  try {
    const dos = Buffer.alloc(64);
    const header = Buffer.alloc(24);
    assert.ok(
      readSync(fd, dos, 0, dos.length, 0) === dos.length &&
        dos.readUInt16LE(0) === 0x5a4d &&
        readSync(fd, header, 0, header.length, dos.readUInt32LE(60)) ===
          header.length &&
        header.readUInt32LE(0) === 0x4550,
      `Invalid Windows executable header at ${file}`,
    );
    const flags = header.readUInt16LE(22);
    assert.ok(
      flags & 2 && Boolean(flags & 0x2000) === dll,
      `Unexpected PE type at ${file}`,
    );
    const arch = architectures.get(header.readUInt16LE(4));
    assert.ok(arch, `Unsupported Windows architecture at ${file}`);
    return arch;
  } finally {
    closeSync(fd);
  }
}

export async function checkEditorBinary(file, pin, extension) {
  const arch = peArchitecture(file, false);
  // Electron's Chromium user agent contains "Electron/major.minor.patch".
  // Overlap the reads to handle tokens that span two chunks.
  let tail = Buffer.alloc(0);
  const versions = new Set();
  for await (const chunk of createReadStream(file, {
    highWaterMark: 1024 * 1024,
  })) {
    const block = Buffer.concat([tail, chunk]);
    let index = block.indexOf('Electron/');
    while (index !== -1) {
      const token = block.subarray(index, index + 64).toString('latin1');
      const match = /^Electron\/(\d+\.\d+\.\d+)[\s\0]/.exec(token);
      if (match) versions.add(match[1]);
      index = block.indexOf('Electron/', index + 1);
    }
    tail = block.subarray(-64);
  }
  assert.ok(
    versions.size === 1 && versions.has(pin),
    `Expected embedded Electron ${pin}, found ${[...versions].join(', ') || 'no version'} in ${file}`,
  );
  if (extension) {
    // fs-ext uses the Electron module ABI. A file built against stock
    // VSCodium can have the same CPU type and size as the correct binding.
    const pins = JSON.parse(
      readFileSync(new URL('./portable-inputs.json', import.meta.url), 'utf8'),
    );
    assert.equal(
      pin,
      pins.electronVersion,
      'Review the native module ABI for Electron ' + pin,
    );
    const expectedAbi = String(pins.electronAbi);
    for (const relative of [
      'dist/fs-ext/build/Release/fs_ext.node',
      `prebuilds/win32-${arch}/node.napi.node`,
    ]) {
      const module = join(extension, relative);
      assert.equal(
        peArchitecture(module, true),
        arch,
        `Editor architecture mismatch at ${module}`,
      );
      if (relative.endsWith('/fs_ext.node')) {
        const registrations = Array.from(
          readFileSync(module)
            .toString('latin1')
            .matchAll(/node_register_module_v(\d+)\0/g),
          (entry) => entry[1],
        );
        assert.deepEqual(
          [...new Set(registrations)],
          [expectedAbi],
          `File locking binding requires Electron ABI ${expectedAbi} at ${module}`,
        );
      }
    }
  }
  return arch;
}

export function selectEditor(ui) {
  for (const name of ['VSCodium.exe', 'Code.exe']) {
    const file = join(ui, name);
    if (lstatSync(file, { throwIfNoEntry: false })) return file;
  }
  throw new Error('Missing VSCodium.exe or Code.exe in the editor folder');
}

if (import.meta.main) {
  const [ui, option] = process.argv.slice(2);
  assert.ok(
    ui && (!option || option === '--packaged'),
    'Pass the UI directory and optionally --packaged',
  );
  const file = selectEditor(resolve(ui));
  const manifest = new URL(
    '../src/vscode-windhawk/package.json',
    import.meta.url,
  );
  const pin = JSON.parse(readFileSync(manifest, 'utf8')).devDependencies
    .electron;
  const extension = option
    ? join(ui, 'resources/app/extensions/windhawk')
    : undefined;
  const arch = await checkEditorBinary(file, pin, extension);
  console.log(
    `Verified embedded Electron ${pin} (${arch})${option ? ' and both native module architectures' : ''}.`,
  );
}
