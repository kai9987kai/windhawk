param(
    [string]$SourceRoot = "$env:LOCALAPPDATA\Programs\Windhawk-Custom-Portable",
    [string]$TargetRoot = "$env:ProgramFiles\Windhawk",
    [switch]$ValidateOnly
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
$sourceRoot = (Resolve-Path -LiteralPath $SourceRoot).ProviderPath
$targetRoot = (Resolve-Path -LiteralPath $TargetRoot).ProviderPath
$backupRoot = Join-Path $repoRoot ("artifacts\backups\programfiles-windhawk-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
$logPath = Join-Path $repoRoot "artifacts\installer-build\replace_programfiles_windhawk.log"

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

    foreach ($line in Get-Content -Path $Path) {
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

function Set-InstalledEngineConfig {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WindhawkIniPath,

        [Parameter(Mandatory = $true)]
        [string]$EngineIniPath
    )

    $portableValue = Get-IniValue -Path $WindhawkIniPath -Section 'Storage' -Key 'Portable'
    if ($portableValue -and $portableValue -ne '0') {
        throw "Target windhawk.ini is configured for portable mode: $WindhawkIniPath"
    }

    $appDataPath = Get-IniValue -Path $WindhawkIniPath -Section 'Storage' -Key 'AppDataPath'
    $registryKey = Get-IniValue -Path $WindhawkIniPath -Section 'Storage' -Key 'RegistryKey'

    if (-not $appDataPath) {
        throw "Target windhawk.ini is missing Storage/AppDataPath: $WindhawkIniPath"
    }

    if (-not $registryKey) {
        throw "Target windhawk.ini is missing Storage/RegistryKey: $WindhawkIniPath"
    }

    $engineAppDataPath = $appDataPath.TrimEnd('\') + '\Engine'
    $engineRegistryKey = $registryKey.TrimEnd('\') + '\Engine'
    $engineIniDirectory = Split-Path -Parent $EngineIniPath

    if (-not (Test-Path $engineIniDirectory)) {
        New-Item -ItemType Directory -Path $engineIniDirectory -Force | Out-Null
    }

    @(
        '[Storage]'
        'Portable=0'
        "AppDataPath=$engineAppDataPath"
        "RegistryKey=$engineRegistryKey"
        ''
    ) | Set-Content -Path $EngineIniPath -Encoding ASCII
}

# Validate both roots before any backup, process stop, or write.
& (Join-Path $repoRoot 'scripts\check-portable.ps1') -Root $sourceRoot
$sourceConfig = Join-Path $sourceRoot 'windhawk.ini'
$targetConfig = Join-Path $targetRoot 'windhawk.ini'
$targetExe = Join-Path $targetRoot 'windhawk.exe'
if (!(Test-Path -LiteralPath $targetExe -PathType Leaf) -or
    (Get-IniValue $targetConfig 'Storage' 'Portable') -ne '0' -or
    !(Get-IniValue $targetConfig 'Storage' 'AppDataPath') -or
    !(Get-IniValue $targetConfig 'Storage' 'RegistryKey') -or
    (Get-IniValue $targetConfig 'Storage' 'EnginePath') -ne (Get-IniValue $sourceConfig 'Storage' 'EnginePath')) {
    throw 'Expected an installed Windhawk target with matching engine version and storage settings'
}
foreach ($dir in @($sourceRoot, $targetRoot)) {
    if (((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-ChildItem -LiteralPath $dir -Recurse -Force -Attributes ReparsePoint | Select-Object -First 1)) {
        throw "Linked installation path: $dir"
    }
}
if ($ValidateOnly) { return }
Start-Transcript -Path $logPath -Force | Out-Null
try {
    Get-Process windhawk -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $targetExe } | ForEach-Object {
        try {
            Stop-Process -Id $_.Id -Force -ErrorAction Stop
        } catch {
            Write-Warning ("Could not stop PID {0}: {1}" -f $_.Id, $_.Exception.Message)
        }
    }

    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null

    & robocopy $targetRoot $backupRoot /E /COPY:DAT /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "Backup robocopy failed with exit code $LASTEXITCODE"
    }

    foreach ($dir in @("Compiler", "Engine", "UI")) {
        & robocopy (Join-Path $sourceRoot $dir) (Join-Path $targetRoot $dir) /MIR /COPY:DAT /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) {
            throw "Mirror robocopy failed for $dir with exit code $LASTEXITCODE"
        }
    }

    foreach ($file in @("command-line.txt", "windhawk-x64-helper.exe", "windhawk.exe")) {
        $sourceFile = Join-Path $sourceRoot $file
        if (Test-Path $sourceFile) {
            Copy-Item $sourceFile (Join-Path $targetRoot $file) -Force
        }
    }

    $targetWindhawkIniPath = Join-Path $targetRoot "windhawk.ini"
    if (-not (Test-Path $targetWindhawkIniPath)) {
        throw "Installed target config not found after copy: $targetWindhawkIniPath"
    }

    $engineIniPaths = @(Get-ChildItem -Path (Join-Path $targetRoot "Engine") -Filter "engine.ini" -Recurse -File -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty FullName)

    if ($engineIniPaths.Count -eq 0) {
        $activeEnginePath = Get-IniValue -Path $targetWindhawkIniPath -Section 'Storage' -Key 'EnginePath'
        if (-not $activeEnginePath) {
            throw "Target windhawk.ini is missing Storage/EnginePath: $targetWindhawkIniPath"
        }

        $engineIniPaths = @((Join-Path $targetRoot (Join-Path $activeEnginePath "engine.ini")))
    }

    foreach ($engineIniPath in $engineIniPaths) {
        Set-InstalledEngineConfig -WindhawkIniPath $targetWindhawkIniPath -EngineIniPath $engineIniPath
    }

    & (Join-Path $repoRoot 'scripts\check-native-release.ps1') -Root $targetRoot -EngineRelativePath (Get-IniValue $targetConfig 'Storage' 'EnginePath')
    Start-Process -FilePath $targetExe -WorkingDirectory $targetRoot
    Write-Host "Replacement completed successfully."
    Write-Host "Backup: $backupRoot"
} finally {
    Stop-Transcript | Out-Null
}
