# Contributing

## Repository layout

- `src/windhawk`: Native Windows engine and app solution (`windhawk.sln`).
- `src/vscode-windhawk`: VS Code extension host integration.
- `src/vscode-windhawk-ui`: React/Nx webview UI used by the extension.

## Quick verification

Use Node.js 24.15 or later in the 24.x line and npm 11. Run the following offline checks from the repository root. They use the Git index, so stage intended changes before checking which generated files are tracked.

```powershell
node --test scripts/check-dependencies.test.mjs scripts/check-editor.test.mjs
node scripts/check-dependencies.mjs
node scripts/check-native-source.mjs
./scripts/check-runtime-policy.ps1
```

Start each package's checks at the repository root. CI uses the committed lockfiles and audits development, optional and runtime dependencies. Lifecycle scripts are disabled during installation. An audit failure needs investigation even if a build passes.

### VS Code extension

```powershell
cd src\vscode-windhawk
npm ci --ignore-scripts --no-audit --no-fund
npm audit --ignore-scripts --include=dev --include=optional --audit-level=low
npx tsc -p . --noEmit
npm run lint
```

### Webview UI

```powershell
cd src\vscode-windhawk-ui
npm ci --ignore-scripts --no-audit --no-fund
npm audit --ignore-scripts --include=dev --include=optional --audit-level=low
npx nx lint vscode-windhawk-ui
npx nx lint vscode-windhawk-ui-e2e
npx nx test vscode-windhawk-ui --runInBand
npx tsc -p apps\vscode-windhawk-ui\tsconfig.app.json --noEmit
npx tsc -p apps\vscode-windhawk-ui\tsconfig.spec.json --noEmit
npx tsc -p apps\vscode-windhawk-ui-e2e\tsconfig.json --noEmit
npm run build-css
git diff --exit-code --ignore-cr-at-eol -- apps/vscode-windhawk-ui/src/app/app.css
npx nx build vscode-windhawk-ui
node ../../scripts/check-webview.mjs
```

Edit `app.less` and run `npm run build-css` to regenerate the Ant Design theme in `app.css`. Put application layout, motion and startup rules in `workspace.css` so regenerating the theme leaves them intact.

To run the browser suite after the checks above, use `npx cypress install` followed by `npx nx run vscode-windhawk-ui-e2e:e2e --skip-nx-cache` in the UI workspace. Cypress downloads its test runner separately because the install above skips lifecycle scripts. The tests use a local webview with sample data on port 4201.

## Native build prerequisites

Use a clean checkout on an isolated Windows x64 machine with PowerShell 7, Visual Studio 2022, the v143 desktop C++ tools for x86, x64 and ARM64, ATL, a Windows SDK and the .NET Framework 4.x C# compiler. Use the Node and npm versions above. The Python starter test also needs Python 3.10 or newer on PATH. Keep all historical build products and installers out of this checkout. Review [the native source baseline](SECURITY.md) before changing it.

Run at the repository root on Windows x64. Use a fresh PowerShell session for each target to avoid carrying over a previous Visual Studio environment.

```powershell
node scripts/check-native-source.mjs
pwsh -NoProfile -File ./scripts/test-native.ps1
pwsh -NoProfile -File ./scripts/test-engine-load.ps1 -Architecture x86
pwsh -NoProfile -File ./scripts/test-installer.ps1
```

Stop on any failure. The first build produces the Win32 application and Win32, x64 and ARM64 engines, checks their PE machine types and required exports, and loads the x64 engine into a disposable test process. It records SHA-256 hashes of the executable, three DLLs and three import libraries in `src/windhawk/Release/verified-native.json`. A build through Visual Studio or `build.bat` alone does not produce this receipt. The Win32 test verifies the receipt before loading. On a separate Windows ARM64 machine, run `pwsh -NoProfile -File ./scripts/test-engine-load.ps1 -Architecture arm64` to build and load the ARM64 engine natively.

The load tests exercise portable storage including Unicode and binary values. They do not start Windhawk, run a mod, install a service or change global settings. The installer test compiles the real stub with an inert payload and checks installation, a locked-file rollback, upgrades, reinstall, data preservation and rejection of invalid inputs.

### Isolated package test

After the native checks, run the following on the isolated x64 machine. The test rebuilds the extension, including its native file-lock module, and the production webview. Use a fresh checkout because the builds replace local output directories.

