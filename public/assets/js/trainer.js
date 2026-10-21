let TRAINER_STATE = {
  groups: [],
  branches: [],
  children: [],
  currentGroupId: null,
  user: null,
  view: "today", // "today" | "schedule" | "attendance"
  scheduleFrom: null, // начало показываемого периода (14 дней)
  attendanceDate: null,
};

const TRAINER_SCHEDULE_DAYS = 14;

function branchName(branchId) {
  const b = TRAINER_STATE.branches.find((x) => x.id === branchId);
  return b ? b.name : "—";
}

function todayIso() {
  return schedTodayIso();
}

async function init() {
  const user = await requireRole(["trainer"]);
  if (!user) return;
  document.getElementById("who").textContent = `${user.fio || user.username} · Тренер`;
  TRAINER_STATE.user = user;
  initNotificationsButton(user);

  try {
    const [groups, branches, children] = await Promise.all([
      api.get("/groups"),
      api.get("/branches"),
      api.get("/children"),
    ]);
    TRAINER_STATE.groups = groups;
    TRAINER_STATE.branches = branches;
    TRAINER_STATE.children = children;
  } catch (e) {
    document.getElementById("app-root").innerHTML = `<div class="alert alert-error" style="margin-top:24px">Не удалось загрузить данные: ${escapeHtml(e.message)}</div>`;
    return;
  }
  TRAINER_STATE.currentGroupId = TRAINER_STATE.groups[0] ? TRAINER_STATE.groups[0].id : null;
  TRAINER_STATE.scheduleFrom = todayIso();

  render();
}

function render() {
  const root = document.getElementById("app-root");
  const { groups } = TRAINER_STATE;

  if (groups.length === 0) {
    root.innerHTML = '<div class="alert alert-info" style="margin-top:24px">Вам пока не назначена группа. Обратитесь к администратору.</div>';
    return;
  }

  const viewChips = `
    <div class="app-tabs" style="margin-bottom:18px">
      <button class="app-tab ${TRAINER_STATE.view === "today" ? "active" : ""}" data-view="today">Сегодня</button>
      <button class="app-tab ${TRAINER_STATE.view === "schedule" ? "active" : ""}" data-view="schedule">Расписание</button>
      <button class="app-tab ${TRAINER_STATE.view === "attendance" ? "active" : ""}" data-view="attendance">Посещаемость</button>
    </div>`;

  if (TRAINER_STATE.view === "today") {
    root.innerHTML = `${viewChips}<div id="today-box" style="padding-bottom:60px"></div>`;
  } else if (TRAINER_STATE.view === "schedule") {
    root.innerHTML = `${viewChips}<div id="schedule-box" style="padding-bottom:60px"></div>`;
  } else {
    let chipsHtml = "";
    if (groups.length > 1) {
      chipsHtml = `<div class="toolbar">${groups
        .map(
          (g) =>
            `<button class="chip ${g.id === TRAINER_STATE.currentGroupId ? "active" : ""}" data-group="${escapeHtml(g.id)}">${escapeHtml(g.name)}</button>`
        )
        .join("")}</div>`;
    }
    root.innerHTML = `${viewChips}${chipsHtml}<div id="attendance-editor" style="padding-bottom:60px"></div>`;
  }

  root.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      TRAINER_STATE.view = btn.getAttribute("data-view");
      render();
    });
  });
  root.querySelectorAll("[data-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      TRAINER_STATE.currentGroupId = btn.getAttribute("data-group");
      render();
    });
  });

  if (TRAINER_STATE.view === "today") renderTrainerToday();
  else if (TRAINER_STATE.view === "schedule") renderTrainerSchedule();
  else renderAttendanceEditor(TRAINER_STATE.currentGroupId);
}

/* ---------------- сегодня ---------------- */

function openTrainerAttendance(groupId, date) {
  TRAINER_STATE.view = "attendance";
  TRAINER_STATE.currentGroupId = groupId;
  TRAINER_STATE.attendanceDate = date;
  render();
  window.scrollTo(0, 0);
}

function trainerGroupsForModal() {
  return TRAINER_STATE.groups.map((g) => ({ id: g.id, name: g.name, hint: branchName(g.branchId) }));
}

