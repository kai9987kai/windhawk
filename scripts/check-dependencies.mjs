// Offline checks run before any project dependency is installed.
// CI also runs npm audit against both complete lockfiles for current advisories.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const readJson = (file) =>
  JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const projects = ['src/vscode-windhawk', 'src/vscode-windhawk-ui'];

export function checkLock(manifest, lock) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.['']) {
    throw new Error('Expected a complete npm v3 lockfile');
  }
  const top = lock.packages[''];
  for (const field of [
    'name',
    'version',
    'dependencies',
    'devDependencies',
    'optionalDependencies',
  ]) {
    if (!isDeepStrictEqual(manifest[field], top[field])) {
      throw new Error(`Manifest and lock disagree on ${field}`);
    }
  }
  const paths = Object.keys(lock.packages).filter(Boolean);
  for (const name of paths) {
    const entry = lock.packages[name];
    if (
      !entry.version ||
      !/^https:\/\/registry\.npmjs\.org\//.test(entry.resolved) ||
      !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(entry.integrity)
    ) {
      throw new Error(
        `Expected a versioned npm registry tarball with SHA-512 integrity for ${name}`,
      );
    }
  }
  for (const field of [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
  ]) {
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

export function checkRuntime(app, clangd, pin) {
  const problems = [];
  const groups = ['dependencies', 'devDependencies', 'optionalDependencies'];
  const electron = groups.flatMap((field) =>
    Object.hasOwn(app[field] ?? {}, 'electron') ? [app[field].electron] : [],
  );
  if (
    !/^\d+\.\d+\.\d+$/.test(pin) ||
    !atLeast(pin, '45.8.3') ||
    !electron.length ||
    electron.some((version) => version !== pin)
  ) {
    problems.push(
      `Expected Electron ${pin} matching the extension's audited build target, found ${electron.join(', ') || 'no version'}`,
    );
  }
  for (const [manifest, name, floor] of [
    [app, 'cookie', '0.7.0'],
    [app, 'xml2js', '0.5.0'],
    [clangd, 'esbuild', '0.25.0'],
  ]) {
    for (const field of groups) {
      const deps = manifest?.[field];
      if (deps && Object.hasOwn(deps, name) && !atLeast(deps[name], floor)) {
        problems.push(
          `${name} needs a supported range starting at ${floor} or newer`,
        );
      }
    }
  }
  if (problems.length) throw new Error(problems.join('\n'));
}

function main(args) {
  const ext = readJson(join(root, projects[0], 'package.json'));
  const pin = ext.devDependencies.electron;
  if (args.length === 2 && args[0] === '--runtime') {
    const app = join(resolve(args[1]), 'resources', 'app');
    const clangd = join(app, 'extensions', 'clangd', 'package.json');
    checkRuntime(
      readJson(join(app, 'package.json')),
      existsSync(clangd) ? readJson(clangd) : null,
      pin,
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
    const manifest = readJson(join(root, project, 'package.json'));
    const lock = readJson(join(root, project, 'package-lock.json'));
    const count = checkLock(manifest, lock);
    if (project === projects[0]) {
      checkRuntime(
        {
          devDependencies: {
            electron: lock.packages['node_modules/electron']?.version,
          },
        },
        null,
        pin,
      );
    }
    console.log(`${project}: verified ${count} package records`);
  }
}

const entry = process.argv[1] && resolve(process.argv[1]);
const file = fileURLToPath(import.meta.url);
if (
  entry &&
  (entry === file ||
    (process.platform === 'win32' &&
      entry.toLowerCase() === file.toLowerCase()))
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
