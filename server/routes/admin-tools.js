// Инструменты администратора: сводка на главном экране, напоминание
// должникам и выгрузка таблиц для Excel.

const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, HttpError } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { todayLocal, addDays, isoWeekday, daysBetween } = require("../lib/dates");
const { notify } = require("../lib/notify");
const { audit } = require("../lib/audit");

const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const periodName = (p) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const currentPeriod = () => todayLocal().slice(0, 7);

function readPeriod(value) {
  const p = value || currentPeriod();
  if (typeof p !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(p)) throw badRequest("Период в формате ГГГГ-ММ");
  return p;
}

// Дети в группах без отметки «Оплачено» за период (у кого есть аккаунт родителя — тоже отдаём).
async function debtors(period) {
  return db.many(
    `SELECT c.id, c.fio, c.parent_user_id, g.name AS group_name, COALESCE(p.status, 'Не оплачено') AS status
       FROM children c
       JOIN groups g ON g.id = c.group_id
       LEFT JOIN payments p ON p.child_id = c.id AND p.period = $1
      WHERE COALESCE(p.status, '') <> 'Оплачено'
      ORDER BY g.name, c.fio`,
    [period]
  );
}

// CSV для Excel: разделитель «;», BOM для кириллицы. Ячейки, начинающиеся с
// = + - @, экранируем апострофом — иначе Excel может выполнить их как формулу.
function toCsv(header, rows) {
  const cell = (value) => {
    let s = value === null || value === undefined ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [header, ...rows].map((r) => r.map(cell).join(";")).join("\r\n");
}

function sendCsv(res, filename, csv) {
  res.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store",
  });
  res.end(csv);
}

