const STATUS_BADGE = {
  "Оплачено": "badge-paid",
  "Не оплачено": "badge-unpaid",
  "Частично": "badge-partial",
};

function periodLabel(period) {
  // period в формате "2026-09"
  const [y, m] = period.split("-");
  const months = ["", "январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
  const idx = parseInt(m, 10);
  return `${months[idx] || m} ${y}`;
}

async function init() {
  const user = await requireRole(["parent"]);
  if (!user) return;
  document.getElementById("who").textContent = `${user.fio || user.username} · Родитель`;
  initNotificationsButton(user);

  const root = document.getElementById("app-root");

  let children = [];
  try {
    children = await api.get("/children");
  } catch (e) {
    root.innerHTML = `<div class="alert alert-error">Не удалось загрузить данные: ${escapeHtml(e.message)}</div>`;
    return;
  }

  if (children.length === 0) {
    root.innerHTML = '<div class="alert alert-info">К вашему аккаунту пока не привязан ни один ребёнок. Обратитесь к администратору академии.</div>';
    return;
  }

  let groups = [];
  let branches = [];
  let payments = [];
  try {
    [groups, branches, payments] = await Promise.all([
      api.get("/groups"),
      api.get("/branches"),
      api.get("/payments"),
    ]);
  } catch (e) {
    root.innerHTML = `<div class="alert alert-error">Не удалось загрузить данные: ${escapeHtml(e.message)}</div>`;
    return;
  }

  PARENT_CHILDREN = children;
  root.innerHTML =
    paymentBannerHtml(children, payments) +
    '<div id="announcements-box"></div>' +
    '<div id="upcoming-box" style="margin-bottom:26px"></div>' +
    children.map((child) => renderChildCard(child, groups, branches, payments)).join("");

  loadAnnouncements();
  loadUpcomingLessons();

  // подгружаем историю посещаемости отдельно на каждую карточку
  children.forEach((child) => loadAttendanceInto(child.id));
}

let PARENT_CHILDREN = [];

// Мягкое напоминание об оплате текущего месяца (по Москве). Дети без группы не учитываются —
// так же считает должников сервер.
function paymentBannerHtml(children, payments) {
  const period = schedTodayIso().slice(0, 7);
  const unpaid = children.filter(
    (c) => c.groupId && !payments.some((p) => p.childId === c.id && p.period === period && p.status === "Оплачено")
  );
  if (!unpaid.length) return "";
  const names = unpaid.map((c) => c.fio);
  const namesText = names.length > 1 ? names.slice(0, -1).join(", ") + " и " + names[names.length - 1] : names[0];
  // TODO(онлайн-оплата): когда будет подключён платёжный сервис, здесь появится кнопка
  // «Оплатить онлайн» (ссылка на страницу оплаты для period/childId). Пока оплата — у администратора.
  return `
    <div class="alert pay-banner">
      Оплата за ${escapeHtml(monthNameOfPeriod(period))} для ${escapeHtml(namesText)} ещё не внесена.
      <div class="side-note" style="color:inherit;opacity:.85">Если вы уже оплатили — всё в порядке, отметка появится после того, как администратор её внесёт.</div>
    </div>`;
}

async function loadAnnouncements() {
  const box = document.getElementById("announcements-box");
  if (!box) return;
  let list = [];
  try {
    list = await api.get("/announcements");
  } catch (e) {
    return; // блок необязательный — при ошибке просто не показываем
  }
  if (!list.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `
    <div class="panel" style="margin-bottom:22px">
      <h3 style="font-size:17px;margin:0 0 4px">Объявления</h3>
      ${announcementsHtml(list, { limit: 5 })}
    </div>`;
}

function renderChildCard(child, groups, branches, payments) {
  const group = groups.find((g) => g.id === child.groupId);
  const branch = group ? branches.find((b) => b.id === group.branchId) : null;
  const childPayments = payments.filter((p) => p.childId === child.id).sort((a, b) => (a.period < b.period ? 1 : -1));

  return `
    <div class="child-card">
      <div class="child-card-head">
        <h3>${escapeHtml(child.fio)}</h3>
        <div class="sub">${group ? escapeHtml(group.name) : "Группа не назначена"}${branch ? " · " + escapeHtml(branch.name) : ""}</div>
      </div>
      <div class="child-card-body">
        <div class="kv">
          <div class="k">Дата рождения</div><div>${escapeHtml(child.dob || "—")}</div>
          <div class="k">Пол</div><div>${escapeHtml((child.gender || "—").toUpperCase())}</div>
        </div>

        <h4 style="font-size:14px;margin:0 0 10px">Оплата занятий</h4>
        ${
          childPayments.length === 0
            ? '<div class="side-note" style="margin-bottom:18px">Данных об оплате пока нет.</div>'
            : `<table class="simple-table" style="margin-bottom:20px">
                <thead><tr><th>Период</th><th>Сумма</th><th>Статус</th><th>Комментарий</th></tr></thead>
                <tbody>
                  ${childPayments
                    .map(
                      (p) => `
                    <tr>
                      <td>${escapeHtml(periodLabel(p.period))}</td>
                      <td>${p.amount ? p.amount + " ₽" : "—"}</td>
                      <td><span class="badge ${STATUS_BADGE[p.status] || ""}">${escapeHtml(p.status)}</span></td>
                      <td>${escapeHtml(p.note || "—")}</td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>`
        }

        <h4 style="font-size:14px;margin:0 0 10px">Посещаемость</h4>
        <div id="attendance-${escapeHtml(child.id)}"><div class="side-note">Загружаем историю…</div></div>
      </div>
    </div>
  `;
}

const UPCOMING_DAYS = 14;

async function loadUpcomingLessons() {
  const box = document.getElementById("upcoming-box");
  const today = schedTodayIso();
  box.innerHTML = `
    <div class="panel">
      <h3 style="font-size:17px;margin:0 0 12px">Ближайшие тренировки</h3>
      <div class="side-note">Загружаем расписание…</div>
    </div>`;
  let items = [];
  try {
    items = await fetchSchedule(today, addDaysIso(today, UPCOMING_DAYS - 1));
  } catch (e) {
    box.innerHTML = `<div class="alert alert-error">Не удалось загрузить расписание: ${escapeHtml(e.message)}</div>`;
    return;
  }
  // Уже закончившиеся сегодня занятия не показываем.
  const upcoming = items.filter((o) => !lessonIsOver(o));
  const next = upcoming.find((o) => o.status !== "cancelled");
  const registry = [];
  box.innerHTML = `
    <div class="panel">
      <h3 style="font-size:17px;margin:0 0 4px">Ближайшие тренировки</h3>
      <div class="side-note" style="margin:0 0 14px">На ${UPCOMING_DAYS} дней вперёд. Отмены и переносы отмечены отдельно.</div>
      ${
        upcoming.length
          ? lessonDaysHtml(upcoming, registry, { showChildren: true, parentAbsence: true, nextId: next ? next.id : null })
          : '<div class="side-note">В ближайшие две недели тренировок нет. Если это неожиданно — уточните у администратора академии.</div>'
      }
    </div>`;
  wireParentAbsenceButtons(box, registry);
}

function wireParentAbsenceButtons(box, registry) {
  box.querySelectorAll("[data-absence-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const o = registry[+btn.getAttribute("data-lesson-idx")];
      const childId = btn.getAttribute("data-child-id");
      const entry = o && (o.children || []).find((c) => c.id === childId);
      if (!entry) return;
      const child = PARENT_CHILDREN.find((c) => c.id === childId) || entry;
      if (btn.getAttribute("data-absence-act") === "report") {
        openAbsenceReportModal(child, o, loadUpcomingLessons);
        return;
      }
      btn.disabled = true;
      try {
        await api.del(`/absences/${encodeURIComponent(entry.absenceId)}`);
        loadUpcomingLessons();
      } catch (e) {
        alert(e.message);
        btn.disabled = false;
      }
    });
  });
}

async function loadAttendanceInto(childId) {
  const box = document.getElementById(`attendance-${childId}`);
  let history = [];
  try {
    history = await api.get(`/attendance/child/${encodeURIComponent(childId)}`);
  } catch (e) {
    box.innerHTML = `<div class="side-note">Не удалось загрузить историю посещаемости.</div>`;
    return;
  }
  if (history.length === 0) {
    box.innerHTML = '<div class="side-note">Пока нет отметок о посещаемости.</div>';
    return;
  }
  const presentTotal = history.filter((h) => h.present).length;
  box.innerHTML = `
    <div class="side-note" style="margin-bottom:8px">Посещено ${presentTotal} из ${history.length} занятий</div>
    ${history
      .slice(0, 10)
      .map(
        (h) =>
          `<div class="list-line"><span>${escapeHtml(h.date)}</span><span class="badge ${h.present ? "badge-paid" : "badge-unpaid"}">${h.present ? "Был(а)" : "Не был(а)"}</span></div>`
      )
      .join("")}
  `;
}

init();
