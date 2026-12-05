param(
  [string]$AppDir = "release\win-unpacked"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$appDir = Join-Path $root $AppDir
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { $csc = "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe" }
if (-not (Test-Path $csc)) { throw "Не найден компилятор C# (csc.exe)" }
if (-not (Test-Path (Join-Path $appDir "LUCH.exe"))) { throw "Не найден $appDir\LUCH.exe. Сначала соберите electron-builder --win dir." }

$mainExe = Join-Path $appDir "LUCH-app.exe"
$currentExe = Get-Item (Join-Path $appDir "LUCH.exe")
if ($currentExe.Length -gt 5MB) {
  # Свежий Electron-бинарник: переименовываем его в LUCH-app.exe.
  Remove-Item $mainExe -Force -ErrorAction SilentlyContinue
  Move-Item (Join-Path $appDir "LUCH.exe") $mainExe
} elseif (-not (Test-Path $mainExe)) {
  throw "LUCH.exe уже похож на лаунчер, но LUCH-app.exe отсутствует."
}

$icon = Join-Path $root "assets\icon.ico"
$source = Join-Path $root "launcher\Launcher.cs"
$output = Join-Path $appDir "LUCH.exe"

& $csc /nologo /target:winexe /optimize+ /win32icon:$icon /out:$output $source
if ($LASTEXITCODE -ne 0) { throw "csc завершился с кодом $LASTEXITCODE" }

Write-Host "Launcher: $output"
Write-Host "App:      $mainExe"
