param([Parameter(Mandatory)][string]$Root)

# Shared read-only preflight for staged installs and Program Files updates.
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath $Root).ProviderPath
$repo = Split-Path -Parent $PSScriptRoot
$ini = Join-Path $Root 'windhawk.ini'
$storage = @{}
$inStorage = $false
foreach ($line in Get-Content -LiteralPath $ini) {
    if ($line.Trim() -match '^\[(.+)\]$') { $inStorage = $Matches[1] -eq 'Storage' }
    elseif ($inStorage -and $line -match '^([^;#=]+)=(.*)$') {
        $key = $Matches[1].Trim()
        if ($storage.ContainsKey($key)) { throw "Duplicate storage setting $key" }
        $storage[$key] = $Matches[2].Trim()
    }
}
if ($storage.Portable -ne '1' -or $storage.UIPath -ne 'UI' -or
    $storage.CompilerPath -ne 'Compiler' -or $storage.AppDataPath -ne 'Data' -or
    $storage.EnginePath -notmatch '^Engine[\\/][a-z0-9][a-z0-9._-]*$') {
    throw 'Expected a self-contained portable installation'
}
& node (Join-Path $PSScriptRoot 'check-dependencies.mjs') --runtime (Join-Path $Root 'UI')
if ($LASTEXITCODE) { throw 'Unsupported portable editor metadata' }
& node (Join-Path $PSScriptRoot 'check-editor.mjs') (Join-Path $Root 'UI') --packaged
if ($LASTEXITCODE) { throw 'Incompatible portable editor or native extension module' }
$app = Get-Content -LiteralPath "$Root\UI\resources\app\package.json" -Raw | ConvertFrom-Json
if ($app.name -eq 'VSCodium' -and !$app.dependencies.electron -and
    !$app.devDependencies.electron -and !$app.optionalDependencies.electron) {
    & node (Join-Path $PSScriptRoot 'check-portable-inputs.mjs') $Root
    if ($LASTEXITCODE) { throw 'Unexpected compiler or runtime support files' }
}
& (Join-Path $PSScriptRoot 'check-native-release.ps1') -Root $Root -EngineRelativePath $storage.EnginePath

$extension = 'UI\resources\app\extensions\windhawk'
& node (Join-Path $PSScriptRoot 'check-extension-files.mjs') (Join-Path $Root $extension)
if ($LASTEXITCODE) { throw 'Packaged extension files differ from the checkout' }
& node (Join-Path $PSScriptRoot 'check-webview.mjs') (Join-Path $repo 'src\vscode-windhawk-ui') (Join-Path $Root "$extension\webview")
if ($LASTEXITCODE) { throw 'Incomplete or invalid packaged webview' }
foreach ($file in @('Compiler\bin\clang++.exe', "$extension\dist\extension.js",
        "$extension\dist\fs-ext\build\Release\fs_ext.node", "$extension\webview\index.html",
        (Join-Path $storage.EnginePath 'engine.ini'))) {
    if (!(Test-Path -LiteralPath (Join-Path $Root $file) -PathType Leaf)) {
        throw "Missing required portable file $file"
    }
}
