# Use an isolated checkout. This script never starts the app or a mod session.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$native = Join-Path $root 'src\windhawk'
& node (Join-Path $PSScriptRoot 'check-native-source.mjs')
if ($LASTEXITCODE) { throw 'Native source verification failed' }

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -version '[17.0,18.0)' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 Microsoft.VisualStudio.Component.VC.ATL Microsoft.VisualStudio.Component.VC.Tools.ARM64 -property installationPath
if (!$vs) { throw 'Visual Studio 2022 C++ tools with ATL and ARM64 are required' }
Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64'

$solution = Join-Path $native 'windhawk.sln'
$release = Join-Path $native 'Release'
$receipt = Join-Path $release 'verified-native.json'
if (Test-Path -LiteralPath $receipt) { Remove-Item -LiteralPath $receipt }
$expected = Get-Content (Join-Path $native 'engine\_exports.def') |
    ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^\w+$' -and $_ -ne 'EXPORTS' }
$targets = @(
    @{Project='app'; Platform='Win32'; File='windhawk.exe'; Machine=0x14c}
    @{Project='engine'; Platform='Win32'; File='32\windhawk.dll'; Machine=0x14c}
    @{Project='engine'; Platform='x64'; File='64\windhawk.dll'; Machine=0x8664}
    @{Project='engine'; Platform='ARM64'; File='arm64\windhawk.dll'; Machine=0xaa64}
)

foreach ($target in $targets) {
    $label = "$($target.Project) $($target.Platform)"
    Write-Output "Building $label"
    & msbuild.exe $solution /nologo /m /verbosity:minimal "/t:$($target.Project):Rebuild" /p:Configuration=Release "/p:Platform=$($target.Platform)"
    if ($LASTEXITCODE) { throw "Build failed for $label" }
    $file = Join-Path $release $target.File
    $bytes = [IO.File]::ReadAllBytes($file)
    $offset = [BitConverter]::ToInt32($bytes, 60)
    if ([BitConverter]::ToUInt32($bytes, $offset) -ne 0x4550 -or
        [BitConverter]::ToUInt16($bytes, $offset + 4) -ne $target.Machine) {
        throw "Invalid PE architecture for $label"
    }
    if ($target.Project -eq 'engine') {
        $exports = & dumpbin.exe /nologo /exports $file
        if ($LASTEXITCODE) { throw "Cannot read $label exports" }
        foreach ($name in $expected) {
            if (!($exports -cmatch "\s$([regex]::Escape($name))(\s|$)")) {
                throw "$label missing export $name"
            }
        }
        Write-Output "Verified $label architecture and $($expected.Count) exports"
    }
}

$tests = Join-Path $root 'tests\native'
$temp = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("windhawk-native-" + [guid]::NewGuid().ToString('N')))
Push-Location $temp.FullName
try {
    & cl.exe /nologo /std:c++20 /EHsc /DUNICODE /D_UNICODE "/I$tests" "/I$native\shared" "/I$native\shared\libraries" "/I$native\engine" "$tests\portable.cpp" "$native\shared\portable_settings.cpp" advapi32.lib /Fe:portable-check.exe
    if ($LASTEXITCODE) { throw 'Could not compile the native smoke test' }
    & .\portable-check.exe (Join-Path $release '64\windhawk.dll') (Join-Path $temp.FullName 'engine.ini')
    if ($LASTEXITCODE) { throw 'Native smoke test failed' }
} finally {
    Pop-Location
}

# Only write a receipt after all configurations and the isolated test pass.
$hashes = [ordered]@{}
foreach ($name in @('windhawk.exe', '32\windhawk.dll', '32\windhawk.lib',
                    '64\windhawk.dll', '64\windhawk.lib', 'arm64\windhawk.dll', 'arm64\windhawk.lib')) {
    $hashes[$name] = (Get-FileHash -LiteralPath (Join-Path $release $name) -Algorithm SHA256).Hash
}
[ordered]@{
    sourcePolicy = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'check-native-source.mjs') -Algorithm SHA256).Hash
    files = $hashes
} | ConvertTo-Json | Set-Content -LiteralPath $receipt -Encoding ASCII
Write-Output 'Recorded seven verified Release files.'
