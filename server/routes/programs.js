const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, notFound } = require("../lib/http");
const { withAuth, withPublic } = require("../lib/auth-helpers");
const { audit } = require("../lib/audit");

const PROGRAM_COLUMNS = `id, title, age_range AS "ageRange", price, period, description, features, sort_order AS "order"`;

function features(value) {
  if (!Array.isArray(value)) return [];
  if (value.length > 20) throw badRequest("Слишком много пунктов в списке (максимум 20)");
  return value.map((f) => v.str(f, "Пункт программы", { max: 200 })).filter(Boolean);
}

module.exports = function registerProgramRoutes(router) {
  // Публичный список программ — для страницы «Цены».
  router.get(
    "/programs",
    withPublic(async (req, res) => {
      sendJson(res, 200, await db.many(`SELECT ${PROGRAM_COLUMNS} FROM programs ORDER BY sort_order, title`));
    })
  );

  router.post(
    "/programs",
    withAuth(["admin"], async (req, res, params, user) => {
      const b = req.body;
      const program = await db.one(
        `INSERT INTO programs (title, age_range, price, period, description, features, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, (SELECT COALESCE(max(sort_order), 0) + 1 FROM programs))
         RETURNING ${PROGRAM_COLUMNS}`,
        [
          v.str(b.title, "Название программы", { max: 120, required: true }),
          v.str(b.ageRange, "Возраст", { max: 50 }),
          v.int(b.price, "Цена", { max: 1_000_000 }),
          v.str(b.period, "Период", { max: 50 }) || "в месяц",
          v.str(b.description, "Описание", { max: 1000, multiline: true }),
          JSON.stringify(features(b.features)),
        ]
      );
      audit(req, user, "create", "program", program.id);
      sendJson(res, 200, program);
    })
  );

  router.patch(
    "/programs/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const b = req.body;
      const sets = [];
      const values = [id];
      const set = (column, value) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (b.title !== undefined) set("title", v.str(b.title, "Название программы", { max: 120, required: true }));
      if (b.ageRange !== undefined) set("age_range", v.str(b.ageRange, "Возраст", { max: 50 }));
      if (b.price !== undefined) set("price", v.int(b.price, "Цена", { max: 1_000_000 }));
      if (b.period !== undefined) set("period", v.str(b.period, "Период", { max: 50 }));
      if (b.description !== undefined) set("description", v.str(b.description, "Описание", { max: 1000, multiline: true }));
      if (b.features !== undefined) set("features", JSON.stringify(features(b.features)));
      if (b.order !== undefined) set("sort_order", v.int(b.order, "Порядок", { max: 10000 }));

      const program = sets.length
        ? await db.one(`UPDATE programs SET ${sets.join(", ")} WHERE id = $1 RETURNING ${PROGRAM_COLUMNS}`, values)
        : await db.one(`SELECT ${PROGRAM_COLUMNS} FROM programs WHERE id = $1`, [id]);
      if (!program) throw notFound("Программа не найдена");
      audit(req, user, "update", "program", id);
      sendJson(res, 200, program);
    })
  );

  router.delete(
    "/programs/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      await db.query("DELETE FROM programs WHERE id = $1", [id]);
      audit(req, user, "delete", "program", id);
      sendJson(res, 200, { ok: true });
    })
  );
};
