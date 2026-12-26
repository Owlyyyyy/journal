@echo off
setlocal
title Journal
cd /d "%~dp0"

rem Use Node.js if it is installed, including copies that are not on the PATH yet.
where node >nul 2>nul || set "PATH=%PATH%;%ProgramFiles%\nodejs;%USERPROFILE%\anaconda3"
where node >nul 2>nul || goto nonode
where npm >nul 2>nul || goto nonode
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>20||(a===20&&b>=11)?0:1)"
if errorlevel 1 goto oldnode

if exist "node_modules\esbuild" goto run
echo Setting up. This happens once and takes a minute or two.
call npm install --no-fund --no-audit
if errorlevel 1 goto failed

:run
call npm start
echo.
echo The journal has stopped.
pause
exit /b

:oldnode
echo Your Node.js is too old. The journal needs version 20.11 or newer.
goto offer

:nonode
echo The journal needs Node.js, a free program, and it isn't on this computer yet.

:offer
echo.
choice /c YN /m "Install Node.js now, from its official Windows package"
if errorlevel 2 goto manual
winget install --id OpenJS.NodeJS.LTS -e --source winget
echo.
echo If that finished without an error, close this window and
echo double-click "Start journal" again.
pause
exit /b

:manual
echo.
echo You can get it from https://nodejs.org and then start this again.
pause
exit /b

:failed
echo.
echo Setup didn't finish. Check your internet connection and try again.
pause
exit /b 1
