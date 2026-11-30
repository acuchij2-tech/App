@echo off
setlocal enabledelayedexpansion
title Empaquetador Windows 32/64 bits - SANCHEZ CONSULTING AND PROJECTIONS
color 0B

echo ============================================================================
echo   SANCHEZ CONSULTING AND PROJECTIONS
echo   Generador de Instaladores Windows (x64 + ia32) y Paquete Portable .ZIP
echo ============================================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js no esta instalado o no se encuentra en el PATH.
  pause
  exit /b 1
)

echo [1/4] Instalando dependencias del proyecto...
call npm install
if %errorlevel% neq 0 (
  echo [ERROR] Fallo npm install.
  pause
  exit /b 1
)

echo [2/4] Sincronizando index.html en www\index.html...
if not exist "www" mkdir "www"
copy /Y "index.html" "www\index.html" >nul

echo [3/4] Compilando instaladores NSIS 64 bits (x64), 32 bits (ia32) y version portable...
call npm run build-windows
if %errorlevel% neq 0 (
  echo [ERROR] Fallo la compilacion de electron-builder.
  pause
  exit /b 1
)

echo [4/4] Preparando carpeta de distribucion y comprimiendo .ZIP final...
set "OUT_DIR=Paquete_Distribucion_SanchezConsulting"
if exist "%OUT_DIR%" rmdir /S /Q "%OUT_DIR%"
mkdir "%OUT_DIR%"

if exist "dist_windows\*.exe" copy /Y "dist_windows\*.exe" "%OUT_DIR%\" >nul
if exist "dist_windows\*.zip" copy /Y "dist_windows\*.zip" "%OUT_DIR%\" >nul
if exist "dist_windows\win-unpacked" xcopy /E /I /Y "dist_windows\win-unpacked" "%OUT_DIR%\Portable_64bits" >nul
if exist "dist_windows\win-ia32-unpacked" xcopy /E /I /Y "dist_windows\win-ia32-unpacked" "%OUT_DIR%\Portable_32bits" >nul

(
  echo SANCHEZ CONSULTING AND PROJECTIONS - PAQUETE DE INSTALACION WINDOWS
  echo ===================================================================
  echo 1. Instalador 64 bits (x64): SanchezConsulting_Setup_x64.exe
  echo 2. Instalador 32 bits (ia32): SanchezConsulting_Setup_ia32.exe
  echo 3. Versiones portables sin instalar incluidas en ZIP y subcarpetas Portable_*.
  echo.
  echo Propiedad Intelectual (c) Sanchez Consulting and Projections.
) > "%OUT_DIR%\Leer_Primero.txt"

if exist "SanchezConsulting_App_Win32_Win64.zip" del /F /Q "SanchezConsulting_App_Win32_Win64.zip"
powershell -NoProfile -Command "Compress-Archive -Path '%OUT_DIR%\*' -DestinationPath 'SanchezConsulting_App_Win32_Win64.zip' -Force"

if %errorlevel% neq 0 (
  echo [ADVERTENCIA] No se pudo comprimir con PowerShell, revise la carpeta %OUT_DIR%.
) else (
  echo.
  echo [EXITO] Paquete generado: SanchezConsulting_App_Win32_Win64.zip
)

echo.
pause
