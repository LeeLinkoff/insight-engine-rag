@echo off
setlocal
pushd "%~dp0.." || exit /b 1
node --test --test-reporter=./tests/summary-reporter.cjs tests/*.test.cjs
set "TEST_EXIT=%ERRORLEVEL%"
popd
exit /b %TEST_EXIT%
