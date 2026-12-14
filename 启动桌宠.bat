@echo off
cd /d "%~dp0"
if exist ".\dist\win-unpacked\DeskPet.exe" (
  start "" ".\dist\win-unpacked\DeskPet.exe"
) else (
  start "" ".\node_modules\electron\dist\electron.exe" ".\out\main\index.js"
)
