# Prepare a fresh portable baseline, with the full VSCodium workbench and
# the Electron runtime used to build the extension. Never run the source setup.
param(
    [Parameter(Mandatory)][ValidateSet('x64','arm64')][string]$Architecture,
    [Parameter(Mandatory)][string]$Destination,
    [string]$CacheDirectory = (Join-Path ([IO.Path]::GetTempPath()) 'windhawk-sources'),
    [string]$SevenZip = "$env:ProgramFiles\7-Zip\7z.exe",
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$pins = Get-Content -LiteralPath "$PSScriptRoot\portable-inputs.json" -Raw | ConvertFrom-Json
$platform = $pins.architectures.$Architecture
$Architecture = $Architecture.ToLowerInvariant()
$Destination = [IO.Path]::GetFullPath($Destination)
$CacheDirectory = [IO.Path]::GetFullPath($CacheDirectory)
if (Test-Path -LiteralPath $Destination) { throw 'Choose a new destination for the portable baseline' }
if (!(Test-Path -LiteralPath $SevenZip -PathType Leaf)) { throw 'Supply the path to a trusted 7z.exe using -SevenZip' }
$extension = Get-Content -LiteralPath "$PSScriptRoot\..\src\vscode-windhawk\package.json" -Raw | ConvertFrom-Json
if ($pins.electronVersion -ne $extension.devDependencies.electron -or $pins.upstreamVersion -ne $extension.version) {
    throw 'Review the portable inputs against the extension version and Electron target'
}
New-Item -ItemType Directory -Force -Path $CacheDirectory | Out-Null

function Get-BuildArchive([string]$Project, [string]$Tag, [string]$Name, [string]$Digest) {
    $file = Join-Path $CacheDirectory $Name
    if (!(Test-Path -LiteralPath $file)) {
        if ($Offline) { throw "Missing offline input $Name" }
        $url = "https://github.com/$Project/releases/download/$Tag/$Name"
        & curl.exe --fail --location --show-error --silent --proto '=https' --proto-redir '=https' --retry 3 --max-time 600 -o $file $url
        if ($LASTEXITCODE) { throw "Download failed for $Name" }
    }
    if (((Get-Item -LiteralPath $file).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Digest) {
        throw "Unexpected $Name. Check the source and cache before continuing."
    }
    Write-Host "Verified $Name"
    return $file
}

function Expand-BuildArchive([string]$Archive, [string]$Folder, [string[]]$Patterns = @()) {
    & $SevenZip x -y "-o$Folder" $Archive @Patterns | Out-Null
    if ($LASTEXITCODE) { throw "Extraction failed for $Archive" }
}

$v = $pins.vscodiumVersion
$e = $pins.electronVersion
$c = $pins.clangdVersion
$w = $pins.upstreamVersion
$editor = Get-BuildArchive 'VSCodium/vscodium' $v "VSCodium-win32-$Architecture-$v.zip" $platform.vscodiumSha256
$electron = Get-BuildArchive 'electron/electron' "v$e" "electron-v$e-win32-$Architecture.zip" $platform.electronSha256
$clangd = Get-BuildArchive 'clangd/vscode-clangd' $c "vscode-clangd-$c.vsix" $pins.clangdSha256
$upstream = Get-BuildArchive 'ramensoftware/windhawk' "v$w" 'windhawk_setup_offline.exe' $pins.upstreamSha256

$new = New-Item -ItemType Directory -Path $Destination
if ($new.FullName -ne $Destination -or ($new.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Unexpected baseline directory'
}
$ui = Join-Path $Destination 'UI'
# Keep the original editor manifests, policies, CLI, built-ins, native modules,
# legal notices and manifests. Never mix two versions of the Chromium files.
Expand-BuildArchive $editor $ui @('bin\*','policies\*','resources\*','VSCodium.VisualElementsManifest.xml')
Expand-BuildArchive $electron $ui @('-x!resources\default_app.asar')
Rename-Item -LiteralPath "$ui\electron.exe" -NewName 'VSCodium.exe'
& node "$PSScriptRoot\prepare-editor-workers.mjs" $ui
if ($LASTEXITCODE) { throw 'Workbench worker compatibility check failed' }
$extensions = Join-Path $ui 'resources\app\extensions'
Expand-BuildArchive $clangd $extensions @('extension\*')
Rename-Item -LiteralPath "$extensions\extension" -NewName 'clangd'

# Extract only the toolchain and named support files from the official archive.
Expand-BuildArchive $upstream $Destination @(
    'Compiler\*', 'Engine\$R1\*\msdia140_windhawk.dll', 'Engine\$R1\*\symsrv_windhawk.dll',
    'Engine\$R1\*\symsrv.yes', 'windhawk-x64-helper.exe', 'command-line.txt'
)
Rename-Item -LiteralPath (Join-Path $Destination 'Engine\$R1') -NewName $w
Set-Content -LiteralPath "$Destination\windhawk.ini" -Encoding ascii -Value @(
    '[Storage]','Portable=1','CompilerPath=Compiler',"EnginePath=Engine\$w",'UIPath=UI','AppDataPath=Data'
)
& node "$PSScriptRoot\check-dependencies.mjs" --runtime $ui
if ($LASTEXITCODE) { throw 'Editor input verification failed' }
& node "$PSScriptRoot\check-editor.mjs" $ui
if ($LASTEXITCODE) { throw 'Incompatible editor runtime' }
& node "$PSScriptRoot\check-portable-inputs.mjs" $Destination
if ($LASTEXITCODE) { throw 'Toolchain verification failed' }
Write-Output "Prepared VSCodium $v with Electron $e, clangd $c and compiler $w for $Architecture at $Destination"
