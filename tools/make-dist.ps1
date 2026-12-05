param(
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $SkipBuild) {
  node build.mjs
  Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

  # 1. Unpacked Electron build
  node node_modules\electron-builder\cli.js --win dir --x64
  if ($LASTEXITCODE -ne 0) { throw "electron-builder dir failed" }

  # 2. Native launcher instead of LUCH.exe (adds --no-sandbox)
  powershell -ExecutionPolicy Bypass -File tools\make-launcher.ps1
  if ($LASTEXITCODE -ne 0) { throw "launcher build failed" }

  # 3. Portable EXE from the prepared folder
  Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  node node_modules\electron-builder\cli.js --win portable --x64 --prepackaged release\win-unpacked
  if ($LASTEXITCODE -ne 0) { throw "electron-builder portable failed" }
}

# HTML version for GitHub Pages and release
New-Item -ItemType Directory -Force web | Out-Null
Copy-Item dist\LUCH.html web\LUCH.html -Force
Copy-Item dist\LUCH.html web\index.html -Force
New-Item -ItemType File -Force web\.nojekyll | Out-Null

# ZIP with launcher
$appDir = Join-Path $root "release\win-unpacked"
if (-not (Test-Path (Join-Path $appDir "LUCH.exe"))) { throw "release\win-unpacked\LUCH.exe not found" }
Remove-Item (Join-Path $appDir "LUCH-data") -Recurse -Force -ErrorAction SilentlyContinue
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$zipPath = Join-Path $root "release\LUCH-$version-win64.zip"
Remove-Item $zipPath -Force -ErrorAction SilentlyContinue

$sevenZip = Get-ChildItem "$env:LOCALAPPDATA\electron-builder\Cache\7zip@1.0.0" -Recurse -Filter 7za.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($sevenZip) {
  Push-Location $appDir
  try {
    & $sevenZip.FullName a -tzip -mx=5 $zipPath ".\*" | Out-Null
  } finally {
    Pop-Location
  }
} else {
  Compress-Archive -Path (Join-Path $appDir "*") -DestinationPath $zipPath -CompressionLevel Optimal
}

Write-Host ""
Write-Host "Done:"
Get-ChildItem release -File | Select-Object Name, @{n = "MB"; e = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize
Write-Host "HTML: web\LUCH.html"
