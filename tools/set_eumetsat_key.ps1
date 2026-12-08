# Store the EUMETSAT API key in .env (git-ignored). The input stays hidden and on this computer.
# Get the key at https://api.eumetsat.int/api-key/
$ErrorActionPreference = "Stop"
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) ".env"
function Read-Hidden($label) {
    $s = Read-Host $label -AsSecureString
    $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}
$key = Read-Hidden "Consumer key"
$secret = Read-Hidden "Consumer secret"
if (-not $key -or -not $secret) { Write-Host "Nothing saved: both values are needed." -ForegroundColor Red; exit 1 }
$lines = @()
if (Test-Path $envFile) { $lines = @(Get-Content $envFile | Where-Object { $_ -notmatch '^\s*EUMETSAT_CONSUMER_(KEY|SECRET)\s*=' }) }
$lines += "EUMETSAT_CONSUMER_KEY=$key", "EUMETSAT_CONSUMER_SECRET=$secret"
[IO.File]::WriteAllLines($envFile, [string[]]$lines)   # UTF-8 without BOM
Write-Host "Saved to .env. Restart Weathervisionaires to use it." -ForegroundColor Green
