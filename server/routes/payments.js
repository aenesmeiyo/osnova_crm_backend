const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { audit } = require("../lib/audit");

const VALID_STATUSES = ["Оплачено", "Не оплачено", "Частично"];
const PAYMENT_COLUMNS = `p.id, p.child_id AS "childId", p.period, p.amount, p.status, p.note, p.updated_at AS "updatedAt"`;

module.exports = function registerPaymentRoutes(router) {
  router.get(
    "/payments",
    withAuth(["admin", "parent"], async (req, res, params, user) => {
      let rows;
      if (user.role === "parent") {
        rows = await db.many(
          `SELECT ${PAYMENT_COLUMNS} FROM payments p JOIN children c ON c.id = p.child_id
            WHERE c.parent_user_id = $1 ORDER BY p.period DESC`,
          [user.id]
        );
      } else if (req.query.childId) {
        rows = await db.many(`SELECT ${PAYMENT_COLUMNS} FROM payments p WHERE p.child_id = $1 ORDER BY p.period DESC`, [
          v.id(req.query.childId, "ребёнок"),
        ]);
      } else {
        rows = await db.many(`SELECT ${PAYMENT_COLUMNS} FROM payments p ORDER BY p.period DESC`);
      }
      sendJson(res, 200, rows);
    })
  );

  // Создаёт или обновляет оплату ребёнка за месяц (одна запись на месяц).
  router.post(
    "/payments",
    withAuth(["admin"], async (req, res, params, user) => {
      const b = req.body;
      const childId = v.id(b.childId, "ребёнок");
      if (typeof b.period !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.period)) {
        throw badRequest("Укажите период в формате ГГГГ-ММ (например 2026-09)");
      }
      const status = v.oneOf(b.status, "Статус оплаты", VALID_STATUSES);
      const amount = v.int(b.amount, "Сумма", { min: 0, max: 1_000_000 });
      const note = v.str(b.note, "Комментарий", { max: 500 });

      if (!(await db.one("SELECT 1 FROM children WHERE id = $1", [childId]))) throw badRequest("Ребёнок не найден");
      const record = await db.one(
        `INSERT INTO payments AS p (child_id, period, amount, status, note) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (child_id, period) DO UPDATE
           SET amount = EXCLUDED.amount, status = EXCLUDED.status, note = EXCLUDED.note, updated_at = now()
         RETURNING ${PAYMENT_COLUMNS}`,
        [childId, b.period, amount, status, note]
      );
      audit(req, user, "upsert", "payment", record.id, { childId, period: b.period, amount, status });
      sendJson(res, 200, record);
    })
  );

  router.delete(
    "/payments/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      await db.query("DELETE FROM payments WHERE id = $1", [id]);
      audit(req, user, "delete", "payment", id);
      sendJson(res, 200, { ok: true });
    })
  );
};
