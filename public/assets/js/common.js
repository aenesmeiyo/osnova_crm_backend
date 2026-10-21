// Общие блоки кабинетов (родитель / тренер / администратор):
// уведомления, заметки о ребёнке, объявления, «ребёнок не придёт».
// Подключается после api.js и schedule.js, перед JS-файлом страницы.
// Все имена здесь с уникальными префиксами, чтобы не пересекаться со скриптами страниц.

const MONTHS_NOMINATIVE = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];

// "2026-10" -> "октябрь" (год добавляем, только если он не текущий)
function monthNameOfPeriod(period) {
  const [y, m] = String(period || "").split("-");
  const name = MONTHS_NOMINATIVE[parseInt(m, 10) - 1] || m || "";
  return y && y !== schedTodayIso().slice(0, 4) ? `${name} ${y}` : name;
}

// ISO-время -> "27 октября, 16:21" (по Москве)
function shortDateTimeRu(iso) {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || "");
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: SCHEDULE_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(d);
    const get = (type) => (parts.find((p) => p.type === type) || {}).value;
    const sameYear = get("year") === schedTodayIso().slice(0, 4);
    return `${parseInt(get("day"), 10)} ${MONTHS_GENITIVE[parseInt(get("month"), 10) - 1]}${sameYear ? "" : " " + get("year")}, ${get("hour")}:${get("minute")}`;
  } catch (e) {
    return formatDate(iso);
  }
}

function commonModalCloseRow(id) {
  return `<div style="display:flex;justify-content:flex-end;margin-top:18px"><button class="btn btn-outline-dark btn-sm" id="${id}">Закрыть</button></div>`;
}

/* ---------------- уведомления ---------------- */

const NOTIFICATION_KIND_LABEL = {
  attendance_present: "Посещаемость",
  attendance_absent: "Посещаемость",
  schedule: "Расписание",
  absence: "Отсутствие",
  announcement: "Объявление",
  payment: "Оплата",
  application: "Заявка",
};

let notifSeenKey = null; // ключ localStorage для «последнего просмотренного» уведомления этого пользователя

function notifReadSeen() {
  try { return Number(localStorage.getItem(notifSeenKey)) || 0; } catch (e) { return 0; }
}
function notifWriteSeen(id) {
  try { localStorage.setItem(notifSeenKey, String(id || 0)); } catch (e) { /* приватный режим — не страшно */ }
}

function notifSetButtonCount(count) {
  const btn = document.getElementById("notifications-btn");
  if (!btn) return;
  btn.textContent = count > 0 ? `Уведомления (${count > 50 ? "50+" : count})` : "Уведомления";
}

// Вызывается страницей после requireRole(): подписывает кнопку в шапке и показывает число новых.
async function initNotificationsButton(user) {
  const btn = document.getElementById("notifications-btn");
  if (!btn) return;
  notifSeenKey = `osnova.notif.seen.${user && user.id ? user.id : "me"}`;
  btn.addEventListener("click", openNotificationsModal);
  try {
    const data = await api.get("/notifications");
    const seen = notifReadSeen();
    notifSetButtonCount((data.items || []).filter((n) => n.id > seen).length);
  } catch (e) { /* кнопка просто без счётчика */ }
}

async function openNotificationsModal() {
  showModal('<h3 style="margin-top:0">Уведомления</h3><div class="side-note">Загружаем…</div>', { maxWidth: "560px" });
  let data;
  try {
    data = await api.get("/notifications");
  } catch (e) {
    showModal(`<h3 style="margin-top:0">Уведомления</h3><div class="alert alert-error">${escapeHtml(e.message)}</div>${commonModalCloseRow("notif-close")}`);
    document.getElementById("notif-close").addEventListener("click", closeModal);
    return;
  }
  const items = data.items || [];
  const seen = notifSeenKey ? notifReadSeen() : Infinity;
  showModal(`
    <h3 style="margin-top:0">Уведомления</h3>
    ${
      items.length
        ? `<div class="notif-list">${items
            .map(
              (n) => `
          <div class="notif-item ${n.id > seen ? "is-new" : ""}">
            <div class="notif-meta">
              <span class="badge badge-new">${escapeHtml(NOTIFICATION_KIND_LABEL[n.kind] || "Событие")}</span>
              <span class="side-note" style="margin:0">${escapeHtml(shortDateTimeRu(n.createdAt))}</span>
            </div>
            <div class="notif-title">${escapeHtml(n.title)}</div>
            ${n.body ? `<div class="notif-body">${escapeHtml(n.body)}</div>` : ""}
          </div>`
            )
            .join("")}</div>
          <div class="side-note">Показаны последние ${items.length}.</div>`
        : '<div class="side-note">Уведомлений пока нет.</div>'
    }
    ${commonModalCloseRow("notif-close")}
  `, { maxWidth: "560px" });
  document.getElementById("notif-close").addEventListener("click", closeModal);
  if (notifSeenKey) {
    notifWriteSeen(Math.max(data.lastId || 0, ...items.map((n) => n.id)));
    notifSetButtonCount(0);
  }
}

