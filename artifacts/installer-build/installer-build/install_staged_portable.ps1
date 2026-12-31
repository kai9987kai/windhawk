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

& (Join-Path $PSScriptRoot '..\install_staged_portable.ps1') @PSBoundParameters
