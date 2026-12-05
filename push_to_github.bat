@echo off
cd /d "%~dp0"
echo === Pushing Limbus Schema Craft DB to GitHub ===
git -c safe.directory=* add -A
git -c safe.directory=* diff --cached --quiet
if errorlevel 1 git -c safe.directory=* commit -m "Update Limbus Schema Craft DB"
echo.
echo Uploading to https://github.com/jjj814jj-coder/limbus-schemacraft-db ...
git -c safe.directory=* push -u origin main
if errorlevel 1 goto :fail
echo.
echo ===================================================
echo   PUSH SUCCEEDED!
echo   Next: GitHub Repo -^> Settings -^> Pages
echo         Branch: main / (root) -^> Save
echo   URL:  https://jjj814jj-coder.github.io/limbus-schemacraft-db/
echo ===================================================
goto :end
:fail
echo.
echo [ERROR] Push failed. Please check GitHub login and try again.
:end
echo.
pause
