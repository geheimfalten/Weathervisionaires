# Start Weathervisionaires (Windows). Creates the virtual environment on first run.
# Usage:  powershell -ExecutionPolicy Bypass -File run.ps1 [--port 8777] [--no-browser]
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    $py = $null
    foreach ($cand in @("py -3", "python", "python3")) {
        $exe = $cand.Split(" ")[0]
        $pre = @($cand.Split(" ") | Select-Object -Skip 1)
        if (Get-Command $exe -ErrorAction SilentlyContinue) {
            try { $ver = & $exe @pre -c "import sys; print(sys.version_info >= (3, 11))" 2>$null } catch { $ver = $null }
            if ($ver -eq "True") { $py = $cand; break }
        }
    }
    if (-not $py) {
        Write-Host "Python 3.11 or newer was not found. Install it from https://www.python.org/downloads/ (tick 'Add python.exe to PATH') and run this script again." -ForegroundColor Red
        exit 1
    }
    Write-Host "First start: creating .venv and installing packages (takes 1-3 minutes) ..."
    $exe = $py.Split(" ")[0]
    $pre = @($py.Split(" ") | Select-Object -Skip 1)
    & $exe @pre -m venv .venv
    .\.venv\Scripts\python -m pip install --upgrade pip
}
# (re)install packages when requirements.txt changed since the last start
$hash = (Get-FileHash requirements.txt -Algorithm SHA256).Hash
$stamp = ".venv\requirements.sha256"
if (-not (Test-Path $stamp) -or (Get-Content $stamp -Raw).Trim() -ne $hash) {
    .\.venv\Scripts\python -m pip install -r requirements.txt
    if ($LASTEXITCODE -ne 0) { Write-Host "Package installation failed (see above)." -ForegroundColor Red; exit 1 }
    Set-Content -Path $stamp -Value $hash -Encoding ascii
}
.\.venv\Scripts\python -m weathervisionaires @args
