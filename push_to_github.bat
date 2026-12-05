@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === Pushing Limbus Schema Craft DB to GitHub ===
git -c safe.directory=* add -A
git -c safe.directory=* diff --cached --quiet || git -c safe.directory=* commit -m "Update Limbus Schema Craft DB"
git -c safe.directory=* push -u origin main
if errorlevel 1 (
  echo.
  echo [!] 推送未完成，請確認是否已登入 GitHub 帳號 (jjj814jj-coder)。
) else (
  echo.
  echo === 推送成功！ ===
  echo 請回到 GitHub 倉庫頁面：Settings -^> Pages -^> Branch 選 main -^> Save
  echo 網址將會是：https://jjj814jj-coder.github.io/limbus-schemacraft-db/
)
pause
