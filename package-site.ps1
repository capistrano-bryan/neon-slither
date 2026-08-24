<#
  Packages just the playable files into dist\ and dist.zip, ready to drag onto
  a drop-style host (Netlify Drop, Cloudflare Pages direct upload, etc).

  Usage: powershell -ExecutionPolicy Bypass -File .\package-site.ps1
#>

param([string]$Root = $PSScriptRoot)

$ErrorActionPreference = 'Stop'
$dist = Join-Path $Root 'dist'
$zip = Join-Path $Root 'dist.zip'

if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
if (Test-Path $zip) { Remove-Item $zip -Force }
New-Item -ItemType Directory -Path $dist | Out-Null

foreach ($f in 'index.html', 'style.css', 'manifest.webmanifest') {
  Copy-Item (Join-Path $Root $f) -Destination $dist
}
foreach ($d in 'js', 'icons') {
  Copy-Item (Join-Path $Root $d) -Destination $dist -Recurse
}
# The icon generator is a dev tool, not part of the site.
Remove-Item (Join-Path $dist 'icons\make-icons.ps1') -Force -ErrorAction SilentlyContinue

Compress-Archive -Path (Join-Path $dist '*') -DestinationPath $zip

$files = (Get-ChildItem $dist -Recurse -File).Count
$kb = [math]::Round(((Get-ChildItem $dist -Recurse -File | Measure-Object Length -Sum).Sum / 1KB), 1)
Write-Host ""
Write-Host "  dist\      $files files, $kb KB  <- drag this folder onto the host" -ForegroundColor Green
Write-Host "  dist.zip   $([math]::Round((Get-Item $zip).Length / 1KB, 1)) KB          <- or upload this zip" -ForegroundColor Green
Write-Host ""
