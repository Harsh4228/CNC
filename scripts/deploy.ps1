# Deploys the committed code to the CNC MES server (deploy/README.md has the full guide).
#
#   .\scripts\deploy.ps1                 # deploy HEAD
#   .\scripts\deploy.ps1 -SkipChecks     # skip the local typecheck / tests (not recommended)
#
# What it does: refuses uncommitted changes -> runs the same checks as CI -> uploads HEAD (git archive, so
# deploy/.env, uploads and backups on the server are never touched) -> rebuilds the web app and the API image ->
# restarts the API (migrations run for the platform and every company at start) -> waits for /health.
param(
  [string]$Server = 'root@189.72.153.171',
  [string]$Url = 'https://mes.cellbe.in',
  [switch]$SkipChecks
)
# 'Continue': Windows PowerShell 5.1 turns anything a native program writes to stderr (bun test prints its
# summary there) into a fatal error under 'Stop'. Every step checks $LASTEXITCODE and throws itself instead.
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path $PSScriptRoot -Parent)
$bun = Join-Path $env:USERPROFILE '.bun\bin\bun.exe'

if (git status --porcelain) { throw 'Uncommitted changes — commit (or stash) them first. Only committed code is deployed.' }
$sha = (git rev-parse --short HEAD).Trim()
$branch = (git rev-parse --abbrev-ref HEAD).Trim()
Write-Host "Deploying $branch @ $sha to $Server" -ForegroundColor Cyan

if (-not $SkipChecks) {
  Write-Host 'Checks (as CI)...' -ForegroundColor Cyan
  Push-Location apps/api; & $bun x tsc --noEmit -p .; if ($LASTEXITCODE) { throw 'API typecheck failed' }
  & $bun test; if ($LASTEXITCODE) { throw 'API tests failed' }; Pop-Location
  Push-Location apps/web; & $bun x tsc --noEmit -p .; if ($LASTEXITCODE) { throw 'Web typecheck failed' }
  & $bun test; if ($LASTEXITCODE) { throw 'Web tests failed' }; Pop-Location
}

Write-Host 'Uploading code...' -ForegroundColor Cyan
# Compressed: ~4 MB instead of ~42 MB (the drizzle snapshots are big JSON) — the slowest step on a home upload
cmd /c "git archive --format=tar.gz HEAD | ssh -o BatchMode=yes $Server ""tar -xz -C /opt/cnc && echo $sha > /opt/cnc/DEPLOYED_VERSION"""
if ($LASTEXITCODE) { throw 'Upload failed' }

# tar only adds and overwrites: a source file deleted from git would stay on the server and still be compiled (a
# deleted page that no longer type-checks breaks the build). Remove the server's source files that HEAD does not
# have — only inside the source folders, never deploy/.env, uploads or backups.
Write-Host 'Removing files deleted from the code...' -ForegroundColor Cyan
$srcDirs = 'apps/api/src apps/api/drizzle apps/web/src'
cmd /c "git ls-files $srcDirs | ssh -o BatchMode=yes $Server ""cd /opt/cnc && sort > /tmp/cnc-head-files && find $srcDirs -type f | sort | comm -23 - /tmp/cnc-head-files | xargs -r rm -v; rm -f /tmp/cnc-head-files"""
if ($LASTEXITCODE) { throw 'Removing stale files failed' }

Write-Host 'Building and restarting on the server...' -ForegroundColor Cyan
# Sent through stdin with Windows line endings removed (a carriage return after each command breaks bash)
$remote = @'
set -e
cd /opt/cnc
docker build -q --target web-export --output type=local,dest=deploy/web-dist . >/dev/null
cd deploy
docker compose up -d --build cnc-api 2>&1 | tail -2
for i in $(seq 1 60); do
  if docker compose exec -T cnc-api bun -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then echo HEALTHY; break; fi
  sleep 3
done
docker compose logs --since 3m cnc-api 2>&1 | grep -iE "migrated|failed" | tail -3
'@
# Windows PowerShell would put a byte-order mark before the first line (breaking `set -e`): pipe plain UTF-8
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
# ...and Windows PowerShell 5.1 still adds one in some setups: an empty first line keeps it away from `set -e`
("`n" + ($remote -replace "`r", '')) | ssh -o BatchMode=yes $Server 'sed "1s/^\xEF\xBB\xBF//" | bash -s'
if ($LASTEXITCODE) { throw 'Server build / restart failed - check: ssh ' + $Server + ' "cd /opt/cnc/deploy && docker compose logs --tail 100 cnc-api"' }

$health = Invoke-RestMethod "$Url/api/v1/health" -TimeoutSec 20
if (-not $health.success) { throw "Live health check failed at $Url" }
Write-Host "Done: $sha is live at $Url" -ForegroundColor Green
