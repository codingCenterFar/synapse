@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
if not "%~2"=="" goto usage
if "%~1"=="" goto usage
set "SYNAPSE_UPDATE_DIR=%~f1"
pushd "%~dp0" || (echo Cannot access package directory. & pause & exit /b 1)
set "NODE_OPTIONS="
set "NODE_PATH="
set "PATH=%CD%\bin;%SystemRoot%\System32;%SystemRoot%"
if /i "%~1"=="rollback" goto rollback
echo Importing offline data. Keep Synapse Studio stopped.
"bin\node.exe" "server\update-data.mjs" import "%SYNAPSE_UPDATE_DIR%"
goto finish
:rollback
echo Restoring previous data. Keep Synapse Studio stopped.
"bin\node.exe" "server\update-data.mjs" rollback
:finish
set "SYNAPSE_EXIT=%ERRORLEVEL%"
popd
pause
exit /b %SYNAPSE_EXIT%
:usage
echo Stop Synapse Studio, then drag a local update directory onto update.cmd.
echo To restore the previous data, run update.cmd rollback.
pause
exit /b 1
