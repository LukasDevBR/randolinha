@echo off
title Synux (feche esta janela para desligar)
cd /d "%~dp0"
:inicio
echo.
echo ===== Ligando o Synux... (para desligar: feche esta janela ou aperte Ctrl+C) =====
echo.
node src\index.js
echo.
echo ===== O Synux parou. Religando em 5 segundos... (feche a janela para nao religar) =====
timeout /t 5 >nul
goto inicio