async function renderTrainerToday() {
  const box = document.getElementById("today-box");
  if (!box) return;
  const today = todayIso();
  const tomorrow = addDaysIso(today, 1);
  box.innerHTML = '<div class="empty-state">Загружаем…</div>';

  let items = [];
  let announcements = [];
  let annError = "";
  try {
    const [sched, ann] = await Promise.all([
      fetchSchedule(today, tomorrow),
      api.get("/announcements").catch((e) => {
        annError = e.message;
        return [];
      }),
    ]);
    items = sched;
    announcements = ann;
  } catch (e) {
    box.innerHTML = `<div class="alert alert-error">Не удалось загрузить расписание: ${escapeHtml(e.message)}</div>`;
    return;
  }
  // пользователь мог переключиться на другую вкладку, пока шла загрузка
  if (!document.body.contains(box) || TRAINER_STATE.view !== "today") return;

  const todayItems = items.filter((o) => o.date === today);
  const tomorrowItems = items.filter((o) => o.date === tomorrow);
  const registry = [];
  const me = TRAINER_STATE.user;

  const todayHtml = todayItems.length
    ? todayItems
        .map((o) => {
          const card = lessonCardHtml(o, registry, {}); // «Не придут: …» карточка показывает сама
          if (o.status === "cancelled") return card;
          const noAbs = !o.absences || !o.absences.length
            ? '<div class="side-note" style="margin:-4px 0 10px">Никто не предупреждал об отсутствии.</div>'
            : "";
          return `${card}${noAbs}<button class="btn btn-red btn-big" data-today-att="${escapeHtml(o.groupId)}" data-today-date="${escapeHtml(o.date)}">Отметить посещаемость</button>`;
        })
        .join("")
    : '<div class="side-note">Сегодня занятий нет.</div>';

  const tomorrowHtml = tomorrowItems.length
    ? tomorrowItems
        .map(
          (o) => `
        <div class="list-line">
          <span><b>${escapeHtml(o.start)}–${escapeHtml(o.end)}</b> · ${escapeHtml(o.groupName)}${
            o.status === "cancelled" ? ' <span class="badge badge-unpaid">Отменено</span>' : ""
          }</span>
          <span class="side-note" style="margin:0">${o.absences && o.absences.length ? `не придут: ${o.absences.length}` : ""}</span>
        </div>`
        )
        .join("")
    : '<div class="side-note">Завтра занятий нет.</div>';

  box.innerHTML = `
    <div class="panel" style="margin-bottom:22px">
      <h3 style="font-size:17px;margin:0 0 12px">Сегодня · ${escapeHtml(dayLabel(today))}</h3>
      ${todayHtml}
    </div>
    <div class="panel" style="margin-bottom:22px">
      <h3 style="font-size:15px;margin:0 0 8px">Завтра · ${escapeHtml(dayLabel(tomorrow))}</h3>
      ${tomorrowHtml}
    </div>
    <div class="panel" id="today-ann">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:6px">
        <h3 style="font-size:15px;margin:0">Объявления</h3>
        <button class="btn btn-red btn-sm" id="today-new-ann">+ Объявление для группы</button>
      </div>
      ${annError ? `<div class="alert alert-error">${escapeHtml(annError)}</div>` : ""}
      ${
        announcements.length
          ? announcementsHtml(announcements, { limit: 5, canDelete: (a) => !!me && a.authorId === me.id })
          : '<div class="side-note">Объявлений пока нет.</div>'
      }
    </div>
  `;

  box.querySelectorAll("[data-today-att]").forEach((btn) => {
    btn.addEventListener("click", () => openTrainerAttendance(btn.getAttribute("data-today-att"), btn.getAttribute("data-today-date")));
  });
  wireAnnouncementDeletes(document.getElementById("today-ann"), renderTrainerToday);
  document.getElementById("today-new-ann").addEventListener("click", () => {
    openAnnouncementModal(trainerGroupsForModal(), { defaultGroupId: TRAINER_STATE.currentGroupId, onDone: renderTrainerToday });
  });
}

/* ---------------- расписание ---------------- */

function trainerLessonCtx() {
  return {
    role: "trainer",
    onChanged: () => renderTrainerSchedule(),
    onAttendance: (o) => openTrainerAttendance(o.groupId, o.date),
  };
}

