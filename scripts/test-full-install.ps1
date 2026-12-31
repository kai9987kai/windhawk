# Only pass an installer built from this checkout in a trusted environment.
# Extract into a new test root. No shortcuts, services or mod sessions.
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$StagingRoot,
    [Parameter(Mandatory)][ValidateSet('x64','arm64')][string]$Architecture,
    [switch]$CheckUpgrade,
    [switch]$Keep,
    [ValidateRange(0,3600)][int]$CleanupTimeoutSeconds = $(
        # Prism on Windows ARM can retain translated x86/x64 binaries
        # for several minutes, including the compiler in the ARM64 package.
        if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') { 1800 } else { 60 }
    )
)
$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path -LiteralPath $Installer).ProviderPath
$StagingRoot = (Resolve-Path -LiteralPath $StagingRoot).ProviderPath
$repo = Split-Path -Parent $PSScriptRoot
foreach ($item in @(
    @('src\vscode-windhawk\dist\extension.js','dist\extension.js'),
    @('src\vscode-windhawk-ui\dist\apps\vscode-windhawk-ui\index.html','webview\index.html')
)) {
    $built = Join-Path $repo $item[0]
    $staged = Join-Path "$StagingRoot\UI\resources\app\extensions\windhawk" $item[1]
    if ((Get-FileHash -LiteralPath $built).Hash -ne (Get-FileHash -LiteralPath $staged).Hash) {
        throw "Staged package differs from production build at $built"
    }
}
$parent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
$name = 'wh-install-' + [guid]::NewGuid().ToString('N')
$work = (New-Item -ItemType Directory -Path (Join-Path $parent $name)).FullName
$target = Join-Path $work 'portable test'
$settings = Join-Path $target 'Data\settings.ini'
$marker = Join-Path $target 'Data\Engine\personal.ini'
$extension = Join-Path $target 'UI\resources\app\extensions\windhawk'
function Invoke-PortableSetup([switch]$ExpectRollback) {
    $log = if ($ExpectRollback) { "$work\rollback.log" } else { "$work\setup.log" }
    $proc = Start-Process -FilePath $Installer -ArgumentList @('/silent','/noshortcuts',('/dir="' + $target + '"')) `
        -WindowStyle Hidden -WorkingDirectory $work -PassThru -RedirectStandardError $log
    try {
        if (!$proc.WaitForExit(600000)) {
            $proc.Kill($true)
            throw 'Installer did not finish within ten minutes'
        }
        # Finish draining redirected setup diagnostics before reading the log.
        $proc.WaitForExit()
        $exitCode = $proc.ExitCode
    } finally { $proc.Dispose() }
    if ($ExpectRollback) {
        if ($exitCode -ne 2 -or !(Get-Content -LiteralPath $log -Raw)) {
            throw "Expected a failed upgrade while the app was locked, got $exitCode"
        }
    } elseif ($exitCode) { throw "Setup failed ($exitCode) $(Get-Content -LiteralPath $log -Raw)" }
}
function Test-InstalledFiles {
    & node "$PSScriptRoot\check-portable-inputs.mjs" --compare $StagingRoot $target
    if ($LASTEXITCODE) { throw 'Installed files differ from staging' }
    & "$PSScriptRoot\check-portable.ps1" -Root $target
}
function Test-SavedSettings {
    if ((Get-FileHash -LiteralPath $settings).Hash -ne $before -or
        [IO.File]::ReadAllText($marker) -ne 'preserve user settings') {
        throw 'Setup did not preserve user settings'
    }
}
try {
    Write-Output "Testing $Architecture installer in $work"
    Invoke-PortableSetup
    Test-InstalledFiles
    if (Get-ChildItem -LiteralPath "$target\Data" -Recurse -File -Force) {
        throw 'Unexpected user data in fresh installation'
    }
    Set-Content -LiteralPath $settings -Value @('[Settings]', 'Language=en', 'DisableUpdateCheck=1', 'SafeMode=1') -Encoding ascii
    [IO.File]::WriteAllText($marker, 'preserve user settings')
    if ($CheckUpgrade) {
        $before = (Get-FileHash -LiteralPath $settings).Hash
        # Force failure after the managed directories have rolled over, before
        # any editor process can hold them open. The old timestamp distinguishes
        # a restored UI from a fresh extraction of the same version.
        $probe = Join-Path $target 'UI\resources\app\package.json'
        $sentinel = [datetime]::new(2001,5,1,2,3,4,[DateTimeKind]::Utc)
        [IO.File]::SetLastWriteTimeUtc($probe, $sentinel)
        $lock = [IO.File]::Open("$target\windhawk.exe", 'Open', 'Read', 'None')
        try { Invoke-PortableSetup -ExpectRollback }
        finally { $lock.Dispose() }
        if ([IO.File]::GetLastWriteTimeUtc($probe) -ne $sentinel -or
            (Get-ChildItem -LiteralPath $work -Force -Filter '.windhawk-install-*')) {
            throw 'Setup did not restore the original UI or left a pending installation'
        }
        Test-SavedSettings
        Test-InstalledFiles
        Write-Output 'Full locked-file rollback preserved UI, program bytes and settings.'

        Set-Content -LiteralPath "$target\UI\stale.txt" -Value 'obsolete'
        Invoke-PortableSetup
        Test-SavedSettings
        Test-InstalledFiles
        if ((Test-Path -LiteralPath "$target\UI\stale.txt") -or
            [IO.File]::GetLastWriteTimeUtc($probe) -eq $sentinel) {
            throw 'Update did not replace managed files'
        }
        Write-Output 'Full installer upgrade preserved both settings files and replaced stale program files.'
    }

    & "$PSScriptRoot\test-toolchain.ps1" -Root $target
    $python = Join-Path $extension 'files\python'
    $rendered = & python -I -B "$python\render_mod.py" "$extension\files\mod_template_python.wh.py" --module-root $python
    if ($LASTEXITCODE -or !($rendered -match '==WindhawkModSettings==') -or !($rendered -match '@id\s+python-automation$')) {
        throw 'Installed Python authoring failed'
    }
    Write-Output "Rendered $($rendered.Count) lines from the installed Python starter."
    & "$PSScriptRoot\test-vscodium.ps1" -Root $target -Architecture $Architecture
    Write-Output "Verified installer SHA-256 $((Get-FileHash -LiteralPath $Installer).Hash)"
} finally {
    if (!$Keep) {
        # Windows can retain handles to the editor and compiler after exit.
        # Retry only transient file errors on this run's disposable path.
        $elapsed = [Diagnostics.Stopwatch]::StartNew()
        $lastFailure = $null
        while ($true) {
            $actual = (Resolve-Path -LiteralPath $work).ProviderPath
            if ($actual -ne [IO.Path]::GetFullPath((Join-Path $parent $name)) -or
                $name -notmatch '^wh-install-[0-9a-f]{32}$' -or
                ((Get-Item -LiteralPath $actual).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'Unexpected test installation location'
            }
            try {
                Remove-Item -LiteralPath $actual -Recurse -Force -ErrorAction Stop
                break
            } catch [IO.IOException], [UnauthorizedAccessException] {
                if ($elapsed.Elapsed.TotalSeconds -ge $CleanupTimeoutSeconds) { throw }
                if ($lastFailure -ne $_.Exception.Message) {
                    $lastFailure = $_.Exception.Message
                    Write-Warning "Waiting for test files to close. $lastFailure"
                }
                Start-Sleep -Seconds ([Math]::Min(5, $CleanupTimeoutSeconds))
            }
        }
    }
}
