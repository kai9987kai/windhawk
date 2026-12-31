param(
    [Parameter(Mandatory)][string]$Root,
    [string]$EngineRelativePath
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$release = Join-Path $repo 'src\windhawk\Release'
$receiptPath = Join-Path $release 'verified-native.json'
if (!(Test-Path -LiteralPath $receiptPath -PathType Leaf)) {
    throw 'No tested native Release. Run scripts/test-native.ps1 in the clean checkout first.'
}
$receipt = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
$policy = Join-Path $PSScriptRoot 'check-native-source.mjs'
if ($receipt.sourcePolicy -ne (Get-FileHash -LiteralPath $policy -Algorithm SHA256).Hash) {
    throw 'Native review changed since the last build. Rebuild and test the native Release.'
}
& node $policy
if ($LASTEXITCODE -ne 0) { throw 'Unreviewed native sources' }
if ($EngineRelativePath -and $EngineRelativePath -notmatch '^Engine[\\/][a-z0-9][a-z0-9._-]*$') {
    throw 'Expected a versioned Engine directory inside the portable root'
}
foreach ($name in @('windhawk.exe', '32\windhawk.dll', '32\windhawk.lib',
                    '64\windhawk.dll', '64\windhawk.lib', 'arm64\windhawk.dll', 'arm64\windhawk.lib')) {
    $base = if ($EngineRelativePath -and $name -ne 'windhawk.exe') {
        Join-Path $Root $EngineRelativePath
    } else { $Root }
    $path = Join-Path $base $name
    if (!(Test-Path -LiteralPath $path -PathType Leaf) -or
        ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $receipt.files.$name -ne (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash) {
        throw "Missing or changed native file $name. Rebuild and test before packaging."
    }
}
Write-Output 'Matched all seven native files to the tested Release.'