/* ---------------- заметки о ребёнке (только сотрудники) ---------------- */

// child: {id, fio}; user: текущий пользователь {id, role} — удалить можно свою заметку (админ — любую).
async function openChildNotesModal(child, user) {
  const render = (notes, errorHtml) => {
    showModal(`
      <h3 style="margin-top:0">Заметки</h3>
      <div class="side-note" style="margin:-6px 0 14px">${escapeHtml(child.fio)} · видят только тренеры и администраторы, родители — нет</div>
      <div id="cn-error">${errorHtml || ""}</div>
      <div class="field">
        <textarea id="cn-text" rows="3" maxlength="1000" placeholder="напр. «болел, после справки — без нагрузок до 15.11»"></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;margin:-6px 0 16px"><button class="btn btn-red btn-sm" id="cn-add">Добавить заметку</button></div>
      ${
        notes === null
          ? '<div class="side-note">Загружаем…</div>'
          : notes.length
          ? notes
              .map(
                (n) => `
          <div class="note-item">
            <div class="note-meta">${escapeHtml(n.authorName || "—")} · ${escapeHtml(shortDateTimeRu(n.createdAt))}</div>
            <div class="note-text">${escapeHtml(n.text)}</div>
            ${
              user && (user.role === "admin" || n.authorId === user.id)
                ? `<button class="btn btn-outline-dark btn-sm" data-note-del="${escapeHtml(n.id)}" style="margin-top:6px">Удалить</button>`
                : ""
            }
          </div>`
              )
              .join("")
          : '<div class="side-note">Заметок пока нет.</div>'
      }
      ${commonModalCloseRow("cn-close")}
    `, { maxWidth: "560px" });
    document.getElementById("cn-close").addEventListener("click", closeModal);
    const addBtn = document.getElementById("cn-add");
    addBtn.addEventListener("click", async () => {
      const text = document.getElementById("cn-text").value.trim();
      const errorBox = document.getElementById("cn-error");
      if (!text) {
        errorBox.innerHTML = '<div class="alert alert-error">Напишите текст заметки.</div>';
        return;
      }
      addBtn.disabled = true;
      try {
        await api.post(`/children/${encodeURIComponent(child.id)}/notes`, { text });
        load();
      } catch (e) {
        errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
        addBtn.disabled = false;
      }
    });
    document.querySelectorAll("[data-note-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Удалить заметку?")) return;
        btn.disabled = true;
        try {
          await api.del(`/notes/${encodeURIComponent(btn.getAttribute("data-note-del"))}`);
          load();
        } catch (e) {
          document.getElementById("cn-error").innerHTML = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
          btn.disabled = false;
        }
      });
    });
  };
  const load = async () => {
    try {
      render(await api.get(`/children/${encodeURIComponent(child.id)}/notes`));
    } catch (e) {
      render([], `<div class="alert alert-error">${escapeHtml(e.message)}</div>`);
    }
  };
  render(null);
  load();
}

/* ---------------- объявления ---------------- */

// list — из GET /announcements. opts.canDelete(a) -> bool; opts.limit — сколько показать.
function announcementsHtml(list, opts) {
  opts = opts || {};
  const shown = opts.limit ? list.slice(0, opts.limit) : list;
  return shown
    .map(
      (a) => `
    <div class="announcement">
      <div class="announcement-meta">
        <span class="badge ${a.groupId ? "badge-partial" : "badge-new"}">${a.groupId ? escapeHtml(a.groupName || "Группа") : "Вся академия"}</span>
        <span class="side-note" style="margin:0">${escapeHtml(shortDateTimeRu(a.createdAt))}${a.authorName ? " · " + escapeHtml(a.authorName) : ""}</span>
      </div>
      <div class="announcement-title">${escapeHtml(a.title)}</div>
      ${a.body ? `<div class="announcement-body">${escapeHtml(a.body)}</div>` : ""}
      ${
        opts.canDelete && opts.canDelete(a)
          ? `<button class="btn btn-outline-dark btn-sm" data-ann-del="${escapeHtml(a.id)}" style="margin-top:8px">Удалить</button>`
          : ""
      }
    </div>`
    )
    .join("");
}

