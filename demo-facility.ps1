# EVN-64 Facility live demo script (ASCII only, so Windows PowerShell 5.1 can parse it)
# Usage (in the project folder):
#   powershell -ExecutionPolicy Bypass -File .\demo-facility.ps1                          # run all EVN-64 cases
#   powershell -ExecutionPolicy Bypass -File .\demo-facility.ps1 -Grep "2. Create"         # run one case
#   powershell -ExecutionPolicy Bypass -File .\demo-facility.ps1 -SlowMo 1000             # slower (ms per step)
param(
  [string]$Grep = "",
  [int]$SlowMo = 500
)

Set-Location -Path $PSScriptRoot

# Node.js is installed at C:\Users\User\nodejs; make sure node / npx can be found
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  $env:Path = "C:\Users\User\nodejs;$env:Path"
}

$env:SLOWMO = "$SlowMo"

Write-Host "=== EVN-64 Facility demo (slowMo: $SlowMo ms per step) ===" -ForegroundColor Cyan
if ($Grep) {
  Write-Host "Only running tests matching: $Grep" -ForegroundColor Cyan
  npx playwright test tests/EVN-64.spec.ts --project=chromium-admin --headed --workers=1 --retries=0 --reporter=list,html -g $Grep
} else {
  npx playwright test tests/EVN-64.spec.ts --project=chromium-admin --headed --workers=1 --retries=0 --reporter=list,html
}

Remove-Item Env:SLOWMO -ErrorAction SilentlyContinue
Write-Host ""
Write-Host "=== Demo finished. Open the HTML report with: npx playwright show-report ===" -ForegroundColor Cyan
