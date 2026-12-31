# Used only by explicit Project Quality dispatches with a public certificate.
# No installer, profile or signing key is sent to artifact storage.
param([Parameter(Mandatory)][ValidateSet('native','extension')][string]$Kind)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
if (!$env:RUNNER_TEMP -or !$env:BUILD_RECIPIENT) { throw 'Missing builder certificate or runner temp folder' }
$cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
    [Convert]::FromBase64String($env:BUILD_RECIPIENT))
if ($cert.HasPrivateKey -or $cert.NotAfter -lt (Get-Date) -or $cert.NotBefore -gt (Get-Date)) {
    throw 'Expected an unexpired public certificate'
}
$contents = Join-Path $env:RUNNER_TEMP ('inputs-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $contents | Out-Null
if ($Kind -eq 'native') {
    $release = Join-Path $repo 'src\windhawk\Release'
    & "$PSScriptRoot\check-native-release.ps1" -Root $release
    foreach ($file in 'verified-native.json','windhawk.exe','32\windhawk.dll','32\windhawk.lib',
            '64\windhawk.dll','64\windhawk.lib','arm64\windhawk.dll','arm64\windhawk.lib') {
        $dest = Join-Path $contents $file
        New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $release $file) -Destination $dest
    }
} else {
    $extension = Join-Path $repo 'src\vscode-windhawk'
    foreach ($dir in 'dist','prebuilds') {
        Copy-Item -LiteralPath (Join-Path $extension $dir) -Destination $contents -Recurse
    }
    # A separate binding for comparison with unmodified VSCodium 1.143.17232.
    # Keep the compatibility test file outside of the production bundle.
    Push-Location $extension
    try {
        & .\node_modules\.bin\electron-rebuild.cmd --only fs-ext --version 43.7.7 --force
        if ($LASTEXITCODE) { throw 'Could not build the stock editor comparison binding' }
        Copy-Item -LiteralPath 'node_modules\fs-ext\build\Release\fs_ext.node' -Destination "$contents\stock-test-only.node"
    } finally {
        Pop-Location
    }
}
$sha = git -C $repo rev-parse HEAD
if ($LASTEXITCODE -or !$sha) { throw 'Missing source revision' }
@{ revision=$sha; kind=$Kind; architecture=[Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() } |
    ConvertTo-Json | Set-Content -LiteralPath "$contents\source.json" -Encoding ascii
$zip = "$contents.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($contents, $zip)
$payload = [Security.Cryptography.Pkcs.ContentInfo]::new([IO.File]::ReadAllBytes($zip))
$cms = [Security.Cryptography.Pkcs.EnvelopedCms]::new($payload)
$cms.Encrypt([Security.Cryptography.Pkcs.CmsRecipient]::new($cert))
[IO.File]::WriteAllBytes((Join-Path $env:RUNNER_TEMP "$Kind.cms"), $cms.Encode())
Write-Output "Protected $Kind inputs for $sha. ZIP SHA-256 $((Get-FileHash -LiteralPath $zip).Hash)"
