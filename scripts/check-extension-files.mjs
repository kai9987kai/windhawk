// Compare packaged starters, renderer and log viewer with the clean checkout.
// Only inspect bytes. Never run installed files as part of the preflight.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const source = 'src/vscode-windhawk/files/';
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const expected = git('ls-files', '-z', '--', source)
  .split('\0')
  .filter(Boolean)
  .map((file) => file.slice(source.length))
  .sort();
git('diff', '--quiet', 'HEAD', '--', source);
assert.ok(process.argv[2], 'Pass the packaged extension directory');
const files = join(resolve(process.argv[2]), 'files');
assert.ok(lstatSync(files).isDirectory(), 'Expected a real files directory');
const actual = [];
function inventory(relative) {
  for (const entry of readdirSync(join(files, relative), {
    withFileTypes: true,
  })) {
    const name = relative + entry.name;
    if (entry.isDirectory()) inventory(name + '/');
    else {
      assert.ok(entry.isFile(), 'Unexpected linked or special file ' + name);
      actual.push(name);
    }
  }
}
inventory('');
assert.deepEqual(
  actual.sort(),
  expected,
  'Unexpected or missing extension files',
);
for (const name of expected) {
  const original = join(cwd, source, name);
  assert.ok(lstatSync(original).isFile(), 'Invalid source file ' + name);
  assert.ok(
    readFileSync(original).equals(readFileSync(join(files, name))),
    'Packaged file differs from source ' + name,
  );
}

const starters = expected.filter((file) => file.endsWith('.wh.cpp'));
assert.ok(starters.length >= 7, 'Missing C++ starters');
for (const name of starters) {
  const code = readFileSync(join(files, name), 'utf8');
  assert.match(code, /==WindhawkMod==/);
  assert.match(code, /\bWh_ModInit\s*\(/);
}
for (const name of [
  'mod_template_python.wh.py',
  'python/render_mod.py',
  'python/windhawk_py/core.py',
  'DbgViewMini.exe',
]) {
  assert.ok(expected.includes(name), 'Missing authoring support file ' + name);
}
console.log(
  `Matched ${expected.length} extension files, including ${starters.length} C++ starters and the Python renderer.`,
);
