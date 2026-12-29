# Run from the downloaded Aurum GitHub checkout. No admin or cloud billing required.
# This starts the private feed on localhost; it does not install NinjaTrader or enable a tunnel.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$contract = (Read-Host 'Enter exact NinjaTrader chart contract (example GC 02-27 or MGC 02-27)').Trim().ToUpperInvariant()
if ($contract -notmatch '^(GC|MGC) (0[1-9]|1[0-2])-\d{2}$') { throw 'Enter a fixed-expiry GC or MGC contract exactly as displayed in NinjaTrader.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Install Node.js 22 LTS, reopen PowerShell, and retry.' }
$nodeMajor = [int]((node --version).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 22) { throw 'Node.js 22 or newer is required.' }
if (-not (Test-Path node_modules)) {
  npm.cmd ci
  if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
}
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$token = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
$env:AURUM_DESKTOP_FEED_ENABLED = 'true'
$env:AURUM_DESKTOP_INSTRUMENT = $contract
$env:AURUM_DESKTOP_ACCESS_TOKEN = $token
$env:MASSIVE_PRIVATE_FEED_ENABLED = 'false'
$env:HOST = '127.0.0.1'
$env:PORT = '3000'
Write-Host ''
Write-Host 'Aurum desktop: http://127.0.0.1:3000' -ForegroundColor Cyan
Write-Host 'PRIVATE session passcode (enter only in your own Aurum app):' -ForegroundColor Yellow
Write-Host $token
Write-Host 'Keep this window and the NinjaTrader chart running. Ctrl+C stops the server.'
Write-Host 'For Android, follow desktop/README.md to create a private HTTPS connection.'
try { node server.js } finally {
  Remove-Item Env:AURUM_DESKTOP_ACCESS_TOKEN -ErrorAction SilentlyContinue
}