```powershell
npm ci --prefix src/vscode-windhawk --ignore-scripts --no-audit --no-fund
npm ci --prefix src/vscode-windhawk-ui --ignore-scripts --no-audit --no-fund
node src/vscode-windhawk/node_modules/electron/install.js
pwsh -NoProfile -File ./scripts/test-portable.ps1
```

The test uses the checksum-verified Electron binary with a minimal editor manifest and an inert compiler marker. It runs the installer without shortcuts, compares installed native and authoring files, renders the Python starter and loads the production extension with a minimal VS Code API stub. It tests both staged installation paths and validates installed-mode configuration against a temporary fixture. Staging, the ZIP and the test installer stay inside the test directory. This test does not exercise editor startup, mod compilation, a full VS Code session or a machine-wide installation.

## Portable release packaging

Use a new, independently verified baseline with a versioned `EnginePath` in `windhawk.ini`. [Full editor and installer checks](docs/vscodium-packaging.md) cover archive preparation, the supported VSCodium and Electron combination, native bindings, installation and upgrades. Verify the compiler, editor, auxiliary libraries and optional helper before use. Run the production extension in each supported editor architecture. See [dependency checks](docs/dependency-checks.md). Keep original runtime metadata intact.

After the build, audit and compatibility checks, supply the baseline explicitly. Setting an empty fallback keeps the build from copying missing components from a local installation.

```powershell
./artifacts/installer-build/build_custom_portable.ps1 -BasePortableRoot $trustedBaseline -FallbackRuntimeRoot ''
```

The builder checks the selected editor executable and native receipt, rebuilds the webview and extension, creates fresh staging and verifies the packaged files. By default it writes `artifacts/windhawk-custom-portable-installer.exe`, `artifacts/portable-build/windhawk-custom-portable.zip` and `artifacts/portable-build/staging`. To separate another build, pass a new directory with `-BuildOutputRoot` and a separate `-OutputInstallerPath`. `-SkipBuild` reuses existing webview and extension outputs and still requires the runtime, native and package checks. Use it only for outputs you have already verified.

`./scripts/check-portable.ps1 -Root $staging` checks a staged package against the current checkout and native receipt. Both installation helpers support `-ValidateOnly` for read-only preflight. Keep the two copies of `InstallerStub.cs` identical. Keep all generated files out of Git.

## AI-assisted mod authoring

- The webview now includes a `New Mod Studio` flow with code-first and visual modes, language-aware starter filtering, a structured core starter, a standard starter, an AI-ready starter, focused starters for Explorer shell work, Chromium browser work, window behavior, and settings-first scaffolding, plus copyable prompt packs for ideation, structure planning, scaffolding, browser UI work, review, and documentation.
- The same flow now exposes workflow bundles, recommended launch paths, CLI playbooks, and kickoff packets that combine the chosen starter, tools, prompts, and verification guidance into one copyable handoff.
- The AI-ready starter lives at `src/vscode-windhawk/files/mod_template_ai_ready.wh.cpp` and is intentionally still a normal Windhawk template, not a separate runtime path.
- Additional focused starters live beside it in `src/vscode-windhawk/files`. Keep them compile-safe, explanatory, and structurally legible: they should help contributors pick a mod shape quickly without pretending to be finished production mods.
- Python-backed authoring now lives in `src/vscode-windhawk/files/mod_template_python.wh.py`, with the renderer in `src/vscode-windhawk/files/python/render_mod.py` and the helper module in `src/vscode-windhawk/files/python/windhawk_py`. Keep the generated `.wh.cpp` output valid because it is still the compile-time contract with Windhawk.
- The create flow currently exposes the Python automation starter as the Python-backed template. If you add more `.wh.py` starters, update the modal starter filtering and tests so Python mode only offers templates that actually have a Python implementation.
- If you add or rename starters, workflow bundles, or CLI playbooks, keep `NewModStudioModal.tsx`, `aiModStudio.ts`, `aiModStudio.spec.ts`, and `translation.json` aligned so the copy, filtering, and packet generation stay consistent.
- Recent studio sessions are persisted in local UI settings and relaunch through stored editor launch context. If you change launch-context shape or recent-session behavior, keep `appUISettings.ts`, `appUISettings.spec.ts`, `NewModStudioModal.tsx`, and `translation.json` aligned.
- Treat AI output as a draft. Contributors are still expected to verify hook targets, failure handling, compatibility notes, and manual test steps before shipping a mod or template change.

## Editor cockpit workflow

