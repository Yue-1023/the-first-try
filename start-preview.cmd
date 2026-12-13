@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE=node"
if exist "C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE=C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
start "" "http://127.0.0.1:8147/"
"%NODE%" serve.mjs
pause
