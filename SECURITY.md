# Security notice for this fork

Older revisions of this fork contained unsafe native and sample code, including credential theft, rootkit and security evasion components. Treat historical installers, build outputs and portable folders as untrusted. Do not copy them into a fresh build or use them to verify this revision. Updating a Git checkout does not remediate a computer that has run an older binary. Use your organization's incident response process if one was run.

## Affected historical releases

Treat all five earlier portable installers as untrusted. The tags `v1.7.3-kai.1`, `v1.7.3-kai.2`, `v1.7.3-kai.3` and `v1.7.3-kai.5` each include seven of the removed native modules. The `v2.0.26-master` source includes all 31 removed modules and three unsafe examples. The SHA-256 digest of its installer matches the retired installer from the old portable build. This comparison identifies the historical files and source revisions. It does not establish what ran on any user's system.

All five GitHub releases were unpublished and retained as drafts. Their former public asset URLs returned HTTP 404 when checked. The tags, historical source, previously downloaded files and installed copies still exist. Use a new folder for this build. An in-place upgrade preserves user data, including any previously installed mods.

## Reviewed source baseline

The reference is [Windhawk v1.7.3 from ramensoftware](https://github.com/ramensoftware/windhawk/tree/c165997c54e71dad897460232d595db7cf2c06ab). Its native tree is `fd0748a8e717a54a7451086f7fcfa6762e0d0b84`. The original fork base `b59b38cd7` has the same tree. The cleanup restores the original process and mod loading code. It removes the extra mechanisms, their settings, bundled examples and generated native binaries.

The retained native changes are the editor launch environment fix, per-mod scheduling preferences, process and system information, waitable timers and the project entries and exports for those features. The scheduling preferences provide no security isolation. The timer API returns a waitable handle. No event dispatcher runs on unload. WTL 10.0.10320 matches the [NuGet archive](https://www.nuget.org/packages/wtl/10.0.10320) with SHA-256 `28670adb25c05772a4b5d7c598c98b1567587b377d689a792845b026768f4d3a`. The bundled log viewer and DIA libraries match the upstream revision.

Run `node scripts/check-native-source.mjs` before building in a clean checkout. It verifies the Git index of the reviewed native source, dependencies and log viewer, and rejects changes outside the index to these files. It also blocks tracked generated binaries and unexpected sample mods. Review changes against the reference before revising the SHA-256 fingerprint of the NUL-separated `git ls-files --stage` records. A matching fingerprint only indicates that those inputs match this review. It cannot establish the trustworthiness of downloaded tools, third-party mods or an installed copy.

Windows CI rebuilds the application and all three engine targets, checks their file formats and exports, then tests DLL loading and portable INI storage in isolated x86, x64 and ARM64 processes. The packaging job compares seven native files to the tested build, checks the webview and verifies the bundled starters, renderer and log viewer against the checkout. Alongside the minimal editor fixture, main builds exercise a [full x64 VSCodium installation](docs/vscodium-packaging.md) from pinned inputs. The tests never install a service, activate mods or start a system-wide session.

The build receipt detects stale files and accidental substitutions. Anyone with write access to the checkout can also change that receipt. Start from a trusted commit on an isolated builder and verify external inputs independently. See [the test and packaging instructions](CONTRIBUTING.md#native-build-prerequisites).

## Reporting a security problem

Use [GitHub private vulnerability reporting](https://github.com/kai9987kai/windhawk/security/advisories/new) when available. Include the affected revision, observed behavior and relevant sanitized logs. Keep credentials, private data and live payloads out of reports and public issues.
