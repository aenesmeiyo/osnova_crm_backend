#!/bin/bash
# ============================================================
#  ОСНОВА: запуск базы данных и сервера (сайт + API для приложения)
#  Запуск: двойной щелчок в Finder. Остановка: Ctrl+C или закрыть окно.
#  Если macOS не даёт запустить: один раз выполните в Терминале
#    chmod +x start-mac.command
#  и откройте файл правым щелчком → «Открыть».
# ============================================================
cd "$(dirname "$0")" || exit 1

echo
echo " === ОСНОВА: запуск ==="
echo

# ---------- 1. Node.js ----------
if ! command -v node >/dev/null 2>&1; then
  echo " [!] Не найден Node.js. Установите LTS-версию с https://nodejs.org (или: brew install node)."
  read -r -p " Нажмите Enter, чтобы закрыть..."
  exit 1
fi

# ---------- 2. Файл настроек ----------
if [ ! -f .env ]; then
  echo " [!] Нет файла .env с настройками. Скопируйте .env.example в .env и укажите DATABASE_URL"
  echo "     (см. README, раздел «Быстрый запуск»)."
  read -r -p " Нажмите Enter, чтобы закрыть..."
  exit 1
fi

# ---------- 3. PostgreSQL ----------
# Подходит PostgreSQL из Homebrew (brew install postgresql@17) или Postgres.app.
if command -v pg_isready >/dev/null 2>&1 && pg_isready -h localhost -p 5432 >/dev/null 2>&1; then
  echo " [ok] База данных уже работает"
else
  if command -v brew >/dev/null 2>&1 && brew services list 2>/dev/null | grep -q '^postgresql'; then
    echo " Запускаю PostgreSQL (Homebrew)..."
    brew services start "$(brew services list | awk '/^postgresql/ {print $1; exit}')" >/dev/null
    sleep 3
  elif [ -d "/Applications/Postgres.app" ]; then
    echo " Запускаю Postgres.app..."
    open -a Postgres
    sleep 5
  fi
  if command -v pg_isready >/dev/null 2>&1 && ! pg_isready -h localhost -p 5432 >/dev/null 2>&1; then
    echo " [!] PostgreSQL не отвечает на localhost:5432. Запустите его и откройте скрипт снова."
    read -r -p " Нажмите Enter, чтобы закрыть..."
    exit 1
  fi
  echo " [ok] База данных работает"
fi

# ---------- 4. Зависимости ----------
if [ ! -d node_modules ]; then
  echo " Устанавливаю зависимости (один раз)..."
  npm install --no-fund --no-audit
fi

# ---------- 5. Адреса для телефона ----------
echo
echo " ------------------------------------------------------------"
echo "  Сайт на этом компьютере:  http://localhost:3000"
echo
echo "  В приложении на телефоне (демо-версия) в поле «Адрес сервера»"
echo "  введите адрес ниже. Телефон должен быть в ТОЙ ЖЕ Wi-Fi сети:"
FOUND=""
for IFACE in en0 en1 en2; do
  IP=$(ipconfig getifaddr "$IFACE" 2>/dev/null)
  if [ -n "$IP" ]; then echo "      $IP:3000    ($IFACE)"; FOUND=1; fi
done
[ -z "$FOUND" ] && echo "      (не удалось определить IP — Системные настройки → Wi-Fi → Подробнее)"
echo
echo "  Если телефон не подключается: Системные настройки → Сеть → Брандмауэр —"
echo "  разрешите входящие подключения для node."
echo " ------------------------------------------------------------"
echo

# ---------- 6. Сервер ----------
(sleep 2 && open "http://localhost:3000") &
echo " Запускаю сервер. Чтобы остановить — нажмите Ctrl+C или закройте окно."
echo
npm start
