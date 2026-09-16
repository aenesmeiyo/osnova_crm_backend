// Объявления академии: «турнир в субботу», «новая форма», «каникулы».
// Администратор пишет всем или одной группе, тренер — только своим группам.
// Получатели сразу получают уведомление.

const db = require("../db");
const v = require("../lib/validate");
const { sendJson, forbidden, notFound } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { assertGroupAccess } = require("../lib/access");
const { notify, groupAudience, academyAudience } = require("../lib/notify");
const { audit } = require("../lib/audit");

const COLUMNS = `a.id, a.title, a.body, COALESCE(a.group_id, '') AS "groupId", COALESCE(g.name, '') AS "groupName",
  COALESCE(a.author_id, '') AS "authorId", COALESCE(NULLIF(u.fio, ''), u.username, '') AS "authorName",
  a.created_at AS "createdAt"`;
const FROM = "announcements a LEFT JOIN groups g ON g.id = a.group_id LEFT JOIN users u ON u.id = a.author_id";

module.exports = function registerAnnouncementRoutes(router) {
  router.get(
    "/announcements",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      let where = "TRUE";
      const values = [];
      if (user.role === "trainer") {
        values.push(user.id);
        where = "(a.group_id IS NULL OR g.trainer_id = $1)";
      } else if (user.role === "parent") {
        values.push(user.id);
        where = "(a.group_id IS NULL OR a.group_id IN (SELECT group_id FROM children WHERE parent_user_id = $1))";
      }
      sendJson(res, 200, await db.many(`SELECT ${COLUMNS} FROM ${FROM} WHERE ${where} ORDER BY a.created_at DESC LIMIT 30`, values));
    })
  );

  router.post(
    "/announcements",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const title = v.str(req.body.title, "Заголовок", { max: 150, required: true });
      const body = v.str(req.body.body, "Текст", { max: 2000, multiline: true });
      const groupId = v.id(req.body.groupId, "группа", { required: false });
      if (groupId) await assertGroupAccess(user, groupId);
      else if (user.role !== "admin") throw forbidden("Тренер может писать объявления только своей группе");

      const row = await db.one("INSERT INTO announcements (author_id, group_id, title, body) VALUES ($1, $2, $3, $4) RETURNING id", [
        user.id,
        groupId,
        title,
        body,
      ]);
      audit(req, user, "announce", "announcement", row.id, { groupId, title });
      notify(groupId ? await groupAudience(groupId, user.id) : await academyAudience(user.id), {
        kind: "announcement",
        title,
        body: body.slice(0, 300),
        data: { announcementId: row.id, groupId },
      });
      sendJson(res, 200, await db.one(`SELECT ${COLUMNS} FROM ${FROM} WHERE a.id = $1`, [row.id]));
    })
  );

  router.delete(
    "/announcements/:id",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const a = await db.one("SELECT id, author_id FROM announcements WHERE id = $1", [id]);
      if (!a) throw notFound("Объявление не найдено");
      if (user.role !== "admin" && a.author_id !== user.id) throw forbidden("Удалить можно только своё объявление");
      await db.query("DELETE FROM announcements WHERE id = $1", [id]);
      audit(req, user, "delete", "announcement", id);
      sendJson(res, 200, { ok: true });
    })
  );
};
