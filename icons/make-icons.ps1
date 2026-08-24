<#
  Draws the app icons used by manifest.webmanifest and the iOS home screen.
  Re-run after changing colours:  powershell -ExecutionPolicy Bypass -File .\icons\make-icons.ps1
#>

param([string]$OutDir = $PSScriptRoot)

Add-Type -AssemblyName System.Drawing

$size    = 512
$bgOuter = [System.Drawing.Color]::FromArgb(255, 4, 6, 15)
$bgInner = [System.Drawing.Color]::FromArgb(255, 14, 22, 48)
$mint    = [System.Drawing.Color]::FromArgb(255, 60, 230, 164)
$accent  = [System.Drawing.Color]::FromArgb(255, 14, 110, 84)
$glow    = [System.Drawing.Color]::FromArgb(60, 92, 255, 196)

function Bezier([double]$t, [double[]]$p) {
  $u = 1 - $t
  return ($u * $u * $u * $p[0]) + (3 * $u * $u * $t * $p[1]) + (3 * $u * $t * $t * $p[2]) + ($t * $t * $t * $p[3])
}

# S-curve kept inside the central 80% so maskable icons are never clipped.
$xs = @(0.31, 0.88, 0.14, 0.67)
$ys = @(0.75, 0.62, 0.40, 0.27)

$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic

# Background: dark with a soft glow behind the snake
$g.Clear($bgOuter)
$bgPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$bgPath.AddEllipse(-0.25 * $size, -0.15 * $size, 1.5 * $size, 1.5 * $size)
$brush = New-Object System.Drawing.Drawing2D.PathGradientBrush($bgPath)
$brush.CenterColor = $bgInner
$brush.SurroundColors = @($bgOuter)
$g.FillRectangle($brush, 0, 0, $size, $size)
$brush.Dispose()
$bgPath.Dispose()

function DrawBody([System.Drawing.Graphics]$g, [double]$scale, [System.Drawing.Color]$color, [bool]$banded) {
  $steps = 64
  for ($i = 0; $i -le $steps; $i++) {
    $t = $i / $steps
    if ($banded) {
      # alternating rings, like the in-game skins
      if ([math]::Floor($t * 22) % 2 -eq 1) { $c = $accent } else { $c = $color }
    } else {
      $c = $color
    }
    $r = (0.034 + 0.052 * $t) * $size * $scale
    $cx = (Bezier $t $xs) * $size
    $cy = (Bezier $t $ys) * $size
    $b = New-Object System.Drawing.SolidBrush($c)
    $g.FillEllipse($b, $cx - $r, $cy - $r, $r * 2, $r * 2)
    $b.Dispose()
  }
}

DrawBody $g 1.42 $glow $false
DrawBody $g 1.0 $mint $true

# Head and eyes
$hx = (Bezier 1.0 $xs) * $size
$hy = (Bezier 1.0 $ys) * $size
$px = ((Bezier 0.97 $xs) * $size)
$py = ((Bezier 0.97 $ys) * $size)
$dx = $hx - $px
$dy = $hy - $py
$len = [math]::Sqrt($dx * $dx + $dy * $dy)
if ($len -eq 0) { $len = 1 }
$dx /= $len; $dy /= $len
$hr = 0.095 * $size

$headBrush = New-Object System.Drawing.SolidBrush($mint)
$g.FillEllipse($headBrush, $hx - $hr, $hy - $hr, $hr * 2, $hr * 2)
$headBrush.Dispose()

$white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 253, 253, 255))
$dark = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 10, 13, 24))
foreach ($sign in @(1, -1)) {
  $ex = $hx + (-$dy * $hr * 0.46 * $sign) + $dx * $hr * 0.30
  $ey = $hy + ($dx * $hr * 0.46 * $sign) + $dy * $hr * 0.30
  $er = $hr * 0.34
  $g.FillEllipse($white, $ex - $er, $ey - $er, $er * 2, $er * 2)
  $pr = $er * 0.5
  $g.FillEllipse($dark, $ex + $dx * $er * 0.35 - $pr, $ey + $dy * $er * 0.35 - $pr, $pr * 2, $pr * 2)
}
$white.Dispose()
$dark.Dispose()
$g.Dispose()

function SaveScaled([System.Drawing.Bitmap]$src, [int]$px, [string]$path) {
  $out = New-Object System.Drawing.Bitmap($px, $px)
  $gg = [System.Drawing.Graphics]::FromImage($out)
  $gg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $gg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $gg.DrawImage($src, 0, 0, $px, $px)
  $gg.Dispose()
  $out.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $out.Dispose()
  Write-Host ("wrote " + $path)
}

SaveScaled $bmp 512 (Join-Path $OutDir 'icon-512.png')
SaveScaled $bmp 192 (Join-Path $OutDir 'icon-192.png')
SaveScaled $bmp 180 (Join-Path $OutDir 'apple-touch-icon.png')
SaveScaled $bmp 32 (Join-Path $OutDir 'favicon-32.png')
$bmp.Dispose()
