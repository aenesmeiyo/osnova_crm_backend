const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, notFound } = require("../lib/http");
const { withAuth, destroyUserSessions } = require("../lib/auth-helpers");
const { hashPassword } = require("../lib/crypto-utils");
const { audit } = require("../lib/audit");

const ROLES = ["admin", "trainer", "parent"];
const USER_COLUMNS = `id, username, role, fio, phone, created_at AS "createdAt"`;

module.exports = function registerUserRoutes(router) {
  router.get(
    "/users",
    withAuth(["admin"], async (req, res) => {
      const role = req.query.role;
      const rows = role
        ? await db.many(`SELECT ${USER_COLUMNS} FROM users WHERE role = $1 ORDER BY fio, username`, [v.oneOf(role, "role", ROLES)])
        : await db.many(`SELECT ${USER_COLUMNS} FROM users ORDER BY role, fio, username`);
      sendJson(res, 200, rows);
    })
  );

  router.post(
    "/users",
    withAuth(["admin"], async (req, res, params, admin) => {
      const b = req.body;
      const username = v.username(b.username);
      const password = v.password(b.password);
      const role = v.oneOf(b.role, "Роль", ROLES);
      const fio = v.str(b.fio, "ФИО", { max: 120 });
      const phone = v.phone(b.phone);
      if (await db.one("SELECT 1 FROM users WHERE lower(username) = lower($1)", [username])) {
        throw badRequest("Такой логин уже существует");
      }
      const user = await db.one(
        `INSERT INTO users (username, password_hash, role, fio, phone) VALUES ($1, $2, $3, $4, $5) RETURNING ${USER_COLUMNS}`,
        [username, await hashPassword(password), role, fio, phone]
      );
      audit(req, admin, "create", "user", user.id, { username, role });
      sendJson(res, 200, user);
    })
  );

  router.patch(
    "/users/:id",
    withAuth(["admin"], async (req, res, params, admin) => {
      const id = v.id(params.id);
      const b = req.body;
      const sets = [];
      const values = [id];
      const set = (column, value) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (b.fio !== undefined) set("fio", v.str(b.fio, "ФИО", { max: 120 }));
      if (b.phone !== undefined) set("phone", v.phone(b.phone));
      if (b.password) set("password_hash", await hashPassword(v.password(b.password)));

      const user = sets.length
        ? await db.one(`UPDATE users SET ${sets.join(", ")} WHERE id = $1 RETURNING ${USER_COLUMNS}`, values)
        : await db.one(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
      if (!user) throw notFound("Пользователь не найден");
      // После сброса пароля администратором выкидываем пользователя со всех
      // устройств — старый пароль (и украденные сессии) больше не работают.
      if (b.password) await destroyUserSessions(id);
      audit(req, admin, b.password ? "reset_password" : "update", "user", id);
      sendJson(res, 200, user);
    })
  );

  router.delete(
    "/users/:id",
    withAuth(["admin"], async (req, res, params, admin) => {
      const id = v.id(params.id);
      if (id === admin.id) throw badRequest("Нельзя удалить свою учётную запись, пока вы в неё вошли");
      await db.tx(async (t) => {
        const target = await t.one("SELECT id, role FROM users WHERE id = $1 FOR UPDATE", [id]);
        if (!target) throw notFound("Пользователь не найден");
        if (target.role === "admin") {
          const { n } = await t.one("SELECT count(*)::int AS n FROM users WHERE role = 'admin'");
          if (n <= 1) throw badRequest("Нельзя удалить последнего администратора");
        }
        if (await t.one("SELECT 1 FROM groups WHERE trainer_id = $1 LIMIT 1", [id])) {
          throw badRequest("Сначала снимите этого тренера с групп во вкладке «Филиалы и группы»");
        }
        if (await t.one("SELECT 1 FROM children WHERE parent_user_id = $1 LIMIT 1", [id])) {
          throw badRequest("У этого родителя ещё есть привязанные дети — сначала отвяжите их");
        }
        await t.query("DELETE FROM users WHERE id = $1", [id]);
      });
      audit(req, admin, "delete", "user", id);
      sendJson(res, 200, { ok: true });
    })
  );

  // Журнал действий — последние записи.
  router.get(
    "/audit",
    withAuth(["admin"], async (req, res) => {
      const limit = Math.min(v.int(req.query.limit || 100, "limit", { min: 1, max: 500 }), 500);
      sendJson(
        res,
        200,
        await db.many(
          `SELECT id, at, user_id AS "userId", username, action, entity, entity_id AS "entityId", ip, details
             FROM audit_log ORDER BY at DESC LIMIT $1`,
          [limit]
        )
      );
    })
  );
};
