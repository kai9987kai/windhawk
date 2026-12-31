param(
    [string]$SourceRoot = "$env:LOCALAPPDATA\Programs\Windhawk-Custom-Portable",
    [string]$TargetRoot = "$env:ProgramFiles\Windhawk",
    [switch]$ValidateOnly
)

& (Join-Path $PSScriptRoot '..\replace_programfiles_windhawk.ps1') @PSBoundParameters
