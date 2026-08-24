<#
  Minimal static file server for Neon Slither.

  Uses a raw TcpListener instead of HttpListener so it runs as a normal user
  (HttpListener needs an admin URL reservation to accept LAN connections).

  Usage:   powershell -ExecutionPolicy Bypass -File .\start-server.ps1
           powershell -ExecutionPolicy Bypass -File .\start-server.ps1 -Port 8100
#>

param(
  [int]$Port = 8080,
  [string]$Root = $PSScriptRoot
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path $Root).Path

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.htm'  = 'text/html; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.webmanifest' = 'application/manifest+json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.gif'  = 'image/gif'
  '.ico'  = 'image/x-icon'
  '.webp' = 'image/webp'
  '.mp3'  = 'audio/mpeg'
  '.txt'  = 'text/plain; charset=utf-8'
  '.md'   = 'text/markdown; charset=utf-8'
}

function Send-Response {
  param($Stream, [int]$Status, [string]$StatusText, [string]$ContentType, [byte[]]$Body)
  $header = "HTTP/1.1 $Status $StatusText`r`n" +
            "Content-Type: $ContentType`r`n" +
            "Content-Length: $($Body.Length)`r`n" +
            "Cache-Control: no-cache, no-store`r`n" +
            "Connection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $Stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($Body.Length -gt 0) { $Stream.Write($Body, 0, $Body.Length) }
  $Stream.Flush()
}

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $Port)
try {
  $listener.Start()
} catch {
  Write-Host "Could not bind port $Port. Try another one: -Port 8100" -ForegroundColor Red
  exit 1
}

$addresses = @()
try {
  $addresses = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
    Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -ExpandProperty IPAddress
} catch { }

Write-Host ""
Write-Host "  Neon Slither is being served from $Root" -ForegroundColor Green
Write-Host "  On this PC:   http://localhost:$Port/" -ForegroundColor Cyan
foreach ($ip in $addresses) {
  Write-Host "  On your phone: http://${ip}:$Port/   (same Wi-Fi)" -ForegroundColor Cyan
}
Write-Host ""
Write-Host "  If the phone cannot connect, allow the port through Windows Firewall" -ForegroundColor DarkGray
Write-Host "  for Private networks, or accept the prompt Windows shows." -ForegroundColor DarkGray
Write-Host "  Press Ctrl+C to stop." -ForegroundColor DarkGray
Write-Host ""

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $client.ReceiveTimeout = 3000
    $client.SendTimeout = 5000
    $stream = $client.GetStream()

    $buffer = New-Object byte[] 16384
    $read = $stream.Read($buffer, 0, $buffer.Length)
    if ($read -le 0) { continue }

    $request = [System.Text.Encoding]::ASCII.GetString($buffer, 0, $read)
    $requestLine = ($request -split "`r`n")[0]
    $parts = $requestLine -split ' '
    if ($parts.Count -lt 2) { continue }

    $target = $parts[1].Split('?')[0]
    $target = [System.Uri]::UnescapeDataString($target)
    if ($target -eq '/' -or $target -eq '') { $target = '/index.html' }

    $relative = $target.TrimStart('/').Replace('/', [System.IO.Path]::DirectorySeparatorChar)
    $full = [System.IO.Path]::GetFullPath((Join-Path $Root $relative))

    if (-not $full.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
      Send-Response $stream 403 'Forbidden' 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('Forbidden'))
    } elseif (Test-Path -LiteralPath $full -PathType Leaf) {
      $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
      $type = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
      $bytes = [System.IO.File]::ReadAllBytes($full)
      Send-Response $stream 200 'OK' $type $bytes
      Write-Host ("  200  " + $target) -ForegroundColor DarkGray
    } else {
      Send-Response $stream 404 'Not Found' 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('Not found'))
      Write-Host ("  404  " + $target) -ForegroundColor DarkYellow
    }
  } catch {
    Write-Host ("  error: " + $_.Exception.Message) -ForegroundColor DarkRed
  } finally {
    $client.Close()
  }
}
