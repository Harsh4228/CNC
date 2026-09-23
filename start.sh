#!/bin/bash
# Starts API (http://localhost:4000) + Web (http://localhost:3000) together.
# Logs from both stream here, prefixed [api] / [web]. Ctrl+C stops both.
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || bun install
echo "Starting CNC MES..."
echo "  API : http://localhost:4000/api/v1"
echo "  Web : http://localhost:3000"
echo "  Press Ctrl+C to stop both"
exec bun run dev
