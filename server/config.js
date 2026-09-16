// Конфигурация сервера. Читает файл .env в корне проекта (если он есть)
// без сторонних библиотек — простой парсер строк KEY=VALUE.

const fs = require("fs");
const path = require("path");

function loadEnvFile() {
  const envPath = path.join(__dirname, "..", ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf-8");
  content.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const idx = trimmed.indexOf("=");
    if (idx === -1) return;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  });
}

loadEnvFile();

const nodeEnv = process.env.NODE_ENV || "development";
const isProd = nodeEnv === "production";

const config = {
  port: parseInt(process.env.PORT || "3000", 10),
  // Строка подключения к PostgreSQL, например:
  // postgres://osnova:пароль@localhost:5432/osnova
  databaseUrl: process.env.DATABASE_URL || "",
  // true — подключаться к БД по TLS (нужно, если БД на другом сервере).
  databaseSsl: process.env.DATABASE_SSL === "true",
  cookieName: isProd ? "__Host-osnova_session" : "osnova_session",
  nodeEnv,
  isProd,
  // Публичный адрес сайта (https://osnova-academy.ru). Используется для
  // проверки заголовка Origin у запросов, меняющих данные (защита от CSRF).
  publicOrigin: (process.env.PUBLIC_ORIGIN || "").replace(/\/+$/, ""),
  // ВАЖНО: включайте только если сайт реально стоит за настроенным
  // реверс-прокси (Nginx и т.п.), который сам подставляет этот заголовок
  // и не даёт посетителю задать его произвольно. Иначе любой человек
  // сможет подделать этот заголовок и обойти защиту от подбора пароля
  // и спама — см. README, раздел «О безопасности».
  trustProxy: process.env.TRUST_PROXY === "true",
  // Срок жизни сессий: веб — 7 дней, мобильное приложение — 60 дней.
  // Сессия, которой не пользовались дольше idle-срока, тоже истекает.
  webSessionDays: 7,
  mobileSessionDays: 60,
  sessionIdleDays: 14,
  // Минимальная версия мобильного приложения (versionCode). Если старая
  // версия окажется уязвимой — поднимите число, и приложение попросит
  // обновиться из RuStore.
  minAppVersion: parseInt(process.env.MIN_APP_VERSION || "1", 10),
};

if (!config.databaseUrl) {
  console.error("Не задан DATABASE_URL в файле .env — см. .env.example");
  process.exit(1);
}

if (isProd && !config.publicOrigin) {
  console.error("В production обязательно задайте PUBLIC_ORIGIN (например https://osnova-academy.ru)");
  process.exit(1);
}

module.exports = config;
