// Небольшие помощники для работы с http.IncomingMessage / ServerResponse
// без Express — разбор JSON-тела запроса, куки, отправка JSON-ответа.

const MAX_BODY_SIZE = 100 * 1024; // 100 КБ — с большим запасом для любой формы

// Ошибка, текст которой можно безопасно показать пользователю.
// Любая другая ошибка (например, от базы данных) превращается в общий
// ответ 500, а подробности пишутся только в лог сервера.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

const badRequest = (msg) => new HttpError(400, msg);
const forbidden = (msg = "Доступ запрещён") => new HttpError(403, msg);
const notFound = (msg = "Не найдено") => new HttpError(404, msg);

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    req.on("data", (chunk) => {
      if (rejected) return; // дальше просто игнорируем байты, не копим их в память
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        rejected = true;
        // Специально НЕ вызываем req.destroy() здесь — это обрывало бы
        // TCP-соединение до того, как сервер успевал отправить ответ, и
        // клиент видел "Connection reset" вместо понятной ошибки 413.
        reject(new HttpError(413, "Тело запроса слишком большое"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (rejected) return;
      if (size === 0) return resolve({});
      // Принимаем только JSON. Обычная HTML-форма на чужом сайте не может
      // отправить такой запрос без CORS-разрешения — это часть защиты от CSRF.
      const type = String(req.headers["content-type"] || "").toLowerCase();
      if (!type.startsWith("application/json")) {
        return reject(new HttpError(415, "Ожидается Content-Type: application/json"));
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return reject(badRequest("Тело запроса должно быть JSON-объектом"));
        }
        resolve(parsed);
      } catch (e) {
        reject(badRequest("Некорректный JSON в теле запроса"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(";").forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch (e) {
        out[k] = v;
      }
    }
  });
  return out;
}

module.exports = { HttpError, badRequest, forbidden, notFound, readJsonBody, sendJson, parseCookies };
