const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = path.resolve(__dirname, '../src/vscode-windhawk/src/ini.ts');
const localRequire = createRequire(source);
const ts = localRequire('typescript');
const code = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2019,
  },
}).outputText;

function setup(t, lock, overrides = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'windhawk ini '));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const file = path.join(temp, 'settings.ini');
  const api = {};
  vm.runInNewContext(code, {
    exports: api,
    Buffer,
    require(name) {
      if (name === 'fs-ext') return { flockSync: lock };
      if (name === 'fs') return { ...fs, ...overrides };
      return localRequire(name);
    },
  });
  return { file, api };
}

test('shared and exclusive locks protect Unicode reads and shorter rewrites', (t) => {
  const modes = [];
  const { file, api } = setup(t, (_, mode) => modes.push(mode));
  api.toFile(file, { Storage: { Label: 'a longer value', Portable: '1' } });
  api.toFile(file, { Storage: { Label: '★' } });
  assert.equal(api.fromFile(file).Storage.Label, '★');
  assert.ok(!fs.readFileSync(file, 'utf16le').includes('Portable'));
  assert.deepEqual(modes, ['ex', 'un', 'ex', 'un', 'sh', 'un']);
});

test('an exclusive lock failure preserves existing data and closes the file', (t) => {
  let closed = false;
  const { file, api } = setup(
    t,
    () => {
      throw new Error('busy');
    },
    {
      closeSync(fd) {
        fs.closeSync(fd);
        closed = true;
      },
    },
  );
  fs.writeFileSync(file, '[Storage]\nPortable=1');
  assert.throws(() => api.toFile(file, {}), /busy/);
  assert.equal(fs.readFileSync(file, 'utf8'), '[Storage]\nPortable=1');
  assert.ok(closed);
});

test('read and write errors release the lock before closing', (t) => {
  const events = [];
  const fail = () => {
    throw new Error('I/O error');
  };
  const { file, api } = setup(t, (_, mode) => events.push(mode), {
    readFileSync: fail,
    writeFileSync: fail,
    closeSync(fd) {
      fs.closeSync(fd);
      events.push('closed');
    },
  });
  fs.writeFileSync(file, 'data');
  assert.throws(() => api.fromFile(file), /I\/O error/);
  assert.throws(() => api.toFile(file, {}), /I\/O error/);
  assert.deepEqual(events, ['sh', 'un', 'closed', 'ex', 'un', 'closed']);
});
