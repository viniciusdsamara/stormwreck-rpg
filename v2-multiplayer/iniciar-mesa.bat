@echo off
REM ===================================================================
REM  Duplo clique aqui antes de mestrar. Sobe o servidor de voz, abre o
REM  tunel HTTPS e copia a URL pronta pra colar no painel do Mestre.
REM  Deixe esta janela aberta durante a partida; fechar encerra a voz.
REM
REM  Se o "node" nao estiver no PATH, aponte o caminho dele aqui:
REM     set NODE=C:\Users\voce\Downloads\node-v24.16.0-win-x64\node.exe
REM ===================================================================
setlocal
cd /d "%~dp0"

if not defined NODE set NODE=node

where %NODE% >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Nao encontrei o Node. Edite este arquivo e ponha o caminho do node.exe
  echo  na linha "set NODE=".
  echo.
  pause
  exit /b 1
)

%NODE% iniciar-mesa.js %*

echo.
echo  A mesa foi encerrada.
pause
