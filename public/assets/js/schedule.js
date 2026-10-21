// Общие помощники расписания для кабинетов тренера, администратора и родителя.
// Подключается после api.js (нужны api, escapeHtml, showModal, closeModal).
// Все даты — строки "ГГГГ-ММ-ДД" по московскому времени, как на сервере.

const SCHEDULE_TZ = "Europe/Moscow";
const WEEKDAYS_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]; // индекс = weekday - 1
const WEEKDAYS_FULL = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const MONTHS_GENITIVE = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const TRAINER_ATTENDANCE_DAYS = 14; // сервер даёт тренеру править посещаемость только за последние 14 дней

function moscowParts() {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: SCHEDULE_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const get = (type) => (parts.find((p) => p.type === type) || {}).value;
    return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
  } catch (e) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return {
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    };
  }
}

function schedTodayIso() { return moscowParts().date; }
function schedNowHHMM() { return moscowParts().time; }

function isoToUtcDate(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function addDaysIso(iso, days) {
  const dt = isoToUtcDate(iso);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
// 1 = понедельник … 7 = воскресенье
function isoWeekdayOf(iso) {
  const day = isoToUtcDate(iso).getUTCDay();
  return day === 0 ? 7 : day;
}
function mondayOfIso(iso) { return addDaysIso(iso, 1 - isoWeekdayOf(iso)); }

// "Вт, 28 октября"
function dayLabel(iso) {
  if (!iso) return "";
  const [, m, d] = String(iso).split("-").map(Number);
  return `${WEEKDAYS_SHORT[isoWeekdayOf(iso) - 1]}, ${d} ${MONTHS_GENITIVE[m - 1] || ""}`;
}
// "27 октября — 2 ноября"
function rangeLabel(from, to) {
  const f = String(from).split("-").map(Number);
  const t = String(to).split("-").map(Number);
  return `${f[2]} ${MONTHS_GENITIVE[f[1] - 1]} — ${t[2]} ${MONTHS_GENITIVE[t[1] - 1]}`;
}
// "01.09.2026"
function shortRuDate(iso) {
  if (!iso) return "";
  const [y, m, d] = String(iso).split("-");
  return `${d}.${m}.${y}`;
}

function fetchSchedule(from, to, groupId) {
  let path = `/schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  if (groupId) path += `&groupId=${encodeURIComponent(groupId)}`;
  return api.get(path);
}

function lessonIsOver(o) {
  const today = schedTodayIso();
  return o.date < today || (o.date === today && String(o.end) <= schedNowHHMM());
}

// Дата, под которой занятие числится в расписании слота (для переноса — исходная).
function lessonSlotDate(o) {
  return o.status === "moved" && o.originalDate ? o.originalDate : o.date;
}

function lessonStatusBadge(o) {
  if (o.status === "cancelled") return '<span class="badge badge-unpaid">Отменено</span>';
  if (o.status === "moved") {
    return `<span class="badge badge-partial">Перенесено с ${escapeHtml(dayLabel(o.originalDate))} ${escapeHtml(o.originalStart || "")}</span>`;
  }
  if (o.status === "extra") return '<span class="badge badge-new">Доп. занятие</span>';
  return "";
}

// Какие действия доступны для занятия. role: "trainer" | "admin".
function lessonActions(o, role) {
  const today = schedTodayIso();
  const acts = [];
  const attendanceFrom = role === "trainer" ? addDaysIso(today, -TRAINER_ATTENDANCE_DAYS) : "0000-00-00";
  if (o.status !== "cancelled" && o.date <= today && o.date >= attendanceFrom) {
    acts.push({ act: "attendance", label: "Отметить посещаемость", primary: true });
  }
  // Тренер не может менять прошедшие занятия (в т.ч. если исходная дата переноса уже прошла).
  const editable = role === "admin" || (o.date >= today && lessonSlotDate(o) >= today);
  if (editable) {
    if (o.status === "scheduled" || o.status === "moved") {
      acts.push({ act: "cancel", label: "Отменить" });
      acts.push({ act: "move", label: "Перенести" });
    }
    if (o.status === "extra") {
      acts.push({ act: "move", label: "Перенести" });
      acts.push({ act: "undo", label: "Удалить занятие" });
    } else if (o.exceptionId) {
      acts.push({ act: "undo", label: "Вернуть как было" });
    }
  }
  return acts;
}

// Причина отсутствия для подписи: " (болеет)" или "".
function absenceReasonSuffix(reason) {
  return reason ? ` (${escapeHtml(reason)})` : "";
}

// Кто предупредил, что не придёт (для тренера / админа): absences = [{fio | childFio, reason}]
function absenceListHtml(absences) {
  if (!absences || !absences.length) return "";
  return `<div class="absence-note">Не придут: ${absences
    .map((a) => `<b>${escapeHtml(a.fio || a.childFio || "")}</b>${absenceReasonSuffix(a.reason)}`)
    .join(", ")}</div>`;
}

// Можно ли родителю ещё сообщить / отменить «не придёт» для занятия.
function lessonAbsenceEditable(o) {
  return o.status !== "cancelled" && !lessonIsOver(o) && o.date >= schedTodayIso();
}

// Дети занятия с отметкой «не придёт» и кнопками (кабинет родителя).
function parentLessonChildrenHtml(o, idx) {
  const editable = lessonAbsenceEditable(o);
  return `<div class="lesson-kids">${o.children
    .map((c) => {
      const btn = !editable
        ? ""
        : c.absent
        ? `<button class="btn btn-outline-dark btn-sm" data-absence-act="undo" data-lesson-idx="${idx}" data-child-id="${escapeHtml(c.id)}">Всё-таки придёт</button>`
        : `<button class="btn btn-outline-dark btn-sm" data-absence-act="report" data-lesson-idx="${idx}" data-child-id="${escapeHtml(c.id)}">Не придёт</button>`;
      return `
        <div class="lesson-kid">
          <div class="lesson-kid-name">
            ${escapeHtml(c.fio)}
            ${c.absent ? `<div><span class="badge badge-partial">Предупредили: не придёт</span>${c.reason ? ` <span class="side-note">${escapeHtml(c.reason)}</span>` : ""}</div>` : ""}
          </div>
          ${btn}
        </div>`;
    })
    .join("")}</div>`;
}

// opts: { role, showBranch, showTrainer, showChildren, parentAbsence, nextId }
// registry — массив, куда складываются отрисованные занятия (для обработчиков кнопок).
function lessonCardHtml(o, registry, opts) {
  const idx = registry.length;
  registry.push(o);
  const isCancelled = o.status === "cancelled";
  const isNext = opts.nextId && opts.nextId === o.id;
  const acts = opts.role ? lessonActions(o, opts.role) : [];
  const badges = (isNext ? '<span class="badge badge-paid">Ближайшая</span>' : "") + lessonStatusBadge(o);
  const meta = [];
  if (o.place) meta.push(escapeHtml(o.place));
  if (opts.showBranch && o.branchName && o.branchName !== o.place) meta.push(escapeHtml(o.branchName));
  if (opts.showTrainer) meta.push(`Тренер: ${o.trainerFio ? escapeHtml(o.trainerFio) : "не назначен"}`);

  return `
    <div class="lesson-card ${isCancelled ? "is-cancelled" : ""} ${isNext ? "is-next" : ""}" data-lesson="${idx}">
      <div class="lesson-time">${escapeHtml(o.start)}–${escapeHtml(o.end)}</div>
      <div class="lesson-main">
        <div class="lesson-title">${escapeHtml(o.groupName)}</div>
        ${meta.length ? `<div class="side-note" style="margin-top:2px">${meta.join(" · ")}</div>` : ""}
        ${
          opts.parentAbsence && o.children && o.children.length
            ? parentLessonChildrenHtml(o, idx)
            : opts.showChildren && o.children && o.children.length
            ? `<div class="side-note">${o.children.length > 1 ? "Дети" : "Ребёнок"}: ${o.children.map((c) => escapeHtml(c.fio)).join(", ")}</div>`
            : ""
        }
        ${!isCancelled ? absenceListHtml(o.absences) : ""}
        ${badges ? `<div class="lesson-badges">${badges}</div>` : ""}
        ${o.note ? `<div class="side-note">Комментарий: ${escapeHtml(o.note)}</div>` : ""}
      </div>
      ${
        acts.length
          ? `<div class="lesson-actions">${acts
              .map(
                (a) =>
                  `<button class="btn ${a.primary ? "btn-red" : "btn-outline-dark"} btn-sm" data-act="${escapeHtml(a.act)}" data-lesson-idx="${idx}">${escapeHtml(a.label)}</button>`
              )
              .join("")}</div>`
          : ""
      }
    </div>`;
}

function groupLessonsByDay(items) {
  const days = [];
  const map = new Map();
  items.forEach((o) => {
    if (!map.has(o.date)) {
      const d = { date: o.date, items: [] };
      map.set(o.date, d);
      days.push(d);
    }
    map.get(o.date).items.push(o);
  });
  days.sort((a, b) => a.date.localeCompare(b.date));
  return days;
}

// Отрисовать занятия по дням. opts как в lessonCardHtml + allDates (массив дат,
// которые показать даже без занятий).
function lessonDaysHtml(items, registry, opts) {
  const today = schedTodayIso();
  const days = groupLessonsByDay(items);
  if (opts.allDates) {
    const have = new Set(days.map((d) => d.date));
    opts.allDates.forEach((date) => { if (!have.has(date)) days.push({ date, items: [] }); });
    days.sort((a, b) => a.date.localeCompare(b.date));
  }
  return days
    .map(
      (d) => `
      <div class="lesson-day">
        <div class="lesson-day-head ${d.date === today ? "today" : ""}">${escapeHtml(dayLabel(d.date))}${d.date === today ? " · сегодня" : ""}</div>
        ${d.items.length ? d.items.map((o) => lessonCardHtml(o, registry, opts)).join("") : '<div class="side-note" style="margin:0 0 8px">Занятий нет</div>'}
      </div>`
    )
    .join("");
}

function wireLessonCards(container, registry, ctx) {
  container.querySelectorAll("[data-act][data-lesson-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const o = registry[+btn.getAttribute("data-lesson-idx")];
      if (o) handleLessonAction(btn.getAttribute("data-act"), o, ctx);
    });
  });
}

// ctx: { role, onChanged(), onAttendance(o) }
function handleLessonAction(act, o, ctx) {
  if (act === "attendance") return ctx.onAttendance && ctx.onAttendance(o);
  if (act === "cancel") return openCancelLessonModal(o, ctx);
  if (act === "move") return openMoveLessonModal(o, ctx);
  if (act === "undo") return openUndoLessonModal(o, ctx);
}

function lessonSummaryHtml(o) {
  return `<div class="alert alert-info"><b>${escapeHtml(o.groupName)}</b><br/>${escapeHtml(dayLabel(o.date))}, ${escapeHtml(o.start)}–${escapeHtml(o.end)}${o.place ? " · " + escapeHtml(o.place) : ""}</div>`;
}

function modalButtonsHtml(cancelId, saveId, saveLabel) {
  return `<div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="${cancelId}">Отмена</button>
      <button class="btn btn-red btn-sm" id="${saveId}">${escapeHtml(saveLabel)}</button>
    </div>`;
}

async function submitLessonChange(btn, errorBox, action, ctx) {
  errorBox.innerHTML = "";
  btn.disabled = true;
  try {
    await action();
    closeModal();
    if (ctx.onChanged) await ctx.onChanged();
  } catch (err) {
    errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    btn.disabled = false;
  }
}

function openCancelLessonModal(o, ctx) {
  showModal(`
    <h3 style="margin-top:0">Отменить занятие</h3>
    ${lessonSummaryHtml(o)}
    <div id="lc-error"></div>
    <div class="field"><label>Комментарий для родителей (необязательно)</label><textarea id="lc-note" rows="2" maxlength="300" placeholder="напр. «площадка закрыта»"></textarea></div>
    ${modalButtonsHtml("lc-cancel", "lc-save", "Отменить занятие")}
  `);
  document.getElementById("lc-cancel").addEventListener("click", closeModal);
  const saveBtn = document.getElementById("lc-save");
  saveBtn.addEventListener("click", () =>
    submitLessonChange(saveBtn, document.getElementById("lc-error"), () =>
      api.post("/schedule/exceptions", {
        groupId: o.groupId,
        kind: "cancelled",
        slotId: o.slotId,
        date: lessonSlotDate(o),
        note: document.getElementById("lc-note").value.trim(),
      }), ctx)
  );
}

function openMoveLessonModal(o, ctx) {
  const today = schedTodayIso();
  const minAttr = ctx.role === "trainer" ? `min="${escapeHtml(today)}"` : "";
  const keepPlace = o.status === "moved" || o.status === "extra";
  showModal(`
    <h3 style="margin-top:0">Перенести занятие</h3>
    ${lessonSummaryHtml(o)}
    <div id="lm-error"></div>
    <div class="field"><label>Новая дата</label><input type="date" id="lm-date" value="${escapeHtml(o.date)}" ${minAttr} /></div>
    <div class="grid-2">
      <div class="field"><label>Начало</label><input type="time" id="lm-start" value="${escapeHtml(o.start)}" /></div>
      <div class="field"><label>Конец</label><input type="time" id="lm-end" value="${escapeHtml(o.end)}" /></div>
    </div>
    <div class="field"><label>Место (если меняется)</label><input type="text" id="lm-place" maxlength="200" value="${keepPlace ? escapeHtml(o.place || "") : ""}" placeholder="${escapeHtml(o.place || "")}" /></div>
    <div class="field"><label>Комментарий (необязательно)</label><textarea id="lm-note" rows="2" maxlength="300">${escapeHtml(o.note || "")}</textarea></div>
    ${modalButtonsHtml("lm-cancel", "lm-save", "Перенести")}
  `);
  document.getElementById("lm-cancel").addEventListener("click", closeModal);
  const saveBtn = document.getElementById("lm-save");
  saveBtn.addEventListener("click", () => {
    const errorBox = document.getElementById("lm-error");
    const newDate = document.getElementById("lm-date").value;
    const newStart = document.getElementById("lm-start").value;
    const newEnd = document.getElementById("lm-end").value;
    const place = document.getElementById("lm-place").value.trim();
    const note = document.getElementById("lm-note").value.trim();
    if (!newDate || !newStart || !newEnd) {
      errorBox.innerHTML = '<div class="alert alert-error">Укажите новую дату и время.</div>';
      return;
    }
    if (newEnd <= newStart) {
      errorBox.innerHTML = '<div class="alert alert-error">Время окончания должно быть позже начала.</div>';
      return;
    }
    if (ctx.role === "trainer" && newDate < today) {
      errorBox.innerHTML = '<div class="alert alert-error">Нельзя перенести занятие в прошлое.</div>';
      return;
    }
    submitLessonChange(saveBtn, errorBox, async () => {
      if (o.status === "extra") {
        await api.patch(`/schedule/exceptions/${encodeURIComponent(o.exceptionId)}`, { date: newDate, newStart, newEnd, place, note });
      } else {
        await api.post("/schedule/exceptions", {
          groupId: o.groupId,
          kind: "moved",
          slotId: o.slotId,
          date: lessonSlotDate(o),
          newDate,
          newStart,
          newEnd,
          place,
          note,
        });
      }
    }, ctx);
  });
}

function openUndoLessonModal(o, ctx) {
  const isExtra = o.status === "extra";
  let text = "Занятие вернётся в обычное расписание.";
  if (isExtra) text = "Дополнительное занятие будет удалено из расписания.";
  else if (o.status === "moved") text = `Занятие вернётся на ${dayLabel(o.originalDate)}, ${o.originalStart || ""}–${o.originalEnd || ""}.`;
  showModal(`
    <h3 style="margin-top:0">${isExtra ? "Удалить доп. занятие" : "Вернуть как было"}</h3>
    ${lessonSummaryHtml(o)}
    <p style="font-size:14px">${escapeHtml(text)}</p>
    <div id="lu-error"></div>
    ${modalButtonsHtml("lu-cancel", "lu-save", isExtra ? "Удалить" : "Вернуть")}
  `);
  document.getElementById("lu-cancel").addEventListener("click", closeModal);
  const saveBtn = document.getElementById("lu-save");
  saveBtn.addEventListener("click", () =>
    submitLessonChange(saveBtn, document.getElementById("lu-error"), () =>
      api.del(`/schedule/exceptions/${encodeURIComponent(o.exceptionId)}`), ctx)
  );
}

// groups: [{id, name, hint}] — hint (филиал) показывается рядом с названием.
function openExtraLessonModal(groups, ctx, defaultGroupId) {
  const today = schedTodayIso();
  const minAttr = ctx.role === "trainer" ? `min="${escapeHtml(today)}"` : "";
  if (!groups.length) {
    showModal('<div class="alert alert-info">Нет групп, для которых можно добавить занятие.</div><button class="btn btn-red btn-sm" id="le-ok">Понятно</button>');
    document.getElementById("le-ok").addEventListener("click", closeModal);
    return;
  }
  showModal(`
    <h3 style="margin-top:0">Дополнительное занятие</h3>
    <div id="le-error"></div>
    <div class="field">
      <label>Группа</label>
      <select id="le-group">
        ${groups
          .map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === defaultGroupId ? "selected" : ""}>${escapeHtml(g.name)}${g.hint ? " — " + escapeHtml(g.hint) : ""}</option>`)
          .join("")}
      </select>
    </div>
    <div class="field"><label>Дата</label><input type="date" id="le-date" value="${escapeHtml(today)}" ${minAttr} /></div>
    <div class="grid-2">
      <div class="field"><label>Начало</label><input type="time" id="le-start" value="18:00" /></div>
      <div class="field"><label>Конец</label><input type="time" id="le-end" value="19:00" /></div>
    </div>
    <div class="field"><label>Место (необязательно)</label><input type="text" id="le-place" maxlength="200" placeholder="по умолчанию — адрес филиала" /></div>
    <div class="field"><label>Комментарий (необязательно)</label><textarea id="le-note" rows="2" maxlength="300"></textarea></div>
    ${modalButtonsHtml("le-cancel", "le-save", "Добавить")}
  `);
  document.getElementById("le-cancel").addEventListener("click", closeModal);
  const saveBtn = document.getElementById("le-save");
  saveBtn.addEventListener("click", () => {
    const errorBox = document.getElementById("le-error");
    const groupId = document.getElementById("le-group").value;
    const date = document.getElementById("le-date").value;
    const newStart = document.getElementById("le-start").value;
    const newEnd = document.getElementById("le-end").value;
    if (!groupId || !date || !newStart || !newEnd) {
      errorBox.innerHTML = '<div class="alert alert-error">Укажите группу, дату и время.</div>';
      return;
    }
    if (newEnd <= newStart) {
      errorBox.innerHTML = '<div class="alert alert-error">Время окончания должно быть позже начала.</div>';
      return;
    }
    if (ctx.role === "trainer" && date < today) {
      errorBox.innerHTML = '<div class="alert alert-error">Нельзя добавить занятие в прошлом.</div>';
      return;
    }
    submitLessonChange(saveBtn, errorBox, () =>
      api.post("/schedule/exceptions", {
        groupId,
        kind: "extra",
        date,
        newStart,
        newEnd,
        place: document.getElementById("le-place").value.trim(),
        note: document.getElementById("le-note").value.trim(),
      }), ctx);
  });
}