// Подписать кнопки «Удалить» внутри container.
function wireAnnouncementDeletes(container, onChanged) {
  container.querySelectorAll("[data-ann-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Удалить объявление? Оно пропадёт у всех получателей.")) return;
      btn.disabled = true;
      try {
        await api.del(`/announcements/${encodeURIComponent(btn.getAttribute("data-ann-del"))}`);
        if (onChanged) onChanged();
      } catch (e) {
        alert(e.message);
        btn.disabled = false;
      }
    });
  });
}

// groups: [{id, name, hint}]; opts: { allowAcademy (админ), defaultGroupId, onDone() }
function openAnnouncementModal(groups, opts) {
  opts = opts || {};
  if (!groups.length && !opts.allowAcademy) {
    showModal('<div class="alert alert-info">Нет групп, которым можно отправить объявление.</div><button class="btn btn-red btn-sm" id="an-ok">Понятно</button>');
    document.getElementById("an-ok").addEventListener("click", closeModal);
    return;
  }
  showModal(`
    <h3 style="margin-top:0">Новое объявление</h3>
    <div id="an-error"></div>
    <div class="field">
      <label for="an-group">Кому</label>
      <select id="an-group">
        ${opts.allowAcademy ? '<option value="">Вся академия (все родители и тренеры)</option>' : ""}
        ${groups
          .map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === opts.defaultGroupId ? "selected" : ""}>Группа «${escapeHtml(g.name)}»${g.hint ? " — " + escapeHtml(g.hint) : ""}</option>`)
          .join("")}
      </select>
    </div>
    <div class="field"><label for="an-title">Заголовок *</label><input type="text" id="an-title" maxlength="150" placeholder="напр. «В субботу тренировка в зале»" /></div>
    <div class="field"><label for="an-body">Текст</label><textarea id="an-body" rows="4" maxlength="2000"></textarea></div>
    <div class="side-note" style="margin-top:-8px">Получатели увидят объявление в кабинете и получат уведомление.</div>
    ${modalButtonsHtml("an-cancel", "an-save", "Опубликовать")}
  `);
  document.getElementById("an-cancel").addEventListener("click", closeModal);
  const saveBtn = document.getElementById("an-save");
  saveBtn.addEventListener("click", async () => {
    const errorBox = document.getElementById("an-error");
    const title = document.getElementById("an-title").value.trim();
    const body = document.getElementById("an-body").value.trim();
    const groupId = document.getElementById("an-group").value;
    if (!title) {
      errorBox.innerHTML = '<div class="alert alert-error">Укажите заголовок.</div>';
      return;
    }
    const payload = { title, body };
    if (groupId) payload.groupId = groupId;
    saveBtn.disabled = true;
    try {
      await api.post("/announcements", payload);
      closeModal();
      if (opts.onDone) opts.onDone();
    } catch (e) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
      saveBtn.disabled = false;
    }
  });
}

/* ---------------- «ребёнок не придёт» ---------------- */

// Отсутствия группы на дату -> { childId: {id, reason} }. Ошибки не критичны — вернём {}.
async function fetchAbsenceMap(groupId, date) {
  try {
    const list = await api.get(`/absences?from=${encodeURIComponent(date)}&to=${encodeURIComponent(date)}&groupId=${encodeURIComponent(groupId)}`);
    const map = {};
    list.forEach((a) => { if (a.date === date) map[a.childId] = { id: a.id, reason: a.reason || "" }; });
    return map;
  } catch (e) {
    return {};
  }
}

// Родитель предупреждает, что ребёнок не придёт. lesson — занятие из расписания.
function openAbsenceReportModal(child, lesson, onDone) {
  showModal(`
    <h3 style="margin-top:0">${escapeHtml(child.fio)} не придёт</h3>
    ${lessonSummaryHtml(lesson)}
    <div id="ab-error"></div>
    <div class="field"><label for="ab-reason">Причина (необязательно)</label><textarea id="ab-reason" rows="2" maxlength="300" placeholder="напр. «заболел», «уезжаем»"></textarea></div>
    <div class="side-note" style="margin-top:-8px">Тренер получит уведомление. Отметка действует на весь день ${escapeHtml(dayLabel(lesson.date))}.</div>
    ${modalButtonsHtml("ab-cancel", "ab-save", "Предупредить тренера")}
  `);
  document.getElementById("ab-cancel").addEventListener("click", closeModal);
  const saveBtn = document.getElementById("ab-save");
  saveBtn.addEventListener("click", async () => {
    const errorBox = document.getElementById("ab-error");
    saveBtn.disabled = true;
    try {
      await api.post("/absences", { childId: child.id, date: lesson.date, reason: document.getElementById("ab-reason").value.trim() });
      closeModal();
      if (onDone) onDone();
    } catch (e) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
      saveBtn.disabled = false;
    }
  });
}
