@echo off
rem Double-click to start fake players (bots) for testing Qvizz.
rem It asks for the server address and how many bots, then shows a live dashboard.
title Qvizz bots
cd /d "%~dp0tools\QvizzBots"
dotnet run -c Release -- %*
echo.
pause