async function renderTrainerSchedule() {
  const box = document.getElementById("schedule-box");
  if (!box) return;
  const today = todayIso();
  const from = TRAINER_STATE.scheduleFrom || today;
  const to = addDaysIso(from, TRAINER_SCHEDULE_DAYS - 1);
  box.innerHTML = '<div class="empty-state">Загружаем расписание…</div>';

  let items = [];
  let todayItems = [];
  try {
    const requests = [fetchSchedule(from, to)];
    if (from !== today) requests.push(fetchSchedule(today, today));
    const [list, todays] = await Promise.all(requests);
    items = list;
    todayItems = from === today ? list.filter((o) => o.date === today) : todays;
  } catch (e) {
    box.innerHTML = `<div class="alert alert-error">Не удалось загрузить расписание: ${escapeHtml(e.message)}</div>`;
    return;
  }
  // пользователь мог переключиться на другую вкладку, пока шла загрузка
  if (!document.body.contains(box) || TRAINER_STATE.view !== "schedule") return;

  const listItems = items.filter((o) => o.date !== today);
  const registry = [];
  const cardOpts = { role: "trainer" };

  box.innerHTML = `
    <div class="panel" style="margin-bottom:22px">
      <h3 style="font-size:16px;margin:0 0 12px">Сегодня · ${escapeHtml(dayLabel(today))}</h3>
      ${
        todayItems.length
          ? todayItems.map((o) => lessonCardHtml(o, registry, cardOpts)).join("")
          : '<div class="side-note">Сегодня занятий нет.</div>'
      }
    </div>

    <div class="toolbar">
      <div class="week-nav">
        <button class="btn btn-outline-dark btn-sm" id="sched-prev" aria-label="Неделей раньше">←</button>
        <span class="range">${escapeHtml(rangeLabel(from, to))}</span>
        <button class="btn btn-outline-dark btn-sm" id="sched-next" aria-label="Неделей позже">→</button>
      </div>
      ${from !== today ? '<button class="chip" id="sched-today">К сегодняшнему дню</button>' : ""}
      <button class="btn btn-red btn-sm" id="sched-add-extra" style="margin-left:auto">+ Добавить занятие</button>
    </div>

    <div id="sched-days">
      ${
        listItems.length
          ? lessonDaysHtml(listItems, registry, cardOpts)
          : '<div class="empty-state">На эти дни занятий нет. Регулярное расписание групп заполняет администратор.</div>'
      }
    </div>
  `;

  wireLessonCards(box, registry, trainerLessonCtx());

  document.getElementById("sched-prev").addEventListener("click", () => {
    TRAINER_STATE.scheduleFrom = addDaysIso(from, -7);
    renderTrainerSchedule();
  });
  document.getElementById("sched-next").addEventListener("click", () => {
    TRAINER_STATE.scheduleFrom = addDaysIso(from, 7);
    renderTrainerSchedule();
  });
  const todayBtn = document.getElementById("sched-today");
  if (todayBtn) {
    todayBtn.addEventListener("click", () => {
      TRAINER_STATE.scheduleFrom = today;
      renderTrainerSchedule();
    });
  }
  document.getElementById("sched-add-extra").addEventListener("click", () => {
    const groups = TRAINER_STATE.groups.map((g) => ({ id: g.id, name: g.name, hint: branchName(g.branchId) }));
    openExtraLessonModal(groups, trainerLessonCtx(), TRAINER_STATE.currentGroupId);
  });
}

/* ---------------- посещаемость ---------------- */

async function renderAttendanceEditor(groupId) {
  const container = document.getElementById("attendance-editor");
  const group = TRAINER_STATE.groups.find((g) => g.id === groupId);
  if (!group) {
    container.innerHTML = '<div class="empty-state">Группа не найдена.</div>';
    return;
  }
  const roster = TRAINER_STATE.children.filter((c) => c.groupId === groupId);
  const maxDate = todayIso();
  const minDate = addDaysIso(maxDate, -TRAINER_ATTENDANCE_DAYS);
  let date = TRAINER_STATE.attendanceDate || maxDate;
  if (date > maxDate || date < minDate) date = maxDate;
  TRAINER_STATE.attendanceDate = date;

  container.innerHTML = `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
        <div>
          <h3 style="font-size:17px;margin:0 0 2px">${escapeHtml(group.name)}</h3>
          <div class="side-note">${escapeHtml(branchName(group.branchId))}</div>
        </div>
        <div class="field" style="margin:0">
          <input type="date" id="att-date" value="${escapeHtml(date)}" min="${escapeHtml(minDate)}" max="${escapeHtml(maxDate)}" />
          <div class="side-note">Можно отметить за последние ${TRAINER_ATTENDANCE_DAYS} дней</div>
        </div>
      </div>
      <div id="roster-box"></div>
      <div id="history-box" style="margin-top:20px"></div>
    </div>
  `;

  document.getElementById("att-date").addEventListener("change", (e) => {
    const value = e.target.value;
    if (!value) return;
    TRAINER_STATE.attendanceDate = value;
    loadRosterFor(groupId, value);
  });

  loadRosterFor(groupId, date);
  loadHistoryFor(groupId, roster.length);
}

