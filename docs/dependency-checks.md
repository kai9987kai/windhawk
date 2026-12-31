# Dependency checks

Use Node.js 24.15 or later in the 24.x line and npm 11. The extension and the React webview are separate npm projects. Their lockfiles are the inputs for CI. See [the verification commands](../CONTRIBUTING.md#quick-verification).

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
- Keep overrides as narrow as possible. The webview currently overrides transitive parser, glob, sanitizer and CSS dependencies. The extension overrides minimatch and selects node-gyp 13 for @electron/rebuild. The previous build tool used an incompatible extraction API with tar 8. Recheck each override when its parent is updated. Exercise the production extension under Electron on Windows x64 and ARM64 as well as the lint, type, Jest, asset and browser checks.
- `node scripts/check-webview.mjs` checks that the production HTML retains the extension's insertion point, references hashed local JS and CSS files, and ships the editor worker, licenses and every source translation. Pass a separate UI workspace path for an isolated build.

## Runtime limits

The retired editor declared Electron 19.1.8. The checked-in installer and archive contained copies of that runtime. Removing those generated files from the current tree does not update previous commits, downloaded copies, local installations or release assets. Treat those copies as outdated.

`node scripts/check-dependencies.mjs --runtime <UI-directory>` checks the extension manifest against its lockfile before reading editor metadata. The Electron pin, locked version, registry tarball and any editor declaration must agree. Official VSCodium omits that declaration. For the [pinned workbench](vscodium-packaging.md), the checker requires the exact reviewed workbench and Electron versions, executable SHA-256 and complete editor tree digest including clangd. Only the separately built Windhawk extension is outside the tree digest. A changed or additional file fails verification. The checker reads files without executing the editor.

The manifest checks reject linked components and malformed dependency groups. A missing clangd directory is allowed for custom editor manifests with explicit Electron versions. If the directory is present, its manifest is required. Both manifests are checked for supported lower bounds on cookie, xml2js and esbuild in regular, development and optional dependencies. Complex ranges require review.

The CLI tests use temporary JSON fixtures with write and child process permissions disabled for the checker. `./scripts/check-runtime-policy.ps1` inspects both portable build entry points with the PowerShell parser. It verifies that the primary builder always checks the runtime, stops immediately on failure and checks the native receipt before creating staging. The legacy entry point must forward all parameters. This syntax check never runs the builders.

The [isolated Windows package test](../CONTRIBUTING.md#isolated-package-test) runs the real builder and the compiled installer with a minimal editor manifest, the pinned Electron binary and an inert compiler file. It checks that the old Electron declaration fails even with `-SkipBuild` and leaves the previous ZIP and installer unchanged. It also verifies installed files against the source checkout, exercises both native Node modules and tests rejection of edited starters and engine DLLs.

`node scripts/check-editor.mjs <UI-directory>` follows the application's launcher order, preferring `VSCodium.exe` and falling back to `Code.exe`. It reads the PE header and embedded Electron version string without executing the editor. Missing or conflicting version strings fail the check. The `--packaged` option also compares the file-lock and registry module architectures to that of the selected executable. The checks run before packaging and during staged install validation.

The packaged check also verifies the file-lock binding's Electron module ABI. The [full installation test](vscodium-packaging.md) verifies installed bytes, exercises both native modules in the actual extension host and checks the backported Electron 45 worker support. These results cover the recorded editor and package inputs. They cannot establish the safety of unrelated extensions, mods, locally modified files or future releases. CI does not publish an installer.
