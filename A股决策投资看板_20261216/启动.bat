@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -Command "if (Test-NetConnection -ComputerName localhost -Port 8899 -InformationLevel Quiet -WarningAction SilentlyContinue) { exit 1 } else { exit 0 }"
if "0" == "%errorlevel%" (
  start "看板服务" /min node serve.mjs
  timeout /t 2 >nul
)
start "" http://localhost:8899/index.html
exit /b 0