async function loadRosterFor(groupId, date) {
  const box = document.getElementById("roster-box");
  const roster = TRAINER_STATE.children.filter((c) => c.groupId === groupId);

  if (roster.length === 0) {
    box.innerHTML = '<div class="empty-state">В этой группе пока нет детей.</div>';
    return;
  }

  box.innerHTML = '<div class="empty-state">Загружаем отметки…</div>';
  const [saved, absences] = await Promise.all([
    api.get(`/attendance?groupId=${encodeURIComponent(groupId)}&date=${encodeURIComponent(date)}`).catch(() => ({})),
    fetchAbsenceMap(groupId, date),
  ]);
  // пока грузили, могли выбрать другую дату / группу
  if (TRAINER_STATE.attendanceDate !== date || TRAINER_STATE.currentGroupId !== groupId || !document.body.contains(box)) return;

  const draft = { ...saved };
  // Предупредившие об отсутствии — «не был(а)», но только если отметка ещё не сохранена.
  roster.forEach((c) => {
    if (absences[c.id] && !Object.prototype.hasOwnProperty.call(saved, c.id)) draft[c.id] = false;
  });

  function renderRoster() {
    const presentCount = Object.values(draft).filter(Boolean).length;
    box.innerHTML = `
      <div id="attendance-error"></div>
      <div class="side-note" style="margin:0 0 8px">Нажмите на имя ребёнка, чтобы открыть заметки о нём.</div>
      <div class="table-scroll"><table class="simple-table">
        <thead><tr><th>Ребёнок</th><th>Телефон родителя</th><th style="text-align:right">Отметка</th></tr></thead>
        <tbody>
          ${roster
            .map(
              (c) => `
            <tr>
              <td>
                <button type="button" class="child-name-link" data-notes-child="${escapeHtml(c.id)}" title="Заметки">${escapeHtml(c.fio)}</button>
                ${
                  absences[c.id]
                    ? `<div><span class="absence-mark">предупредили</span>${absences[c.id].reason ? ` <span class="side-note">${escapeHtml(absences[c.id].reason)}</span>` : ""}</div>`
                    : ""
                }
              </td>
              <td>${escapeHtml(c.phone || "—")}</td>
              <td style="text-align:right">
                <span class="present-toggle ${draft[c.id] ? "on" : "off"}" data-child="${escapeHtml(c.id)}">
                  ${draft[c.id] ? "Был(а)" : "Не был(а)"}
                </span>
              </td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table></div>
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:14px">
        <span class="side-note">Отмечено присутствующих: ${presentCount} из ${roster.length}</span>
        <button class="btn btn-primary btn-red btn-sm" id="save-attendance-btn">Сохранить посещаемость</button>
      </div>
    `;

    box.querySelectorAll("[data-child]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-child");
        draft[id] = !draft[id];
        renderRoster();
      });
    });
    box.querySelectorAll("[data-notes-child]").forEach((el) => {
      el.addEventListener("click", () => {
        const child = roster.find((c) => c.id === el.getAttribute("data-notes-child"));
        if (child) openChildNotesModal(child, TRAINER_STATE.user);
      });
    });

    document.getElementById("save-attendance-btn").addEventListener("click", async () => {
      const btn = document.getElementById("save-attendance-btn");
      const errorBox = document.getElementById("attendance-error");
      errorBox.innerHTML = "";
      btn.disabled = true;
      btn.textContent = "Сохраняем…";
      try {
        await api.post("/attendance", { groupId, date, records: draft });
        btn.textContent = "Сохранено ✓";
        loadHistoryFor(groupId, roster.length);
        setTimeout(() => {
          btn.disabled = false;
          btn.textContent = "Сохранить посещаемость";
        }, 1200);
      } catch (e) {
        errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(e.message || "Не удалось сохранить")}</div>`;
        btn.disabled = false;
        btn.textContent = "Сохранить посещаемость";
      }
    });
  }

  renderRoster();
}

async function loadHistoryFor(groupId, total) {
  const box = document.getElementById("history-box");
  if (!box) return;
  let history = [];
  try {
    history = await api.get(`/attendance/history?groupId=${encodeURIComponent(groupId)}`);
  } catch (e) {
    box.innerHTML = "";
    return;
  }
  if (history.length === 0) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `
    <div class="side-note" style="margin-bottom:6px">Последние занятия</div>
    ${history
      .slice(0, 8)
      .map((h) => `<div class="list-line"><span>${escapeHtml(h.date)}</span><span>${escapeHtml(h.present)} / ${escapeHtml(h.total)}</span></div>`)
      .join("")}
  `;
}

init();
