param(
    [string]$RepoRoot = (Join-Path $PSScriptRoot '..\..'),
    [string]$BasePortableRoot = "$env:LOCALAPPDATA\Programs\Windhawk-Custom-Portable",
    [string]$FallbackRuntimeRoot = "$env:ProgramFiles\Windhawk",
    [string]$OutputInstallerPath,
    [switch]$SkipBuild,
    [string]$BuildOutputRoot
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).ProviderPath
if (!$OutputInstallerPath) {
    $OutputInstallerPath = Join-Path $RepoRoot 'artifacts\windhawk-custom-portable-installer.exe'
}
$OutputInstallerPath = [IO.Path]::GetFullPath($OutputInstallerPath)

Add-Type -AssemblyName System.IO.Compression.FileSystem

function Invoke-Step {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Message,

        [Parameter(Mandatory = $true)]
        [scriptblock]$Action
    )

    Write-Host "==> $Message"
    & $Action
}

function Copy-PortableDirectory {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Source,

        [Parameter(Mandatory = $true)]
        [string]$Destination,
        [string[]]$Exclude = @()
    )

    if (-not (Test-Path -LiteralPath $Source)) {
        throw "Missing source path: $Source"
    }

    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    $options = @('/E', '/XJ', '/COPY:DAT', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
    if ($Exclude.Count) { $options += '/XD'; $options += $Exclude }
    & robocopy $Source $Destination @options | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy mirror failed for $Source -> $Destination with exit code $LASTEXITCODE"
    }
}

function Get-IniValue {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path,

        [Parameter(Mandatory = $true)]
        [string]$Section,

        [Parameter(Mandatory = $true)]
        [string]$Key
    )

    $currentSection = $null

    foreach ($line in Get-Content -LiteralPath $Path) {
        $trimmedLine = $line.Trim()

        if (-not $trimmedLine -or
            $trimmedLine.StartsWith(';') -or
            $trimmedLine.StartsWith('#')) {
            continue
        }

        if ($trimmedLine -match '^\[(.+)\]$') {
            $currentSection = $matches[1]
            continue
        }

        if ($currentSection -and
            $currentSection.Equals($Section, [System.StringComparison]::OrdinalIgnoreCase) -and
            $trimmedLine -match '^(?<key>[^=]+)=(?<value>.*)$') {
            if ($matches['key'].Trim().Equals($Key, [System.StringComparison]::OrdinalIgnoreCase)) {
                return $matches['value'].Trim()
            }
        }
    }

    return $null
}

function Set-PortableAppConfig {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WindhawkIniPath,

        [Parameter(Mandatory = $true)]
        [string]$EngineRelativePath
    )

    @(
        '[Storage]'
        'Portable=1'
        'CompilerPath=Compiler'
        "EnginePath=$EngineRelativePath"
        'UIPath=UI'
        'AppDataPath=Data'
        ''
    ) | Set-Content -Path $WindhawkIniPath -Encoding ASCII
}

function Set-PortableEngineConfig {
    param(
        [Parameter(Mandatory = $true)]
        [string]$StagingRoot,

        [Parameter(Mandatory = $true)]
        [string]$EngineRelativePath
    )

    $engineRootPath = Join-Path $StagingRoot $EngineRelativePath
    $engineIniPath = Join-Path $engineRootPath "engine.ini"
    $engineDataPath = Join-Path $StagingRoot "Data\Engine"
    $relativeEngineDataPath = Get-RelativePath -FromPath $engineRootPath -ToPath $engineDataPath

    New-Item -ItemType Directory -Path $engineRootPath -Force | Out-Null
    New-Item -ItemType Directory -Path $engineDataPath -Force | Out-Null

    @(
        '[Storage]'
        'Portable=1'
        "AppDataPath=$relativeEngineDataPath"
        ''
    ) | Set-Content -Path $engineIniPath -Encoding ASCII
}

function Get-RelativePath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FromPath,

        [Parameter(Mandatory = $true)]
        [string]$ToPath
    )

    $normalizedFromPath = [System.IO.Path]::GetFullPath($FromPath).TrimEnd('\') + '\'
    $normalizedToPath = [System.IO.Path]::GetFullPath($ToPath)
    $fromUri = New-Object System.Uri($normalizedFromPath)
    $toUri = New-Object System.Uri($normalizedToPath)
    $relativeUri = $fromUri.MakeRelativeUri($toUri)

    return [System.Uri]::UnescapeDataString($relativeUri.ToString()).Replace('/', '\')
}

function Get-CSharpCompilerPath {
    $command = Get-Command csc.exe -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }

    $candidates = @(
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
        (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
    )

    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) {
            return $candidate
        }
    }

    throw "csc.exe not found"
}

function Copy-OptionalFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Source,

        [Parameter(Mandatory = $true)]
        [string]$Destination
    )

    if (-not (Test-Path -LiteralPath $Source)) {
        return $false
    }

    $destinationDirectory = Split-Path -Parent $Destination
    if ($destinationDirectory) {
        New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
    }

    Copy-Item -LiteralPath $Source -Destination $Destination -Force
    return $true
}

