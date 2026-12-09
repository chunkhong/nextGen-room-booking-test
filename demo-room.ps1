# Admin Room Management live demo script (ASCII only, so Windows PowerShell 5.1 can parse it)
# Usage (in the project folder):
#   powershell -ExecutionPolicy Bypass -File .\demo-room.ps1                         # run all 18 cases
#   powershell -ExecutionPolicy Bypass -File .\demo-room.ps1 -Grep "12. Activate"    # run one case
#   powershell -ExecutionPolicy Bypass -File .\demo-room.ps1 -SlowMo 1000            # slower (ms per step)
param(
  [string]$Grep = "",
  [int]$SlowMo = 300
)

Set-Location -Path $PSScriptRoot

# Node.js is installed at C:\Users\User\nodejs; make sure node / npx can be found
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  $env:Path = "C:\Users\User\nodejs;$env:Path"
}

$env:SLOWMO = "$SlowMo"

Write-Host "=== Admin Room Management demo (slowMo: $SlowMo ms per step) ===" -ForegroundColor Cyan
Write-Host "Expected: 14 passed, 2 failed (3 and 10 are known app bugs), 2 skipped (15 and 18 not deployed)" -ForegroundColor Cyan
if ($Grep) {
  Write-Host "Only running tests matching: $Grep" -ForegroundColor Cyan
  npx playwright test tests/Admin-Room-Management.spec.ts --project=chromium-admin --headed --workers=1 --retries=0 --reporter=list,html -g $Grep
} else {
  npx playwright test tests/Admin-Room-Management.spec.ts --project=chromium-admin --headed --workers=1 --retries=0 --reporter=list,html
}

Remove-Item Env:SLOWMO -ErrorAction SilentlyContinue
Write-Host ""
Write-Host "=== Demo finished. Open the HTML report with: npx playwright show-report ===" -ForegroundColor Cyan
