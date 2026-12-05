@echo off
taskkill /f /im "Enterprise Management.exe" 2>nul
taskkill /f /im "Enterprise Invoice Manager.exe" 2>nul
rem launch.js removes ELECTRON_RUN_AS_NODE from Electron's environment before starting the app.
pushd "%~dp0"
node "%~dp0launch.js"
popd
