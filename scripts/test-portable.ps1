# End-to-end package check for a fresh Windows build checkout. No global install,
# shortcuts or Windhawk sessions. The test editor uses the real locked Electron
# binary and a minimal app manifest. This is not a VSCodium release.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$builder = Join-Path $repo 'artifacts\installer-build\build_custom_portable.ps1'
$compat = Join-Path $repo 'artifacts\installer-build\installer-build\build_custom_portable.ps1'

$extension = Join-Path $repo 'src\vscode-windhawk'
$electron = Join-Path $extension 'node_modules\electron\dist'
$pin = (Get-Content (Join-Path $extension 'package.json') -Raw | ConvertFrom-Json).devDependencies.electron
$version = (Get-Item (Join-Path $electron 'electron.exe')).VersionInfo.ProductVersion
if ($version -ne $pin) { throw "Installed Electron $version differs from the lock target $pin" }
$parent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
$name = 'windhawk-ci-' + [guid]::NewGuid().ToString('N')
$temp = (New-Item -ItemType Directory -Path (Join-Path $parent $name)).FullName

function Test-PortablePackage {
    $build = Join-Path $temp 'package'
    $base = Join-Path $temp 'test baseline'
    $path = Join-Path $base 'windhawk.ini'
    $app = Join-Path $base 'UI\resources\app'
    $manifest = Join-Path $app 'package.json'
    $engine = 'Engine\1.7.3'
    $installer = Join-Path $temp 'portable check.exe'
    $target = Join-Path $temp 'test install'
    $parameters = @{
        BasePortableRoot = $base
        FallbackRuntimeRoot = ''
        OutputInstallerPath = $installer
        BuildOutputRoot = $build
    }

    New-Item -ItemType Directory -Path $base | Out-Null
    Copy-Item -LiteralPath $electron -Destination (Join-Path $base 'UI') -Recurse
    # Model the launcher's Code.exe fallback in this temporary fixture only.
    Rename-Item -LiteralPath "$base\UI\electron.exe" -NewName 'Code.exe'
    if ((Get-FileHash "$base\UI\Code.exe").Hash -ne (Get-FileHash "$electron\electron.exe").Hash) {
        throw 'The test runtime differs from the locked Electron download'
    }
    New-Item -ItemType Directory -Path "$app\extensions\windhawk","$base\Compiler\bin","$base\$engine\32","$base\Data" -Force | Out-Null
    # Deliberate markers for the unavailable compiler and forbidden carry-over files.
    Set-Content "$base\Compiler\bin\clang++.exe" 'Compiler fixture, never executed'
    Set-Content "$base\windhawk.exe" 'old'
    Set-Content "$base\$engine\32\windhawk.dll" 'old'
    Set-Content "$base\$engine\32\unknown.dll" 'old'
    Set-Content "$base\Data\private.txt" 'private'
    Set-Content "$app\extensions\windhawk\old.txt" 'old'
    Set-Content $path "[Storage]`r`nPortable=1`r`nEnginePath=$engine" -Encoding ascii
    @{ name='windhawk-fixture'; version='1.0.0'; devDependencies=@{ electron=$version } } |
        ConvertTo-Json | Set-Content $manifest -Encoding ascii

    & $builder @parameters
    if (!(Test-Path -LiteralPath $installer -PathType Leaf)) { throw 'Installer was not created' }
    $installerHash = (Get-FileHash $installer).Hash
    $staged = Join-Path $build 'staging'
    $zip = Join-Path $build 'windhawk-custom-portable.zip'
    if (!(Test-Path -LiteralPath $zip -PathType Leaf)) { throw 'Portable archive was not created' }

    $zipHash = (Get-FileHash $zip).Hash
    # The native launcher prefers VSCodium.exe. A good fallback and valid
    # metadata must not hide a broken primary executable during a repack.
    Set-Content "$base\UI\VSCodium.exe" 'invalid primary editor'
    $failed = $false
    try { & $compat @parameters -SkipBuild } catch {
        if ($_.Exception.Message -notlike 'Editor executable check failed*') { throw }
        $failed = $true
    }
    if (!$failed) { throw 'Invalid primary editor was accepted' }

    # A bad input must fail before either output is changed, even on the legacy path.
    Set-Content $manifest '{"devDependencies":{"electron":"19.1.8"}}' -Encoding ascii
    $failed = $false
    try { & $compat @parameters -SkipBuild } catch {
        if ($_.Exception.Message -notlike 'Runtime dependency check failed*') { throw }
        $failed = $true
    }
    if (!$failed -or (Get-FileHash $installer).Hash -ne $installerHash -or (Get-FileHash $zip).Hash -ne $zipHash) {
        throw 'Retired editor was accepted or changed a previous output'
    }
    & "$PSScriptRoot\check-native-release.ps1" -Root $staged -EngineRelativePath $engine

    $proc = Start-Process -FilePath $installer -ArgumentList @('/silent','/noshortcuts',('/dir="' + $target + '"')) `
        -WindowStyle Hidden -PassThru
    if (!$proc.WaitForExit(180000)) { $proc.Kill(); throw 'Portable installation timed out' }
    if ($proc.ExitCode) { throw "Portable installation failed with exit code $($proc.ExitCode)" }

    & "$PSScriptRoot\check-portable.ps1" -Root $target
    $installed = Join-Path $target 'UI\resources\app\extensions\windhawk'
    # Only render the verified bundled starter. Do not compile or load a mod.
    $python = Join-Path $installed 'files\python'
    $rendered = & python -I -B "$python\render_mod.py" "$installed\files\mod_template_python.wh.py" --module-root $python
    if ($LASTEXITCODE -or !($rendered -match '==WindhawkMod==') -or !($rendered -match '@id\s+python-automation$') -or
        !($rendered -match '==WindhawkModSettings==') -or !($rendered -match '\bWh_ModInit\s*\(')) {
        throw 'Installed Python starter did not render correctly'
    }
    Write-Output "Rendered $($rendered.Count) lines using the installed Python starter."
    foreach ($stale in "$installed\old.txt","$target\Data\private.txt","$target\$engine\32\unknown.dll") {
        if (Test-Path -LiteralPath $stale) { throw "Unexpected baseline file $stale" }
    }
    if (!(Select-String -LiteralPath "$target\windhawk.ini" -SimpleMatch "EnginePath=$engine") -or
        !(Select-String -LiteralPath "$target\$engine\engine.ini" -SimpleMatch 'AppDataPath=..\..\Data\Engine')) {
        throw 'Portable storage paths do not match'
    }
    $builtIndex = Join-Path $repo 'src\vscode-windhawk-ui\dist\apps\vscode-windhawk-ui\index.html'
    if ((Get-FileHash $builtIndex).Hash -ne (Get-FileHash "$installed\webview\index.html").Hash) {
        throw 'Installed webview does not match the production build'
    }
    if ((Get-FileHash "$target\UI\Code.exe").Hash -ne (Get-FileHash "$electron\electron.exe").Hash) {
        throw 'Installed editor differs from the locked Electron download'
    }
    & node "$PSScriptRoot\test-extension.cjs" "$target\UI\Code.exe" $installed
    if ($LASTEXITCODE) { throw 'Installed extension did not pass the Electron checks' }
    # Test direct staged-copy and staged-move entry points without creating shortcuts.
    $helpers = Join-Path $repo 'artifacts\installer-build'
    $copy = Join-Path $temp 'staged copy'
    & "$helpers\install_staged_portable.ps1" -StagingRoot $staged -TargetRoot $copy -NoShortcuts
    $starter = 'UI\resources\app\extensions\windhawk\files\mod_template.wh.cpp'
    [IO.File]::AppendAllText((Join-Path $copy $starter), 'changed')
    $rejected = $false
    try { & "$PSScriptRoot\check-portable.ps1" -Root $copy } catch {
        if ($_.Exception.Message -notlike 'Packaged extension files differ*') { throw }
        $rejected = $true
    }
    if (!$rejected) { throw 'Modified starter passed the package check' }
    Copy-Item -LiteralPath "$staged\$starter" -Destination "$copy\$starter" -Force
    $changed = Join-Path $copy "$engine\64\windhawk.dll"
    [IO.File]::AppendAllText($changed, 'changed')
    $rejected = $false
    try { & "$PSScriptRoot\check-portable.ps1" -Root $copy } catch {
        if ($_.Exception.Message -notlike 'Missing or changed native file*') { throw }
        $rejected = $true
    }
    if (!$rejected) { throw 'Modified engine passed the release check' }
    Copy-Item -LiteralPath "$staged\$engine\64\windhawk.dll" -Destination $changed -Force
    [IO.File]::WriteAllText("$target\Data\Engine\settings.ini", 'keep')
    & "$helpers\installer-build\install_staged_portable.ps1" -StagingRoot $copy -TargetRoot $target -NoShortcuts -Move
    if ((Test-Path $copy) -or [IO.File]::ReadAllText("$target\Data\Engine\settings.ini") -ne 'keep') {
        throw 'Staged move did not preserve settings'
    }

    # Read-only validation against an inert installed-mode config. Never stop, launch
    # or write to a real machine-wide installation.
    $probe = New-Item -ItemType Directory -Path (Join-Path $temp 'installed-mode probe')
    Set-Content "$probe\windhawk.exe" 'marker'
    Set-Content "$probe\windhawk.ini" @('[Storage]', 'Portable=0', "EnginePath=$engine",
        'AppDataPath=Data', 'RegistryKey=HKCU\Software\WindhawkTest') -Encoding ascii
    & "$helpers\installer-build\replace_programfiles_windhawk.ps1" -SourceRoot $target -TargetRoot $probe.FullName -ValidateOnly
    if (@(Get-ChildItem -LiteralPath $probe.FullName).Count -ne 2) { throw 'Validation changed the probe' }
    Write-Output 'Verified staged copy, native tamper rejection, staged move and read-only installed-mode validation.'
    Write-Output 'Clean portable installer passed on the isolated Electron fixture. No release artifacts published.'
}

try {
    Test-PortablePackage
} finally {
    $actual = (Resolve-Path -LiteralPath $temp).ProviderPath
    if ($actual -ne [IO.Path]::GetFullPath((Join-Path $parent $name)) -or
        $name -notmatch '^windhawk-ci-[0-9a-f]{32}$' -or
        ((Get-Item -LiteralPath $actual).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected portable test location'
    }
    Remove-Item -LiteralPath $actual -Recurse -Force
}
