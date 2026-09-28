# Starts API (http://localhost:4000) + Web (http://localhost:3000) together.
# Logs from both stream here, prefixed [api] / [web]. Ctrl+C stops both.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# Always prefer the real bun over any npm wrapper shim
$bunDir = Join-Path $env:USERPROFILE '.bun\bin'
if (-not (Test-Path (Join-Path $bunDir 'bun.exe'))) { throw "bun not found. Install it from https://bun.sh" }
$env:PATH = "$bunDir;$env:PATH"

# Free the ports from leftover bun/node dev servers; refuse to touch anything else
foreach ($port in 4000, 3000) {
    $pids = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($procId in $pids) {
        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if (-not $proc) { continue }
        if ($proc.ProcessName -in 'bun', 'node') {
            Write-Host "Port $port is held by a leftover $($proc.ProcessName) (PID $procId), stopping it..." -ForegroundColor Yellow
            Stop-Process -Id $procId -Force
        } else {
            throw "Port $port is in use by '$($proc.ProcessName)' (PID $procId). Close it and run again."
        }
    }
}

if (-not (Test-Path 'node_modules')) { bun install }

# Private Postgres for this project (created by setup in .pgdata, port 5433) — start it if it is not running
$pgData = Join-Path $PSScriptRoot '.pgdata'
$pgCtl = 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe'
if ((Test-Path $pgData) -and (Test-Path $pgCtl)) {
    & $pgCtl status -D $pgData *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Starting project database (port 5433)..." -ForegroundColor Cyan
        Start-Process -FilePath $pgCtl -ArgumentList 'start', '-D', $pgData, '-l', (Join-Path $pgData 'server.log') -WindowStyle Hidden
        Start-Sleep -Seconds 4
    }
}

Write-Host ""
Write-Host "Starting CNC MES..." -ForegroundColor Green
Write-Host "  API : http://localhost:4000/api/v1"
Write-Host "  Web : http://localhost:3000"
Write-Host "  Press Ctrl+C to stop both"
Write-Host ""

bun run dev
