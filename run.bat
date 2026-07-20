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
echo  🔑 Seeded Demo Credentials:
echo   - Cashier PIN:  1234
echo   - Manager PIN:  5678
echo   - Admin PIN:    9999
echo   - Dashboard Account: admin@cafeos.dev / CafeOS-2026-Secure!
echo.
echo =======================================================================
echo  To shut down all services, close this terminal or press [Ctrl + C].
echo =======================================================================
echo.
npm run dev
pause