$installerBuildRoot = if ($BuildOutputRoot) {
    [IO.Path]::GetFullPath($BuildOutputRoot)
} else {
    Join-Path $RepoRoot 'artifacts\portable-build'
}
$extensionRepoRoot = Join-Path $RepoRoot 'src\vscode-windhawk'
$webviewRepoRoot = Join-Path $RepoRoot 'src\vscode-windhawk-ui'
$portableAppConfigPath = Join-Path $BasePortableRoot 'windhawk.ini'
$nativeRoot = Join-Path $RepoRoot 'src\windhawk\Release'
$nativeCheck = Join-Path $RepoRoot 'scripts\check-native-release.ps1'
if (!(Test-Path -LiteralPath $portableAppConfigPath -PathType Leaf)) {
    throw "Portable baseline config not found: $portableAppConfigPath"
}

$engineRelativePath = Get-IniValue -Path $portableAppConfigPath -Section 'Storage' -Key 'EnginePath'
if ($engineRelativePath -notmatch '^Engine[\\/][a-z0-9][a-z0-9._-]*$' -or !$engineRelativePath) {
    throw 'Expected a versioned Engine directory inside the portable root'
}
$engineRelativePath = $engineRelativePath.Replace('/', '\')

# Validate inputs before touching output directories, even for a repack.
$runtimeUI = Join-Path $BasePortableRoot 'UI'
if (!(Test-Path -LiteralPath $runtimeUI) -and $FallbackRuntimeRoot) {
    $runtimeUI = Join-Path $FallbackRuntimeRoot 'UI'
}
& node (Join-Path $RepoRoot 'scripts\check-dependencies.mjs') --runtime $runtimeUI
if ($LASTEXITCODE -ne 0) {
    throw 'Runtime dependency check failed. Staging was not changed.'
}
& node (Join-Path $RepoRoot 'scripts\check-editor.mjs') $runtimeUI
if ($LASTEXITCODE) { throw 'Editor executable check failed. Staging was not changed.' }
& $nativeCheck -Root $nativeRoot
if ($BuildOutputRoot -and (Test-Path -LiteralPath $installerBuildRoot)) {
    throw 'Choose a new directory for -BuildOutputRoot'
}

$runtimeCompiler = Join-Path $BasePortableRoot 'Compiler'
if (!(Test-Path -LiteralPath (Join-Path $runtimeCompiler 'bin\clang++.exe')) -and $FallbackRuntimeRoot) {
    $runtimeCompiler = Join-Path $FallbackRuntimeRoot 'Compiler'
}
if (!(Test-Path -LiteralPath (Join-Path $runtimeCompiler 'bin\clang++.exe') -PathType Leaf)) {
    throw 'Compiler is missing from the baseline and fallback runtime'
}
$runtimeEngine = Join-Path $BasePortableRoot $engineRelativePath
if (!(Test-Path -LiteralPath $runtimeEngine) -and $FallbackRuntimeRoot) {
    $runtimeEngine = Join-Path $FallbackRuntimeRoot $engineRelativePath
}

if (!$SkipBuild) {
    Invoke-Step -Message 'Build webview UI' -Action {
        Push-Location $webviewRepoRoot
        $previousOptions = $env:NODE_OPTIONS
        try {
            $env:NODE_OPTIONS = '--max-old-space-size=4096'
            & .\node_modules\.bin\nx.cmd build vscode-windhawk-ui
            if ($LASTEXITCODE) { throw 'Webview build failed' }
        } finally {
            $env:NODE_OPTIONS = $previousOptions
            Pop-Location
        }
    }
    Invoke-Step -Message 'Build production extension and native file lock' -Action {
        Push-Location $extensionRepoRoot
        try {
            & npm.cmd run webpack-prod
            if ($LASTEXITCODE) { throw 'Extension build failed' }
        } finally { Pop-Location }
    }
}

$webview = Join-Path $webviewRepoRoot 'dist\apps\vscode-windhawk-ui'
if ($SkipBuild -and !(Test-Path -LiteralPath (Join-Path $webview 'index.html'))) {
    $webview = Join-Path $extensionRepoRoot 'webview'
}
foreach ($required in @((Join-Path $webview 'index.html'),
        (Join-Path $extensionRepoRoot 'dist\extension.js'),
        (Join-Path $extensionRepoRoot 'dist\fs-ext\build\Release\fs_ext.node'))) {
    if (!(Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing production output: $required" }
}

# Start empty. Never inherit a previous engine, root executable, extension,
# user profile or installed mod from a portable installation.
$run = Join-Path $installerBuildRoot ('build-' + [guid]::NewGuid().ToString('N'))
$stagingRoot = Join-Path $run 'staging'
$payloadZipPath = Join-Path $run 'windhawk-custom-portable.zip'
$installer = Join-Path $run 'installer.exe'
$extensionTargetRoot = Join-Path $stagingRoot 'UI\resources\app\extensions\windhawk'
$engineTarget = Join-Path $stagingRoot $engineRelativePath

foreach ($dir in @((Join-Path $RepoRoot 'artifacts'), $installerBuildRoot)) {
    if ((Test-Path -LiteralPath $dir) -and ((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Linked build directory: $dir"
    }
}
New-Item -ItemType Directory -Path $stagingRoot -Force | Out-Null
Invoke-Step -Message 'Stage editor and compiler' -Action {
    Copy-PortableDirectory $runtimeUI (Join-Path $stagingRoot 'UI') -Exclude @(
        (Join-Path $runtimeUI 'resources\app\extensions\windhawk'),
        (Join-Path $runtimeUI 'data')
    )
    Copy-PortableDirectory $runtimeCompiler (Join-Path $stagingRoot 'Compiler')
    foreach ($file in 'windhawk-x64-helper.exe', 'command-line.txt') {
        Copy-OptionalFile (Join-Path $BasePortableRoot $file) (Join-Path $stagingRoot $file) | Out-Null
    }
}

Invoke-Step -Message 'Stage application and tested engine' -Action {
    Copy-Item -LiteralPath (Join-Path $nativeRoot 'windhawk.exe') -Destination $stagingRoot
    foreach ($arch in '32','64','arm64') {
        $target = Join-Path $engineTarget $arch
        New-Item -ItemType Directory -Path $target -Force | Out-Null
        foreach ($file in 'windhawk.dll','windhawk.lib') {
            Copy-Item -LiteralPath (Join-Path $nativeRoot "$arch\$file") -Destination $target
        }
        foreach ($aux in 'msdia140_windhawk.dll','symsrv_windhawk.dll','symsrv.yes') {
            Copy-OptionalFile (Join-Path $runtimeEngine "$arch\$aux") (Join-Path $target $aux) | Out-Null
        }
    }
    Set-PortableAppConfig (Join-Path $stagingRoot 'windhawk.ini') $engineRelativePath
    Set-PortableEngineConfig $stagingRoot $engineRelativePath
    & $nativeCheck -Root $stagingRoot -EngineRelativePath $engineRelativePath
}

Invoke-Step -Message 'Stage extension and webview' -Action {
    foreach ($dir in 'assets','dist','files','prebuilds','syntaxes') {
        Copy-PortableDirectory (Join-Path $extensionRepoRoot $dir) (Join-Path $extensionTargetRoot $dir) -Exclude '__pycache__'
    }
    Copy-PortableDirectory $webview (Join-Path $extensionTargetRoot 'webview')
    foreach ($file in 'package.json','package.nls.json','README.md') {
        Copy-Item -LiteralPath (Join-Path $extensionRepoRoot $file) -Destination $extensionTargetRoot
    }
    Copy-Item -LiteralPath (Join-Path $extensionRepoRoot 'LICENSE') -Destination (Join-Path $extensionTargetRoot 'LICENSE.txt')
    & (Join-Path $RepoRoot 'scripts\check-portable.ps1') -Root $stagingRoot
}

Invoke-Step -Message 'Compile the portable installer' -Action {
    [IO.Compression.ZipFile]::CreateFromDirectory($stagingRoot, $payloadZipPath, [IO.Compression.CompressionLevel]::Optimal, $false)
    $csc = Get-CSharpCompilerPath
    & $csc /nologo /target:winexe "/out:$installer" "/resource:$payloadZipPath,WindhawkPortablePayload.zip" `
        /r:System.Windows.Forms.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll `
        (Join-Path $RepoRoot 'artifacts\installer-build\InstallerStub.cs')
    if ($LASTEXITCODE) { throw "Installer compilation failed with exit code $LASTEXITCODE" }
}

# Replace only this build's outputs. A failed preflight or compilation leaves
# previous staging intact. Do not delete unrelated files under portable-build.
$publishedStage = Join-Path $installerBuildRoot 'staging'
if (Test-Path -LiteralPath $publishedStage) {
    $previous = Get-Item -LiteralPath $publishedStage
    if (!$previous.PSIsContainer -or ($previous.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $previous.FullName -ne [IO.Path]::GetFullPath($publishedStage)) { throw 'Unexpected staging location' }
    $backups = Join-Path $RepoRoot 'artifacts\backups'
    New-Item -ItemType Directory -Force -Path $backups | Out-Null
    if ((Get-Item -LiteralPath $backups).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked backup folder' }
    [IO.Directory]::Move($previous.FullName, (Join-Path $backups ('staging-' + [guid]::NewGuid().ToString('N'))))
}
if ((Resolve-Path -LiteralPath $stagingRoot).Path -ne [IO.Path]::GetFullPath($stagingRoot)) { throw 'Unexpected staging source' }
[IO.Directory]::Move($stagingRoot, $publishedStage)
Move-Item -LiteralPath $payloadZipPath -Destination (Join-Path $installerBuildRoot 'windhawk-custom-portable.zip') -Force
New-Item -ItemType Directory -Path (Split-Path -Parent $OutputInstallerPath) -Force | Out-Null
Move-Item -LiteralPath $installer -Destination $OutputInstallerPath -Force
[IO.Directory]::Delete($run, $false)
Write-Output "Portable installer created at $OutputInstallerPath"
