# Refreshes the Windows shell icon cache after an app/PWA icon change.
#
# Windows caches shortcut/taskbar icons (in %LOCALAPPDATA%\Microsoft\Windows\Explorer\iconcache_*.db)
# keyed by the icon file path. Chrome/Edge always regenerate the installed app's .ico at the SAME
# path, so a freshly deployed icon keeps showing the old (or a blank) image until that cache is
# rebuilt. Run this after re-installing the app:  powershell -ExecutionPolicy Bypass -File scripts/refresh-windows-icon-cache.ps1
#
# Explorer restarts twice (the taskbar/desktop flashes). Open applications keep running;
# only File Explorer windows are closed.

$ErrorActionPreference = 'SilentlyContinue'

Write-Host 'Stopping Explorer...'
Stop-Process -Name explorer -Force
Start-Sleep -Seconds 3

Write-Host 'Deleting cached icons...'
Get-ChildItem "$env:LOCALAPPDATA\Microsoft\Windows\Explorer" -Filter 'iconcache_*.db' |
  ForEach-Object { Remove-Item $_.FullName -Force }
Remove-Item "$env:LOCALAPPDATA\IconCache.db" -Force

Write-Host 'Starting Explorer...'
if (-not (Get-Process explorer)) { Start-Process explorer.exe }
Start-Sleep -Seconds 5

# Rebuilds the icon/thumbnail cache without another Explorer restart.
ie4uinit.exe -show
Start-Sleep -Seconds 2

Write-Host 'Done. The desktop and taskbar icons are now rebuilt from the current icon files.'
