param([Parameter(Mandatory)][string]$Output)
$ErrorActionPreference = 'Stop'
if (-not $env:NEON_READONLY_URL) { throw 'Set NEON_READONLY_URL with a read-only Neon connection.' }
$target = [IO.Path]::GetFullPath($Output)
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
if ($target.StartsWith($workspace + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Save the sensitive backup outside the Git worktree.'
}
if (Test-Path -LiteralPath $target) { throw 'The backup target already exists.' }
Get-Command pg_dump, pg_restore -ErrorAction Stop | Out-Null
$previous = $env:PGDATABASE
$partial = $target + '.' + [guid]::NewGuid() + '.partial'
try {
    $env:PGDATABASE = $env:NEON_READONLY_URL
    & pg_dump --format=custom --no-owner --no-privileges --file=$partial
    if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed.' }
    $catalog = & pg_restore --list $partial
    if ($LASTEXITCODE -ne 0 -or -not ($catalog -match 'TABLE DATA')) { throw 'Backup catalog validation failed.' }
    & pg_restore --file=NUL $partial
    if ($LASTEXITCODE -ne 0) { throw 'Backup archive could not be decoded.' }
    [IO.File]::Move($partial, $target)
    Get-FileHash -Algorithm SHA256 -LiteralPath $target
} finally {
    $env:PGDATABASE = $previous
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
}