- The editor sidebar now depends on live `setEditedModDetails` metadata from the extension host. If you add editor-side actions that change compile state, logging, versioning, or target processes, keep that payload in sync.
- The editor cockpit now uses an explicit scroll shell with a pinned footer exit action. Keep long-running or low-priority actions inside the scroll area and reserve the footer for persistent, high-value actions that must remain reachable.
- Compile presets, process summarization, inferred Windows surfaces, contextual Windows quick actions, the evidence board, the iteration plan, and AI helper prompt generation live in `src/vscode-windhawk-ui/apps/vscode-windhawk-ui/src/app/sidebar/EditorModeControls.tsx` and `src/vscode-windhawk-ui/apps/vscode-windhawk-ui/src/app/sidebar/editorModeUtils.ts`. Update the paired tests when you change those flows.
- The editor now also derives a recommended compile profile and a verification pack from the current draft state. If you retune those heuristics, update the utility tests rather than burying the behavior inside the component.
- The sidebar intentionally refreshes details after compile, enable, and logging actions so the authoring UI reflects the latest runtime state instead of stale local assumptions.
- The newer AI flows are intentionally heuristic-backed. If you change the prompt deck or evidence cards, keep `editorModeUtils.spec.ts` aligned so trust and verification guidance do not silently drift.
- The latest editor AI additions are research-driven: prompt-less explainers, a challenge board, best-practice audit prompts, and validation-feedback recovery prompts. Keep those grouped and legible so the cockpit stays actionable rather than turning into an undifferentiated prompt dump.

## Windows runtime toolkit

- `AppRuntimeDiagnostics` is shared between the extension host and the webview. If you add or rename Windows environment fields, update both `src/vscode-windhawk/src/webviewIPCMessages.ts` and `src/vscode-windhawk-ui/apps/vscode-windhawk-ui/src/app/webviewIPCMessages.ts` together.
- Runtime diagnostics now include memory and simple NPU detection in addition to Windows version/session data. Keep `RuntimeDiagnosticsUtils` fast and defensive because these values are fetched as part of normal settings/about flows.
- The About page and the editor cockpit now use `openExternal` and `openPath` IPC actions for Windows settings deep links and Explorer path launches. Reuse those actions instead of hardcoding shell behavior inside React components.
- Windows-surface discovery lives in `src/vscode-windhawk-ui/apps/vscode-windhawk-ui/src/app/panel/modDiscovery.ts` and `ModsBrowserOnline.tsx`. When you add new Windows areas, update the concept vocabulary, preset cards, mission coverage, and `modDiscovery.spec.ts` together so search, browse insights, and preset counts stay aligned.
- Research missions also live off the discovery layer. If you add or retune a mission, keep the query, follow-up queries, workbench candidate summaries, verification checks, and mission-brief output coherent so Explore still encourages compare-and-verify behavior instead of one-click blind installs.

## Local performance preferences

- Local workspace behavior is coordinated through `src/vscode-windhawk-ui/apps/vscode-windhawk-ui/src/app/appUISettings.ts`. If you add new local UI switches, update the normalization, defaults, persistence tests, and any runtime-based recommendation logic together.
- The new Performance and AI settings section reads `runtimeDiagnostics` from `getAppSettings`. If you change those diagnostics, keep the recommendation copy and the About page summary aligned so the same machine state does not produce contradictory guidance.
- Workflow-level settings now also drive the startup route, Explore's empty-query sort, the editor cockpit assistance level, and Windows quick-action density in About/editor surfaces. Keep `Panel.tsx`, `ModsBrowserOnline.tsx`, `About.tsx`, and `EditorModeControls.tsx` aligned when you add or rename those controls.

## Install and home heuristics

- Install decision heuristics live in `src/vscode-windhawk-ui/apps/vscode-windhawk-ui/src/app/panel/installDecisionUtils.ts`. If you change install guidance, keep the recommendation cards and checklist logic aligned so the modal does not suggest an action that contradicts its own signals.
- The install modal now supports a disabled-first install path through the existing install IPC. If you change the install request payload shape, make sure the not-installed and update flows still preserve the optional `disabled` flag.
- Curated repository mods are merged into the normal online catalog in the extension host. Keep their metadata, source URLs, and install expectations aligned so featured defaults such as `force-process-accelerators` behave like first-class available mods.
- Local home insights live in `src/vscode-windhawk-ui/apps/vscode-windhawk-ui/src/app/panel/localModsInsights.ts`. Update the paired tests when you retune what counts as "needs attention", "needs compile", or "logging enabled" so quick-focus chips and overview counts remain intentional.
