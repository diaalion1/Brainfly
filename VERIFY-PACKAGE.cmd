@echo off
setlocal
cd /d "%~dp0"
"%~dp0tools\node.exe" VERIFY-PACKAGE.mjs
