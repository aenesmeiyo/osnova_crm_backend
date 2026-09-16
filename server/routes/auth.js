const db = require("../db");
const config = require("../config");
const v = require("../lib/validate");
const { sendJson, badRequest } = require("../lib/http");
const { hashPassword, verifyPassword } = require("../lib/crypto-utils");
const {
  createSession,
  destroySession,
  destroyUserSessions,
  getAuthUser,
  withAuth,
  withPublic,
} = require("../lib/auth-helpers");
const { getClientIp, isBlocked, recordFailure, reset } = require("../lib/rate-limit");
const { audit } = require("../lib/audit");

// По IP — от перебора паролей с одного адреса; по логину — от перебора
// пароля одного аккаунта с множества адресов.
const LOGIN_LIMIT_IP = { maxAttempts: 10, windowMs: 10 * 60 * 1000, blockMs: 15 * 60 * 1000 };
const LOGIN_LIMIT_USER = { maxAttempts: 8, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 };

// Фиктивный хеш — нужен, чтобы время ответа при вводе НЕСУЩЕСТВУЮЩЕГО
// логина было таким же, как при неверном пароле у существующего. Без
// этого разница во времени ответа позволяет угадывать существующие логины.
const dummyPasswordHashPromise = hashPassword("this-is-a-dummy-password-for-timing-safety");

function buildCookie(token, maxAgeSec) {
  const parts = [`${config.cookieName}=${token}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${maxAgeSec}`];
  if (config.isProd) parts.push("Secure");
  return parts.join("; ");
}

function clearCookie() {
  const parts = [`${config.cookieName}=`, "Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=0"];
  if (config.isProd) parts.push("Secure");
  return parts.join("; ");
}

function tooMany(res, retryAfterSec) {
  res.setHeader("Retry-After", String(retryAfterSec));
  return sendJson(res, 429, {
    error: `Слишком много неверных попыток входа. Попробуйте снова через ${Math.ceil(retryAfterSec / 60)} мин.`,
  });
}

module.exports = function registerAuthRoutes(router) {
  // client: "web" (по умолчанию) — токен ставится в HttpOnly-cookie;
  // client: "mobile" — токен возвращается в ответе, приложение хранит его
  // в зашифрованном хранилище Android и шлёт в заголовке Authorization.
  router.post(
    "/auth/login",
    withPublic(async (req, res) => {
      const { username, password, client = "web", deviceName } = req.body;
      if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password) {
        throw badRequest("Введите логин и пароль");
      }
      if (username.length > 50 || password.length > 128) throw badRequest("Неверный логин или пароль");
      v.oneOf(client, "client", ["web", "mobile"]);

      const ip = getClientIp(req);
      const ipKey = `login-ip:${ip}`;
      const userKey = `login-user:${username.trim().toLowerCase()}`;
      for (const key of [ipKey, userKey]) {
        const status = isBlocked(key);
        if (status.blocked) return tooMany(res, status.retryAfterSec);
      }

      const user = await db.one(
        "SELECT id, username, password_hash, role, fio FROM users WHERE lower(username) = lower($1)",
        [username.trim()]
      );
      // Всегда считаем scrypt-хеш, даже если пользователь не найден.
      const ok = await verifyPassword(password, user ? user.password_hash : await dummyPasswordHashPromise);

      if (!user || !ok) {
        recordFailure(ipKey, LOGIN_LIMIT_IP);
        recordFailure(userKey, LOGIN_LIMIT_USER);
        audit(req, null, "login_failed", "user", user ? user.id : "", { username: username.trim().slice(0, 50) });
        return sendJson(res, 401, { error: "Неверный логин или пароль" });
      }

      reset(ipKey);
      reset(userKey);
      const session = await createSession(user.id, client, {
        ip,
        deviceName: client === "mobile" ? v.str(deviceName, "Устройство", { max: 100 }) : String(req.headers["user-agent"] || "").slice(0, 100),
      });
      audit(req, user, "login", "user", user.id, { client });

      const publicUser = { id: user.id, username: user.username, role: user.role, fio: user.fio || "" };
      if (client === "mobile") {
        return sendJson(res, 200, { ok: true, token: session.token, user: publicUser, role: user.role, fio: user.fio || "" });
      }
      res.setHeader("Set-Cookie", buildCookie(session.token, session.maxAgeSec));
      sendJson(res, 200, { ok: true, role: user.role, fio: user.fio || "", user: publicUser });
    })
  );

  router.post(
    "/auth/logout",
    withPublic(async (req, res) => {
      const user = await getAuthUser(req);
      if (user) await destroySession(user.sessionId);
      res.setHeader("Set-Cookie", clearCookie());
      sendJson(res, 200, { ok: true });
    })
  );

  // Выйти на всех устройствах (например, если потерян телефон).
  router.post(
    "/auth/logout-all",
    withAuth([], async (req, res, params, user) => {
      await destroyUserSessions(user.id);
      audit(req, user, "logout_all", "user", user.id);
      res.setHeader("Set-Cookie", clearCookie());
      sendJson(res, 200, { ok: true });
    })
  );

  router.get(
    "/auth/me",
    withAuth([], async (req, res, params, user) => {
      const { sessionId, ...publicUser } = user;
      sendJson(res, 200, { user: publicUser });
    })
  );

  // Пользователь меняет собственный пароль. Все остальные сессии
  // (другие устройства) после этого закрываются.
  router.post(
    "/auth/change-password",
    withAuth([], async (req, res, params, user) => {
      const { currentPassword, newPassword } = req.body;
      if (typeof currentPassword !== "string" || !currentPassword || typeof newPassword !== "string" || !newPassword) {
        throw badRequest("Заполните оба поля");
      }
      v.password(newPassword, "Новый пароль");

      const key = `change-pw:${user.id}`;
      const status = isBlocked(key);
      if (status.blocked) return tooMany(res, status.retryAfterSec);

      const row = await db.one("SELECT password_hash FROM users WHERE id = $1", [user.id]);
      if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
        recordFailure(key, LOGIN_LIMIT_USER);
        throw badRequest("Текущий пароль указан неверно");
      }
      reset(key);
      await db.query("UPDATE users SET password_hash = $1 WHERE id = $2", [await hashPassword(newPassword), user.id]);
      await destroyUserSessions(user.id, user.sessionId);
      audit(req, user, "change_password", "user", user.id);
      sendJson(res, 200, { ok: true });
    })
  );
};
