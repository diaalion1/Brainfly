@echo off
setlocal
cd /d "%~dp0"
set "BRAINFLY_MORPHOLOGY_DIR=%~dp0assets\morphology"
"%~dp0tools\node.exe" scripts\serve.mjs
