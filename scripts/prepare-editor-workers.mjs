// Backport the Electron 45 worker origin check from VS Code's app.ts.
// https://github.com/microsoft/vscode/commit/49d0bf443a8fa83cde663376de5fb7f5b8fb10f9
// The workbench's existing Microsoft copyright and MIT notices ship with it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pins = JSON.parse(
  readFileSync(new URL('./portable-inputs.json', import.meta.url), 'utf8'),
);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Electron 45 proxies worker requests with no associated frame. The browser
// supplies the initiator origin. Never trust a URL prefix or request header.
export function isWorkbenchWorker(details) {
  return (
    details.frame == null &&
    details.webContentsId === undefined &&
    details.initiatorOrigin === 'vscode-file://vscode-app'
  );
}

export function adaptWorkbench(source) {
  assert.equal(
    digest(source),
    pins.stockMainSha256,
    'Unexpected workbench source',
  );
  const original = source.toString('utf8');
  const start = 'S=v=>{let w=v.frame;';
  const anchor =
    start +
    'if(!w||w.isDestroyed()||!this.windowsMainService)return!1;let E=Xi();';
  assert.equal(original.split(anchor).length, 2, 'Unexpected request guard');
  // Retain the complete original frame check. Handle only requests with
  // no frame, under the existing vscode-file scheme check.
  const worker = isWorkbenchWorker.toString().replace(/\r\n/g, '\n');
  const updated = original.replace(
    anchor,
    () =>
      start +
      'if(w==null)return (' +
      worker +
      ')(v);' +
      anchor.slice(start.length),
  );
  return Buffer.from(updated, 'utf8');
}

if (import.meta.main) {
  assert.equal(process.argv.length, 3, 'Pass the extracted editor root');
  const path = join(process.argv[2], 'resources/app/out/mainImpl.js');
  const stat = lstatSync(path);
  assert.ok(
    stat.isFile() && stat.nlink === 1,
    'Expected a regular workbench file',
  );
  const updated = adaptWorkbench(readFileSync(path));
  assert.equal(
    digest(updated),
    pins.mainSha256,
    'Unexpected adjusted workbench',
  );
  writeFileSync(path, updated);
  console.log('Applied the pinned VS Code worker compatibility change.');
}
