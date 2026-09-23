# Starts API (http://localhost:4000) + Web (http://localhost:3000) together.
# Logs from both stream here, prefixed [api] / [web]. Ctrl+C stops both.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# Make sure bun is reachable for the child processes too
$bunDir = Join-Path $env:USERPROFILE '.bun\bin'
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
    if (-not (Test-Path (Join-Path $bunDir 'bun.exe'))) { throw "bun not found. Install it from https://bun.sh" }
    $env:PATH = "$bunDir;$env:PATH"
}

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

Write-Host ""
Write-Host "Starting CNC MES..." -ForegroundColor Green
Write-Host "  API : http://localhost:4000/api/v1"
Write-Host "  Web : http://localhost:3000"
Write-Host "  Press Ctrl+C to stop both"
Write-Host ""

bun run dev
