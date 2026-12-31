# Dependency checks

Use Node.js 24 and npm 11. The extension and the React webview are separate npm projects. Their lockfiles are the inputs for CI. See [the verification commands](../CONTRIBUTING.md#quick-verification).

## What changed

GitHub reported 354 open Dependabot alerts when this update started. Alert totals count affected dependencies and advisories per manifest, so they differ from the number of packages an npm audit reports.

| Manifest at the start of the update | Open alerts | Resolution |
| --- | ---: | --- |
| `src/vscode-windhawk-ui/package-lock.json` | 235 | Rebuilt the lock with current webview dependencies and a single version of the Nx toolchain. |
| `src/vscode-windhawk/package-lock.json` | 68 | Updated direct and transitive dependencies and locked the Electron development target. |
| Staged editor `resources/app/package.json` | 50 | Retired the generated runtime and its installer and archive. |
| Staged editor `extensions/clangd/package.json` | 1 | Retired the bundled extension with the staged runtime. |

Of the 303 source lockfile alerts, 226 affected packages now resolve outside the reported ranges and 77 refer to packages that left the corresponding dependency graph. The old generated runtime accounted for the other 51 alerts. These figures describe the original scan. Use [Dependabot](https://github.com/kai9987kai/windhawk/security/dependabot) for current findings.

## Keeping the dependency graph reproducible

- Commit each changed manifest with its matching lockfile. Keep installed trees, compiled bundles, Nx caches, portable staging, archives and installers out of Git.
- Run `node scripts/check-dependencies.mjs` from the repository root. This checks the Git index, direct dependencies, registry URLs, the format of SHA-512 integrity values and the pinned Electron version. The actual archive integrity check happens during `npm ci`.
- Install with `npm ci --ignore-scripts` in each project. Audit both complete dependency trees including development and optional packages. A registry error or an incomplete scan is a failed check.
- Keep overrides as narrow as possible. The webview currently overrides transitive parser, glob, sanitizer and CSS dependencies. The extension overrides minimatch and node-gyp's tar dependency. Recheck whether each override can be dropped when its parent is updated. Run lint, type checks, Jest, the production build, asset verification and the browser suite after changes.
- `node scripts/check-webview.mjs` checks that the production HTML retains the extension's insertion point, references hashed local JS and CSS files, and ships the editor worker, licenses and every source translation. Pass a separate UI workspace path for an isolated build.

## Runtime limits

The retired editor declared Electron 19.1.8. The checked-in installer and archive contained copies of that runtime. Removing those generated files from the current tree does not update previous commits, downloaded copies, local installations or release assets. Treat those copies as outdated.

`node scripts/check-dependencies.mjs --runtime <UI-directory>` reads the editor and optional clangd manifests without executing the supplied runtime. Both portable build entry points use this check before modifying staging. It rejects missing or conflicting Electron versions, requires the exact audited extension target and checks simple stable version declarations for cookie, xml2js and esbuild when present. Complex ranges require review.

The manifest check cannot verify the actual editor executable, other bundled libraries, installer provenance or native module compatibility. A new release requires separate verification of those components. This source update does not ship a new installer.
