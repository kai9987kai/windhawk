# Full editor and installer checks

Build in a fresh, isolated Windows environment. Read the [security notice](../SECURITY.md) first. Old portable folders, installers and downloaded mods are untrusted. An upgrade keeps the entire `Data` directory, so use a new folder for this build.

## What goes into the installer

The package is a custom distribution. It combines the workbench, CLI, built-ins, policies and native modules from [VSCodium 1.143.17232](https://github.com/VSCodium/vscodium/releases/tag/1.143.17232) with the complete Windows runtime from [Electron 45.8.3](https://github.com/electron/electron/releases/tag/v45.8.3). The launcher expects the filename `VSCodium.exe`. The Electron binary retains its original bytes, and the workbench retains its original manifests. The extension host reports VS Code API 1.143.1.

Electron 45 routes worker requests through the browser with no associated frame. The older workbench rejected those requests, which broke TextMate tokenization and editor workers. During extraction, [the compatibility script](../scripts/prepare-editor-workers.mjs) applies the worker check from [Microsoft's Electron 45 update](https://github.com/microsoft/vscode/commit/49d0bf443a8fa83cde663376de5fb7f5b8fb10f9) to `out/mainImpl.js`. Only a request with no frame, no web contents ID and the exact browser-reported workbench origin qualifies. The original frame checks remain in place. The script verifies the source and result hashes and the package check verifies the whole editor tree. No runtime policy or editor manifest changes are needed on the user's computer.

| Input | Verification |
| --- | --- |
| x64 or ARM64 editor | Archive and executable hashes, complete editor file inventory, PE architecture, embedded Electron version |
| Windhawk extension | Production bundle, platform-specific registry module and file-lock binding for Electron ABI 150 |
| [clangd extension 0.6.0](https://github.com/clangd/vscode-clangd/releases/tag/0.6.0) | VSIX checksum, editor inventory and semantic C++ completion |
| [Windhawk 1.7.3](https://github.com/ramensoftware/windhawk/releases/tag/v1.7.3) | Extract just the compiler and named support files from the official offline archive. Never run that installer in the build |
| Local application and engines | Rebuild from the reviewed source and compare all seven files with `verified-native.json` |

Stock VSCodium in this release uses Electron 43.7.7 and ABI 148. It requires a separate file-lock binding for comparison tests. The portable build rejects that binding even if its processor architecture matches. Keep stock test files outside the production tree.

## Reproduce the x64 check

Start with [the native build and isolated package test](../CONTRIBUTING.md#native-build-prerequisites), including both npm installs and `test-portable.ps1`. Use PowerShell 7.4 or later, Node 24.15 or later in the 24.x line, Python 3, a current .NET Framework and a trusted 7-Zip installation. Use a Windows builder that matches the intended editor architecture. The x64 and ARM64 editors both package the Win32 app and all three engine architectures.

```powershell
$ErrorActionPreference = 'Stop'
$work = Join-Path ([IO.Path]::GetTempPath()) ('windhawk-full-' + [guid]::NewGuid().ToString('N'))
$base = Join-Path $work 'base'
$build = Join-Path $work 'package'
$installer = Join-Path $work 'Windhawk-test.exe'
./scripts/prepare-vscodium.ps1 -Architecture x64 -Destination $base
./artifacts/installer-build/build_custom_portable.ps1 -BasePortableRoot $base -FallbackRuntimeRoot '' -BuildOutputRoot $build -OutputInstallerPath $installer
./scripts/test-full-install.ps1 -Installer $installer -StagingRoot "$build\staging" -Architecture x64 -CheckUpgrade
```

`prepare-vscodium.ps1` accepts `-SevenZip` for a custom 7-Zip location. For an offline build, supply `-Offline -CacheDirectory <directory>` with the four archives named by the script. Every archive must match [the recorded SHA-256 values](../scripts/portable-inputs.json). Review new releases, license files, runtime versions, bindings and all changed files before updating the pins. The tree hash covers UTF-8 relative paths in byte order, each followed by a NUL, the file's lowercase SHA-256 and a line feed. Paths use forward slashes.

The builder writes a ZIP and staging directory under `$build`. CI passes `-SkipBuild` only after compiling the extension and webview in the same job. This flag retains the runtime and package checks. Project Quality runs the x64 installation check on main and manual runs. The separate Windows ARM64 job builds and tests the ARM64 binding and engine. A manual run can provide a public recipient certificate to transfer encrypted native build inputs between builders. Keep the private key local and compare the source revision and archive digest with the successful job before using the inputs.

## What a passing test covers

The full test installs silently into a fresh directory without shortcuts, compares every program file with staging, and checks that no user data shipped. `-CheckUpgrade` adds two settings files, locks the application and checks that a failed upgrade restores the original UI, program files and settings. After releasing the lock, it adds a stale program file and repeats the upgrade. That run must remove the stale file, replace the UI and preserve the settings. Both paths repeat the complete file comparison. The separate `test-installer.ps1` uses inert files to exercise very long paths, rollback, unrelated destinations and invalid archives.

The installed compiler builds and links an ordinary C++ program for x86, x64 and ARM64. The test checks each PE architecture without running the generated programs. It also renders the bundled Python starter. A new VSCodium profile loads the real extension, exercises the native modules, verifies the saved layout and Windhawk panel, checks clangd completion, opens the Python starter and returns to the panel. A separate plain-text completion test exercises the editor worker. The test reads the main and renderer logs and fails on blocked editor resources, failed module imports and layout errors.

The test reports its editor log directory and installer SHA-256. Add `-Keep` to retain the isolated installation for inspection. On Windows ARM, Microsoft's Prism cache can hold the x86 compiler and x64 editor open after they exit. The test waits up to 30 minutes for file handles to close on ARM64 hosts and one minute elsewhere. Use `-CleanupTimeoutSeconds` to change this limit. A timeout fails the test and reports the affected path. The test leaves Windows services running.

The test does not install a service, start a system-wide Windhawk session, run third-party mods, create shortcuts, sign binaries or publish a release. A passing run applies to the tested package and host. Other editor versions and add-ons need separate checks.
