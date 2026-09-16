// Расписание. Регулярные занятия хранятся как слоты группы («вторник
// 18:00–19:00»), а изменения конкретного дня — как исключения (отмена,
// перенос, дополнительное занятие). GET /schedule разворачивает их в
// список конкретных занятий на нужный период — с учётом роли: тренер
// видит свои группы, родитель — группы своих детей, админ — всё.

const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, forbidden, notFound } = require("../lib/http");
const { withAuth } = require("../lib/auth-helpers");
const { assertGroupAccess, groupScope } = require("../lib/access");
const { todayLocal, addDays, daysBetween, isoWeekday } = require("../lib/dates");
const { audit } = require("../lib/audit");
const { notify, groupAudience, formatDay } = require("../lib/notify");

// Сообщить родителям группы (и тренеру, если менял не он) об изменении
// расписания. О прошедших занятиях не сообщаем — это уже не актуально.
async function notifyScheduleChange(user, groupId, dates, title, body, data) {
  const today = todayLocal();
  if (!dates.some((d) => d && d >= today)) return;
  const group = await db.one("SELECT name FROM groups WHERE id = $1", [groupId]);
  if (!group) return;
  notify(await groupAudience(groupId, user.id), {
    kind: "schedule",
    title,
    body: `${group.name}: ${body}`,
    data: { groupId, ...data },
  });
}

const MAX_RANGE_DAYS = 62;
const KINDS = ["cancelled", "moved", "extra"];

const SLOT_COLUMNS = `id, group_id AS "groupId", weekday, to_char(start_time, 'HH24:MI') AS start,
  to_char(end_time, 'HH24:MI') AS "end", place, valid_from AS "validFrom", valid_to AS "validTo"`;
const EXC_COLUMNS = `id, group_id AS "groupId", slot_id AS "slotId", date, kind, new_date AS "newDate",
  to_char(new_start, 'HH24:MI') AS "newStart", to_char(new_end, 'HH24:MI') AS "newEnd", place, note,
  created_at AS "createdAt"`;

function inRange(d, from, to) {
  return d >= from && d <= to;
}

function slotActiveOn(slot, date) {
  return (!slot.validFrom || slot.validFrom <= date) && (!slot.validTo || slot.validTo >= date);
}

async function slotOrThrow(slotId) {
  const slot = await db.one(`SELECT ${SLOT_COLUMNS} FROM schedule_slots WHERE id = $1`, [slotId]);
  if (!slot) throw notFound("Занятие в расписании не найдено");
  return slot;
}

function readSlotBody(b, partial) {
  const out = {};
  if (!partial || b.weekday !== undefined) out.weekday = v.int(b.weekday, "День недели", { min: 1, max: 7, required: true });
  if (!partial || b.start !== undefined) out.start = v.time(b.start, "Начало");
  if (!partial || b.end !== undefined) out.end = v.time(b.end, "Конец");
  if (!partial || b.place !== undefined) out.place = v.str(b.place, "Место", { max: 200 });
  if (!partial || b.validFrom !== undefined) out.validFrom = v.date(b.validFrom, "Действует с", { required: false });
  if (!partial || b.validTo !== undefined) out.validTo = v.date(b.validTo, "Действует по", { required: false });
  return out;
}

