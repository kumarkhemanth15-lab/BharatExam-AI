@echo off
cd /d "%~dp0"
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/exams' -UseBasicParsing -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel% neq 0 (
  echo Starting BharatExam AI server...
  start "BharatExam AI Server" cmd /k "node server.js"
  timeout /t 2 /nobreak >nul
)
start "" "http://127.0.0.1:3000"
