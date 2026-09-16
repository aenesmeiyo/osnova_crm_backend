// Сессии и проверка прав. Сессия хранится в базе, поэтому её можно
// отозвать: выход, смена пароля и удаление пользователя сразу лишают
// доступа все устройства. Роль и ФИО каждый раз берутся из базы, а не
// из токена, так что подделать их на стороне клиента нельзя.
//
// Сайт передаёт токен в HttpOnly-cookie, мобильное приложение — в
// заголовке "Authorization: Bearer <токен>".

const db = require("../db");
const config = require("../config");
const { generateToken, hashToken } = require("./crypto-utils");
const { sendJson } = require("./http");

function extractToken(req) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) return { token: auth.slice(7).trim(), via: "bearer" };
  const cookie = req.cookies && req.cookies[config.cookieName];
  if (cookie) return { token: cookie, via: "cookie" };
  return { token: null, via: null };
}

async function createSession(userId, client, { ip = "", deviceName = "" } = {}) {
  const token = generateToken();
  const days = client === "mobile" ? config.mobileSessionDays : config.webSessionDays;
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, client, device_name, ip, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
    [userId, hashToken(token), client, deviceName.slice(0, 100), ip, days]
  );
  return { token, maxAgeSec: days * 24 * 3600 };
}

// Возвращает { id, username, role, fio, sessionId } или null.
async function getAuthUser(req) {
  if (req._authUser !== undefined) return req._authUser;
  const { token, via } = extractToken(req);
  req._authVia = via;
  if (!token || token.length > 200) return (req._authUser = null);

  const row = await db.one(
    `SELECT s.id AS session_id, s.last_used_at, u.id, u.username, u.role, u.fio
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.expires_at > now()
        AND s.last_used_at > now() - make_interval(days => $2)`,
    [hashToken(token), config.sessionIdleDays]
  );
  if (!row) return (req._authUser = null);

  // Отмечаем активность не чаще раза в 10 минут, чтобы не писать в базу на каждый запрос.
  if (Date.now() - new Date(row.last_used_at).getTime() > 10 * 60 * 1000) {
    db.query("UPDATE sessions SET last_used_at = now() WHERE id = $1", [row.session_id]).catch(() => {});
  }
  return (req._authUser = {
    id: row.id,
    username: row.username,
    role: row.role,
    fio: row.fio || "",
    sessionId: row.session_id,
  });
}

async function destroySession(sessionId) {
  await db.query("DELETE FROM sessions WHERE id = $1", [sessionId]);
}

// Удаляет все сессии пользователя, кроме (необязательно) текущей.
async function destroyUserSessions(userId, exceptSessionId = null) {
  await db.query("DELETE FROM sessions WHERE user_id = $1 AND id IS DISTINCT FROM $2", [userId, exceptSessionId]);
}

// Раз в час чистим истёкшие сессии.
setInterval(() => {
  db.query(
    "DELETE FROM sessions WHERE expires_at < now() OR last_used_at < now() - make_interval(days => $1)",
    [config.sessionIdleDays]
  ).catch(() => {});
}, 3600 * 1000).unref();

function handleError(res, e) {
  if (e && e.expose) return sendJson(res, e.status || 400, { error: e.message });
  // Нарушения ограничений базы — это ошибки входных данных, а не сервера.
  if (e && e.code === "23505") return sendJson(res, 409, { error: "Такая запись уже существует" });
  if (e && e.code === "23503") return sendJson(res, 409, { error: "Запись связана с другими данными — сначала удалите или перенесите их" });
  if (e && (e.code === "23514" || e.code === "22007" || e.code === "22008")) {
    return sendJson(res, 400, { error: "Некорректные данные" });
  }
  console.error("Ошибка обработки запроса:", e);
  sendJson(res, 500, { error: "Внутренняя ошибка сервера" });
}

// Оборачивает публичный (не требующий входа) обработчик.
function withPublic(handler) {
  return async (req, res, params) => {
    try {
      await handler(req, res, params);
    } catch (e) {
      handleError(res, e);
    }
  };
}

// Оборачивает обработчик, требующий входа и (опционально) конкретных ролей.
function withAuth(roles, handler) {
  return async (req, res, params) => {
    try {
      const user = await getAuthUser(req);
      if (!user) return sendJson(res, 401, { error: "Требуется вход в систему" });
      if (roles && roles.length && !roles.includes(user.role)) {
        return sendJson(res, 403, { error: "Недостаточно прав для этого действия" });
      }
      await handler(req, res, params, user);
    } catch (e) {
      handleError(res, e);
    }
  };
}

module.exports = {
  createSession,
  getAuthUser,
  destroySession,
  destroyUserSessions,
  withPublic,
  withAuth,
  extractToken,
};
