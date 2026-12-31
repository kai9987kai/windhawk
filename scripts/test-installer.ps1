# Exercise the real installer in a new temporary directory. The application
# files in these adversarial update tests are inert markers, never launched.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'artifacts\installer-build\InstallerStub.cs'
$nested = Join-Path $root 'artifacts\installer-build\installer-build\InstallerStub.cs'
if ((Get-Content -Raw $source).Replace("`r`n", "`n") -cne (Get-Content -Raw $nested).Replace("`r`n", "`n")) {
    throw 'The two installer sources differ'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path $compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
$parent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$name = 'windhawk-test-' + [guid]::NewGuid().ToString('N')
$temp = (New-Item -ItemType Directory -Path (Join-Path $parent $name)).FullName

function New-TestInstaller([string]$label, [string]$extra = '') {
    $zip = Join-Path $temp "$label.zip"
    $exe = Join-Path $temp "$label.exe"
    $archive = [IO.Compression.ZipFile]::Open($zip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $files = @('windhawk.ini', 'windhawk.exe', 'UI/label', 'Compiler/label', 'Engine/label')
        if ($extra) { $files += $extra }
        foreach ($file in $files) {
            $writer = [IO.StreamWriter]::new($archive.CreateEntry($file).Open())
            try {
                if ($file -eq 'windhawk.ini') { $writer.WriteLine("[Storage]`r`nPortable=1") }
                else { $writer.Write($label) }
            } finally { $writer.Dispose() }
        }
    } finally { $archive.Dispose() }
    & $compiler /nologo /target:winexe "/out:$exe" "/resource:$zip,WindhawkPortablePayload.zip" `
        /r:System.Windows.Forms.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll $source
    if ($LASTEXITCODE) { throw 'Installer test build failed' }
    return $exe
}

function Invoke-TestInstaller([string]$exe, [string]$target, [int]$expected) {
    $process = Start-Process -FilePath $exe -ArgumentList @('/silent', '/noshortcuts', ('/dir="' + $target + '"')) `
        -WindowStyle Hidden -PassThru -RedirectStandardError "$temp\setup.log"
    if (!$process.WaitForExit(30000)) {
        $process.Kill()
        throw 'Installer did not exit within 30 seconds'
    }
    if ($process.ExitCode -ne $expected) {
        throw "Installer returned $($process.ExitCode), expected $expected for $target. $(Get-Content -LiteralPath "$temp\setup.log" -Raw)"
    }
}

function Assert-Marker([string]$file, [string]$expected) {
    if ([IO.File]::ReadAllText($file) -cne $expected) { throw "Unexpected contents in $file" }
}

try {
    # Exceed MAX_PATH in the installation, incoming payload and backup.
    $deep = 'UI/' + ('nested-directory/' * 15) + 'polyfiller.dll'
    $first = New-TestInstaller 'first' $deep
    $next = New-TestInstaller 'next'
    $target = Join-Path $temp 'portable test'
    Invoke-TestInstaller $first $target 0
    Assert-Marker "$target\windhawk.exe" 'first'
    Assert-Marker "$target\$deep" 'first'
    [IO.File]::WriteAllText("$target\Data\Engine\user.ini", 'settings')
    [IO.File]::WriteAllText("$target\user-note.txt", 'notes')
    [IO.File]::WriteAllText("$target\UI\obsolete", 'old')

    # Fail after several entries have been replaced. Check actual rollback.
    $locked = [IO.File]::Open("$target\windhawk.exe", 'Open', 'Read', 'None')
    try { Invoke-TestInstaller $next $target 2 }
    finally { $locked.Dispose() }
    foreach ($dir in 'Engine','UI','Compiler') { Assert-Marker "$target\$dir\label" 'first' }
    Assert-Marker "$target\windhawk.exe" 'first'
    Assert-Marker "$target\UI\obsolete" 'old'
    Assert-Marker "$target\$deep" 'first'

    Invoke-TestInstaller $next $target 0
    Invoke-TestInstaller $next $target 0
    foreach ($dir in 'Engine','UI','Compiler') { Assert-Marker "$target\$dir\label" 'next' }
    Assert-Marker "$target\windhawk.exe" 'next'
    Assert-Marker "$target\Data\Engine\user.ini" 'settings'
    Assert-Marker "$target\user-note.txt" 'notes'
    if (Test-Path -LiteralPath "$target\UI\obsolete") { throw 'Stale application file retained' }

    $unrelated = (New-Item -ItemType Directory -Path (Join-Path $temp 'unrelated')).FullName
    [IO.File]::WriteAllText("$unrelated\keep.txt", 'untouched')
    Invoke-TestInstaller $next $unrelated 2
    Assert-Marker "$unrelated\keep.txt" 'untouched'
    if ((Get-ChildItem -LiteralPath $unrelated -Force | Measure-Object).Count -ne 1) { throw 'Unrelated folder changed' }

    $bad = New-TestInstaller 'bad' 'UI/../bad.txt'
    Invoke-TestInstaller $bad $target 2
    Assert-Marker "$target\UI\label" 'next'
    if (Get-ChildItem -LiteralPath $temp -Filter '.windhawk-install-*' -Force) { throw 'Temporary state was left behind' }
    Write-Output 'Installer passed fresh install, long paths, locked-file rollback, update, reinstall, user data preservation, unrelated target and invalid archive checks.'
} finally {
    $actual = (Resolve-Path -LiteralPath $temp).Path
    if ($actual -ne [IO.Path]::GetFullPath((Join-Path $parent $name)) -or
        $name -notmatch '^windhawk-test-[0-9a-f]{32}$' -or (Get-Item -LiteralPath $actual).LinkType) {
        throw 'Unexpected installer test location'
    }
    Remove-Item -LiteralPath $actual -Recurse -Force
}
