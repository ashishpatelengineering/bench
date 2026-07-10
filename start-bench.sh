#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
echo
echo "  Bench - starting a local server..."
echo

if command -v python3 >/dev/null 2>&1; then
  CMD="python3 -m http.server 8000"
elif command -v python >/dev/null 2>&1; then
  CMD="python -m http.server 8000"
else
  echo "  Python not found. If you have Node:  npx serve -l 8000"
  exit 1
fi

( sleep 2
  if   command -v open     >/dev/null 2>&1; then open http://localhost:8000
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open http://localhost:8000
  fi ) &

echo "  Open http://localhost:8000  (Ctrl+C to stop)"
exec $CMD
