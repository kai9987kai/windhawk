# Keep the historical entry point on the same checked packaging path.
param(
    [string]$RepoRoot,
    [string]$BasePortableRoot,
    [string]$OutputInstallerPath,
    [switch]$SkipBuild,
    [string]$FallbackRuntimeRoot,
    [string]$BuildOutputRoot
)
& (Join-Path $PSScriptRoot '..\build_custom_portable.ps1') @PSBoundParameters
