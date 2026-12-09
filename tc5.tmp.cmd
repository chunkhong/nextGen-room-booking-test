@echo off
cd /d C:\Users\User\test\playwright-tests
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --workers=1 --retries=0 --reporter=line --grep "Test Case 5:" > tc5.tmp.txt 2>&1
