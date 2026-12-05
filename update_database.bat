@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === Limbus Company Schema Craft Database Updater ===
node scripts\unpack_db.js
if errorlevel 1 (
  echo [ERROR] unpack_db.js failed.
  pause
  exit /b 1
)
node scripts\unpack_portraits.js
if errorlevel 1 (
  echo [ERROR] unpack_portraits.js failed.
  pause
  exit /b 1
)
echo Converting portraits to optimized JPG...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Add-Type -AssemblyName System.Drawing; $dir='assets\portraits'; $codec=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|Where-Object{$_.MimeType -eq 'image/jpeg'}; $p=New-Object System.Drawing.Imaging.EncoderParameters(1); $p.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality,85L); Get-ChildItem $dir -Filter *.png|ForEach-Object{$jpg=[IO.Path]::ChangeExtension($_.FullName,'.jpg'); $i=[Drawing.Image]::FromFile($_.FullName); $i.Save($jpg,$codec,$p); $i.Dispose(); Remove-Item $_.FullName -Force}"
echo.
echo === Done! Open index.html in your browser or push to GitHub Pages. ===
pause
