const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, notFound } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { groupScope } = require("../lib/access");
const { audit } = require("../lib/audit");

const GROUP_COLUMNS = `g.id, g.name, g.branch_id AS "branchId", COALESCE(g.trainer_id, '') AS "trainerId"`;

async function checkTrainer(trainerId) {
  if (!trainerId) return null;
  const t = await db.one("SELECT id FROM users WHERE id = $1 AND role = 'trainer'", [trainerId]);
  if (!t) throw badRequest("Указанный тренер не найден");
  return trainerId;
}

async function checkBranch(branchId) {
  const b = await db.one("SELECT id FROM branches WHERE id = $1", [branchId]);
  if (!b) throw badRequest("Указанный филиал не найден");
  return branchId;
}

module.exports = function registerGroupRoutes(router) {
  router.get(
    "/groups",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      const scope = groupScope(user);
      sendJson(res, 200, await db.many(`SELECT ${GROUP_COLUMNS} FROM groups g WHERE ${scope.where} ORDER BY g.name`, scope.params));
    })
  );

  router.post(
    "/groups",
    withAuth(["admin"], async (req, res, params, user) => {
      const name = v.str(req.body.name, "Название группы", { max: 120, required: true });
      const branchId = await checkBranch(v.id(req.body.branchId, "филиал"));
      const trainerId = await checkTrainer(v.id(req.body.trainerId, "тренер", { required: false }));
      const group = await db.one(
        `INSERT INTO groups AS g (name, branch_id, trainer_id) VALUES ($1, $2, $3) RETURNING ${GROUP_COLUMNS}`,
        [name, branchId, trainerId]
      );
      audit(req, user, "create", "group", group.id, { name });
      sendJson(res, 200, group);
    })
  );

  router.patch(
    "/groups/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const b = req.body;
      const existing = await db.one("SELECT id FROM groups WHERE id = $1", [id]);
      if (!existing) throw notFound("Группа не найдена");

      const sets = [];
      const values = [id];
      if (b.name !== undefined) {
        values.push(v.str(b.name, "Название группы", { max: 120, required: true }));
        sets.push(`name = $${values.length}`);
      }
      if (b.branchId !== undefined) {
        values.push(await checkBranch(v.id(b.branchId, "филиал")));
        sets.push(`branch_id = $${values.length}`);
      }
      if (b.trainerId !== undefined) {
        values.push(await checkTrainer(v.id(b.trainerId, "тренер", { required: false })));
        sets.push(`trainer_id = $${values.length}`);
      }
      const group = sets.length
        ? await db.one(`UPDATE groups AS g SET ${sets.join(", ")} WHERE g.id = $1 RETURNING ${GROUP_COLUMNS}`, values)
        : await db.one(`SELECT ${GROUP_COLUMNS} FROM groups g WHERE g.id = $1`, [id]);
      audit(req, user, "update", "group", id, { trainerId: b.trainerId });
      sendJson(res, 200, group);
    })
  );

  router.delete(
    "/groups/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const used = await db.one("SELECT 1 FROM children WHERE group_id = $1 LIMIT 1", [id]);
      if (used) throw badRequest("В группе ещё есть дети — сначала перенесите их в другую группу");
      await db.query("DELETE FROM groups WHERE id = $1", [id]);
      audit(req, user, "delete", "group", id);
      sendJson(res, 200, { ok: true });
    })
  );
};
