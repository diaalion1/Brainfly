@echo off
setlocal
cd /d "%~dp0"
set "PATH=%~dp0tools;%PATH%"
set "BRAINFLY_MORPHOLOGY_DIR="
call "%~dp0tools\npm.cmd" run check
