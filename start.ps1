Write-Host "Starting CNC MES System..."
$apiJob = Start-Job -ScriptBlock { Set-Location "E:\my\CNC"; bun run dev:api }
$webJob = Start-Job -ScriptBlock { Set-Location "E:\my\CNC"; bun run dev:web }
Write-Host "API server starting on http://localhost:4000"
Write-Host "Web app starting on http://localhost:5173"
Write-Host "Press Ctrl+C to stop"
try {
    while ($true) { Start-Sleep -Seconds 1 }
} finally {
    Stop-Job $apiJob, $webJob
    Remove-Job $apiJob, $webJob
}
