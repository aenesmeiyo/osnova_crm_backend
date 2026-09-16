// «Ребёнок не придёт»: родитель заранее предупреждает, тренер сразу видит,
// кого не ждать на занятии, и получает уведомление.

const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, forbidden, notFound } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { todayLocal, addDays, daysBetween } = require("../lib/dates");
const { notify, formatDay } = require("../lib/notify");
const { audit } = require("../lib/audit");

const COLUMNS = `a.id, a.child_id AS "childId", c.fio AS "childFio", COALESCE(c.group_id, '') AS "groupId",
  a.date, a.reason, a.created_at AS "createdAt"`;

// Может ли пользователь предупреждать / смотреть отсутствие этого ребёнка.
async function childAccess(user, childId) {
  const child = await db.one(
    `SELECT c.id, c.fio, c.group_id, c.parent_user_id, g.trainer_id, g.name AS group_name
       FROM children c LEFT JOIN groups g ON g.id = c.group_id WHERE c.id = $1`,
    [childId]
  );
  if (!child) throw notFound("Ребёнок не найден");
  const ok =
    user.role === "admin" ||
    (user.role === "parent" && child.parent_user_id === user.id) ||
    (user.role === "trainer" && child.trainer_id === user.id);
  if (!ok) throw forbidden();
  return child;
}

module.exports = function registerAbsenceRoutes(router) {
  // Список предупреждений за период (по умолчанию — ближайшие 2 недели).
  router.get(
    "/absences",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      const from = v.date(req.query.from, "from", { required: false }) || todayLocal();
      const to = v.date(req.query.to, "to", { required: false }) || addDays(from, 13);
      if (daysBetween(from, to) < 0 || daysBetween(from, to) > 62) throw badRequest("Некорректный период");
      const groupId = v.id(req.query.groupId, "группа", { required: false });

      const where = ["a.date BETWEEN $1 AND $2"];
      const values = [from, to];
      if (groupId) {
        values.push(groupId);
        where.push(`c.group_id = $${values.length}`);
      }
      if (user.role === "parent") {
        values.push(user.id);
        where.push(`c.parent_user_id = $${values.length}`);
      } else if (user.role === "trainer") {
        values.push(user.id);
        where.push(`c.group_id IN (SELECT id FROM groups WHERE trainer_id = $${values.length})`);
      }
      sendJson(
        res,
        200,
        await db.many(
          `SELECT ${COLUMNS} FROM absences a JOIN children c ON c.id = a.child_id
            WHERE ${where.join(" AND ")} ORDER BY a.date, c.fio`,
          values
        )
      );
    })
  );

  router.post(
    "/absences",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      const childId = v.id(req.body.childId, "ребёнок");
      const date = v.date(req.body.date, "Дата");
      const reason = v.str(req.body.reason, "Причина", { max: 300 });
      const child = await childAccess(user, childId);
      if (!child.group_id) throw badRequest("Ребёнок пока не состоит в группе");
      const today = todayLocal();
      if (date < today) throw badRequest("Нельзя предупредить об отсутствии задним числом");
      if (daysBetween(today, date) > 62) throw badRequest("Можно предупредить не больше чем за 2 месяца");

      const row = await db.one(
        `INSERT INTO absences (child_id, date, reason, created_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (child_id, date) DO UPDATE SET reason = EXCLUDED.reason, created_by = EXCLUDED.created_by, created_at = now()
         RETURNING id`,
        [childId, date, reason, user.id]
      );
      audit(req, user, "absence", "child", childId, { date });
      if (child.trainer_id && child.trainer_id !== user.id) {
        notify([child.trainer_id], {
          kind: "absence",
          title: `${child.fio} не придёт`,
          body: `${child.group_name}, ${formatDay(date)}${reason ? ". " + reason : ""}`,
          data: { childId, groupId: child.group_id, date },
        });
      }
      sendJson(res, 200, await db.one(`SELECT ${COLUMNS} FROM absences a JOIN children c ON c.id = a.child_id WHERE a.id = $1`, [row.id]));
    })
  );

  // Отменить предупреждение («всё-таки придёт»).
  router.delete(
    "/absences/:id",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const absence = await db.one("SELECT id, child_id, date FROM absences WHERE id = $1", [id]);
      if (!absence) throw notFound("Предупреждение не найдено");
      const child = await childAccess(user, absence.child_id);
      if (user.role === "parent" && absence.date < todayLocal()) throw forbidden("Прошедшие даты менять нельзя");
      await db.query("DELETE FROM absences WHERE id = $1", [id]);
      audit(req, user, "absence_cancel", "child", absence.child_id, { date: absence.date });
      if (child.trainer_id && child.trainer_id !== user.id && absence.date >= todayLocal()) {
        notify([child.trainer_id], {
          kind: "absence",
          title: `${child.fio} всё-таки придёт`,
          body: `${child.group_name}, ${formatDay(absence.date)}`,
          data: { childId: child.id, groupId: child.group_id, date: absence.date },
        });
      }
      sendJson(res, 200, { ok: true });
    })
  );
};
