# Only pass an installer built from this checkout in a trusted environment.
# Extract into a new test root. No shortcuts, services or mod sessions.
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$StagingRoot,
    [Parameter(Mandatory)][ValidateSet('x64','arm64')][string]$Architecture,
    [switch]$CheckUpgrade,
    [switch]$Keep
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
function Invoke-PortableSetup {
    $proc = Start-Process -FilePath $Installer -ArgumentList @('/silent','/noshortcuts',('/dir="' + $target + '"')) `
        -WindowStyle Hidden -WorkingDirectory $work -PassThru -RedirectStandardError "$work\setup.log"
    if (!$proc.WaitForExit(600000)) {
        $proc.Kill($true)
        throw 'Installer did not finish within ten minutes'
    }
    if ($proc.ExitCode) { throw "Setup failed ($($proc.ExitCode)) $(Get-Content "$work\setup.log" -Raw)" }
    & node "$PSScriptRoot\check-portable-inputs.mjs" --compare $StagingRoot $target
    if ($LASTEXITCODE) { throw 'Installed files differ from staging' }
    & "$PSScriptRoot\check-portable.ps1" -Root $target
}
try {
    Write-Output "Testing $Architecture installer in $work"
    Invoke-PortableSetup
    if (Get-ChildItem -LiteralPath "$target\Data" -Recurse -File -Force) {
        throw 'Unexpected user data in fresh installation'
    }
    Set-Content -LiteralPath $settings -Value @('[Settings]', 'Language=en', 'DisableUpdateCheck=1', 'SafeMode=1') -Encoding ascii
    [IO.File]::WriteAllText($marker, 'preserve user settings')
    if ($CheckUpgrade) {
        $before = (Get-FileHash -LiteralPath $settings).Hash
        Set-Content -LiteralPath "$target\UI\stale.txt" -Value 'obsolete'
        Invoke-PortableSetup
        if ((Get-FileHash -LiteralPath $settings).Hash -ne $before -or
            [IO.File]::ReadAllText($marker) -ne 'preserve user settings' -or
            (Test-Path -LiteralPath "$target\UI\stale.txt")) { throw 'Update did not preserve data or replace managed files' }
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
        $actual = (Resolve-Path -LiteralPath $work).ProviderPath
        if ($actual -ne [IO.Path]::GetFullPath((Join-Path $parent $name)) -or
            $name -notmatch '^wh-install-[0-9a-f]{32}$' -or
            ((Get-Item -LiteralPath $actual).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Unexpected test installation location'
        }
        Remove-Item -LiteralPath $actual -Recurse -Force
    }
}
