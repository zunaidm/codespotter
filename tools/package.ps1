# Builds dist\codespotter-<version>.zip for the Chrome Web Store (manifest.json at the zip root).
# Usage: powershell -ExecutionPolicy Bypass -File tools\package.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$version = (Get-Content manifest.json -Raw | ConvertFrom-Json).version
New-Item -ItemType Directory -Force -Path dist | Out-Null
$out = "dist\codespotter-$version.zip"
if (Test-Path $out) { Remove-Item $out }
Compress-Archive -Path manifest.json, background.js, icons, src -DestinationPath $out
Write-Host "Created $out"
