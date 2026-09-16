// Заметки о ребёнке («сильная левая», «болит колено»). Видят и пишут только
// администратор и тренер группы ребёнка. Родителям заметки не показываются.

const db = require("../db");
const v = require("../lib/validate");
const { sendJson, forbidden, notFound } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { audit } = require("../lib/audit");

async function assertChildForStaff(user, childId) {
  const child = await db.one(
    "SELECT c.id, g.trainer_id FROM children c LEFT JOIN groups g ON g.id = c.group_id WHERE c.id = $1",
    [childId]
  );
  if (!child) throw notFound("Ребёнок не найден");
  if (user.role !== "admin" && child.trainer_id !== user.id) throw forbidden("Это ребёнок не из вашей группы");
}

const COLUMNS = `n.id, n.child_id AS "childId", n.text, n.created_at AS "createdAt",
  COALESCE(n.author_id, '') AS "authorId", COALESCE(NULLIF(u.fio, ''), u.username, '—') AS "authorName"`;

module.exports = function registerNoteRoutes(router) {
  router.get(
    "/children/:id/notes",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const childId = v.id(params.id, "ребёнок");
      await assertChildForStaff(user, childId);
      sendJson(
        res,
        200,
        await db.many(
          `SELECT ${COLUMNS} FROM child_notes n LEFT JOIN users u ON u.id = n.author_id
            WHERE n.child_id = $1 ORDER BY n.created_at DESC LIMIT 100`,
          [childId]
        )
      );
    })
  );

  router.post(
    "/children/:id/notes",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const childId = v.id(params.id, "ребёнок");
      await assertChildForStaff(user, childId);
      const text = v.str(req.body.text, "Заметка", { max: 1000, required: true, multiline: true });
      const row = await db.one("INSERT INTO child_notes (child_id, author_id, text) VALUES ($1, $2, $3) RETURNING id", [
        childId,
        user.id,
        text,
      ]);
      audit(req, user, "note", "child", childId);
      sendJson(
        res,
        200,
        await db.one(`SELECT ${COLUMNS} FROM child_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.id = $1`, [row.id])
      );
    })
  );

  // Удалить заметку может её автор или администратор.
  router.delete(
    "/notes/:id",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const note = await db.one("SELECT id, author_id, child_id FROM child_notes WHERE id = $1", [id]);
      if (!note) throw notFound("Заметка не найдена");
      if (user.role !== "admin" && note.author_id !== user.id) throw forbidden("Удалить можно только свою заметку");
      await db.query("DELETE FROM child_notes WHERE id = $1", [id]);
      audit(req, user, "note_delete", "child", note.child_id);
      sendJson(res, 200, { ok: true });
    })
  );
};
