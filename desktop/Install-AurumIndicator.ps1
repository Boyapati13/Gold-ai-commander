# Source-only install. No NinjaTrader credentials, admin elevation, DLL or orders.
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'ninjatrader\AurumGoldDesktopFeed.cs'
$defaultDir = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'NinjaTrader 8\bin\Custom\Indicators'
Write-Host 'This copies one reviewed NinjaScript source file. You will compile it in NinjaTrader.'
$dir = Read-Host "NinjaTrader Indicators folder (press Enter for $defaultDir)"
if ([String]::IsNullOrWhiteSpace($dir)) { $dir = $defaultDir }
if (-not (Test-Path -LiteralPath $dir -PathType Container)) { throw 'Indicators folder not found; locate the actual NinjaTrader user data folder.' }
$target = Join-Path $dir 'AurumGoldDesktopFeed.cs'
if (Test-Path -LiteralPath $target) {
  $backup = $target + '.backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
  Write-Host "Existing source will be backed up to $backup"
  if ((Read-Host 'Type YES to replace the existing Aurum indicator only') -cne 'YES') { return }
  Copy-Item -LiteralPath $target -Destination $backup
}
Copy-Item -LiteralPath $source -Destination $target
Write-Host "Copied: $target" -ForegroundColor Cyan
Write-Host 'Open NinjaScript Editor, inspect the source, press F5 to compile, then add AurumGoldDesktopFeed to the chart.'
