const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, forbidden, notFound } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { assertGroupAccess } = require("../lib/access");
const { todayLocal, daysBetween } = require("../lib/dates");
const { audit } = require("../lib/audit");
const { notify, formatDay } = require("../lib/notify");

// Тренер может отмечать и исправлять посещаемость только за последние
// TRAINER_EDIT_DAYS дней. Более старые отметки меняет только администратор —
// так задним числом нельзя «подправить» историю.
const TRAINER_EDIT_DAYS = 14;

module.exports = function registerAttendanceRoutes(router) {
  // Отметки за конкретную группу и дату: { childId: true/false }.
  router.get(
    "/attendance",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const groupId = v.id(req.query.groupId, "группа");
      const date = v.date(req.query.date, "Дата");
      await assertGroupAccess(user, groupId);
      const rows = await db.many("SELECT child_id, present FROM attendance WHERE group_id = $1 AND date = $2", [groupId, date]);
      sendJson(res, 200, Object.fromEntries(rows.map((r) => [r.child_id, r.present])));
    })
  );

  // История посещаемости группы: список дат с числом присутствующих.
  router.get(
    "/attendance/history",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const groupId = v.id(req.query.groupId, "группа");
      await assertGroupAccess(user, groupId);
      const rows = await db.many(
        `SELECT a.date, count(*) FILTER (WHERE a.present)::int AS present,
                (SELECT count(*)::int FROM children c WHERE c.group_id = $1) AS total
           FROM attendance a WHERE a.group_id = $1
          GROUP BY a.date ORDER BY a.date DESC LIMIT 200`,
        [groupId]
      );
      sendJson(res, 200, rows);
    })
  );

  // Сохранить/обновить отметки за группу и дату.
  router.post(
    "/attendance",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const groupId = v.id(req.body.groupId, "группа");
      const date = v.date(req.body.date, "Дата");
      const records = req.body.records;
      if (!records || typeof records !== "object" || Array.isArray(records)) {
        throw badRequest("Недостаточно данных для сохранения");
      }
      await assertGroupAccess(user, groupId);

      const age = daysBetween(date, todayLocal());
      if (age < 0) throw badRequest("Нельзя отмечать посещаемость на будущую дату");
      if (user.role === "trainer" && age > TRAINER_EDIT_DAYS) {
        throw forbidden(`Тренер может менять отметки только за последние ${TRAINER_EDIT_DAYS} дней — обратитесь к администратору`);
      }

      // Отмечать можно только детей, которые действительно состоят в этой группе.
      const roster = await db.many("SELECT id, fio, parent_user_id FROM children WHERE group_id = $1", [groupId]);
      const rosterIds = new Set(roster.map((c) => c.id));
      const entries = Object.entries(records);
      for (const [childId, present] of entries) {
        if (!rosterIds.has(childId)) throw badRequest("В отметках есть ребёнок не из этой группы");
        if (typeof present !== "boolean") throw badRequest("Отметка должна быть true или false");
      }

      const before = await db.many("SELECT child_id, present FROM attendance WHERE group_id = $1 AND date = $2", [groupId, date]);
      const previous = new Map(before.map((r) => [r.child_id, r.present]));

      await db.tx(async (t) => {
        for (const [childId, present] of entries) {
          await t.query(
            `INSERT INTO attendance (group_id, date, child_id, present, marked_by, marked_at)
             VALUES ($1, $2, $3, $4, $5, now())
             ON CONFLICT (group_id, date, child_id) DO UPDATE
               SET present = EXCLUDED.present, marked_by = EXCLUDED.marked_by, marked_at = now()`,
            [groupId, date, childId, present, user.id]
          );
        }
      });
      // Родителю — уведомление, только если отметка его ребёнка действительно
      // поменялась (повторное сохранение того же списка не спамит).
      const group = await db.one("SELECT name FROM groups WHERE id = $1", [groupId]);
      const byId = new Map(roster.map((c) => [c.id, c]));
      for (const [childId, present] of entries) {
        const child = byId.get(childId);
        if (!child.parent_user_id || previous.get(childId) === present) continue;
        // Об отсутствии тоже сообщаем: родитель сразу узнает, если ребёнок
        // ушёл на тренировку, но до неё не дошёл.
        notify([child.parent_user_id], {
          kind: present ? "attendance_present" : "attendance_absent",
          title: present ? `${child.fio} на тренировке` : `${child.fio} отмечен(а) отсутствующим`,
          body: `${group.name}, ${formatDay(date)}`,
          data: { childId, groupId, date },
        });
      }
      audit(req, user, "mark", "attendance", groupId, { date, present: entries.filter(([, p]) => p).length, total: entries.length });
      sendJson(res, 200, { groupId, date, records, markedBy: user.id });
    })
  );

  // История посещаемости одного ребёнка — для админа, тренера его группы
  // или родителя этого ребёнка.
  router.get(
    "/attendance/child/:childId",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      const childId = v.id(params.childId, "ребёнок");
      const child = await db.one("SELECT id, group_id, parent_user_id FROM children WHERE id = $1", [childId]);
      if (!child) throw notFound("Ребёнок не найден");
      if (user.role === "parent" && child.parent_user_id !== user.id) throw forbidden();
      if (user.role === "trainer") {
        if (!child.group_id) throw forbidden();
        await assertGroupAccess(user, child.group_id);
      }
      const rows = await db.many(
        `SELECT a.date, a.present FROM attendance a WHERE a.child_id = $1 ORDER BY a.date DESC LIMIT 200`,
        [childId]
      );
      sendJson(res, 200, rows);
    })
  );
};
