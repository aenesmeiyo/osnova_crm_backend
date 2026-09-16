const db = require("../db");
const { sendJson, badRequest } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");

const COLUMNS = `id, kind, title, body, data, created_at AS "createdAt"`;

module.exports = function registerNotificationRoutes(router) {
  // ?after=<id> — только новые (для фоновой проверки в приложении, по возрастанию);
  // без параметра — последние 50 (для списка уведомлений, новые сверху).
  router.get(
    "/notifications",
    withAuth([], async (req, res, params, user) => {
      let items;
      if (req.query.after !== undefined) {
        const after = Number(req.query.after);
        if (!Number.isSafeInteger(after) || after < 0) throw badRequest("Некорректный параметр after");
        items = await db.many(
          `SELECT ${COLUMNS} FROM notifications WHERE user_id = $1 AND id > $2 ORDER BY id LIMIT 50`,
          [user.id, after]
        );
      } else {
        items = await db.many(`SELECT ${COLUMNS} FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 50`, [user.id]);
      }
      const last = await db.one("SELECT COALESCE(max(id), 0) AS id FROM notifications WHERE user_id = $1", [user.id]);
      sendJson(res, 200, { items, lastId: last.id });
    })
  );
};
