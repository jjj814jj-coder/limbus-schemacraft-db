@echo off
cd /d "%~dp0"
echo === Limbus Company Schema Craft Database Updater ===
node scripts\unpack_db.js
if errorlevel 1 goto :fail
node scripts\unpack_portraits.js
if errorlevel 1 goto :fail
echo Converting portraits to optimized JPG...
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\convert_jpg.ps1
if errorlevel 1 goto :fail
echo.
echo === Update complete! Double-click push_to_github.bat to publish. ===
goto :end
:fail
echo [ERROR] Update failed.
:end
echo.
pause
