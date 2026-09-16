// Точка входа. Простой http-сервер без Express: отдаёт статику из /public
// и обрабатывает /api/* через собственный маленький роутер. Данные
// хранятся в PostgreSQL (см. server/schema.sql).

const http = require("http");
const path = require("path");

const config = require("./config");
const db = require("./db");
const Router = require("./lib/router");
const { readJsonBody, sendJson, parseCookies } = require("./lib/http");
const { serveStatic } = require("./lib/static");
const ensureSeed = require("./seed");

const router = new Router();
require("./routes/auth")(router);
require("./routes/applications")(router);
require("./routes/branches")(router);
require("./routes/groups")(router);
require("./routes/children")(router);
require("./routes/attendance")(router);
require("./routes/payments")(router);
require("./routes/users")(router);
require("./routes/programs")(router);
require("./routes/schedule")(router);
require("./routes/meta")(router);
require("./routes/notifications")(router);
require("./routes/absences")(router);
require("./routes/notes")(router);
require("./routes/announcements")(router);
require("./routes/admin-tools")(router);

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const BODY_METHODS = ["POST", "PATCH", "PUT", "DELETE"];

// Content-Security-Policy: браузер выполняет скрипты только из наших
// файлов /assets/js/*. Даже если злоумышленник как-то вставит <script>
// или onclick=... в данные (например, в ФИО в заявке), браузер его не запустит.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function setSecurityHeaders(res) {
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (config.isProd) {
    // Работает только если сайт открыт по HTTPS (как и должно быть в проде).
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

// Защита от CSRF: запрос, меняющий данные, от браузера принимается только
// если он пришёл с нашего же сайта. Мобильное приложение не шлёт ни cookie,
// ни Origin и авторизуется заголовком Authorization — к нему это не относится.
function isCrossSiteWrite(req) {
  if (!BODY_METHODS.includes(req.method)) return false;
  const origin = req.headers.origin;
  const hasCookie = !!req.cookies[config.cookieName];
  if (!origin) return hasCookie;
  const expected = config.publicOrigin || `http://${req.headers.host}`;
  return origin !== expected;
}

const server = http.createServer(async (req, res) => {
  try {
    setSecurityHeaders(res);

    const qIndex = req.url.indexOf("?");
    const rawPath = qIndex === -1 ? req.url : req.url.slice(0, qIndex);
    let pathname;
    try {
      pathname = decodeURIComponent(rawPath || "/");
    } catch (e) {
      return sendJson(res, 400, { error: "Некорректный адрес" });
    }

    if (pathname.startsWith("/api/")) {
      const searchParams = new URLSearchParams(qIndex === -1 ? "" : req.url.slice(qIndex + 1));
      req.query = Object.fromEntries(searchParams);
      req.cookies = parseCookies(req.headers.cookie || "");

      if (isCrossSiteWrite(req)) {
        return sendJson(res, 403, { error: "Запрос отклонён: неверный источник" });
      }

      if (BODY_METHODS.includes(req.method)) {
        try {
          req.body = await readJsonBody(req);
        } catch (e) {
          return sendJson(res, e.status || 400, { error: e.message || "Некорректный запрос" });
        }
      } else {
        req.body = {};
      }

      const apiPath = pathname.slice(4) || "/"; // отрезаем префикс "/api"
      const match = router.match(req.method, apiPath);
      if (!match) return sendJson(res, 404, { error: "Маршрут не найден" });
      return await match.handler(req, res, match.params);
    }

    serveStatic(req, res, PUBLIC_DIR, pathname);
  } catch (e) {
    console.error("Необработанная ошибка запроса:", e);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    }
    res.end("Внутренняя ошибка сервера");
  }
});

// Защита от «медленных» запросов, которые держат соединение бесконечно.
server.headersTimeout = 20000;
server.requestTimeout = 30000;

db.migrate()
  .then(() => ensureSeed())
  .then(() => {
    server.listen(config.port, () => {
      console.log("========================================================");
      console.log(" Футбольная академия «ОСНОВА» — сервер запущен");
      console.log(` Откройте в браузере: http://localhost:${config.port}`);
      console.log("========================================================");
    });
  })
  .catch((e) => {
    console.error("Не удалось подготовить базу данных:", e.message);
    process.exit(1);
  });
