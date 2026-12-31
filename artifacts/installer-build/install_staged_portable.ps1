param(
    [Parameter(Mandatory = $true)]
    [string]$StagingRoot,

    [Parameter(Mandatory = $true)]
    [string]$TargetRoot,

    [string]$ShortcutName = 'Windhawk Custom Portable',

    [switch]$Move,
    [switch]$NoShortcuts,
    [switch]$ValidateOnly
)

$ErrorActionPreference = 'Stop'

function New-Shortcut {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ShortcutPath,

        [Parameter(Mandatory = $true)]
        [string]$TargetPath,

        [Parameter(Mandatory = $true)]
        [string]$WorkingDirectory
    )

    $shortcutDirectory = Split-Path -Parent $ShortcutPath
    if ($shortcutDirectory) {
        New-Item -ItemType Directory -Path $shortcutDirectory -Force | Out-Null
    }

    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($ShortcutPath)
    $shortcut.TargetPath = $TargetPath
    $shortcut.WorkingDirectory = $WorkingDirectory
    $shortcut.IconLocation = "$TargetPath,0"
    $shortcut.Save()
}

$resolvedStagingRoot = (Resolve-Path -LiteralPath $StagingRoot).ProviderPath.TrimEnd('\')
$resolvedTargetRoot = [IO.Path]::GetFullPath($TargetRoot).TrimEnd('\')
$parent = Split-Path -Parent $resolvedTargetRoot
if (!$parent -or $resolvedStagingRoot -eq $resolvedTargetRoot -or
    $resolvedStagingRoot.StartsWith("$resolvedTargetRoot\", [StringComparison]::OrdinalIgnoreCase) -or
    $resolvedTargetRoot.StartsWith("$resolvedStagingRoot\", [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Use separate staging and installation folders'
}
if ([IO.Path]::GetFileName($ShortcutName) -ne $ShortcutName -or !$ShortcutName) {
    throw 'Expected a shortcut name without a directory'
}
foreach ($dir in @($resolvedStagingRoot, $resolvedTargetRoot)) {
    $ancestor = [IO.DirectoryInfo]::new($dir)
    while ($ancestor) {
        if ($ancestor.Exists -and ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Linked installation path: $dir"
        }
        $ancestor = $ancestor.Parent
    }
}
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
& (Join-Path $repoRoot 'scripts\check-portable.ps1') -Root $resolvedStagingRoot
if (Test-Path -LiteralPath $resolvedTargetRoot) {
    $target = Get-Item -LiteralPath $resolvedTargetRoot -Force
    if (!$target.PSIsContainer -or $target.FullName -ne $resolvedTargetRoot) { throw 'Unexpected target' }
    if ((Get-ChildItem -LiteralPath $resolvedTargetRoot -Force | Select-Object -First 1) -and
        (!(Test-Path -LiteralPath "$resolvedTargetRoot\windhawk.exe" -PathType Leaf) -or
         !(Test-Path -LiteralPath "$resolvedTargetRoot\windhawk.ini" -PathType Leaf) -or
         !(Select-String -LiteralPath "$resolvedTargetRoot\windhawk.ini" -Pattern '^\s*Portable\s*=\s*1\s*$'))) {
        throw 'Refusing to replace an unrelated or non-portable installation'
    }
}
foreach ($dir in @($resolvedStagingRoot, $resolvedTargetRoot)) {
    if ((Test-Path -LiteralPath $dir) -and
        (Get-ChildItem -LiteralPath $dir -Recurse -Force -Attributes ReparsePoint | Select-Object -First 1)) {
        throw "Linked entries in $dir"
    }
}
if ($ValidateOnly) { return }

# Preserve a previous installation and all of its data until the copy is verified.
$backup = $null
New-Item -ItemType Directory -Path $parent -Force | Out-Null
if (Test-Path -LiteralPath $resolvedTargetRoot) {
    $backup = $resolvedTargetRoot + '.backup-' + [guid]::NewGuid().ToString('N')
    [IO.Directory]::Move($resolvedTargetRoot, $backup)
}
try {
    if ($Move) {
        Move-Item -LiteralPath $resolvedStagingRoot -Destination $resolvedTargetRoot
    } else {
        Copy-Item -LiteralPath $resolvedStagingRoot -Destination $resolvedTargetRoot -Recurse -Force
    }
    & (Join-Path $repoRoot 'scripts\check-portable.ps1') -Root $resolvedTargetRoot
    if ($backup) {
        foreach ($item in Get-ChildItem -LiteralPath $backup -Force) {
            if ($item.Name -eq 'Data' -and $item.PSIsContainer) {
                $data = Join-Path $resolvedTargetRoot 'Data'
                New-Item -ItemType Directory -Path $data -Force | Out-Null
                Get-ChildItem -LiteralPath $item.FullName -Force | Copy-Item -Destination $data -Recurse -Force
            } elseif ($item.Name -notin @('Engine','Compiler','UI','windhawk.ini','windhawk.exe','windhawk-x64-helper.exe','command-line.txt')) {
                Copy-Item -LiteralPath $item.FullName -Destination $resolvedTargetRoot -Recurse -Force
            }
        }
        Write-Output "Previous portable installation saved at $backup"
    }
} catch {
    if ((Test-Path -LiteralPath $resolvedTargetRoot) -and
        (Resolve-Path -LiteralPath $resolvedTargetRoot).ProviderPath -eq $resolvedTargetRoot) {
        $recovery = if ($Move -and !(Test-Path -LiteralPath $resolvedStagingRoot)) {
            $resolvedStagingRoot
        } else {
            $resolvedTargetRoot + '.incomplete-' + [guid]::NewGuid().ToString('N')
        }
        [IO.Directory]::Move($resolvedTargetRoot, $recovery)
    }
    if ($backup -and (Resolve-Path -LiteralPath $backup).ProviderPath -eq $backup) {
        [IO.Directory]::Move($backup, $resolvedTargetRoot)
    }
    throw
}

$installedExePath = Join-Path $resolvedTargetRoot 'windhawk.exe'
if (!$NoShortcuts) {
    $desktopShortcutPath = Join-Path (
        [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
    ) "$ShortcutName.lnk"
    $startMenuShortcutPath = Join-Path (
        [Environment]::GetFolderPath([Environment+SpecialFolder]::Programs)
    ) "$ShortcutName.lnk"

    New-Shortcut -ShortcutPath $desktopShortcutPath -TargetPath $installedExePath -WorkingDirectory $resolvedTargetRoot
    New-Shortcut -ShortcutPath $startMenuShortcutPath -TargetPath $installedExePath -WorkingDirectory $resolvedTargetRoot
}
Write-Output "Installed staged portable build to $resolvedTargetRoot"
