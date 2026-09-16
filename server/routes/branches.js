const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, notFound } = require("../lib/http");
const { withAuth, withPublic } = require("../lib/auth-helpers");
const { audit } = require("../lib/audit");

const BRANCH_COLUMNS = `id, title, location, schedule,
  CASE WHEN location <> '' THEN title || ', ' || location ELSE title END AS name`;

module.exports = function registerBranchRoutes(router) {
  // Публичный список филиалов — нужен для домашней страницы и формы заявки.
  router.get(
    "/branches",
    withPublic(async (req, res) => {
      sendJson(res, 200, await db.many(`SELECT ${BRANCH_COLUMNS} FROM branches ORDER BY title, location`));
    })
  );

  router.post(
    "/branches",
    withAuth(["admin"], async (req, res, params, user) => {
      const title = v.str(req.body.title, "Название филиала", { max: 200, required: true });
      const location = v.str(req.body.location, "Адрес", { max: 300 });
      const schedule = v.str(req.body.schedule, "Расписание", { max: 2000, multiline: true });
      const branch = await db.one(
        `INSERT INTO branches (title, location, schedule) VALUES ($1, $2, $3) RETURNING ${BRANCH_COLUMNS}`,
        [title, location, schedule]
      );
      audit(req, user, "create", "branch", branch.id, { title });
      sendJson(res, 200, branch);
    })
  );

  router.patch(
    "/branches/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const b = req.body;
      if (b.title !== undefined && !String(b.title).trim()) throw badRequest("Укажите название филиала");
      const branch = await db.one(
        `UPDATE branches SET
           title = COALESCE($2, title),
           location = COALESCE($3, location),
           schedule = COALESCE($4, schedule)
         WHERE id = $1 RETURNING ${BRANCH_COLUMNS}`,
        [
          id,
          b.title === undefined ? null : v.str(b.title, "Название филиала", { max: 200 }),
          b.location === undefined ? null : v.str(b.location, "Адрес", { max: 300 }),
          b.schedule === undefined ? null : v.str(b.schedule, "Расписание", { max: 2000, multiline: true }),
        ]
      );
      if (!branch) throw notFound("Филиал не найден");
      audit(req, user, "update", "branch", id);
      sendJson(res, 200, branch);
    })
  );

  router.delete(
    "/branches/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const used = await db.one("SELECT 1 FROM groups WHERE branch_id = $1 LIMIT 1", [id]);
      if (used) throw badRequest("Сначала удалите или перенесите группы этого филиала");
      await db.query("DELETE FROM branches WHERE id = $1", [id]);
      audit(req, user, "delete", "branch", id);
      sendJson(res, 200, { ok: true });
    })
  );
};
