@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist "dist\content.js" (
  echo 缺少 dist\content.js，请先运行 npm run build。
  exit /b 1
)

echo [1/2] 收集扩展文件到临时目录 ...
set "STAGE=%TEMP%\niulai-ext-%RANDOM%"
rmdir /s /q "%STAGE%" 2>nul
mkdir "%STAGE%\dist"
mkdir "%STAGE%\icons"

copy /y manifest.json "%STAGE%\" >nul
copy /y popup.html "%STAGE%\" >nul
copy /y popup.js "%STAGE%\" >nul
copy /y dist\content.js "%STAGE%\dist\" >nul
copy /y icons\icon16.png "%STAGE%\icons\" >nul
copy /y icons\icon48.png "%STAGE%\icons\" >nul
copy /y icons\icon128.png "%STAGE%\icons\" >nul

echo [2/2] 打包 zip ...
powershell -NoProfile -Command "Compress-Archive -Path '%STAGE%\*' -DestinationPath 'niulai-extension.zip' -Force"
rmdir /s /q "%STAGE%" 2>nul

echo 完成：%~dp0niulai-extension.zip
endlocal
