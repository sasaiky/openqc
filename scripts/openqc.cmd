@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0OpenQC.exe" "%~dp0resources\app\cli.cjs" %*
