const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, notFound } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { audit } = require("../lib/audit");
const { hashPassword } = require("../lib/crypto-utils");

async function checkGroup(groupId) {
  if (groupId && !(await db.one("SELECT 1 FROM groups WHERE id = $1", [groupId]))) {
    throw badRequest("Указанная группа не найдена");
  }
  return groupId;
}

async function checkParent(parentId) {
  if (parentId && !(await db.one("SELECT 1 FROM users WHERE id = $1 AND role = 'parent'", [parentId]))) {
    throw badRequest("Указанный родительский аккаунт не найден");
  }
  return parentId;
}

const CHILD_COLUMNS = `c.id, c.fio, c.dob, c.gender, c.phone, c.parent_fio AS "parentFio", c.email,
  COALESCE(c.group_id, '') AS "groupId", COALESCE(c.parent_user_id, '') AS "parentUserId",
  c.application_id AS "applicationId"`;

module.exports = function registerChildrenRoutes(router) {
  router.get(
    "/children",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      let rows;
      if (user.role === "admin") {
        rows = await db.many(`SELECT ${CHILD_COLUMNS} FROM children c ORDER BY c.fio`);
      } else if (user.role === "trainer") {
        rows = await db.many(
          `SELECT ${CHILD_COLUMNS} FROM children c JOIN groups g ON g.id = c.group_id
            WHERE g.trainer_id = $1 ORDER BY c.fio`,
          [user.id]
        );
      } else {
        rows = await db.many(`SELECT ${CHILD_COLUMNS} FROM children c WHERE c.parent_user_id = $1 ORDER BY c.fio`, [user.id]);
      }
      sendJson(res, 200, rows);
    })
  );

  // Добавить ребёнка вручную (без заявки с сайта) — например, пришёл на пробную тренировку.
  router.post(
    "/children",
    withAuth(["admin"], async (req, res, params, user) => {
      const b = req.body;
      const child = await db.one(
        `INSERT INTO children AS c (fio, dob, gender, phone, parent_fio, email, group_id, parent_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${CHILD_COLUMNS}`,
        [
          v.str(b.fio, "ФИО ребёнка", { max: 120, required: true }),
          v.date(b.dob, "Дата рождения", { required: false }),
          v.str(b.gender, "Пол", { max: 20 }),
          v.phone(b.phone),
          v.str(b.parentFio, "ФИО родителя", { max: 120 }),
          v.email(b.email),
          await checkGroup(v.id(b.groupId, "группа", { required: false })),
          await checkParent(v.id(b.parentUserId, "родитель", { required: false })),
        ]
      );
      audit(req, user, "create", "child", child.id, { groupId: child.groupId });
      sendJson(res, 200, child);
    })
  );

  // Создать аккаунт родителя для уже добавленного ребёнка и сразу привязать.
  router.post(
    "/children/:id/parent-account",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const username = v.username(req.body.username);
      const password = v.password(req.body.password);
      const passwordHash = await hashPassword(password);
      const result = await db.tx(async (t) => {
        const child = await t.one("SELECT id, parent_fio, phone, parent_user_id FROM children WHERE id = $1 FOR UPDATE", [id]);
        if (!child) throw notFound("Ребёнок не найден");
        if (child.parent_user_id) throw badRequest("У ребёнка уже есть аккаунт родителя");
        if (await t.one("SELECT 1 FROM users WHERE lower(username) = lower($1)", [username])) {
          throw badRequest("Такой логин уже занят — выберите другой");
        }
        const parent = await t.one(
          "INSERT INTO users (username, password_hash, role, fio, phone) VALUES ($1, $2, 'parent', $3, $4) RETURNING id",
          [username, passwordHash, child.parent_fio, child.phone]
        );
        await t.query("UPDATE children SET parent_user_id = $2 WHERE id = $1", [id, parent.id]);
        return parent;
      });
      audit(req, user, "create_parent", "child", id, { username });
      sendJson(res, 200, { ok: true, parentUserId: result.id, username, password });
    })
  );

  router.patch(
    "/children/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const b = req.body;
      const existing = await db.one("SELECT id FROM children WHERE id = $1", [id]);
      if (!existing) throw notFound("Ребёнок не найден");

      const sets = [];
      const values = [id];
      const set = (column, value) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (b.fio !== undefined) set("fio", v.str(b.fio, "ФИО", { max: 120, required: true }));
      if (b.dob !== undefined) set("dob", v.date(b.dob, "Дата рождения", { required: false }));
      if (b.gender !== undefined) set("gender", v.str(b.gender, "Пол", { max: 20 }));
      if (b.phone !== undefined) set("phone", v.phone(b.phone));
      if (b.parentFio !== undefined) set("parent_fio", v.str(b.parentFio, "ФИО родителя", { max: 120 }));
      if (b.email !== undefined) set("email", v.email(b.email));
      if (b.groupId !== undefined) set("group_id", await checkGroup(v.id(b.groupId, "группа", { required: false })));
      if (b.parentUserId !== undefined) set("parent_user_id", await checkParent(v.id(b.parentUserId, "родитель", { required: false })));

      if (sets.length) await db.query(`UPDATE children SET ${sets.join(", ")} WHERE id = $1`, values);
      audit(req, user, "update", "child", id, { fields: Object.keys(b) });
      sendJson(res, 200, await db.one(`SELECT ${CHILD_COLUMNS} FROM children c WHERE c.id = $1`, [id]));
    })
  );

  router.delete(
    "/children/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      await db.query("DELETE FROM children WHERE id = $1", [id]);
      audit(req, user, "delete", "child", id);
      sendJson(res, 200, { ok: true });
    })
  );
};
