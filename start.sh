#!/bin/bash
echo "Starting CNC MES System..."
cd "$(dirname "$0")"
bun run dev:api &
API_PID=$!
bun run dev:web &
WEB_PID=$!
echo "API server started (PID: $API_PID) on http://localhost:4000"
echo "Web app started (PID: $WEB_PID) on http://localhost:5173"
echo "Press Ctrl+C to stop both servers"
trap "kill $API_PID $WEB_PID" EXIT
wait
