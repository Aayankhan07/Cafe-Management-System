@echo off
title CafeOS Launch Pad
cls
echo =======================================================================
echo                     ☕ CafeOS Enterprise Launch Pad ☕
echo =======================================================================
echo.
echo  Starting all services in concurrent dev mode...
echo.
echo  📍 Services and Client Ports:
echo   - Monolith Backend + Websockets:  http://localhost:4000
echo   - POS Cashier Terminal:          http://localhost:3000
echo   - Kitchen Display Screen (KDS):  http://localhost:3001
echo   - HQ Admin Dashboard:            http://localhost:3002
echo.
echo  Dev seed accounts (development database only - never use in production):
echo   - POS PINs: Cashier 1234, Manager 5678, Admin 9999
echo   - Dashboard: admin@cafeos.com / admin123
echo   - KDS device key: dev-kds-device-key  (apps\kds\.env.development)
echo.
echo =======================================================================
echo  To shut down all services, close this terminal or press [Ctrl + C].
echo =======================================================================
echo.
if not exist "services\monolith\.env" (
  echo  Creating services\monolith\.env from .env.example ...
  copy "services\monolith\.env.example" "services\monolith\.env" >nul
)
call npm run prisma:deploy --workspace=services/monolith
npm run dev
pause
