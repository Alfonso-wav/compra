@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Compra

where node >nul 2>nul
if errorlevel 1 (
  echo No encuentro Node.js. Instala la versión LTS desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b 1
)

node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 (
  echo Tu Node.js es demasiado antiguo: hace falta la versión 22 o posterior.
  echo Instala la versión LTS desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b 1
)

set COMPRA_OPEN=1
node server.js
pause
