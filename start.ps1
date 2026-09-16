$bun = "$env:USERPROFILE\.bun\bin\bun.exe"
Write-Host "Starting CNC MES System..."
$apiJob = Start-Job -ScriptBlock { param($b) Set-Location "E:\my\CNC"; & $b run dev:api } -ArgumentList $bun
$webJob = Start-Job -ScriptBlock { param($b) Set-Location "E:\my\CNC"; & $b run dev:web } -ArgumentList $bun
Write-Host "API server starting on http://localhost:4000"
Write-Host "Web app starting on http://localhost:5173"
Write-Host "Press Ctrl+C to stop"
try {
    while ($true) { Start-Sleep -Seconds 1 }
} finally {
    Stop-Job $apiJob, $webJob
    Remove-Job $apiJob, $webJob
}
