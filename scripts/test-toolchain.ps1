# Compile a plain console program with the installed SDK. No generated
# executable, mod or Windhawk process is run by this test.
param([Parameter(Mandatory)][string]$Root)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path (Resolve-Path -LiteralPath $Root).ProviderPath 'Compiler\bin\clang++.exe'
$parent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
$name = 'wh-compiler-' + [guid]::NewGuid().ToString('N')
$build = (New-Item -ItemType Directory -Path (Join-Path $parent $name)).FullName
try {
    $source = Join-Path $build 'editor test.cpp'
    Set-Content -LiteralPath $source -Encoding ascii -Value @'
#include <windhawk_api.h>
#include <string_view>
static_assert(std::string_view("portable").size() == 8);
int main() { return 0; }
'@
    $targets = [ordered]@{ i686=0x14c; x86_64=0x8664; aarch64=0xaa64 }
    foreach ($arch in $targets.Keys) {
        $output = Join-Path $build "$arch.exe"
        & $compiler '-std=c++23' -target "$arch-w64-mingw32" -DUNICODE -D_UNICODE -DWH_EDITING $source -o $output
        if ($LASTEXITCODE) { throw "Compiler test failed for $arch" }
        $image = [IO.File]::ReadAllBytes($output)
        $pe = [BitConverter]::ToInt32($image, 60)
        if ([BitConverter]::ToUInt32($image, $pe) -ne 0x4550 -or
            [BitConverter]::ToUInt16($image, $pe + 4) -ne $targets[$arch]) {
            throw "Wrong executable architecture for $arch"
        }
        Write-Output "Compiled and linked the installed C++ SDK test for $arch."
    }
} finally {
    $actual = (Resolve-Path -LiteralPath $build).ProviderPath
    if ($actual -ne [IO.Path]::GetFullPath((Join-Path $parent $name)) -or
        $name -notmatch '^wh-compiler-[0-9a-f]{32}$' -or
        ((Get-Item -LiteralPath $actual).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected compiler test location'
    }
    Remove-Item -LiteralPath $actual -Recurse -Force
}
