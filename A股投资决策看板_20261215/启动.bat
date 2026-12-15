@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 A股投资决策看板...
start "" http://localhost:8899
node serve.mjs
pause
