@echo off
setlocal

cd /d "%~dp0"

if "%QT_CMAKE_PREFIX_PATH%"=="" (
  echo Defina QT_CMAKE_PREFIX_PATH com o caminho do seu Qt6.
  echo Exemplo:
  echo set QT_CMAKE_PREFIX_PATH=C:\Qt\6.8.3\msvc2022_64
  exit /b 1
)

cmake -S . -B build -DCMAKE_PREFIX_PATH="%QT_CMAKE_PREFIX_PATH%"
if errorlevel 1 exit /b 1

cmake --build build --config Release
