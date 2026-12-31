param([Parameter(Mandatory)][ValidateSet('x64','x86','arm64')][string]$Architecture)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$native = Join-Path $root 'src\windhawk'
$release = Join-Path $native 'Release'
$subdir = @{x64='64'; x86='32'; arm64='arm64'}[$Architecture]
& node (Join-Path $PSScriptRoot 'check-native-source.mjs')
if ($LASTEXITCODE) { throw 'Native source verification failed' }

if ($env:VSCMD_ARG_TGT_ARCH -ne $Architecture) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$vs) { throw 'Visual Studio C++ tools are required' }
    Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
    $hostArch = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
    Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments "-arch=$Architecture -host_arch=$hostArch"
}
if ($Architecture -eq 'arm64') {
    # This independent ARM64 runner has no binaries from the x64 build job.
    if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'Arm64') {
        throw 'Use a Windows ARM64 host for this load test'
    }
    $toolset = if ([int]$env:VSCMD_VER.Split('.')[0] -ge 18) { 'v145' } else { 'v143' }
    & msbuild.exe "$native\windhawk.sln" /nologo /m /verbosity:minimal /t:engine:Rebuild /p:Configuration=Release /p:Platform=ARM64 "/p:PlatformToolset=$toolset"
    if ($LASTEXITCODE) { throw 'Native ARM64 rebuild failed' }
} elseif ($Architecture -eq 'x86') {
    & (Join-Path $PSScriptRoot 'check-native-release.ps1') -Root $release
}

Write-Output "Testing $Architecture engine loading and storage"
$tests = Join-Path $root 'tests\native'
$temp = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("windhawk-native-" + [guid]::NewGuid().ToString('N')))
Push-Location $temp.FullName
try {
    & cl.exe /nologo /std:c++20 /EHsc /DUNICODE /D_UNICODE "/I$tests" "/I$native\shared" "/I$native\shared\libraries" "/I$native\engine" "$tests\portable.cpp" "$native\shared\portable_settings.cpp" advapi32.lib /Fe:portable-check.exe
    if ($LASTEXITCODE) { throw 'Could not compile the native smoke test' }
    & .\portable-check.exe (Join-Path $release "$subdir\windhawk.dll") (Join-Path $temp.FullName 'engine.ini')
    if ($LASTEXITCODE) { throw 'Native smoke test failed' }
} finally {
    Pop-Location
}
