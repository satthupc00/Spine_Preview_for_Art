@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo Dang cai dat lan dau, vui long doi...
  call npm install
)
call npm start
