@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0.."

echo ============================================
echo   Labolab v0.1.0 Web Server
echo   URL: http://127.0.0.1:8765
echo ============================================

if not exist "frontend\dist\index.html" (
  echo [1/2] Building frontend...
  cd frontend
  call npm.cmd run build
  cd ..
)

echo [2/2] Starting FastAPI server...
start "" http://127.0.0.1:8765
cd backend
.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8765