module.exports = function registerAdminToolRoutes(router) {
  router.get(
    "/dashboard",
    withAuth(["admin"], async (req, res) => {
      const today = todayLocal();
      const period = currentPeriod();
      const [counts, noSchedule, debt, attendance, lessonsToday, absencesToday] = await Promise.all([
        db.one(
          `SELECT (SELECT count(*)::int FROM applications WHERE status = 'Новый') AS "newApplications",
                  (SELECT count(*)::int FROM children) AS "childrenTotal",
                  (SELECT count(*)::int FROM children WHERE group_id IS NULL) AS "childrenWithoutGroup",
                  (SELECT count(*)::int FROM groups) AS "groupsTotal"`
        ),
        db.many(
          `SELECT g.id, g.name FROM groups g
            WHERE NOT EXISTS (SELECT 1 FROM schedule_slots s WHERE s.group_id = g.id) ORDER BY g.name`
        ),
        debtors(period),
        db.many(
          `SELECT g.id, g.name,
                  count(a.*) FILTER (WHERE a.present)::int AS present, count(a.*)::int AS total
             FROM groups g LEFT JOIN attendance a ON a.group_id = g.id AND a.date >= $1
            GROUP BY g.id, g.name ORDER BY g.name`,
          [addDays(today, -30)]
        ),
        db.one(
          `SELECT
             (SELECT count(*)::int FROM schedule_slots s
               WHERE s.weekday = $2 AND (s.valid_from IS NULL OR s.valid_from <= $1) AND (s.valid_to IS NULL OR s.valid_to >= $1)
                 AND NOT EXISTS (SELECT 1 FROM schedule_exceptions e WHERE e.slot_id = s.id AND e.date = $1))
           + (SELECT count(*)::int FROM schedule_exceptions e
               WHERE (e.kind = 'extra' AND e.date = $1) OR (e.kind = 'moved' AND e.new_date = $1)) AS n`,
          [today, isoWeekday(today)]
        ),
        db.one("SELECT count(*)::int AS n FROM absences WHERE date = $1", [today]),
      ]);
      sendJson(res, 200, {
        ...counts,
        period,
        debtorsCount: debt.length,
        groupsWithoutSchedule: noSchedule,
        lessonsToday: lessonsToday.n,
        absencesToday: absencesToday.n,
        attendance30: attendance.map((a) => ({
          groupId: a.id,
          groupName: a.name,
          present: a.present,
          total: a.total,
          rate: a.total ? Math.round((a.present / a.total) * 100) : null,
        })),
      });
    })
  );

  router.get(
    "/payments/debtors",
    withAuth(["admin"], async (req, res) => {
      const period = readPeriod(req.query.period);
      const rows = await debtors(period);
      sendJson(
        res,
        200,
        rows.map((r) => ({ childId: r.id, fio: r.fio, groupName: r.group_name, status: r.status, hasParentAccount: !!r.parent_user_id }))
      );
    })
  );

  // Напомнить должникам: уведомление каждому родителю, чей ребёнок не оплатил
  // период. Не чаще раза в 12 часов за один и тот же период — чтобы не спамить.
  router.post(
    "/payments/remind",
    withAuth(["admin"], async (req, res, params, user) => {
      const period = readPeriod(req.body.period);
      const recent = await db.one(
        `SELECT at FROM audit_log WHERE action = 'remind_payments' AND details->>'period' = $1 AND at > now() - interval '12 hours'
          ORDER BY at DESC LIMIT 1`,
        [period]
      );
      if (recent) throw new HttpError(429, "Напоминание за этот месяц уже отправлялось в последние 12 часов");

      const rows = (await debtors(period)).filter((r) => r.parent_user_id);
      for (const r of rows) {
        notify([r.parent_user_id], {
          kind: "payment",
          title: "Напоминание об оплате",
          body: `${r.fio}: оплата за ${periodName(period)} ещё не внесена${r.status === "Частично" ? " полностью" : ""}.`,
          data: { childId: r.id, period },
        });
      }
      audit(req, user, "remind_payments", "payment", "", { period, sent: rows.length });
      sendJson(res, 200, { ok: true, sent: rows.length });
    })
  );

  // ---------- Выгрузка в Excel (CSV) ----------

  router.get(
    "/export/children.csv",
    withAuth(["admin"], async (req, res, params, user) => {
      const rows = await db.many(
        `SELECT c.fio, c.dob, c.gender, COALESCE(g.name, '') AS group_name,
                COALESCE(CASE WHEN b.location <> '' THEN b.title || ', ' || b.location ELSE b.title END, '') AS branch,
                c.parent_fio, c.phone, c.email, COALESCE(u.username, '') AS login
           FROM children c
           LEFT JOIN groups g ON g.id = c.group_id
           LEFT JOIN branches b ON b.id = g.branch_id
           LEFT JOIN users u ON u.id = c.parent_user_id
          ORDER BY g.name NULLS LAST, c.fio`
      );
      audit(req, user, "export", "children");
      sendCsv(
        res,
        "children.csv",
        toCsv(
          ["Ребёнок", "Дата рождения", "Пол", "Группа", "Филиал", "Родитель", "Телефон", "Email", "Логин родителя"],
          rows.map((r) => [r.fio, r.dob, r.gender, r.group_name, r.branch, r.parent_fio, r.phone, r.email, r.login])
        )
      );
    })
  );

  router.get(
    "/export/payments.csv",
    withAuth(["admin"], async (req, res, params, user) => {
      const period = readPeriod(req.query.period);
      const rows = await db.many(
        `SELECT c.fio, COALESCE(g.name, '') AS group_name, COALESCE(p.status, 'Не оплачено') AS status,
                COALESCE(p.amount, 0) AS amount, COALESCE(p.note, '') AS note, c.parent_fio, c.phone
           FROM children c
           LEFT JOIN groups g ON g.id = c.group_id
           LEFT JOIN payments p ON p.child_id = c.id AND p.period = $1
          ORDER BY g.name NULLS LAST, c.fio`,
        [period]
      );
      audit(req, user, "export", "payments", "", { period });
      sendCsv(
        res,
        `payments-${period}.csv`,
        toCsv(
          ["Ребёнок", "Группа", "Статус", "Сумма, ₽", "Комментарий", "Родитель", "Телефон"],
          rows.map((r) => [r.fio, r.group_name, r.status, r.amount, r.note, r.parent_fio, r.phone])
        )
      );
    })
  );

  router.get(
    "/export/attendance.csv",
    withAuth(["admin"], async (req, res, params, user) => {
      const to = v.date(req.query.to, "to", { required: false }) || todayLocal();
      const from = v.date(req.query.from, "from", { required: false }) || addDays(to, -30);
      if (daysBetween(from, to) < 0 || daysBetween(from, to) > 366) throw badRequest("Период — не больше года");
      const rows = await db.many(
        `SELECT a.date, g.name AS group_name, c.fio, a.present
           FROM attendance a JOIN groups g ON g.id = a.group_id JOIN children c ON c.id = a.child_id
          WHERE a.date BETWEEN $1 AND $2 ORDER BY a.date, g.name, c.fio`,
        [from, to]
      );
      audit(req, user, "export", "attendance", "", { from, to });
      sendCsv(
        res,
        `attendance-${from}-${to}.csv`,
        toCsv(["Дата", "Группа", "Ребёнок", "Был"], rows.map((r) => [r.date, r.group_name, r.fio, r.present ? "да" : "нет"]))
      );
    })
  );
};
