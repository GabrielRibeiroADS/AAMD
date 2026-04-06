@echo off
setlocal EnableExtensions EnableDelayedExpansion

cd /d "%~dp0"
title YouTube Live Keyword Bot

echo ==========================================
echo   YouTube Live Keyword Bot
echo ==========================================
echo.

if not exist ".env" (
  echo [ERRO] Arquivo .env nao encontrado.
  echo Crie o .env antes de iniciar o bot.
  goto :fail
)

call :load_env

where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado no PATH.
  echo Instale o Node.js e tente novamente.
  goto :fail
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERRO] npm nao encontrado no PATH.
  echo Reinstale o Node.js e tente novamente.
  goto :fail
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [ERRO] ffmpeg nao encontrado no PATH.
  echo Instale o ffmpeg e adicione ao PATH antes de iniciar o bot.
  goto :fail
)

if not defined WHISPER_CLI_PATH (
  echo [ERRO] WHISPER_CLI_PATH nao definido no .env.
  goto :fail
)

if not exist "%WHISPER_CLI_PATH%" (
  echo [ERRO] whisper-cli nao encontrado em:
  echo %WHISPER_CLI_PATH%
  goto :fail
)

if not defined WHISPER_MODEL_PATH (
  echo [ERRO] WHISPER_MODEL_PATH nao definido no .env.
  goto :fail
)

if not exist "%WHISPER_MODEL_PATH%" (
  echo [ERRO] Modelo Whisper nao encontrado em:
  echo %WHISPER_MODEL_PATH%
  goto :fail
)

if not exist "credentials\google-oauth-client.json" (
  echo [ERRO] Arquivo credentials\google-oauth-client.json nao encontrado.
  echo Baixe o JSON OAuth do Google Cloud e salve nessa pasta.
  goto :fail
)

if not exist "node_modules" (
  echo [setup] node_modules nao encontrado. Instalando dependencias...
  call npm install
  if errorlevel 1 (
    echo [ERRO] Falha ao instalar dependencias com npm install.
    goto :fail
  )
)

echo [ok] Ambiente encontrado.
echo [ok] Audio device: %AUDIO_DEVICE_NAME%
echo [ok] Whisper CLI: %WHISPER_CLI_PATH%
echo [ok] Whisper model: %WHISPER_MODEL_PATH%
echo.
echo Iniciando o bot...
echo.

call npm run start:live
if errorlevel 1 (
  echo.
  echo [ERRO] O bot foi encerrado com falha.
  goto :fail
)

goto :end

:load_env
for /f "usebackq tokens=1,* delims==" %%A in (`findstr /r "^[A-Za-z_][A-Za-z0-9_]*=" ".env"`) do (
  set "key=%%A"
  set "value=%%B"
  if defined value (
    if "!value:~0,1!"=="^"" if "!value:~-1!"=="^"" set "value=!value:~1,-1!"
  )
  set "!key!=!value!"
)
exit /b 0

:fail
echo.
pause
exit /b 1

:end
echo.
pause
exit /b 0