module.exports = function registerScheduleRoutes(router) {
  // Список конкретных занятий за период. Параметры: from, to (ГГГГ-ММ-ДД,
  // по умолчанию — 7 дней начиная с сегодня), groupId (необязательно).
  router.get(
    "/schedule",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      const from = v.date(req.query.from, "from", { required: false }) || todayLocal();
      const to = v.date(req.query.to, "to", { required: false }) || addDays(from, 6);
      const span = daysBetween(from, to);
      if (span < 0) throw badRequest("Дата «по» раньше даты «с»");
      if (span > MAX_RANGE_DAYS) throw badRequest(`Слишком большой период (максимум ${MAX_RANGE_DAYS} дней)`);
      const onlyGroup = v.id(req.query.groupId, "группа", { required: false });

      const scope = groupScope(user, "g", 1);
      const groups = await db.many(
        `SELECT g.id, g.name, g.branch_id, COALESCE(g.trainer_id, '') AS trainer_id,
                b.title AS branch_title, b.location AS branch_location, COALESCE(u.fio, '') AS trainer_fio
           FROM groups g
           JOIN branches b ON b.id = g.branch_id
           LEFT JOIN users u ON u.id = g.trainer_id
          WHERE ${scope.where}`,
        scope.params
      );
      const groupMap = new Map(groups.filter((g) => !onlyGroup || g.id === onlyGroup).map((g) => [g.id, g]));
      const groupIds = [...groupMap.keys()];
      if (!groupIds.length) return sendJson(res, 200, []);

      const slots = await db.many(`SELECT ${SLOT_COLUMNS} FROM schedule_slots WHERE group_id = ANY($1)`, [groupIds]);
      const slotMap = new Map(slots.map((s) => [s.id, s]));
      const exceptions = await db.many(
        `SELECT ${EXC_COLUMNS} FROM schedule_exceptions
          WHERE group_id = ANY($1) AND (date BETWEEN $2 AND $3 OR new_date BETWEEN $2 AND $3)`,
        [groupIds, from, to]
      );
      const excBySlotDate = new Map(exceptions.filter((e) => e.slotId).map((e) => [`${e.slotId}|${e.date}`, e]));

      // Родителю показываем, кто из его детей ходит в эту группу.
      let childrenByGroup = new Map();
      if (user.role === "parent") {
        const kids = await db.many("SELECT id, fio, group_id FROM children WHERE parent_user_id = $1", [user.id]);
        for (const k of kids) {
          if (!childrenByGroup.has(k.group_id)) childrenByGroup.set(k.group_id, []);
          childrenByGroup.get(k.group_id).push({ id: k.id, fio: k.fio });
        }
      }

      const base = (g) => ({
        groupId: g.id,
        groupName: g.name,
        branchId: g.branch_id,
        branchName: g.branch_location ? `${g.branch_title}, ${g.branch_location}` : g.branch_title,
        trainerId: g.trainer_id,
        trainerFio: g.trainer_fio,
        ...(user.role === "parent" ? { children: childrenByGroup.get(g.id) || [] } : {}),
      });

      const items = [];
      for (let d = from; d <= to; d = addDays(d, 1)) {
        const wd = isoWeekday(d);
        for (const slot of slots) {
          if (slot.weekday !== wd || !slotActiveOn(slot, d)) continue;
          const g = groupMap.get(slot.groupId);
          const exc = excBySlotDate.get(`${slot.id}|${d}`);
          if (exc && exc.kind === "moved") continue; // покажем ниже — на новой дате
          items.push({
            id: `${slot.id}_${d}`,
            ...base(g),
            date: d,
            start: slot.start,
            end: slot.end,
            place: slot.place || g.branch_location || g.branch_title,
            status: exc ? "cancelled" : "scheduled",
            note: exc ? exc.note : "",
            slotId: slot.id,
            exceptionId: exc ? exc.id : null,
          });
        }
      }
      for (const exc of exceptions) {
        const g = groupMap.get(exc.groupId);
        if (!g) continue;
        if (exc.kind === "moved") {
          const slot = slotMap.get(exc.slotId);
          if (!slot || !inRange(exc.newDate, from, to)) continue;
          items.push({
            id: exc.id,
            ...base(g),
            date: exc.newDate,
            start: exc.newStart,
            end: exc.newEnd,
            place: exc.place || slot.place || g.branch_location || g.branch_title,
            status: "moved",
            note: exc.note,
            slotId: slot.id,
            exceptionId: exc.id,
            originalDate: exc.date,
            originalStart: slot.start,
            originalEnd: slot.end,
          });
        } else if (exc.kind === "extra" && inRange(exc.date, from, to)) {
          items.push({
            id: exc.id,
            ...base(g),
            date: exc.date,
            start: exc.newStart,
            end: exc.newEnd,
            place: exc.place || g.branch_location || g.branch_title,
            status: "extra",
            note: exc.note,
            slotId: null,
            exceptionId: exc.id,
          });
        }
      }

      // Кто предупредил, что не придёт: тренеру и админу — список по занятию,
      // родителю — отметка у каждого его ребёнка.
      const absences = await db.many(
        `SELECT a.id, a.child_id, a.date, a.reason, c.fio, c.group_id FROM absences a JOIN children c ON c.id = a.child_id
          WHERE c.group_id = ANY($1) AND a.date BETWEEN $2 AND $3`,
        [groupIds, from, to]
      );
      for (const item of items) {
        const list = absences.filter((a) => a.group_id === item.groupId && a.date === item.date);
        if (user.role === "parent") {
          item.children = item.children.map((c) => {
            const a = list.find((x) => x.child_id === c.id);
            return a ? { ...c, absent: true, absenceId: a.id, reason: a.reason } : c;
          });
        } else {
          item.absences = list.map((a) => ({ id: a.id, childId: a.child_id, fio: a.fio, reason: a.reason }));
        }
      }

      items.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start) || a.groupName.localeCompare(b.groupName));
      sendJson(res, 200, items);
    })
  );

  // ---------- Регулярные слоты группы ----------

  router.get(
    "/groups/:id/slots",
    withAuth(["admin", "trainer", "parent"], async (req, res, params, user) => {
      const groupId = v.id(params.id, "группа");
      await assertGroupAccess(user, groupId);
      sendJson(
        res,
        200,
        await db.many(`SELECT ${SLOT_COLUMNS} FROM schedule_slots WHERE group_id = $1 ORDER BY weekday, start_time`, [groupId])
      );
    })
  );

  router.post(
    "/groups/:id/slots",
    withAuth(["admin"], async (req, res, params, user) => {
      const groupId = v.id(params.id, "группа");
      await assertGroupAccess(user, groupId);
      const s = readSlotBody(req.body, false);
      if (s.end <= s.start) throw badRequest("Время окончания должно быть позже начала");
      const slot = await db.one(
        `INSERT INTO schedule_slots (group_id, weekday, start_time, end_time, place, valid_from, valid_to)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${SLOT_COLUMNS}`,
        [groupId, s.weekday, s.start, s.end, s.place, s.validFrom, s.validTo]
      );
      audit(req, user, "create", "slot", slot.id, { groupId, weekday: s.weekday, start: s.start, end: s.end });
      sendJson(res, 200, slot);
    })
  );

  router.patch(
    "/slots/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const old = await slotOrThrow(v.id(params.id));
      const s = { ...old, ...readSlotBody(req.body, true) };
      if (s.end <= s.start) throw badRequest("Время окончания должно быть позже начала");
      const slot = await db.one(
        `UPDATE schedule_slots SET weekday = $2, start_time = $3, end_time = $4, place = $5, valid_from = $6, valid_to = $7
          WHERE id = $1 RETURNING ${SLOT_COLUMNS}`,
        [old.id, s.weekday, s.start, s.end, s.place, s.validFrom, s.validTo]
      );
      // Если поменялся день недели, старые отмены/переносы этого слота
      // относятся к датам, где занятия больше нет, — удаляем их.
      if (s.weekday !== old.weekday) {
        await db.query("DELETE FROM schedule_exceptions WHERE slot_id = $1", [old.id]);
      }
      audit(req, user, "update", "slot", old.id);
      sendJson(res, 200, slot);
    })
  );

  router.delete(
    "/slots/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      await db.query("DELETE FROM schedule_slots WHERE id = $1", [id]);
      audit(req, user, "delete", "slot", id);
      sendJson(res, 200, { ok: true });
    })
  );

  // ---------- Отмены, переносы, дополнительные занятия ----------

  router.get(
    "/schedule/exceptions",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const groupId = v.id(req.query.groupId, "группа");
      await assertGroupAccess(user, groupId);
      sendJson(
        res,
        200,
        await db.many(
          `SELECT ${EXC_COLUMNS} FROM schedule_exceptions WHERE group_id = $1 AND COALESCE(new_date, date) >= $2
            ORDER BY date`,
          [groupId, addDays(todayLocal(), -30)]
        )
      );
    })
  );

  // Тело: { groupId, kind: "cancelled" | "moved" | "extra", slotId?, date,
  //         newDate?, newStart?, newEnd?, place?, note? }
  // Для одного занятия слота может быть только одно изменение — повторный
  // запрос заменяет предыдущее (например, перенос вместо отмены).
  router.post(
    "/schedule/exceptions",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const b = req.body;
      const groupId = v.id(b.groupId, "группа");
      await assertGroupAccess(user, groupId);
      const kind = v.oneOf(b.kind, "Тип изменения", KINDS);
      const date = v.date(b.date, "Дата занятия");
      const note = v.str(b.note, "Комментарий", { max: 300 });
      const place = v.str(b.place, "Место", { max: 200 });

      const today = todayLocal();
      if (user.role === "trainer" && date < today) throw forbidden("Прошедшие занятия менять нельзя");

      let slotId = null;
      let slotTime = "";
      let newDate = null;
      let newStart = null;
      let newEnd = null;
      if (kind === "extra") {
        newStart = v.time(b.newStart, "Начало");
        newEnd = v.time(b.newEnd, "Конец");
      } else {
        const slot = await slotOrThrow(v.id(b.slotId, "занятие"));
        if (slot.groupId !== groupId) throw badRequest("Это занятие относится к другой группе");
        if (isoWeekday(date) !== slot.weekday || !slotActiveOn(slot, date)) {
          throw badRequest("В этот день у группы нет такого занятия");
        }
        slotId = slot.id;
        slotTime = `${slot.start}–${slot.end}`;
        if (kind === "moved") {
          newDate = v.date(b.newDate, "Новая дата");
          newStart = v.time(b.newStart, "Новое начало");
          newEnd = v.time(b.newEnd, "Новый конец");
          if (user.role === "trainer" && newDate < today) throw forbidden("Нельзя перенести занятие в прошлое");
        }
      }
      if (newStart && newEnd <= newStart) throw badRequest("Время окончания должно быть позже начала");

      const exc = slotId
        ? await db.one(
            `INSERT INTO schedule_exceptions (group_id, slot_id, date, kind, new_date, new_start, new_end, place, note, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (slot_id, date) WHERE slot_id IS NOT NULL DO UPDATE
               SET kind = EXCLUDED.kind, new_date = EXCLUDED.new_date, new_start = EXCLUDED.new_start,
                   new_end = EXCLUDED.new_end, place = EXCLUDED.place, note = EXCLUDED.note,
                   created_by = EXCLUDED.created_by, created_at = now()
             RETURNING ${EXC_COLUMNS}`,
            [groupId, slotId, date, kind, newDate, newStart, newEnd, place, note, user.id]
          )
        : await db.one(
            `INSERT INTO schedule_exceptions (group_id, date, kind, new_start, new_end, place, note, created_by)
             VALUES ($1, $2, 'extra', $3, $4, $5, $6, $7) RETURNING ${EXC_COLUMNS}`,
            [groupId, date, newStart, newEnd, place, note, user.id]
          );
      audit(req, user, kind, "schedule", exc.id, { groupId, date, newDate });
      const text = {
        cancelled: ["Тренировка отменена", `${formatDay(date)}, ${slotTime}${note ? ". " + note : ""}`],
        moved: ["Тренировка перенесена", `с ${formatDay(date)} на ${formatDay(newDate || date)}, ${newStart}–${newEnd}${note ? ". " + note : ""}`],
        extra: ["Дополнительная тренировка", `${formatDay(date)}, ${newStart}–${newEnd}${note ? ". " + note : ""}`],
      }[kind];
      await notifyScheduleChange(user, groupId, [date, newDate], text[0], text[1], { date: newDate || date });
      sendJson(res, 200, exc);
    })
  );

  // Изменить дату/время/место дополнительного занятия.
  router.patch(
    "/schedule/exceptions/:id",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const exc = await db.one("SELECT id, group_id, date, kind FROM schedule_exceptions WHERE id = $1", [id]);
      if (!exc) throw notFound("Изменение не найдено");
      if (exc.kind !== "extra") throw badRequest("Так можно изменить только дополнительное занятие");
      await assertGroupAccess(user, exc.group_id);
      const b = req.body;
      const date = v.date(b.date, "Дата занятия");
      const newStart = v.time(b.newStart, "Начало");
      const newEnd = v.time(b.newEnd, "Конец");
      if (newEnd <= newStart) throw badRequest("Время окончания должно быть позже начала");
      if (user.role === "trainer" && (exc.date < todayLocal() || date < todayLocal())) {
        throw forbidden("Прошедшие занятия менять нельзя");
      }
      const updated = await db.one(
        `UPDATE schedule_exceptions SET date = $2, new_start = $3, new_end = $4, place = $5, note = $6,
                created_by = $7, created_at = now()
          WHERE id = $1 RETURNING ${EXC_COLUMNS}`,
        [id, date, newStart, newEnd, v.str(b.place, "Место", { max: 200 }), v.str(b.note, "Комментарий", { max: 300 }), user.id]
      );
      audit(req, user, "update", "schedule", id, { date });
      await notifyScheduleChange(user, exc.group_id, [exc.date, date], "Тренировка перенесена",
        `доп. занятие теперь ${formatDay(date)}, ${newStart}–${newEnd}`, { date });
      sendJson(res, 200, updated);
    })
  );

  // Отменить изменение (вернуть занятие как было / убрать доп. занятие).
  router.delete(
    "/schedule/exceptions/:id",
    withAuth(["admin", "trainer"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const exc = await db.one(
        "SELECT id, group_id, date, kind, to_char(new_start, 'HH24:MI') AS new_start FROM schedule_exceptions WHERE id = $1",
        [id]
      );
      if (!exc) throw notFound("Изменение не найдено");
      await assertGroupAccess(user, exc.group_id);
      if (user.role === "trainer" && exc.date < todayLocal()) throw forbidden("Прошедшие занятия менять нельзя");
      if (exc.kind === "extra") {
        await notifyScheduleChange(user, exc.group_id, [exc.date], "Доп. тренировка отменена", `${formatDay(exc.date)}, ${exc.new_start}`, { date: exc.date });
      } else {
        await notifyScheduleChange(user, exc.group_id, [exc.date], "Тренировка состоится", `${formatDay(exc.date)} — занятие снова по обычному расписанию`, { date: exc.date });
      }
      await db.query("DELETE FROM schedule_exceptions WHERE id = $1", [id]);
      audit(req, user, "delete", "schedule", id);
      sendJson(res, 200, { ok: true });
    })
  );
};
