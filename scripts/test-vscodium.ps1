# Run only on a disposable test installation. Never launches windhawk.exe.
param(
    [Parameter(Mandatory)][string]$Root,
    [Parameter(Mandatory)][ValidateSet('arm64','x64')][string]$Architecture,
    [switch]$StockComparison
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath $Root).ProviderPath
$ui = Join-Path $Root 'UI'
$exe = Join-Path $ui 'VSCodium.exe'
$test = (Resolve-Path -LiteralPath "$PSScriptRoot\..\tests\vscodium").ProviderPath
$compiler = Join-Path $Root 'Compiler'
$pins = Get-Content -LiteralPath "$PSScriptRoot\portable-inputs.json" -Raw | ConvertFrom-Json
$platform = $pins.architectures.$Architecture
$expected = if ($StockComparison) { $platform.stockExeSha256 } else { $platform.exeSha256 }
if ((Get-FileHash -LiteralPath $exe).Hash -ne $expected) { throw "Unexpected $Architecture workbench executable" }
if ($StockComparison) {
    $line = Get-Content -LiteralPath "$Root\windhawk.ini" | Where-Object { $_ -like 'CompilerPath=*' }
    if ($line -and [IO.Path]::IsPathRooted($line.Substring(13))) { $compiler = $line.Substring(13) }
} else {
    & "$PSScriptRoot\check-portable.ps1" -Root $Root
}
if (!(Test-Path -LiteralPath "$compiler\bin\clangd.exe" -PathType Leaf)) { throw 'Missing clangd' }
if (!(Select-String -LiteralPath "$Root\windhawk.ini" -SimpleMatch 'Portable=1') -or
    !(Select-String -LiteralPath "$Root\Data\settings.ini" -SimpleMatch 'DisableUpdateCheck=1')) {
    throw 'Use an isolated portable test install with update checks disabled'
}
$work = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('wh-workbench-' + [guid]::NewGuid().ToString('N')))).FullName
$profile = Join-Path $work 'profile'
$workspace = Join-Path $work 'test workspace'
Write-Output "Isolated workbench output at $work"
New-Item -ItemType Directory -Path "$profile\user-data\User","$profile\extensions",$workspace -Force | Out-Null
@{
    'update.mode'='none'
    'telemetry.telemetryLevel'='off'
    'extensions.autoCheckUpdates'=$false
    'extensions.autoUpdate'=$false
    'workbench.startupEditor'='none'
    'workbench.enableExperiments'=$false
    'git.enabled'=$false
    'clangd.path'=(Join-Path $compiler 'bin\clangd.exe')
    'clangd.checkUpdates'=$false
    'clangd.arguments'=@('-header-insertion=never')
    'editor.wordBasedSuggestions'='off'
    '[plaintext]'=@{ 'editor.wordBasedSuggestions'='currentDocument' }
} | ConvertTo-Json | Set-Content -LiteralPath "$profile\user-data\User\settings.json" -Encoding utf8
$report = Join-Path $work 'results.json'
$variables = @{
    WH_TEST_REPORT=$report
    WH_TEST_WORKSPACE=$workspace
    WH_TEST_ARCH=$Architecture
    WH_TEST_ABI=$(if ($StockComparison) { $pins.stockAbi } else { $pins.electronAbi })
    WH_TEST_ELECTRON=$(if ($StockComparison) { $pins.stockElectron } else { $pins.electronVersion })
    WH_TEST_API=$pins.vscodeApiVersion
    VSCODE_PORTABLE=$profile
    WINDHAWK_UI_PATH=$ui
    WINDHAWK_COMPILER_PATH=$compiler
    WINDHAWK_ARM64_ENABLED=$(if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') { '1' } else { '0' })
    ELECTRON_RUN_AS_NODE=$null
    VSCODE_IPC_HOOK_CLI=$null
    NODE_OPTIONS=$null
}
$argsList = @(
    "`"$workspace`"", '--locale=en', '--skip-welcome', '--skip-release-notes', '--skip-add-to-recently-opened',
    '--disable-updates', '--disable-telemetry', '--disable-workspace-trust', '--new-window',
    "--user-data-dir=`"$profile\user-data`"", "--extensions-dir=`"$profile\extensions`"",
    "--extensionDevelopmentPath=`"$test`"", "--extensionTestsPath=`"$test\run.cjs`""
)
$process = Start-Process -FilePath $exe -ArgumentList $argsList -Environment $variables -WorkingDirectory $work `
    -WindowStyle Hidden -RedirectStandardOutput "$work\out.log" -RedirectStandardError "$work\err.log" -PassThru
try {
    if (!$process.WaitForExit(150000)) {
        $process.Kill($true)
        throw "Workbench timed out. See $work"
    }
    $exitCode = $process.ExitCode
} finally { $process.Dispose() }
if (!(Test-Path -LiteralPath $report -PathType Leaf)) { throw "No editor test report. Exit $exitCode. See $work" }
$result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
$result | ConvertTo-Json -Depth 4
if ($exitCode -or !$result.success) { throw "Workbench test failed. See $work" }
$rendererLogs = Get-ChildItem -LiteralPath "$profile\user-data\logs" -Recurse -File -Filter 'renderer.log'
if (!$rendererLogs) { throw "Missing renderer logs. See $work" }
$mainLogs = Get-ChildItem -LiteralPath "$profile\user-data\logs" -Recurse -File -Filter 'main.log'
if (!$mainLogs) { throw "Missing main process logs. See $work" }
$errors = @($rendererLogs) + @($mainLogs) | Select-String -Pattern @(
    'Unable to write to Workspace Settings', 'Failed to load extension', 'Error loading webview',
    'Failed to load webview', 'Blocked vscode-file request', 'Failed to fetch dynamically imported module'
)
if ($errors) {
    $errors | Select-Object -First 5 | ForEach-Object { Write-Output $_.Line }
    throw "Unexpected workbench error. See $work"
}
Write-Output "Full editor passed on $Architecture."
