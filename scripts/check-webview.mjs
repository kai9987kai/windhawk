// Validate the production files used by both VS Code webview entry points.
// No dependency installation or execution of the bundled JavaScript is needed.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workspace = process.argv[2]
  ? resolve(process.argv[2])
  : fileURLToPath(new URL('../src/vscode-windhawk-ui/', import.meta.url));
const source = join(workspace, 'apps/vscode-windhawk-ui/src');
const dist = process.argv[3]
  ? resolve(process.argv[3])
  : join(workspace, 'dist/apps/vscode-windhawk-ui');
const html = readFileSync(join(dist, 'index.html'), 'utf8');

// The extension inserts its own base URL and CSP using the literal head tag.
assert.ok(html.includes('<head>'), 'Missing extension HTML insertion point');
assert.match(html, /<div id="root">/);
const assets = Array.from(
  html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g),
  (match) => match[1],
);
for (const entry of ['main', 'runtime', 'polyfills']) {
  assert.ok(
    assets.some(
      (file) => file.startsWith(entry + '.') && /\.[a-f\d]+\.js$/.test(file),
    ),
    'Missing hashed script: ' + entry,
  );
}
const mainStyle = assets.find((file) => /^main\.[a-f\d]+\.css$/.test(file));
assert.ok(mainStyle, 'Missing hashed main stylesheet');
const styles = readFileSync(join(dist, mainStyle), 'utf8');
for (const selector of [
  '.ant-btn',
  '.app-boot__hero',
  '.setup-assistant__actions',
  'data-windhawk-layout',
  'data-windhawk-density',
  'data-windhawk-performance',
  'data-windhawk-reduce-motion',
]) {
  assert.ok(styles.includes(selector), 'Missing workspace selector: ' + selector);
}
for (const file of [
  ...assets,
  'favicon.ico',
  'editor.worker.js',
  '3rdpartylicenses.txt',
]) {
  assert.match(file, /^[\w-][\w.-]*$/, 'Expected a relative webview asset');
  const stat = statSync(join(dist, file));
  assert.ok(stat.isFile() && stat.size, 'Missing or empty asset: ' + file);
}

const locales = readdirSync(join(source, 'locales'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
assert.ok(locales.includes('en'), 'Missing fallback locale');
for (const locale of locales) {
  const file = join('locales', locale, 'translation.json');
  const translation = readFileSync(join(source, file), 'utf8');
  assert.ok(
    Object.keys(JSON.parse(translation)).length,
    'Empty locale: ' + locale,
  );
  assert.ok(
    readFileSync(join(dist, file), 'utf8') === translation,
    'Changed locale: ' + locale,
  );
}
console.log(
  `Verified ${assets.length} HTML assets, editor worker, licenses and ${locales.length} translations.`,
);
