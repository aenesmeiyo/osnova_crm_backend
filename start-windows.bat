@echo off
rem ============================================================
rem  ОСНОВА: запуск базы данных и сервера (сайт + API для приложения)
rem  Запуск: двойной щелчок. Остановка сервера: Ctrl+C или закрыть окно.
rem ============================================================
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title ОСНОВА - сервер

echo.
echo  === ОСНОВА: запуск ===
echo.

rem ---------- 1. Node.js ----------
where node >nul 2>nul
if errorlevel 1 (
  echo  [!] Не найден Node.js. Установите LTS-версию с https://nodejs.org и запустите скрипт снова.
  pause
  exit /b 1
)

rem ---------- 2. Файл настроек ----------
if not exist ".env" (
  echo  [!] Нет файла .env с настройками. Скопируйте .env.example в .env и укажите DATABASE_URL
  echo      ^(см. README, раздел «Быстрый запуск»^).
  pause
  exit /b 1
)

rem ---------- 3. PostgreSQL ----------
rem Переносной PostgreSQL (папка osnova-pg в профиле пользователя), если он есть.
rem Другой путь можно задать переменной OSNOVA_PG.
if not defined OSNOVA_PG set "OSNOVA_PG=%USERPROFILE%\osnova-pg"
if exist "%OSNOVA_PG%\pgsql\bin\pg_ctl.exe" (
  "%OSNOVA_PG%\pgsql\bin\pg_isready.exe" -h localhost -p 5432 >nul 2>nul
  if errorlevel 1 (
    echo  Запускаю PostgreSQL...
    "%OSNOVA_PG%\pgsql\bin\pg_ctl.exe" -D "%OSNOVA_PG%\data" -l "%OSNOVA_PG%\pg.log" -o "-p 5432 -c listen_addresses=localhost" start >nul
    timeout /t 3 /nobreak >nul
  )
  "%OSNOVA_PG%\pgsql\bin\pg_isready.exe" -h localhost -p 5432 >nul 2>nul
  if errorlevel 1 (
    echo  [!] PostgreSQL не запустился. Журнал: %OSNOVA_PG%\pg.log
    pause
    exit /b 1
  )
  echo  [ok] База данных работает
) else (
  echo  [i] Переносной PostgreSQL не найден - считаю, что PostgreSQL установлен как служба Windows.
  echo      Если сервер ниже напишет ECONNREFUSED 5432 - запустите службу PostgreSQL.
)

rem ---------- 4. Зависимости ----------
if not exist "node_modules" (
  echo  Устанавливаю зависимости ^(один раз^)...
  call npm install --no-fund --no-audit
)

rem ---------- 5. Адреса для телефона ----------
echo.
echo  ------------------------------------------------------------
echo   Сайт на этом компьютере:  http://localhost:3000
echo.
echo   В приложении на телефоне ^(демо-версия^) в поле «Адрес сервера»
echo   введите один из адресов ниже. Телефон должен быть в ТОЙ ЖЕ Wi-Fi сети:
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' -and $_.InterfaceAlias -notmatch 'tun|tap|vpn|vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|Bluetooth' } | ForEach-Object { '      ' + $_.IPAddress + ':3000    (' + $_.InterfaceAlias + ')' }"
echo.
echo   Если телефон не подключается: при первом запуске Windows спросит
echo   разрешение для Node.js - разрешите для частных сетей.
echo  ------------------------------------------------------------
echo.

rem ---------- 6. Сервер ----------
start "" "http://localhost:3000"
echo  Запускаю сервер. Чтобы остановить - нажмите Ctrl+C или закройте окно.
echo.
call npm start
pause
