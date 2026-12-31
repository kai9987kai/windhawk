// Offline checks run before any project dependency is installed.
// CI also runs npm audit against both complete lockfiles for current advisories.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const projects = ['src/vscode-windhawk', 'src/vscode-windhawk-ui'];
const groups = ['dependencies', 'devDependencies', 'optionalDependencies'];

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Expected a JSON object for ${label}`);
  }
}

function readJson(file) {
  if (!lstatSync(file).isFile())
    throw new Error(`Expected a regular file: ${file}`);
  const content = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error(`Invalid JSON in ${file}`);
  }
  requireObject(data, file);
  return data;
}

function checkGroups(manifest) {
  requireObject(manifest, 'package manifest');
  for (const field of groups) {
    if (Object.hasOwn(manifest, field)) requireObject(manifest[field], field);
  }
}

export function checkLock(manifest, lock) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.['']) {
    throw new Error('Expected a complete npm v3 lockfile');
  }
  const top = lock.packages[''];
  checkGroups(manifest);
  checkGroups(top);
  for (const field of ['name', 'version', ...groups]) {
    if (!isDeepStrictEqual(manifest[field], top[field])) {
      throw new Error(`Manifest and lock disagree on ${field}`);
    }
  }
  const paths = Object.keys(lock.packages).filter(Boolean);
  for (const name of paths) {
    const entry = lock.packages[name];
    if (
      typeof entry?.version !== 'string' ||
      !entry.version.trim() ||
      typeof entry.resolved !== 'string' ||
      !/^https:\/\/registry\.npmjs\.org\//.test(entry.resolved) ||
      typeof entry.integrity !== 'string' ||
      !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(entry.integrity)
    ) {
      throw new Error(
        `Expected a versioned npm registry tarball with SHA-512 integrity for ${name}`,
      );
    }
  }
  for (const field of groups) {
    for (const name of Object.keys(top[field] ?? {})) {
      if (!lock.packages[`node_modules/${name}`]) {
        throw new Error(`Missing locked dependency ${name}`);
      }
    }
  }
  return paths.length;
}

export function checkTrackedFiles(files) {
  const generated = files.find((file) =>
    /(^|\/)node_modules\/|^src\/vscode-windhawk(-ui)?\/(dist|webview|\.nx)\/|^artifacts\/(portable-build\/|[^/]+\.exe$)/i.test(
      file,
    ),
  );
  if (generated)
    throw new Error(
      `Generated dependency or binary staged for commit: ${generated}`,
    );
}

// Only accept simple stable versions and ranges whose lower bound can be
// checked unambiguously. This inspects declarations, not binary provenance.
function atLeast(range, minimum) {
  if (typeof range !== 'string') return false;
  const parts = /^[~^]?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(range);
  if (!parts) return false;
  const values = parts.slice(1).map(Number);
  if (!values.every(Number.isSafeInteger)) return false;
  const floor = minimum.split('.').map(Number);
  for (let i = 0; i < 3; ++i) {
    if (values[i] !== floor[i]) return values[i] > floor[i];
  }
  return true;
}

function declarations(manifest, name) {
  return groups.flatMap((field) =>
    Object.hasOwn(manifest[field] ?? {}, name) ? [manifest[field][name]] : [],
  );
}

function matchesElectron(versions, pin) {
  return (
    atLeast(pin, '45.8.3') &&
    /^\d/.test(pin) &&
    versions.length > 0 &&
    versions.every((version) => version === pin)
  );
}

export function checkRuntime(app, clangd, pin, verifiedWorkbenchVersion) {
  checkGroups(app);
  if (clangd != null) checkGroups(clangd);
  const problems = [];
  const electron = declarations(app, 'electron');
  // Official VSCodium omits Electron from package.json. Only accept that
  // omission after checking the complete workbench against the pinned archives.
  const versions = electron.length ? electron : [verifiedWorkbenchVersion];
  if (!matchesElectron(versions, pin)) {
    const found = electron.map((value) => JSON.stringify(value)).join(', ');
    problems.push(
      `Expected Electron ${pin} matching the extension's locked target, found ${found || 'no version'}`,
    );
  }
  for (const [name, floor] of [
    ['cookie', '0.7.0'],
    ['xml2js', '0.5.0'],
    ['esbuild', '0.25.0'],
  ]) {
    const versions = [
      ...declarations(app, name),
      ...declarations(clangd ?? {}, name),
    ];
    if (versions.some((version) => !atLeast(version, floor))) {
      problems.push(
        `${name} needs a supported range starting at ${floor} or newer`,
      );
    }
  }
  if (problems.length) throw new Error(problems.join('\n'));
}

function checkProject(project) {
  const manifest = readJson(join(root, project, 'package.json'));
  const lock = readJson(join(root, project, 'package-lock.json'));
  const count = checkLock(manifest, lock);
  const pin = manifest.devDependencies?.electron;
  if (project === projects[0]) {
    const locked = lock.packages['node_modules/electron'];
    if (
      !matchesElectron(declarations(manifest, 'electron'), pin) ||
      locked?.version !== pin ||
      locked.resolved !==
        `https://registry.npmjs.org/electron/-/electron-${pin}.tgz`
    ) {
      throw new Error(
        'Electron declarations, locked version and tarball must agree on an exact supported target',
      );
    }
  }
  return { count, pin };
}

// Treat an absent optional component differently from a partial or linked one.
function directory(parent, name, { optional = false } = {}) {
  const path = join(parent, name);
  const entry = lstatSync(path, { throwIfNoEntry: !optional });
  if (!entry) return null;
  if (!entry.isDirectory()) throw new Error(`Expected a directory: ${path}`);
  return path;
}

async function main(args) {
  if (args.length === 2 && args[0] === '--runtime' && args[1].trim()) {
    const { pin } = checkProject(projects[0]);
    const resources = directory(resolve(args[1]), 'resources');
    const app = directory(resources, 'app');
    const manifest = readJson(join(app, 'package.json'));
    const extensions = directory(app, 'extensions', { optional: true });
    const clangd =
      extensions && directory(extensions, 'clangd', { optional: true });
    let verifiedVersion;
    if (
      manifest.name === 'VSCodium' &&
      !declarations(manifest, 'electron').length
    ) {
      const { verifyWorkbench } = await import('./check-portable-inputs.mjs');
      verifiedVersion = verifyWorkbench(
        resolve(args[1]),
        manifest.version,
        pin,
      );
    }
    checkRuntime(
      manifest,
      clangd ? readJson(join(clangd, 'package.json')) : null,
      pin,
      verifiedVersion,
    );
    console.log(
      'Runtime manifest checks passed. Verify the binary and native module compatibility separately.',
    );
    return;
  }
  if (args.length)
    throw new Error(
      'Usage: node scripts/check-dependencies.mjs [--runtime <UI directory>]',
    );
  const files = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  checkTrackedFiles(files.split('\0'));
  for (const project of projects) {
    const { count } = checkProject(project);
    console.log(`${project}: verified ${count} package records`);
  }
}

// Older versions of Node lack import.meta.main. Compare real paths on those
// versions so launching through a Windows junction cannot skip the CLI.
if (
  import.meta.main ??
  (process.argv[1] &&
    realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
