using namespace System.Management.Automation.Language

# Inspect syntax only. Never dot-source or invoke the input files.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$files = @(
    'artifacts/installer-build/build_custom_portable.ps1'
    'artifacts/installer-build/installer-build/build_custom_portable.ps1'
)

function Assert-RuntimeDependencyGuard([ScriptBlockAst]$tree, [string]$file) {
    # A conditional invocation would allow a skipped build to skip the check.
    $statements = $tree.EndBlock.Statements
    $checks = @($statements | Where-Object {
        $_ -is [PipelineAst] -and
        $_.Extent.Text -match '^&\s+node\s+\(Join-Path\s+\$RepoRoot\s+[''"]scripts[\\/]check-dependencies\.mjs[''"]\)\s+--runtime\s+\$runtimeUI$'
    })
    if ($checks.Count -ne 1) {
        throw "Expected one unconditional runtime dependency check in $file"
    }

    $stop = $statements[$statements.IndexOf($checks[0]) + 1]
    if ($stop -isnot [IfStatementAst] -or
        $stop.Clauses[0].Item1.Extent.Text -notmatch '^\$LASTEXITCODE\s+-ne\s+0$' -or
        $stop.Clauses[0].Item2.Statements[0] -isnot [ThrowStatementAst]) {
        throw "A failed dependency check must immediately stop $file"
    }

    $earlyRemoval = $tree.Find({
        param($node)
        $node -is [CommandAst] -and $node.GetCommandName() -eq 'Remove-Item' -and
        $node.Extent.StartOffset -lt $stop.Extent.EndOffset
    }, $false)
    if ($earlyRemoval) {
        throw "Remove-Item appears before the dependency check has passed in $file"
    }
}

foreach ($file in $files) {
    $errors = $null
    $tree = [Parser]::ParseFile((Join-Path $root $file), [ref]$null, [ref]$errors)
    if ($errors.Count) {
        throw "Cannot inspect $file. $($errors[0].Message)"
    }
    Assert-RuntimeDependencyGuard $tree $file
    Write-Output "Verified the dependency failure guard in $file (syntax only)"
}
