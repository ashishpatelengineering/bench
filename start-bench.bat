@echo off
cd /d "%~dp0"
echo.
echo   Bench - starting a local server...
echo.

where py >nul 2>nul && (py -m http.server 8000 & goto :open)
where python >nul 2>nul && (python -m http.server 8000 & goto :open)
where python3 >nul 2>nul && (python3 -m http.server 8000 & goto :open)

echo   Python was not found.
echo.
echo   Install it from https://python.org, or if you have Node:
echo       npx serve -l 8000
echo.
pause
exit /b 1

:open
timeout /t 2 >nul
start "" http://localhost:8000
