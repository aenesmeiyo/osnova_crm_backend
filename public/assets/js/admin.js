const ADMIN_STATE = {
  applications: [],
  branches: [],
  groups: [],
  children: [],
  users: [],
  payments: [],
  programs: [],
  slotsByGroup: {}, // groupId -> [слоты], подгружается во вкладке «Филиалы и группы»
  currentTab: "summary",
  user: null,
};

const STATUS_LIST = ["Новый", "В работе", "Принят", "Отказ"];
const STATUS_CLASS = {
  "Новый": "badge-new",
  "В работе": "badge-progress",
  "Принят": "badge-accepted",
  "Отказ": "badge-rejected",
};
const PAYMENT_STATUS_LIST = ["Оплачено", "Не оплачено", "Частично"];
const PAYMENT_STATUS_CLASS = {
  "Оплачено": "badge-paid",
  "Не оплачено": "badge-unpaid",
  "Частично": "badge-partial",
};

function branchById(id) { return ADMIN_STATE.branches.find((b) => b.id === id); }
function groupById(id) { return ADMIN_STATE.groups.find((g) => g.id === id); }
function userById(id) { return ADMIN_STATE.users.find((u) => u.id === id); }
// showModal(html) / closeModal() приходят из assets/js/api.js (общие для всех кабинетов)

async function loadAll() {
  const [applications, branches, groups, children, users, payments, programs] = await Promise.all([
    api.get("/applications"),
    api.get("/branches"),
    api.get("/groups"),
    api.get("/children"),
    api.get("/users"),
    api.get("/payments"),
    api.get("/programs"),
  ]);
  ADMIN_STATE.applications = applications;
  ADMIN_STATE.branches = branches;
  ADMIN_STATE.groups = groups;
  ADMIN_STATE.children = children;
  ADMIN_STATE.users = users;
  ADMIN_STATE.payments = payments;
  ADMIN_STATE.programs = programs;
}

async function refreshAndRender() {
  await loadAll();
  renderTab();
}

function switchTab(tab) {
  ADMIN_STATE.currentTab = tab;
  // расписание могло поменяться в других вкладках (слоты, группы) — перечитаем
  if (tab === "schedule") scheduleCache = { from: null, items: null, error: null };
  document.querySelectorAll(".app-tab").forEach((btn) => {
    const active = btn.getAttribute("data-tab") === tab;
    btn.classList.toggle("active", active);
    // на телефоне вкладки прокручиваются — показываем выбранную
    if (active) btn.scrollIntoView({ inline: "center", block: "nearest" });
  });
  renderTab();
}

function renderTab() {
  const root = document.getElementById("tab-content");
  if (ADMIN_STATE.currentTab === "summary") return renderSummaryTab(root);
  if (ADMIN_STATE.currentTab === "applications") return renderApplicationsTab(root);
  if (ADMIN_STATE.currentTab === "attendance") return renderAttendanceTab(root);
  if (ADMIN_STATE.currentTab === "children") return renderChildrenTab(root);
  if (ADMIN_STATE.currentTab === "pricing") return renderPricingTab(root);
  if (ADMIN_STATE.currentTab === "org") return renderOrgTab(root);
  if (ADMIN_STATE.currentTab === "staff") return renderStaffTab(root);
  if (ADMIN_STATE.currentTab === "schedule") return renderScheduleTab(root);
  if (ADMIN_STATE.currentTab === "audit") return renderAuditTab(root);
}

async function init() {
  const user = await requireRole(["admin"]);
  if (!user) return;
  document.getElementById("who").textContent = `${user.fio || user.username} · Администратор`;
  ADMIN_STATE.user = user;
  initNotificationsButton(user);

  document.querySelectorAll(".app-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
  });

  try {
    await loadAll();
  } catch (e) {
    document.getElementById("tab-content").innerHTML = `<div class="alert alert-error">Не удалось загрузить данные: ${escapeHtml(e.message)}</div>`;
    return;
  }
  renderTab();
}

/* ================================================================ Сводка */

let summaryExport = null; // выбранные даты/месяц в панели «Выгрузка в Excel»

function summaryTileHtml(num, label, opts) {
  opts = opts || {};
  const tag = opts.go ? "button" : "div";
  return `<${tag} class="stat-tile ${opts.warn ? "warn" : ""}" ${opts.go ? `type="button" data-summary-go="${escapeHtml(opts.go)}"` : ""}>
      <div class="num">${escapeHtml(num)}</div>
      <div class="lbl">${escapeHtml(label)}</div>
    </${tag}>`;
}

function attendanceBarsHtml(rows) {
  if (!rows || !rows.length) return '<div class="side-note">Групп пока нет.</div>';
  return rows
    .map((r) => {
      const hasRate = r.rate !== null && r.rate !== undefined;
      const rate = hasRate ? Math.max(0, Math.min(100, Number(r.rate) || 0)) : 0;
      return `
      <div class="bar-row">
        <div class="bar-head">
          <span>${escapeHtml(r.groupName)}</span>
          <span class="side-note" style="margin:0">${hasRate ? `${rate}% · ${escapeHtml(r.present)} из ${escapeHtml(r.total)}` : "нет данных"}</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${rate}%"></div></div>
      </div>`;
    })
    .join("");
}

function exportPanelHtml(period) {
  const today = schedTodayIso();
  if (!summaryExport) summaryExport = { from: addDaysIso(today, -30), to: today, period };
  const e = summaryExport;
  return `
    <div class="panel">
      <h3 style="font-size:16px;margin:0 0 6px">Выгрузка в Excel</h3>
      <div class="side-note" style="margin:0 0 6px">Файлы CSV открываются в Excel (разделитель «;»).</div>
      <div class="export-row">
        <div class="export-title">Дети и родители</div>
        <a class="btn btn-outline-dark btn-sm" href="/api/export/children.csv" download>Скачать</a>
      </div>
      <div class="export-row">
        <div class="export-title">Оплата за месяц</div>
        <div class="field"><label for="exp-period">Месяц</label><input type="month" id="exp-period" value="${escapeHtml(e.period)}" /></div>
        <a class="btn btn-outline-dark btn-sm" id="exp-payments" href="#" download>Скачать</a>
      </div>
      <div class="export-row">
        <div class="export-title">Посещаемость за период</div>
        <div class="field"><label for="exp-from">С</label><input type="date" id="exp-from" value="${escapeHtml(e.from)}" /></div>
        <div class="field"><label for="exp-to">По</label><input type="date" id="exp-to" value="${escapeHtml(e.to)}" /></div>
        <a class="btn btn-outline-dark btn-sm" id="exp-attendance" href="#" download>Скачать</a>
      </div>
    </div>`;
}

function wireExportPanel() {
  const update = () => {
    summaryExport = {
      period: document.getElementById("exp-period").value,
      from: document.getElementById("exp-from").value,
      to: document.getElementById("exp-to").value,
    };
    document.getElementById("exp-payments").href = `/api/export/payments.csv?period=${encodeURIComponent(summaryExport.period)}`;
    document.getElementById("exp-attendance").href =
      `/api/export/attendance.csv?from=${encodeURIComponent(summaryExport.from)}&to=${encodeURIComponent(summaryExport.to)}`;
  };
  ["exp-period", "exp-from", "exp-to"].forEach((id) => {
    document.getElementById(id).addEventListener("change", update);
    document.getElementById(id).addEventListener("input", update);
  });
  // пустые поля — не даём скачать «кривой» файл
  document.getElementById("exp-payments").addEventListener("click", (ev) => {
    if (!summaryExport.period) { ev.preventDefault(); alert("Выберите месяц."); }
  });
  document.getElementById("exp-attendance").addEventListener("click", (ev) => {
    if (!summaryExport.from || !summaryExport.to) { ev.preventDefault(); alert("Укажите обе даты."); }
    else if (summaryExport.from > summaryExport.to) { ev.preventDefault(); alert("Дата «с» позже даты «по»."); }
  });
  update();
}

async function renderSummaryTab(root) {
  root.innerHTML = '<div class="empty-state">Загружаем сводку…</div>';
  let d;
  let announcements = [];
  let annError = "";
  try {
    [d, announcements] = await Promise.all([
      api.get("/dashboard"),
      api.get("/announcements").catch((e) => {
        annError = e.message;
        return [];
      }),
    ]);
  } catch (e) {
    if (ADMIN_STATE.currentTab === "summary") {
      root.innerHTML = `<div class="alert alert-error">Не удалось загрузить сводку: ${escapeHtml(e.message)}</div>`;
    }
    return;
  }
  if (ADMIN_STATE.currentTab !== "summary") return; // успели переключить вкладку

  const monthName = monthNameOfPeriod(d.period);
  const noSchedule = d.groupsWithoutSchedule || [];
  const me = ADMIN_STATE.user;

  root.innerHTML = `
    <div class="stat-grid">
      ${summaryTileHtml(d.newApplications, "новые заявки", { go: "applications", warn: d.newApplications > 0 })}
      ${summaryTileHtml(d.childrenTotal, "детей всего", { go: "children" })}
      ${summaryTileHtml(d.childrenWithoutGroup, "без группы", { go: "nogroup", warn: d.childrenWithoutGroup > 0 })}
      ${summaryTileHtml(d.debtorsCount, `должники за ${monthName}`, { go: "debtors", warn: d.debtorsCount > 0 })}
      ${summaryTileHtml(d.lessonsToday, "занятий сегодня", { go: "schedule" })}
      ${summaryTileHtml(d.absencesToday, "предупредили, что не придут сегодня")}
    </div>

    <div class="summary-cols">
      <div class="panel">
        <h3 style="font-size:16px;margin:0 0 6px">Посещаемость за 30 дней</h3>
        ${attendanceBarsHtml(d.attendance30)}
      </div>
      <div>
        <div class="panel" style="margin-bottom:20px">
          <h3 style="font-size:16px;margin:0 0 6px">Группы без расписания</h3>
          ${
            noSchedule.length
              ? `${noSchedule.map((g) => `<div class="list-line"><span>${escapeHtml(g.name)}</span></div>`).join("")}
                 <button class="btn btn-outline-dark btn-sm" data-summary-go="org" style="margin-top:10px">Настроить в «Филиалы и группы»</button>`
              : '<div class="side-note">У всех групп есть регулярные занятия.</div>'
          }
        </div>
        ${exportPanelHtml(d.period || currentPeriod())}
      </div>
    </div>

    <div class="panel" id="summary-ann">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:6px">
        <h3 style="font-size:16px;margin:0">Объявления</h3>
        <button class="btn btn-red btn-sm" id="summary-new-ann">+ Новое объявление</button>
      </div>
      ${annError ? `<div class="alert alert-error">${escapeHtml(annError)}</div>` : ""}
      ${
        announcements.length
          ? announcementsHtml(announcements, { canDelete: (a) => !!me && (me.role === "admin" || a.authorId === me.id) })
          : '<div class="side-note">Объявлений пока нет. Объявление увидят родители (и тренеры) в своих кабинетах и получат уведомление.</div>'
      }
    </div>
  `;

  root.querySelectorAll("[data-summary-go]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const go = btn.getAttribute("data-summary-go");
      let tab = go;
      if (go === "applications") {
        applicationsFilter = d.newApplications > 0 ? "Новый" : "Все";
      } else if (go === "children" || go === "nogroup" || go === "debtors") {
        tab = "children";
        childrenSearch = "";
        childrenBranchFilter = "";
        childrenGroupFilter = go === "nogroup" ? CHILDREN_NO_GROUP : "";
        if (go === "debtors") {
          debtorsPeriod = d.period || currentPeriod();
          debtorsOpen = true;
        }
      }
      btn.disabled = true;
      // данные вкладок грузились при открытии страницы — обновим, чтобы совпадали со сводкой
      loadAll().catch(() => {}).then(() => switchTab(tab));
    });
  });
  wireExportPanel();
  wireAnnouncementDeletes(document.getElementById("summary-ann"), () => renderSummaryTab(root));
  document.getElementById("summary-new-ann").addEventListener("click", () => {
    const groups = ADMIN_STATE.groups.map((g) => {
      const b = branchById(g.branchId);
      return { id: g.id, name: g.name, hint: b ? b.name : "" };
    });
    openAnnouncementModal(groups, { allowAcademy: true, onDone: () => renderSummaryTab(root) });
  });
}

/* ================================================================ Заявки */

let applicationsFilter = "Все";
let applicationsSearch = "";

function renderApplicationsTab(root) {
  const filtered = ADMIN_STATE.applications
    .filter((a) => applicationsFilter === "Все" || a.status === applicationsFilter)
    .filter((a) => {
      const q = applicationsSearch.trim().toLowerCase();
      if (!q) return true;
      return (a.parentFio || "").toLowerCase().includes(q) || (a.childFio || "").toLowerCase().includes(q);
    });

  root.innerHTML = `
    <div class="toolbar">
      ${["Все", ...STATUS_LIST]
        .map((s) => `<button class="chip ${applicationsFilter === s ? "active" : ""}" data-filter="${escapeHtml(s)}">${escapeHtml(s)}</button>`)
        .join("")}
      <input type="text" id="app-search" placeholder="Поиск по ФИО…" value="${escapeHtml(applicationsSearch)}" style="max-width:220px;margin-left:auto" />
      <button class="btn btn-outline-dark btn-sm" id="export-csv-btn">Скачать CSV (${filtered.length})</button>
    </div>
    <div id="applications-list">
      ${filtered.length === 0 ? '<div class="empty-state">Заявок не найдено.</div>' : ""}
    </div>
  `;

  document.getElementById("export-csv-btn").addEventListener("click", () => exportApplicationsCsv(filtered));

  root.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applicationsFilter = btn.getAttribute("data-filter");
      renderApplicationsTab(root);
    });
  });
  document.getElementById("app-search").addEventListener("input", (e) => {
    applicationsSearch = e.target.value;
    renderApplicationsTab(root);
  });

  const listBox = document.getElementById("applications-list");
  filtered
    .sort((a, b) => b.num - a.num)
    .forEach((app) => {
      listBox.insertAdjacentHTML("beforeend", applicationCardHtml(app));
    });

  filtered.forEach((app) => wireApplicationCard(app));
}

function applicationCardHtml(app) {
  const branch = branchById(app.branchId);
  const group = app.enrolledGroupId ? groupById(app.enrolledGroupId) : null;
  const groupBranch = group ? branchById(group.branchId) : null;

  return `
    <div class="app-card" data-app-id="${app.id}">
      <div class="app-card-head">
        <span class="num display">Заявка № ${app.num}</span>
        <span class="meta">${escapeHtml(formatDate(app.createdAt))}</span>
        <span class="badge ${STATUS_CLASS[app.status] || ""}">${escapeHtml(app.status)}</span>
      </div>
      <table class="row-table">
        <tbody>
          <tr><td class="cat">РОДИТЕЛЬ</td><td class="lbl">ФИО родителя</td><td>${escapeHtml(app.parentFio || "—")}</td></tr>
          <tr><td class="cat" rowspan="3">РЕБЁНОК</td><td class="lbl">ФИО ребёнка</td><td>${escapeHtml(app.childFio || "—")}</td></tr>
          <tr><td class="lbl">Пол ребёнка</td><td>${escapeHtml((app.gender || "—").toUpperCase())}</td></tr>
          <tr><td class="lbl">Дата рождения</td><td>${escapeHtml(app.dob || "—")}</td></tr>
          <tr><td class="cat" rowspan="2">ДАННЫЕ ДЛЯ СВЯЗИ</td><td class="lbl">Телефон</td><td>${escapeHtml(app.phone || "—")}</td></tr>
          <tr><td class="lbl">Почта</td><td>${escapeHtml(app.email || "—")}</td></tr>
          <tr><td class="cat">МЕСТО ЗАНЯТИЙ</td><td class="lbl">Филиал</td><td>${escapeHtml(branch ? branch.name : "—")}</td></tr>
        </tbody>
      </table>
      <div class="card-foot">
        <div class="foot-row">
          <span class="label">Статус</span>
          <select data-role="status" style="max-width:180px">
            ${STATUS_LIST.map((s) => `<option value="${escapeHtml(s)}" ${s === app.status ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}
          </select>
          <button class="btn btn-outline-dark btn-sm" data-role="copy">Скопировать блок</button>
        </div>
        <div class="foot-row">
          <span class="label">Комментарий</span>
          <textarea data-role="comment" rows="2" style="flex:1;min-width:220px">${escapeHtml(app.comment || "")}</textarea>
          <button class="btn btn-outline-dark btn-sm" data-role="save-comment">Сохранить</button>
        </div>
        ${
          app.status === "Принят"
            ? `<div class="foot-row"><span class="label">Зачислен</span><span style="padding-top:8px;font-size:13.5px">${
                group ? `Группа «${escapeHtml(group.name)}» — ${escapeHtml(groupBranch ? groupBranch.name : "—")}` : "Группа не найдена (возможно, удалена)"
              }</span></div>`
            : `<div class="foot-row"><span class="label">Зачислить</span><button class="btn btn-red btn-sm" data-role="accept">Открыть форму зачисления</button></div>`
        }
      </div>
    </div>
  `;
}

function wireApplicationCard(app) {
  const card = document.querySelector(`[data-app-id="${app.id}"]`);
  if (!card) return;

  card.querySelector('[data-role="status"]').addEventListener("change", async (e) => {
    try {
      await api.patch(`/applications/${app.id}`, { status: e.target.value });
      await refreshAndRender();
    } catch (err) {
      alert(err.message);
    }
  });

  card.querySelector('[data-role="copy"]').addEventListener("click", () => {
    copyApplicationText(app);
  });

  card.querySelector('[data-role="save-comment"]').addEventListener("click", async () => {
    const comment = card.querySelector('[data-role="comment"]').value;
    try {
      await api.patch(`/applications/${app.id}`, { comment });
      const btn = card.querySelector('[data-role="save-comment"]');
      btn.textContent = "Сохранено ✓";
      setTimeout(() => (btn.textContent = "Сохранить"), 1200);
    } catch (err) {
      alert(err.message);
    }
  });

  const acceptBtn = card.querySelector('[data-role="accept"]');
  if (acceptBtn) acceptBtn.addEventListener("click", () => openAcceptModal(app));
}

function csvField(value) {
  const s = String(value == null ? "" : value);
  if (/[",\n;]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function applicationCsvBlock(app) {
  const branch = branchById(app.branchId);
  const rows = [
    [`Заявка № ${app.num}`],
    ["РОДИТЕЛЬ", "ФИО РОДИТЕЛЯ", app.parentFio || "—"],
    ["РЕБЁНОК", "ФИО РЕБЁНКА", app.childFio || "—"],
    ["РЕБЁНОК", "ПОЛ РЕБЁНКА", (app.gender || "—").toUpperCase()],
    ["РЕБЁНОК", "ДАТА РОЖДЕНИЯ", app.dob || "—"],
    ["ДАННЫЕ ДЛЯ СВЯЗИ", "ТЕЛЕФОН", app.phone || "—"],
    ["ДАННЫЕ ДЛЯ СВЯЗИ", "ПОЧТА", app.email || "—"],
    ["МЕСТО ЗАНЯТИЙ", "ФИЛИАЛ", branch ? branch.name : "—"],
    ["", "СТАТУС", app.status],
    ["", "ДАТА ЗАЯВКИ", formatDate(app.createdAt)],
  ];
  if (app.comment) rows.push(["", "КОММЕНТАРИЙ", app.comment]);
  return rows.map((r) => r.map(csvField).join(",")).join("\n");
}

function exportApplicationsCsv(list) {
  if (!list.length) { alert("Нет заявок для экспорта в текущем фильтре."); return; }
  const sorted = list.slice().sort((a, b) => a.num - b.num);
  const blocks = sorted.map(applicationCsvBlock).join("\n\n");
  const csv = "\uFEFF" + blocks + "\n"; // BOM — чтобы Excel правильно показал кириллицу
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `zayavki-osnova-${dateStr}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function copyApplicationText(app) {
  const branch = branchById(app.branchId);
  const lines = [
    `Заявка № ${app.num}`,
    "РОДИТЕЛЬ",
    `ФИО РОДИТЕЛЯ: ${app.parentFio || "—"}`,
    "РЕБЕНОК",
    `ФИО РЕБЕНКА: ${app.childFio || "—"}`,
    `ПОЛ РЕБЕНКА: ${(app.gender || "—").toUpperCase()}`,
    `ДАТА РОЖДЕНИЯ: ${app.dob || "—"}`,
    "ДАННЫЕ ДЛЯ СВЯЗИ",
    `ТЕЛЕФОН: ${app.phone || "—"}`,
    `ПОЧТА: ${app.email || "—"}`,
    "МЕСТО ЗАНЯТИЙ",
    `АДРЕС: ${branch ? branch.name : "—"}`,
  ];
  const text = lines.join("\n");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).catch(() => fallbackCopyText(text));
  } else {
    fallbackCopyText(text);
  }
}
function fallbackCopyText(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try { document.execCommand("copy"); } catch (e) {}
  document.body.removeChild(ta);
}

function openAcceptModal(app) {
  const groupsInBranch = ADMIN_STATE.groups.filter((g) => g.branchId === app.branchId);
  const existingParent = ADMIN_STATE.users.find((u) => u.role === "parent" && u.phone === app.phone);

  showModal(`
    <h3 style="margin-top:0">Зачислить заявку № ${app.num}</h3>
    <div id="accept-error"></div>
    <div class="field">
      <label>Группа (в филиале «${escapeHtml(branchById(app.branchId) ? branchById(app.branchId).name : "—")}»)</label>
      <select id="accept-group">
        <option value="">— выберите группу —</option>
        ${groupsInBranch.map((g) => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join("")}
      </select>
      ${groupsInBranch.length === 0 ? '<div class="side-note">В этом филиале ещё нет групп — создайте её во вкладке «Филиалы и группы».</div>' : ""}
    </div>
    ${
      existingParent
        ? `<div class="alert alert-info">Родитель с телефоном ${escapeHtml(app.phone)} уже имеет аккаунт (<b>${escapeHtml(existingParent.username)}</b>) — ребёнок будет привязан к нему автоматически.</div>`
        : `<label style="display:flex;align-items:center;gap:8px;font-size:13.5px;margin-bottom:12px">
             <input type="checkbox" id="accept-create-account" checked />
             Создать аккаунт родителя для личного кабинета
           </label>
           <div id="accept-account-fields">
             <div class="field">
               <label>Логин родителя</label>
               <input type="text" id="accept-username" value="${escapeHtml(suggestUsername(app))}" maxlength="50" />
               <div class="side-note">${escapeHtml(USERNAME_HINT)}</div>
             </div>
             <div class="field">
               <label>Пароль</label>
               <input type="text" id="accept-password" value="${escapeHtml(suggestPassword())}" maxlength="128" />
               <div class="side-note">Минимум 8 символов, не только цифры.</div>
             </div>
           </div>`
    }
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="accept-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="accept-confirm">Зачислить</button>
    </div>
  `);

  document.getElementById("accept-cancel").addEventListener("click", closeModal);

  const createAccountCheckbox = document.getElementById("accept-create-account");
  if (createAccountCheckbox) {
    createAccountCheckbox.addEventListener("change", (e) => {
      document.getElementById("accept-account-fields").style.display = e.target.checked ? "block" : "none";
    });
  }

  document.getElementById("accept-confirm").addEventListener("click", async () => {
    const errorBox = document.getElementById("accept-error");
    errorBox.innerHTML = "";
    const groupId = document.getElementById("accept-group").value;
    if (!groupId) {
      errorBox.innerHTML = '<div class="alert alert-error">Выберите группу.</div>';
      return;
    }
    const payload = { groupId };
    if (!existingParent && createAccountCheckbox && createAccountCheckbox.checked) {
      payload.createParentAccount = true;
      payload.parentUsername = document.getElementById("accept-username").value.trim();
      payload.parentPassword = document.getElementById("accept-password").value;
      if (!USERNAME_RE.test(payload.parentUsername)) {
        errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(USERNAME_HINT)}</div>`;
        return;
      }
      const pwProblem = passwordProblem(payload.parentPassword);
      if (pwProblem) {
        errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(pwProblem)}</div>`;
        return;
      }
    }
    try {
      const result = await api.post(`/applications/${app.id}/accept`, payload);
      closeModal();
      if (result.createdAccount) {
        showModal(`
          <h3 style="margin-top:0">Готово!</h3>
          <p>Ребёнок зачислен. Передайте родителю данные для входа в личный кабинет:</p>
          <div class="alert alert-success">
            Логин: <b>${escapeHtml(result.createdAccount.username)}</b><br/>
            Пароль: <b>${escapeHtml(result.createdAccount.password)}</b>
          </div>
          <button class="btn btn-red btn-sm" id="accept-done">Понятно</button>
        `);
        document.getElementById("accept-done").addEventListener("click", closeModal);
      }
      await refreshAndRender();
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  });
}

// Логин должен подходить под ^[A-Za-z0-9._-]{3,50}$ (проверка на сервере).
function suggestUsername(app) {
  const digits = (app.phone || "").replace(/\D/g, "").slice(-6);
  const firstWord = (app.parentFio || "").trim().split(/\s+/)[0] || "";
  let base = translitBase(firstWord).slice(0, 30);
  if (base.length < 3) base = "parent";
  return (base + digits).slice(0, 50);
}
const USERNAME_RE = /^[A-Za-z0-9._-]{3,50}$/;
const USERNAME_HINT = "Логин: от 3 до 50 символов — латинские буквы, цифры, точка, дефис, подчёркивание.";

// Без похожих символов (0/O/o, 1/l/I), чтобы пароль было легко продиктовать.
const PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function randomIndex(max) {
  // равномерно, без смещения по модулю
  const limit = Math.floor(256 / max) * max;
  const buf = new Uint8Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % max;
}
function suggestPassword() {
  const length = 12;
  for (;;) {
    let pw = "";
    for (let i = 0; i < length; i++) pw += PASSWORD_ALPHABET[randomIndex(PASSWORD_ALPHABET.length)];
    if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) return pw;
  }
}
function translitBase(s) {
  const map = { а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"h",ц:"c",ч:"ch",ш:"sh",щ:"sch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya" };
  return s.toLowerCase().split("").map((ch) => map[ch] !== undefined ? map[ch] : ch).join("").replace(/[^a-z0-9]/g, "");
}

/* ================================================================ Посещаемость (админ) */

let attendanceSelectedBranch = null;
let attendanceSelectedGroup = null;
let adminAttendanceDate = null; // выбранная дата (сохраняется при смене группы и при переходе из расписания)

function renderAttendanceTab(root) {
  if (!attendanceSelectedBranch && ADMIN_STATE.branches[0]) {
    attendanceSelectedBranch = ADMIN_STATE.branches[0].id;
  }
  const groupsInBranch = ADMIN_STATE.groups.filter((g) => g.branchId === attendanceSelectedBranch);
  if (!groupsInBranch.some((g) => g.id === attendanceSelectedGroup)) {
    attendanceSelectedGroup = groupsInBranch[0] ? groupsInBranch[0].id : null;
  }

  root.innerHTML = `
    <div class="toolbar">
      <select id="att-branch-select" style="max-width:340px">
        ${ADMIN_STATE.branches.map((b) => `<option value="${b.id}" ${b.id === attendanceSelectedBranch ? "selected" : ""}>${escapeHtml(b.name)}</option>`).join("")}
      </select>
      <select id="att-group-select" style="max-width:240px">
        ${groupsInBranch.map((g) => `<option value="${g.id}" ${g.id === attendanceSelectedGroup ? "selected" : ""}>${escapeHtml(g.name)}</option>`).join("")}
      </select>
    </div>
    <div id="admin-attendance-editor"></div>
  `;

  document.getElementById("att-branch-select").addEventListener("change", (e) => {
    attendanceSelectedBranch = e.target.value;
    attendanceSelectedGroup = null;
    renderAttendanceTab(root);
  });
  document.getElementById("att-group-select").addEventListener("change", (e) => {
    attendanceSelectedGroup = e.target.value;
    renderAdminAttendanceEditor();
  });

  if (!attendanceSelectedGroup) {
    document.getElementById("admin-attendance-editor").innerHTML =
      '<div class="empty-state">В этом филиале пока нет групп. Создайте группу во вкладке «Филиалы и группы».</div>';
    return;
  }
  renderAdminAttendanceEditor();
}

function adminTodayIso() {
  return schedTodayIso();
}

function renderAdminAttendanceEditor() {
  const container = document.getElementById("admin-attendance-editor");
  const group = groupById(attendanceSelectedGroup);
  const branch = group ? branchById(group.branchId) : null;
  const roster = ADMIN_STATE.children.filter((c) => c.groupId === attendanceSelectedGroup);
  const date = adminAttendanceDate || adminTodayIso();

  container.innerHTML = `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
        <div>
          <h3 style="font-size:17px;margin:0 0 2px">${escapeHtml(group.name)}</h3>
          <div class="side-note">${escapeHtml(branch ? branch.name : "")}</div>
        </div>
        <div class="field" style="margin:0">
          <input type="date" id="admin-att-date" value="${escapeHtml(date)}" max="${escapeHtml(adminTodayIso())}" />
        </div>
      </div>
      <div id="admin-roster-box"></div>
      <div id="admin-history-box" style="margin-top:20px"></div>
    </div>
  `;

  document.getElementById("admin-att-date").addEventListener("change", (e) => {
    if (!e.target.value) return;
    adminAttendanceDate = e.target.value;
    loadAdminRoster(attendanceSelectedGroup, e.target.value, roster);
  });

  loadAdminRoster(attendanceSelectedGroup, date, roster);
  loadAdminHistory(attendanceSelectedGroup, roster.length);
}

async function loadAdminRoster(groupId, date, roster) {
  const box = document.getElementById("admin-roster-box");
  if (roster.length === 0) {
    box.innerHTML = '<div class="empty-state">В этой группе пока нет детей.</div>';
    return;
  }
  box.innerHTML = '<div class="empty-state">Загружаем отметки…</div>';
  const [saved, absences] = await Promise.all([
    api.get(`/attendance?groupId=${encodeURIComponent(groupId)}&date=${encodeURIComponent(date)}`).catch(() => ({})),
    fetchAbsenceMap(groupId, date),
  ]);
  if (!document.body.contains(box)) return;
  const draft = { ...saved };
  // Предупредившие об отсутствии — «не был(а)», только для ещё не сохранённых отметок.
  roster.forEach((c) => {
    if (absences[c.id] && !Object.prototype.hasOwnProperty.call(saved, c.id)) draft[c.id] = false;
  });

  function renderRoster() {
    const presentCount = Object.values(draft).filter(Boolean).length;
    box.innerHTML = `
      <table class="simple-table">
        <thead><tr><th>Ребёнок</th><th>Телефон родителя</th><th style="text-align:right">Отметка</th></tr></thead>
        <tbody>
          ${roster
            .map(
              (c) => `
            <tr>
              <td>
                ${escapeHtml(c.fio)}
                ${
                  absences[c.id]
                    ? `<div><span class="absence-mark">предупредили</span>${absences[c.id].reason ? ` <span class="side-note">${escapeHtml(absences[c.id].reason)}</span>` : ""}</div>`
                    : ""
                }
              </td>
              <td>${escapeHtml(c.phone || "—")}</td>
              <td style="text-align:right">
                <span class="present-toggle ${draft[c.id] ? "on" : "off"}" data-child="${escapeHtml(c.id)}">${draft[c.id] ? "Был(а)" : "Не был(а)"}</span>
              </td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px">
        <span class="side-note">Отмечено присутствующих: ${presentCount} из ${roster.length}</span>
        <button class="btn btn-red btn-sm" id="admin-save-attendance-btn">Сохранить посещаемость</button>
      </div>
    `;
    box.querySelectorAll("[data-child]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-child");
        draft[id] = !draft[id];
        renderRoster();
      });
    });
    document.getElementById("admin-save-attendance-btn").addEventListener("click", async () => {
      const btn = document.getElementById("admin-save-attendance-btn");
      btn.disabled = true;
      btn.textContent = "Сохраняем…";
      try {
        await api.post("/attendance", { groupId, date, records: draft });
        btn.textContent = "Сохранено ✓";
        loadAdminHistory(groupId, roster.length);
        setTimeout(() => { btn.disabled = false; btn.textContent = "Сохранить посещаемость"; }, 1200);
      } catch (e) {
        alert(e.message);
        btn.disabled = false;
        btn.textContent = "Сохранить посещаемость";
      }
    });
  }
  renderRoster();
}

async function loadAdminHistory(groupId, total) {
  const box = document.getElementById("admin-history-box");
  let history = [];
  try {
    history = await api.get(`/attendance/history?groupId=${encodeURIComponent(groupId)}`);
  } catch (e) {
    box.innerHTML = "";
    return;
  }
  if (history.length === 0) { box.innerHTML = ""; return; }
  box.innerHTML = `
    <div class="side-note" style="margin-bottom:6px">Последние занятия</div>
    ${history.slice(0, 8).map((h) => `<div class="list-line"><span>${escapeHtml(h.date)}</span><span>${h.present} / ${h.total}</span></div>`).join("")}
  `;
}

/* ================================================================ Дети и оплата */

let childrenOpenId = null;

function currentPeriod() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function periodLabelAdmin(period) {
  const [y, m] = period.split("-");
  const months = ["", "январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
  return `${months[parseInt(m, 10)] || m} ${y}`;
}

let childrenSearch = "";
let childrenBranchFilter = "";
let childrenGroupFilter = ""; // "" — все группы, CHILDREN_NO_GROUP — без группы, иначе id группы
const CHILDREN_NO_GROUP = "__none__";
const CHILD_GENDERS = ["Мужской", "Женский"];
const CHILD_PHONE_RE = /^\+?[\d\s()\-]{5,25}$/;

// <option>-ы групп, сгруппированные по филиалам через <optgroup>.
// leadingHtml — готовые <option> в начале списка (например «— без группы —»).
function groupOptionsHtml(selectedId, leadingHtml, branchFilter) {
  const sections = ADMIN_STATE.branches
    .filter((b) => !branchFilter || b.id === branchFilter)
    .map((b) => ({ label: b.name, groups: ADMIN_STATE.groups.filter((g) => g.branchId === b.id) }));
  if (!branchFilter) {
    const orphans = ADMIN_STATE.groups.filter((g) => !branchById(g.branchId));
    if (orphans.length) sections.push({ label: "Без филиала", groups: orphans });
  }
  return (
    (leadingHtml || "") +
    sections
      .filter((s) => s.groups.length)
      .map(
        (s) => `<optgroup label="${escapeHtml(s.label)}">${s.groups
          .map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === selectedId ? "selected" : ""}>${escapeHtml(g.name)}</option>`)
          .join("")}</optgroup>`
      )
      .join("")
  );
}

function groupSelectHtml(id, selectedId, attrs) {
  return `<select ${id ? `id="${id}"` : ""} ${attrs || ""}>${groupOptionsHtml(
    selectedId,
    `<option value="" ${!selectedId || !groupById(selectedId) ? "selected" : ""}>— без группы —</option>`
  )}</select>`;
}

function parentAccountOptionsHtml(selectedId) {
  const parents = ADMIN_STATE.users
    .filter((u) => u.role === "parent")
    .sort((a, b) => (a.fio || a.username).localeCompare(b.fio || b.username, "ru"));
  return (
    `<option value="" ${!selectedId ? "selected" : ""}>— не привязан —</option>` +
    parents
      .map((u) => `<option value="${escapeHtml(u.id)}" ${u.id === selectedId ? "selected" : ""}>${escapeHtml(u.fio || "без ФИО")} (${escapeHtml(u.username)})</option>`)
      .join("")
  );
}

function groupPlaceText(groupId) {
  const group = groupById(groupId);
  if (!group) return "без группы";
  const branch = branchById(group.branchId);
  return `«${group.name}»${branch ? " — " + branch.name : ""}`;
}

function formatDobRu(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return "";
  const now = new Date();
  let age = now.getFullYear() - +m[1];
  if (now.getMonth() + 1 < +m[2] || (now.getMonth() + 1 === +m[2] && now.getDate() < +m[3])) age--;
  return `${m[3]}.${m[2]}.${m[1]}${age >= 0 && age < 30 ? ` (${age} ${ageWord(age)})` : ""}`;
}
function ageWord(n) {
  const n10 = n % 10, n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return "год";
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return "года";
  return "лет";
}
function telHref(phone) {
  return "tel:" + String(phone || "").replace(/[^\d+]/g, "");
}

function filteredChildren() {
  const q = childrenSearch.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  return ADMIN_STATE.children.filter((c) => {
    const group = groupById(c.groupId);
    if (childrenGroupFilter === CHILDREN_NO_GROUP) {
      if (group) return false; // «Без группы» — филиал тут не применим
    } else {
      if (childrenBranchFilter && (!group || group.branchId !== childrenBranchFilter)) return false;
      if (childrenGroupFilter && c.groupId !== childrenGroupFilter) return false;
    }
    if (!q) return true;
    const parent = c.parentUserId ? userById(c.parentUserId) : null;
    const text = [c.fio, c.parentFio, parent ? parent.fio : "", parent ? parent.username : "", c.phone].join(" ").toLowerCase();
    if (text.includes(q)) return true;
    // телефон ищем по цифрам, чтобы «+7 900» находило «8 (900) …»
    return qDigits.length >= 3 && String(c.phone || "").replace(/\D/g, "").includes(qDigits);
  });
}

function renderChildrenTab(root) {
  if (childrenBranchFilter && !branchById(childrenBranchFilter)) childrenBranchFilter = "";
  if (
    childrenGroupFilter &&
    childrenGroupFilter !== CHILDREN_NO_GROUP &&
    !ADMIN_STATE.groups.some((g) => g.id === childrenGroupFilter && (!childrenBranchFilter || g.branchId === childrenBranchFilter))
  ) {
    childrenGroupFilter = "";
  }

  root.innerHTML = `
    <div id="debtors-box" style="margin-bottom:18px"></div>
    <div class="toolbar children-toolbar">
      <input type="text" id="children-search" placeholder="Поиск: ребёнок, родитель, телефон" value="${escapeHtml(childrenSearch)}" />
      <select id="children-branch" aria-label="Филиал">
        <option value="">Все филиалы</option>
        ${ADMIN_STATE.branches.map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === childrenBranchFilter ? "selected" : ""}>${escapeHtml(b.name)}</option>`).join("")}
      </select>
      <select id="children-group" aria-label="Группа">
        ${groupOptionsHtml(
          childrenGroupFilter,
          `<option value="" ${!childrenGroupFilter ? "selected" : ""}>Все группы</option>
           <option value="${CHILDREN_NO_GROUP}" ${childrenGroupFilter === CHILDREN_NO_GROUP ? "selected" : ""}>Без группы</option>`,
          childrenBranchFilter
        )}
      </select>
      <span class="children-count" id="children-count"></span>
      <button class="btn btn-red btn-sm" id="add-child-btn">+ Добавить ребёнка</button>
    </div>
    <div id="children-list"></div>
  `;

  document.getElementById("children-search").addEventListener("input", (e) => {
    childrenSearch = e.target.value;
    renderChildrenList();
  });
  document.getElementById("children-branch").addEventListener("change", (e) => {
    childrenBranchFilter = e.target.value;
    if (childrenGroupFilter === CHILDREN_NO_GROUP) childrenGroupFilter = "";
    renderChildrenTab(root);
  });
  document.getElementById("children-group").addEventListener("change", (e) => {
    childrenGroupFilter = e.target.value;
    renderChildrenList();
  });
  document.getElementById("add-child-btn").addEventListener("click", () => {
    const presetGroup = childrenGroupFilter && childrenGroupFilter !== CHILDREN_NO_GROUP ? childrenGroupFilter : "";
    openChildModal(null, { groupId: presetGroup });
  });

  renderChildrenList();
  loadDebtorsBox();
}

/* ---- должники за месяц ---- */

let debtorsPeriod = null; // "ГГГГ-ММ"; по умолчанию текущий месяц
let debtorsOpen = false; // развернут ли список
let debtorsMessage = ""; // html результата «Напомнить должникам»

async function loadDebtorsBox() {
  const box = document.getElementById("debtors-box");
  if (!box) return;
  const period = debtorsPeriod || currentPeriod();
  let list;
  let error = "";
  try {
    list = await api.get(`/payments/debtors?period=${encodeURIComponent(period)}`);
  } catch (e) {
    error = e.message;
  }
  // пока грузили, могли сменить месяц или вкладку
  if (!document.body.contains(box) || (debtorsPeriod || currentPeriod()) !== period) return;
  renderDebtorsBox(box, period, list || [], error);
}

function renderDebtorsBox(box, period, list, error) {
  const withAccount = list.filter((d) => d.hasParentAccount).length;
  box.innerHTML = `
    <div class="panel">
      <div class="toolbar" style="margin-bottom:${debtorsOpen || debtorsMessage || error ? "12px" : "0"}">
        <h3 style="font-size:16px;margin:0">Должники за ${escapeHtml(monthNameOfPeriod(period))}</h3>
        <span class="badge ${list.length ? "badge-unpaid" : "badge-paid"}">${error ? "—" : list.length}</span>
        <input type="month" id="debtors-period" value="${escapeHtml(period)}" aria-label="Месяц" style="width:auto;max-width:180px" />
        <span style="display:flex;gap:8px;flex-wrap:wrap;margin-left:auto">
          ${list.length ? `<button class="btn btn-outline-dark btn-sm" id="debtors-toggle">${debtorsOpen ? "Скрыть список" : "Показать список"}</button>` : ""}
          <button class="btn btn-red btn-sm" id="debtors-remind" ${withAccount ? "" : "disabled"}>Напомнить должникам</button>
        </span>
      </div>
      ${error ? `<div class="alert alert-error">${escapeHtml(error)}</div>` : ""}
      ${debtorsMessage}
      ${
        debtorsOpen && list.length
          ? list
              .map(
                (d) => `
          <div class="list-line" style="flex-wrap:wrap">
            <span style="flex:1 1 200px;min-width:0">
              <button type="button" class="child-name-link" data-debtor="${escapeHtml(d.childId)}">${escapeHtml(d.fio)}</button>
              <span class="side-note"> · ${escapeHtml(d.groupName || "")}</span>
            </span>
            <span style="display:flex;gap:6px;flex-wrap:wrap">
              <span class="badge ${PAYMENT_STATUS_CLASS[d.status] || "badge-unpaid"}">${escapeHtml(d.status)}</span>
              ${d.hasParentAccount ? "" : '<span class="badge badge-nogroup">нет аккаунта родителя</span>'}
            </span>
          </div>`
              )
              .join("")
          : ""
      }
      ${
        !error && !list.length
          ? '<div class="side-note" style="margin-top:8px">Все дети в группах оплатили этот месяц.</div>'
          : !error && withAccount < list.length
          ? `<div class="side-note" style="margin-top:8px">Напоминание получат только родители с аккаунтом: ${withAccount} из ${list.length}.</div>`
          : ""
      }
    </div>`;

  document.getElementById("debtors-period").addEventListener("change", (e) => {
    if (!e.target.value) return;
    debtorsPeriod = e.target.value;
    debtorsMessage = "";
    loadDebtorsBox();
  });
  const toggle = document.getElementById("debtors-toggle");
  if (toggle) {
    toggle.addEventListener("click", () => {
      debtorsOpen = !debtorsOpen;
      renderDebtorsBox(box, period, list, error);
    });
  }
  box.querySelectorAll("[data-debtor]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const child = ADMIN_STATE.children.find((c) => c.id === btn.getAttribute("data-debtor"));
      if (!child) return;
      childrenSearch = child.fio;
      childrenBranchFilter = "";
      childrenGroupFilter = "";
      childrenOpenId = child.id;
      renderChildrenTab(document.getElementById("tab-content"));
    });
  });
  const remindBtn = document.getElementById("debtors-remind");
  remindBtn.addEventListener("click", async () => {
    if (!confirm(`Отправить напоминание об оплате за ${monthNameOfPeriod(period)} родителям должников (${withAccount})?`)) return;
    remindBtn.disabled = true;
    try {
      const res = await api.post("/payments/remind", { period });
      debtorsMessage = `<div class="alert alert-success">Напоминание отправлено. Получили родителей: ${escapeHtml(res.sent)}.</div>`;
    } catch (e) {
      // 429 — уже напоминали недавно: это не ошибка, а подсказка
      debtorsMessage = `<div class="alert ${e.status === 429 ? "alert-info" : "alert-error"}">${escapeHtml(e.message)}</div>`;
    }
    renderDebtorsBox(box, period, list, error);
  });
}

function renderChildrenList() {
  const list = document.getElementById("children-list");
  const counter = document.getElementById("children-count");
  if (!list || !counter) return;
  const total = ADMIN_STATE.children.length;
  const shown = filteredChildren();
  counter.textContent = `Показано ${shown.length} из ${total}`;
  list.innerHTML = "";
  if (total === 0) {
    list.innerHTML = '<div class="empty-state">Пока нет ни одного ребёнка. Зачислите заявку во вкладке «Заявки» или нажмите «+ Добавить ребёнка».</div>';
    return;
  }
  if (shown.length === 0) {
    list.innerHTML = '<div class="empty-state">Никого не нашли — измените поиск или фильтры.</div>';
    return;
  }
  shown.forEach((child) => list.appendChild(childCardElement(child)));
}

function childCardElement(child) {
  const group = groupById(child.groupId);
  const branch = group ? branchById(group.branchId) : null;
  const parent = child.parentUserId ? userById(child.parentUserId) : null;
  const isOpen = childrenOpenId === child.id;
  const childPayments = ADMIN_STATE.payments.filter((p) => p.childId === child.id).sort((a, b) => (a.period < b.period ? 1 : -1));
  const childInfo = [formatDobRu(child.dob), child.gender].filter(Boolean).join(" · ");

  const card = document.createElement("div");
  card.className = "app-card child-card";
  card.innerHTML = `
    <div class="app-card-head">
      <span class="num display" style="font-size:15px">${escapeHtml(child.fio)}</span>
      ${
        group
          ? `<span class="meta">${escapeHtml(group.name)}${branch ? " · " + escapeHtml(branch.name) : ""}</span>`
          : '<span class="badge badge-nogroup">без группы</span>'
      }
    </div>
    <div class="card-foot">
      ${childInfo ? `<div class="foot-row"><span class="label">Ребёнок</span><span class="foot-value">${escapeHtml(childInfo)}</span></div>` : ""}
      <div class="foot-row">
        <span class="label">Родитель</span>
        <span class="foot-value">
          ${escapeHtml(child.parentFio || "—")}
          ${child.phone ? ` · <a href="${escapeHtml(telHref(child.phone))}">${escapeHtml(child.phone)}</a>` : ""}
          ${child.email ? ` · ${escapeHtml(child.email)}` : ""}
        </span>
      </div>
      <div class="foot-row">
        <span class="label">Аккаунт</span>
        <span class="foot-value">${
          parent
            ? `<span class="badge badge-paid">есть</span> <b>${escapeHtml(parent.username)}</b>${parent.fio ? " · " + escapeHtml(parent.fio) : ""}`
            : '<span class="badge badge-unpaid">не создан</span>'
        }</span>
      </div>
      <div class="foot-row child-actions">
        <button class="btn btn-outline-dark btn-sm" data-role="edit-child">Изменить</button>
        <button class="btn btn-outline-dark btn-sm" data-role="move-child">Перевести в группу</button>
        <button class="btn btn-outline-dark btn-sm" data-role="toggle-payments">${isOpen ? "Скрыть оплату" : "Оплата и посещаемость"}</button>
        <button class="btn btn-outline-dark btn-sm" data-role="child-notes">Заметки</button>
        ${!child.parentUserId ? '<button class="btn btn-outline-dark btn-sm" data-role="create-parent">Создать аккаунт родителя</button>' : ""}
        <button class="btn btn-outline-dark btn-sm" data-role="delete-child">Удалить</button>
      </div>
      ${isOpen ? `
        <div style="margin-top:14px">
          <h4 style="font-size:13.5px;margin:0 0 8px">Оплата по месяцам</h4>
          ${childPayments.length ? `
            <div class="table-scroll">
              <table class="simple-table" style="margin-bottom:14px">
                <thead><tr><th>Период</th><th>Сумма</th><th>Статус</th><th>Комментарий</th></tr></thead>
                <tbody>
                  ${childPayments.map((p) => `
                    <tr>
                      <td>${escapeHtml(periodLabelAdmin(p.period))}</td>
                      <td>${p.amount ? escapeHtml(p.amount) + " ₽" : "—"}</td>
                      <td><span class="badge ${PAYMENT_STATUS_CLASS[p.status] || ""}">${escapeHtml(p.status)}</span></td>
                      <td>${escapeHtml(p.note || "—")}</td>
                    </tr>`).join("")}
                </tbody>
              </table>
            </div>` : '<div class="side-note" style="margin-bottom:14px">Оплат ещё не зафиксировано.</div>'}
          <button class="btn btn-red btn-sm" data-role="add-payment">Добавить / изменить оплату</button>

          <h4 style="font-size:13.5px;margin:18px 0 8px">Посещаемость</h4>
          <div data-role="attendance-history"><div class="side-note">Загружаем…</div></div>
        </div>
      ` : ""}
    </div>
  `;

  card.querySelector('[data-role="edit-child"]').addEventListener("click", () => openChildModal(child));
  card.querySelector('[data-role="move-child"]').addEventListener("click", () => openMoveChildModal(child));
  card.querySelector('[data-role="delete-child"]').addEventListener("click", () => openDeleteChildModal(child));
  card.querySelector('[data-role="child-notes"]').addEventListener("click", () => openChildNotesModal(child, ADMIN_STATE.user));
  const createParentBtn = card.querySelector('[data-role="create-parent"]');
  if (createParentBtn) createParentBtn.addEventListener("click", () => openParentAccountModal(child));
  card.querySelector('[data-role="toggle-payments"]').addEventListener("click", () => {
    childrenOpenId = isOpen ? null : child.id;
    renderChildrenList();
  });
  const addPaymentBtn = card.querySelector('[data-role="add-payment"]');
  if (addPaymentBtn) addPaymentBtn.addEventListener("click", () => openPaymentModal(child));
  if (isOpen) loadChildAttendanceHistory(child.id, card.querySelector('[data-role="attendance-history"]'));
  return card;
}

// Добавление (child = null) или редактирование ребёнка.
// opts.groupId — предвыбранная группа; opts.onDone(child) / opts.onCancel() — куда вернуться после модалки.
function openChildModal(child, opts) {
  opts = opts || {};
  const isNew = !child;
  const c = child || { fio: "", dob: "", gender: "", phone: "", parentFio: "", email: "", groupId: opts.groupId || "", parentUserId: "" };
  const genderOptions = CHILD_GENDERS.slice();
  if (c.gender && !genderOptions.includes(c.gender)) genderOptions.push(c.gender); // старое значение из заявки не теряем

  showModal(`
    <h3 style="margin-top:0">${isNew ? "Новый ребёнок" : "Изменить данные ребёнка"}</h3>
    <div id="child-error"></div>
    <div class="field"><label for="ch-fio">ФИО ребёнка *</label><input type="text" id="ch-fio" maxlength="120" value="${escapeHtml(c.fio)}" /></div>
    <div class="grid-2">
      <div class="field"><label for="ch-dob">Дата рождения</label><input type="date" id="ch-dob" value="${escapeHtml(c.dob || "")}" max="${escapeHtml(adminTodayIso())}" /></div>
      <div class="field">
        <label for="ch-gender">Пол</label>
        <select id="ch-gender">
          <option value="" ${!c.gender ? "selected" : ""}>—</option>
          ${genderOptions.map((gn) => `<option value="${escapeHtml(gn)}" ${gn === c.gender ? "selected" : ""}>${escapeHtml(gn)}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="field">
      <label for="ch-group">Группа</label>
      ${groupSelectHtml("ch-group", c.groupId)}
    </div>
    <div class="field"><label for="ch-parent-fio">ФИО родителя</label><input type="text" id="ch-parent-fio" maxlength="120" value="${escapeHtml(c.parentFio || "")}" /></div>
    <div class="grid-2">
      <div class="field"><label for="ch-phone">Телефон</label><input type="tel" id="ch-phone" maxlength="25" value="${escapeHtml(c.phone || "")}" placeholder="+7 900 000-00-00" /></div>
      <div class="field"><label for="ch-email">Email</label><input type="email" id="ch-email" maxlength="200" value="${escapeHtml(c.email || "")}" /></div>
    </div>
    <div class="field">
      <label for="ch-parent-user">Родительский аккаунт</label>
      <select id="ch-parent-user">${parentAccountOptionsHtml(c.parentUserId)}</select>
      <div class="side-note">Через аккаунт родитель видит расписание, оплату и посещаемость. Нет аккаунта — после сохранения нажмите «Создать аккаунт родителя» в карточке ребёнка.</div>
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="ch-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="ch-save">${isNew ? "Добавить" : "Сохранить"}</button>
    </div>
  `, { maxWidth: "560px" });

  document.getElementById("ch-cancel").addEventListener("click", () => {
    closeModal();
    if (opts.onCancel) opts.onCancel();
  });
  document.getElementById("ch-save").addEventListener("click", async () => {
    const errorBox = document.getElementById("child-error");
    errorBox.innerHTML = "";
    const payload = {
      fio: document.getElementById("ch-fio").value.trim(),
      dob: document.getElementById("ch-dob").value,
      gender: document.getElementById("ch-gender").value,
      groupId: document.getElementById("ch-group").value,
      parentFio: document.getElementById("ch-parent-fio").value.trim(),
      phone: document.getElementById("ch-phone").value.trim(),
      email: document.getElementById("ch-email").value.trim(),
      parentUserId: document.getElementById("ch-parent-user").value,
    };
    let problem = "";
    if (!payload.fio) problem = "Укажите ФИО ребёнка.";
    else if (payload.phone && !CHILD_PHONE_RE.test(payload.phone)) problem = "Телефон указан неверно — только цифры, пробелы, скобки, дефис и «+».";
    else if (payload.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) problem = "Email указан неверно.";
    if (problem) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(problem)}</div>`;
      return;
    }
    const saveBtn = document.getElementById("ch-save");
    saveBtn.disabled = true;
    let saved;
    try {
      saved = isNew ? await api.post("/children", payload) : await api.patch(`/children/${encodeURIComponent(child.id)}`, payload);
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      saveBtn.disabled = false;
      return;
    }
    closeModal();
    try {
      await loadAll();
    } catch (e) { /* покажем то, что есть */ }
    // новый ребёнок не должен «пропасть» из-за активных фильтров
    if (isNew && ADMIN_STATE.currentTab === "children" && !filteredChildren().some((x) => x.id === saved.id)) {
      childrenSearch = "";
      childrenBranchFilter = "";
      childrenGroupFilter = "";
    }
    renderTab();
    if (opts.onDone) opts.onDone(saved);
  });
}

function openMoveChildModal(child) {
  showModal(`
    <h3 style="margin-top:0">Перевести в группу</h3>
    <p style="margin:0 0 14px;font-size:14px"><b>${escapeHtml(child.fio)}</b><br/><span class="side-note">Сейчас: ${escapeHtml(groupPlaceText(child.groupId))}</span></p>
    <div id="move-error"></div>
    <div class="field">
      <label for="move-group">Новая группа</label>
      ${groupSelectHtml("move-group", child.groupId)}
      <div class="side-note">История оплат и посещаемости ребёнка сохранится.</div>
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="move-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="move-save">Перевести</button>
    </div>
  `);
  document.getElementById("move-cancel").addEventListener("click", closeModal);
  document.getElementById("move-save").addEventListener("click", async () => {
    const groupId = document.getElementById("move-group").value;
    const errorBox = document.getElementById("move-error");
    if (groupId === (child.groupId || "")) { closeModal(); return; }
    const btn = document.getElementById("move-save");
    btn.disabled = true;
    try {
      await api.patch(`/children/${encodeURIComponent(child.id)}`, { groupId });
      closeModal();
      await refreshAndRender();
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      btn.disabled = false;
    }
  });
}

function openDeleteChildModal(child, opts) {
  opts = opts || {};
  const paymentsCount = ADMIN_STATE.payments.filter((p) => p.childId === child.id).length;
  showModal(`
    <h3 style="margin-top:0">Удалить ребёнка?</h3>
    <div id="del-child-error"></div>
    <p style="font-size:14px;margin:0 0 12px"><b>${escapeHtml(child.fio)}</b> — ${escapeHtml(groupPlaceText(child.groupId))}</p>
    <div class="alert alert-error">
      Вместе с ребёнком безвозвратно удалятся все его оплаты${paymentsCount ? ` (записей: ${paymentsCount})` : ""} и отметки посещаемости.
      Если ребёнок просто перешёл в другую группу — используйте «Перевести в группу».
    </div>
    <div class="side-note">Аккаунт родителя и заявка с сайта не удаляются.</div>
    <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="del-child-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="del-child-confirm">Удалить</button>
    </div>
  `);
  document.getElementById("del-child-cancel").addEventListener("click", closeModal);
  document.getElementById("del-child-confirm").addEventListener("click", async () => {
    const btn = document.getElementById("del-child-confirm");
    btn.disabled = true;
    try {
      await api.del(`/children/${encodeURIComponent(child.id)}`);
      if (childrenOpenId === child.id) childrenOpenId = null;
      closeModal();
      await refreshAndRender();
    } catch (err) {
      document.getElementById("del-child-error").innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      btn.disabled = false;
    }
  });
}

function normalizePhoneDigits(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}

function openParentAccountModal(child) {
  const childPhone = normalizePhoneDigits(child.phone);
  const samePhoneParent = childPhone
    ? ADMIN_STATE.users.find((u) => u.role === "parent" && u.phone && normalizePhoneDigits(u.phone) === childPhone)
    : null;

  showModal(`
    <h3 style="margin-top:0">Аккаунт родителя</h3>
    <p style="margin:0 0 14px;font-size:14px">Для ребёнка <b>${escapeHtml(child.fio)}</b>. ФИО и телефон родителя возьмутся из карточки ребёнка${child.parentFio ? ` (${escapeHtml(child.parentFio)})` : ""}.</p>
    <div id="pa-error"></div>
    ${
      samePhoneParent
        ? `<div class="alert alert-info">
             У родителя с таким телефоном уже есть аккаунт <b>${escapeHtml(samePhoneParent.username)}</b>${samePhoneParent.fio ? ` (${escapeHtml(samePhoneParent.fio)})` : ""}.
             Возможно, лучше привязать ребёнка к нему.
             <div style="margin-top:10px"><button class="btn btn-outline-dark btn-sm" id="pa-link-existing">Привязать к ${escapeHtml(samePhoneParent.username)}</button></div>
           </div>`
        : ""
    }
    <div class="field">
      <label for="pa-username">Логин родителя</label>
      <input type="text" id="pa-username" maxlength="50" value="${escapeHtml(suggestUsername(child))}" autocomplete="off" />
      <div class="side-note">${escapeHtml(USERNAME_HINT)}</div>
    </div>
    <div class="field">
      <label for="pa-password">Пароль</label>
      <input type="text" id="pa-password" maxlength="128" value="${escapeHtml(suggestPassword())}" autocomplete="off" />
      <div class="side-note">Минимум 8 символов, не только цифры.</div>
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="pa-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="pa-save">Создать аккаунт</button>
    </div>
  `);

  document.getElementById("pa-cancel").addEventListener("click", closeModal);
  const linkBtn = document.getElementById("pa-link-existing");
  if (linkBtn) {
    linkBtn.addEventListener("click", async () => {
      linkBtn.disabled = true;
      try {
        await api.patch(`/children/${encodeURIComponent(child.id)}`, { parentUserId: samePhoneParent.id });
        closeModal();
        await refreshAndRender();
      } catch (err) {
        document.getElementById("pa-error").innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        linkBtn.disabled = false;
      }
    });
  }
  document.getElementById("pa-save").addEventListener("click", async () => {
    const errorBox = document.getElementById("pa-error");
    errorBox.innerHTML = "";
    const username = document.getElementById("pa-username").value.trim();
    const password = document.getElementById("pa-password").value;
    if (!USERNAME_RE.test(username)) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(USERNAME_HINT)}</div>`;
      return;
    }
    const pwProblem = passwordProblem(password);
    if (pwProblem) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(pwProblem)}</div>`;
      return;
    }
    const btn = document.getElementById("pa-save");
    btn.disabled = true;
    let result;
    try {
      result = await api.post(`/children/${encodeURIComponent(child.id)}/parent-account`, { username, password });
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      btn.disabled = false;
      return;
    }
    showModal(`
      <h3 style="margin-top:0">Аккаунт создан</h3>
      <p>Передайте родителю данные для входа в личный кабинет — пароль показывается только сейчас:</p>
      <div class="alert alert-success">
        Логин: <b>${escapeHtml(result.username)}</b><br/>
        Пароль: <b>${escapeHtml(result.password)}</b>
      </div>
      <button class="btn btn-red btn-sm" id="pa-done">Понятно</button>
    `);
    document.getElementById("pa-done").addEventListener("click", closeModal);
    try { await refreshAndRender(); } catch (e) { /* данные обновятся при следующем действии */ }
  });
}

/* ---------------- состав группы (вкладка «Филиалы и группы») ---------------- */

function openGroupRosterModal(groupRef, messageHtml) {
  const group = groupById(groupRef.id);
  if (!group) {
    showModal('<div class="alert alert-error">Группа не найдена — возможно, её удалили.</div><button class="btn btn-red btn-sm" id="roster-close">Закрыть</button>');
    document.getElementById("roster-close").addEventListener("click", closeModal);
    return;
  }
  const branch = branchById(group.branchId);
  const roster = ADMIN_STATE.children.filter((c) => c.groupId === group.id);

  showModal(`
    <h3 style="margin:0 0 2px">Состав группы «${escapeHtml(group.name)}»</h3>
    <div class="side-note" style="margin-bottom:14px">${escapeHtml(branch ? branch.name : "филиал не указан")} · детей: ${roster.length}</div>
    <div id="roster-msg">${messageHtml || ""}</div>
    ${
      roster.length
        ? `<div class="side-note" style="margin-bottom:4px">Чтобы перевести ребёнка, выберите другую группу в списке справа — изменение сохраняется сразу.</div>` +
          roster
            .map(
              (c) => `
          <div class="roster-row">
            <div class="roster-who">
              <b>${escapeHtml(c.fio)}</b>
              <div class="side-note">${escapeHtml(c.parentFio || "родитель не указан")}${c.phone ? ` · <a href="${escapeHtml(telHref(c.phone))}">${escapeHtml(c.phone)}</a>` : ""}</div>
            </div>
            ${groupSelectHtml("", group.id, `data-move-child="${escapeHtml(c.id)}" aria-label="Группа для ${escapeHtml(c.fio)}"`)}
          </div>`
            )
            .join("")
        : '<div class="empty-state" style="padding:24px 10px">В группе пока нет детей.</div>'
    }
    <div style="display:flex;gap:10px;justify-content:space-between;flex-wrap:wrap;margin-top:18px">
      <button class="btn btn-red btn-sm" id="roster-add">+ Добавить ребёнка в эту группу</button>
      <button class="btn btn-outline-dark btn-sm" id="roster-close">Закрыть</button>
    </div>
  `, { maxWidth: "640px" });

  const reopen = (msg) => openGroupRosterModal(group, msg);
  document.getElementById("roster-close").addEventListener("click", closeModal);
  document.getElementById("roster-add").addEventListener("click", () => {
    openChildModal(null, {
      groupId: group.id,
      onDone: (saved) => reopen(`<div class="alert alert-success">${escapeHtml(saved.fio)} добавлен(а) в группу.</div>`),
      onCancel: () => reopen(""),
    });
  });
  document.querySelectorAll("[data-move-child]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const child = ADMIN_STATE.children.find((c) => c.id === sel.getAttribute("data-move-child"));
      if (!child) return;
      const groupId = sel.value;
      document.querySelectorAll("[data-move-child]").forEach((s) => (s.disabled = true));
      try {
        await api.patch(`/children/${encodeURIComponent(child.id)}`, { groupId });
        await refreshAndRender();
        reopen(`<div class="alert alert-success">${escapeHtml(child.fio)}: ${escapeHtml(groupId ? "переведён(а) в группу " + groupPlaceText(groupId) : "убран(а) из группы")}.</div>`);
      } catch (err) {
        reopen(`<div class="alert alert-error">${escapeHtml(err.message)}</div>`);
      }
    });
  });
}

async function loadChildAttendanceHistory(childId, box) {
  let history = [];
  try {
    history = await api.get(`/attendance/child/${childId}`);
  } catch (e) {
    box.innerHTML = '<div class="side-note">Не удалось загрузить.</div>';
    return;
  }
  if (history.length === 0) {
    box.innerHTML = '<div class="side-note">Пока нет отметок о посещаемости.</div>';
    return;
  }
  const presentTotal = history.filter((h) => h.present).length;
  box.innerHTML = `
    <div class="side-note" style="margin-bottom:8px">Посещено ${presentTotal} из ${history.length} занятий</div>
    ${history.slice(0, 10).map((h) => `<div class="list-line"><span>${escapeHtml(h.date)}</span><span class="badge ${h.present ? "badge-paid" : "badge-unpaid"}">${h.present ? "Был(а)" : "Не был(а)"}</span></div>`).join("")}
  `;
}

function openPaymentModal(child) {
  const existing = ADMIN_STATE.payments.find((p) => p.childId === child.id && p.period === currentPeriod());
  showModal(`
    <h3 style="margin-top:0">Оплата — ${escapeHtml(child.fio)}</h3>
    <div id="payment-error"></div>
    <div class="field">
      <label>Период (год-месяц)</label>
      <input type="month" id="payment-period" value="${existing ? existing.period : currentPeriod()}" />
    </div>
    <div class="field">
      <label>Сумма, ₽</label>
      <input type="number" id="payment-amount" value="${existing ? existing.amount : ""}" min="0" />
    </div>
    <div class="field">
      <label>Статус</label>
      <select id="payment-status">
        ${PAYMENT_STATUS_LIST.map((s) => `<option value="${s}" ${existing && existing.status === s ? "selected" : ""}>${s}</option>`).join("")}
      </select>
    </div>
    <div class="field">
      <label>Комментарий</label>
      <input type="text" id="payment-note" value="${existing ? escapeHtml(existing.note || "") : ""}" placeholder="напр. «наличными»" />
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="payment-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="payment-save">Сохранить</button>
    </div>
  `);
  document.getElementById("payment-cancel").addEventListener("click", closeModal);
  document.getElementById("payment-save").addEventListener("click", async () => {
    const errorBox = document.getElementById("payment-error");
    const period = document.getElementById("payment-period").value;
    const amount = parseFloat(document.getElementById("payment-amount").value) || 0;
    const status = document.getElementById("payment-status").value;
    const note = document.getElementById("payment-note").value.trim();
    if (!period) {
      errorBox.innerHTML = '<div class="alert alert-error">Укажите период.</div>';
      return;
    }
    try {
      await api.post("/payments", { childId: child.id, period, amount, status, note });
      closeModal();
      await refreshAndRender();
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  });
}

/* ================================================================ Цены и программы */

function renderPricingTab(root) {
  const programs = ADMIN_STATE.programs.slice().sort((a, b) => (a.order || 0) - (b.order || 0));

  root.innerHTML = `
    <div class="toolbar">
      <span class="side-note">Эти карточки родители видят на сайте в разделе «Цены».</span>
      <button class="btn btn-red btn-sm" id="add-program-btn" style="margin-left:auto">+ Добавить программу</button>
    </div>
    <div id="programs-list"></div>
  `;

  document.getElementById("add-program-btn").addEventListener("click", () => openProgramModal(null));

  const list = document.getElementById("programs-list");
  if (programs.length === 0) {
    list.innerHTML = '<div class="empty-state">Программ пока нет — добавьте первую.</div>';
    return;
  }

  programs.forEach((p, idx) => {
    const card = document.createElement("div");
    card.className = "app-card";
    card.innerHTML = `
      <div class="app-card-head">
        <span class="num display" style="font-size:15px">${escapeHtml(p.title)}</span>
        <span class="meta">${escapeHtml(p.ageRange || "")}</span>
      </div>
      <div class="card-foot">
        <div class="foot-row">
          <span class="label">Цена</span>
          <span style="padding-top:8px;font-size:15px;font-weight:700">${p.price ? p.price + " ₽" : "—"} <span style="font-weight:400;color:var(--muted);font-size:13px">${escapeHtml(p.period || "")}</span></span>
        </div>
        ${p.description ? `<div class="foot-row"><span class="label">Описание</span><span style="padding-top:8px;font-size:13.5px">${escapeHtml(p.description)}</span></div>` : ""}
        ${p.features && p.features.length ? `<div class="foot-row"><span class="label">Входит</span><span style="padding-top:8px;font-size:13.5px">${p.features.map(escapeHtml).join(" · ")}</span></div>` : ""}
        <div class="foot-row">
          <span class="label">Порядок</span>
          <button class="btn btn-outline-dark btn-sm" data-role="move-up" ${idx === 0 ? "disabled" : ""}>▲ Выше</button>
          <button class="btn btn-outline-dark btn-sm" data-role="move-down" ${idx === programs.length - 1 ? "disabled" : ""}>▼ Ниже</button>
          <button class="btn btn-outline-dark btn-sm" data-role="edit-program" style="margin-left:auto">Изменить</button>
          <button class="btn btn-outline-dark btn-sm" data-role="del-program">Удалить</button>
        </div>
      </div>
    `;
    card.querySelector('[data-role="edit-program"]').addEventListener("click", () => openProgramModal(p));
    card.querySelector('[data-role="del-program"]').addEventListener("click", async () => {
      if (!confirm(`Удалить программу «${p.title}»?`)) return;
      try {
        await api.del(`/programs/${p.id}`);
        await refreshAndRender();
      } catch (e) { alert(e.message); }
    });
    const upBtn = card.querySelector('[data-role="move-up"]');
    const downBtn = card.querySelector('[data-role="move-down"]');
    if (!upBtn.disabled) {
      upBtn.addEventListener("click", async () => {
        const other = programs[idx - 1];
        try {
          await Promise.all([
            api.patch(`/programs/${p.id}`, { order: other.order }),
            api.patch(`/programs/${other.id}`, { order: p.order }),
          ]);
          await refreshAndRender();
        } catch (e) { alert(e.message); }
      });
    }
    if (!downBtn.disabled) {
      downBtn.addEventListener("click", async () => {
        const other = programs[idx + 1];
        try {
          await Promise.all([
            api.patch(`/programs/${p.id}`, { order: other.order }),
            api.patch(`/programs/${other.id}`, { order: p.order }),
          ]);
          await refreshAndRender();
        } catch (e) { alert(e.message); }
      });
    }
    list.appendChild(card);
  });
}

function openProgramModal(program) {
  const isNew = !program;
  let title = program ? program.title : "";
  let ageRange = program ? program.ageRange : "";
  let price = program ? program.price : "";
  let period = program ? program.period : "в месяц";
  let description = program ? program.description : "";
  let features = program && program.features ? program.features.slice() : [];

  function renderBody() {
    showModal(`
      <h3 style="margin-top:0">${isNew ? "Новая программа" : "Изменить программу"}</h3>
      <div id="prog-error"></div>
      <div class="field"><label>Название</label><input type="text" id="prog-title" value="${escapeHtml(title)}" placeholder="напр. Юниоры" /></div>
      <div class="grid-2">
        <div class="field"><label>Возраст</label><input type="text" id="prog-age" value="${escapeHtml(ageRange)}" placeholder="напр. 7–10 лет" /></div>
        <div class="field"><label>Цена, ₽</label><input type="number" id="prog-price" value="${price}" min="0" /></div>
      </div>
      <div class="field"><label>Период оплаты</label><input type="text" id="prog-period" value="${escapeHtml(period)}" /></div>
      <div class="field"><label>Короткое описание</label><textarea id="prog-desc" rows="2">${escapeHtml(description)}</textarea></div>
      <div class="field">
        <label>Что входит</label>
        <div id="prog-features"></div>
        <button class="btn btn-outline-dark btn-sm" id="prog-add-feature" style="margin-top:6px">+ Добавить пункт</button>
      </div>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px">
        <button class="btn btn-outline-dark btn-sm" id="prog-cancel">Отмена</button>
        <button class="btn btn-red btn-sm" id="prog-save">Сохранить</button>
      </div>
    `, { maxWidth: "560px" });

    document.getElementById("prog-title").addEventListener("input", (e) => (title = e.target.value));
    document.getElementById("prog-age").addEventListener("input", (e) => (ageRange = e.target.value));
    document.getElementById("prog-price").addEventListener("input", (e) => (price = e.target.value));
    document.getElementById("prog-period").addEventListener("input", (e) => (period = e.target.value));
    document.getElementById("prog-desc").addEventListener("input", (e) => (description = e.target.value));

    const featBox = document.getElementById("prog-features");
    featBox.innerHTML = features
      .map(
        (f, i) => `
      <div style="display:flex;gap:8px;margin-bottom:6px">
        <input type="text" data-feature="${i}" value="${escapeHtml(f)}" style="flex:1" />
        <button class="btn btn-outline-dark btn-sm" data-role="del-feature" data-i="${i}">✕</button>
      </div>`
      )
      .join("");
    featBox.querySelectorAll("[data-feature]").forEach((el) => {
      el.addEventListener("input", (e) => { features[+el.getAttribute("data-feature")] = e.target.value; });
    });
    featBox.querySelectorAll('[data-role="del-feature"]').forEach((el) => {
      el.addEventListener("click", () => {
        features.splice(+el.getAttribute("data-i"), 1);
        renderBody();
      });
    });
    document.getElementById("prog-add-feature").addEventListener("click", () => {
      features.push("");
      renderBody();
    });
    document.getElementById("prog-cancel").addEventListener("click", closeModal);
    document.getElementById("prog-save").addEventListener("click", async () => {
      const errorBox = document.getElementById("prog-error");
      if (!title.trim()) {
        errorBox.innerHTML = '<div class="alert alert-error">Укажите название программы.</div>';
        return;
      }
      const payload = {
        title: title.trim(),
        ageRange: ageRange.trim(),
        price: parseFloat(price) || 0,
        period: period.trim(),
        description: description.trim(),
        features: features.filter((f) => f && f.trim()),
      };
      try {
        if (isNew) {
          await api.post("/programs", payload);
        } else {
          await api.patch(`/programs/${program.id}`, payload);
        }
        closeModal();
        await refreshAndRender();
      } catch (err) {
        errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      }
    });
  }

  renderBody();
}

/* ================================================================ Филиалы и группы */

function renderOrgTab(root) {
  const trainers = ADMIN_STATE.users.filter((u) => u.role === "trainer");

  root.innerHTML = `
    <div class="two-col">
      <div class="panel">
        <h3 style="font-size:16px;margin-top:0">Филиалы</h3>
        <div id="branches-list"></div>
        <div style="margin-top:14px">
          <div class="field"><label>Название филиала</label><input type="text" id="new-branch-title" placeholder="напр. ФИЛИАЛ МБОУ СОШ №5" /></div>
          <div class="field"><label>Адрес</label><input type="text" id="new-branch-location" placeholder="напр. г. Видное, ул. Ленина, 5" /></div>
          <div class="field"><label>Расписание</label><textarea id="new-branch-schedule" rows="2" placeholder="Вторник/четверг: 1 группа 16:00-17:00"></textarea></div>
          <button class="btn btn-red btn-sm" id="add-branch-btn">Добавить филиал</button>
        </div>
      </div>

      <div class="panel">
        <h3 style="font-size:16px;margin-top:0">Группы</h3>
        <div id="groups-list"></div>
        <div style="margin-top:14px">
          <div class="field"><label>Название группы</label><input type="text" id="new-group-name" placeholder="напр. Дошкольники 6-7 лет" /></div>
          <div class="field">
            <label>Филиал</label>
            <select id="new-group-branch">
              ${ADMIN_STATE.branches.map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Тренер</label>
            <select id="new-group-trainer">
              <option value="">— без тренера —</option>
              ${trainers.map((t) => `<option value="${t.id}">${escapeHtml(t.fio || t.username)} (${escapeHtml(t.username)})</option>`).join("")}
            </select>
          </div>
          <button class="btn btn-red btn-sm" id="add-group-btn">Добавить группу</button>
        </div>
      </div>
    </div>
  `;

  const branchesList = document.getElementById("branches-list");
  if (ADMIN_STATE.branches.length === 0) {
    branchesList.innerHTML = '<div class="side-note">Филиалов пока нет.</div>';
  }
  ADMIN_STATE.branches.forEach((b) => {
    const row = document.createElement("div");
    row.className = "list-line org-line";
    row.innerHTML = `
      <span>${escapeHtml(b.name)}</span>
      <span style="display:flex;gap:6px;flex-shrink:0">
        <button class="btn btn-outline-dark btn-sm" data-role="edit-schedule">Расписание</button>
        <button class="btn btn-outline-dark btn-sm" data-role="del-branch">Удалить</button>
      </span>
    `;
    row.querySelector("[data-role=edit-schedule]").addEventListener("click", () => openBranchScheduleModal(b));
    row.querySelector("[data-role=del-branch]").addEventListener("click", async () => {
      if (!confirm(`Удалить филиал «${b.name}»?`)) return;
      try {
        await api.del(`/branches/${b.id}`);
        await refreshAndRender();
      } catch (e) { alert(e.message); }
    });
    branchesList.appendChild(row);
  });

  const groupsList = document.getElementById("groups-list");
  if (ADMIN_STATE.groups.length === 0) {
    groupsList.innerHTML = '<div class="side-note">Групп пока нет.</div>';
  }
  ADMIN_STATE.groups.forEach((g) => {
    const branch = branchById(g.branchId);
    const trainer = g.trainerId ? userById(g.trainerId) : null;
    const roster = ADMIN_STATE.children.filter((c) => c.groupId === g.id);

    const wrap = document.createElement("div");
    wrap.style.borderBottom = "1px solid var(--line)";
    wrap.style.paddingBottom = "8px";
    wrap.style.marginBottom = "8px";
    wrap.innerHTML = `
      <div class="list-line org-line" style="border-bottom:none">
        <span>
          <b>${escapeHtml(g.name)}</b> — ${escapeHtml(branch ? branch.name : "—")}<br/>
          <span class="side-note">Тренер: ${trainer ? escapeHtml(trainer.fio || trainer.username) : "не назначен"} · <b>детей: ${roster.length}</b></span>
          <div class="side-note">Занятия: ${slotsSummaryHtml(g.id)}</div>
        </span>
        <span style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;justify-content:flex-end">
          <button class="btn btn-outline-dark btn-sm" data-role="edit-slots">Занятия</button>
          <button class="btn btn-outline-dark btn-sm" data-role="edit-group">Изменить</button>
          <button class="btn btn-outline-dark btn-sm" data-role="roster">Состав (${roster.length})</button>
          <button class="btn btn-outline-dark btn-sm" data-role="del-group">Удалить</button>
        </span>
      </div>
    `;
    wrap.querySelector("[data-role=edit-group]").addEventListener("click", () => openEditGroupModal(g));
    wrap.querySelector("[data-role=edit-slots]").addEventListener("click", () => openSlotsModal(g));
    wrap.querySelector("[data-role=roster]").addEventListener("click", () => openGroupRosterModal(g));
    wrap.querySelector("[data-role=del-group]").addEventListener("click", async () => {
      if (!confirm(`Удалить группу «${g.name}»?`)) return;
      try {
        await api.del(`/groups/${g.id}`);
        await refreshAndRender();
      } catch (e) { alert(e.message); }
    });
    groupsList.appendChild(wrap);
  });

  loadMissingSlots();

  document.getElementById("add-branch-btn").addEventListener("click", async () => {
    const title = document.getElementById("new-branch-title").value.trim();
    const location = document.getElementById("new-branch-location").value.trim();
    const schedule = document.getElementById("new-branch-schedule").value.trim();
    if (!title) { alert("Укажите название филиала"); return; }
    try {
      await api.post("/branches", { title, location, schedule });
      await refreshAndRender();
    } catch (e) { alert(e.message); }
  });

  document.getElementById("add-group-btn").addEventListener("click", async () => {
    const name = document.getElementById("new-group-name").value.trim();
    const branchId = document.getElementById("new-group-branch").value;
    const trainerId = document.getElementById("new-group-trainer").value;
    if (!name || !branchId) { alert("Укажите название группы и филиал"); return; }
    try {
      await api.post("/groups", { name, branchId, trainerId });
      await refreshAndRender();
    } catch (e) { alert(e.message); }
  });
}

function openEditGroupModal(group) {
  const trainers = ADMIN_STATE.users.filter((u) => u.role === "trainer");
  showModal(`
    <h3 style="margin-top:0">Изменить группу</h3>
    <div id="edit-group-error"></div>
    <div class="field"><label>Название группы</label><input type="text" id="eg-name" value="${escapeHtml(group.name)}" /></div>
    <div class="field">
      <label>Филиал</label>
      <select id="eg-branch">
        ${ADMIN_STATE.branches.map((b) => `<option value="${b.id}" ${b.id === group.branchId ? "selected" : ""}>${escapeHtml(b.name)}</option>`).join("")}
      </select>
    </div>
    <div class="field">
      <label>Тренер</label>
      <select id="eg-trainer">
        <option value="" ${!group.trainerId ? "selected" : ""}>— без тренера —</option>
        ${trainers.map((t) => `<option value="${t.id}" ${t.id === group.trainerId ? "selected" : ""}>${escapeHtml(t.fio || t.username)} (${escapeHtml(t.username)})</option>`).join("")}
      </select>
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="eg-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="eg-save">Сохранить</button>
    </div>
  `);
  document.getElementById("eg-cancel").addEventListener("click", closeModal);
  document.getElementById("eg-save").addEventListener("click", async () => {
    const errorBox = document.getElementById("edit-group-error");
    const name = document.getElementById("eg-name").value.trim();
    const branchId = document.getElementById("eg-branch").value;
    const trainerId = document.getElementById("eg-trainer").value;
    if (!name) {
      errorBox.innerHTML = '<div class="alert alert-error">Укажите название группы.</div>';
      return;
    }
    try {
      await api.patch(`/groups/${group.id}`, { name, branchId, trainerId });
      closeModal();
      await refreshAndRender();
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  });
}

/* ---------------- регулярные занятия группы (слоты) ---------------- */

function slotText(slot) {
  let text = `${WEEKDAYS_SHORT[slot.weekday - 1] || "?"} ${slot.start}–${slot.end}`;
  if (slot.place) text += `, ${slot.place}`;
  if (slot.validFrom && slot.validTo) text += ` (с ${shortRuDate(slot.validFrom)} по ${shortRuDate(slot.validTo)})`;
  else if (slot.validFrom) text += ` (с ${shortRuDate(slot.validFrom)})`;
  else if (slot.validTo) text += ` (по ${shortRuDate(slot.validTo)})`;
  return text;
}

function slotsSummaryHtml(groupId) {
  const slots = ADMIN_STATE.slotsByGroup[groupId];
  if (!slots) return "загружаем…";
  if (slots.length === 0) return "не заданы";
  return slots.map((s) => escapeHtml(slotText(s))).join(" · ");
}

async function reloadGroupSlots(groupId) {
  ADMIN_STATE.slotsByGroup[groupId] = await api.get(`/groups/${encodeURIComponent(groupId)}/slots`);
}

let slotsLoading = false;
async function loadMissingSlots() {
  if (slotsLoading) return;
  const missing = ADMIN_STATE.groups.filter((g) => !ADMIN_STATE.slotsByGroup[g.id]);
  if (missing.length === 0) return;
  slotsLoading = true;
  try {
    await Promise.all(missing.map((g) => reloadGroupSlots(g.id).catch(() => { ADMIN_STATE.slotsByGroup[g.id] = []; })));
  } finally {
    slotsLoading = false;
  }
  if (ADMIN_STATE.currentTab === "org") renderOrgTab(document.getElementById("tab-content"));
}

function openSlotsModal(group) {
  const branch = branchById(group.branchId);
  let editing = null; // слот, который сейчас редактируется (null — добавление нового)
  let messageHtml = "";

  function rerenderOrg() {
    if (ADMIN_STATE.currentTab === "org") renderOrgTab(document.getElementById("tab-content"));
  }

  async function renderBody() {
    if (!ADMIN_STATE.slotsByGroup[group.id]) {
      showModal('<div class="empty-state">Загружаем расписание группы…</div>', { maxWidth: "620px" });
      try {
        await reloadGroupSlots(group.id);
      } catch (e) {
        showModal(`<div class="alert alert-error">${escapeHtml(e.message)}</div><button class="btn btn-red btn-sm" id="slots-close">Закрыть</button>`);
        document.getElementById("slots-close").addEventListener("click", closeModal);
        return;
      }
    }
    const slots = ADMIN_STATE.slotsByGroup[group.id];
    const f = editing || { weekday: 2, start: "18:00", end: "19:00", place: "", validFrom: "", validTo: "" };

    showModal(`
      <h3 style="margin-top:0;margin-bottom:2px">Занятия группы «${escapeHtml(group.name)}»</h3>
      <div class="side-note" style="margin-bottom:14px">${escapeHtml(branch ? branch.name : "")} · регулярное расписание по дням недели</div>
      <div id="slots-error">${messageHtml}</div>
      ${
        slots.length
          ? slots
              .map(
                (s) => `
          <div class="list-line">
            <span>${escapeHtml(slotText(s))}</span>
            <span style="display:flex;gap:6px;flex-shrink:0">
              <button class="btn btn-outline-dark btn-sm" data-slot-edit="${escapeHtml(s.id)}">Изменить</button>
              <button class="btn btn-outline-dark btn-sm" data-slot-del="${escapeHtml(s.id)}">Удалить</button>
            </span>
          </div>`
              )
              .join("")
          : '<div class="side-note">Регулярных занятий пока нет — добавьте первое ниже.</div>'
      }
      <h4 style="font-size:14px;margin:20px 0 10px">${editing ? "Изменить занятие" : "Добавить занятие"}</h4>
      <div class="grid-2">
        <div class="field">
          <label>День недели</label>
          <select id="slot-weekday">
            ${WEEKDAYS_FULL.map((name, i) => `<option value="${i + 1}" ${Number(f.weekday) === i + 1 ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>Место (необязательно)</label><input type="text" id="slot-place" maxlength="200" value="${escapeHtml(f.place || "")}" placeholder="по умолчанию — адрес филиала" /></div>
        <div class="field"><label>Начало</label><input type="time" id="slot-start" value="${escapeHtml(f.start)}" /></div>
        <div class="field"><label>Конец</label><input type="time" id="slot-end" value="${escapeHtml(f.end)}" /></div>
        <div class="field"><label>Действует с (необязательно)</label><input type="date" id="slot-from" value="${escapeHtml(f.validFrom || "")}" /></div>
        <div class="field"><label>Действует по (необязательно)</label><input type="date" id="slot-to" value="${escapeHtml(f.validTo || "")}" /></div>
      </div>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:8px">
        <button class="btn btn-outline-dark btn-sm" id="slots-close">Закрыть</button>
        ${editing ? '<button class="btn btn-outline-dark btn-sm" id="slot-cancel-edit">Не менять</button>' : ""}
        <button class="btn btn-red btn-sm" id="slot-save">${editing ? "Сохранить" : "Добавить"}</button>
      </div>
    `, { maxWidth: "620px" });

    document.getElementById("slots-close").addEventListener("click", closeModal);
    const cancelEdit = document.getElementById("slot-cancel-edit");
    if (cancelEdit) cancelEdit.addEventListener("click", () => { editing = null; messageHtml = ""; renderBody(); });

    document.querySelectorAll("[data-slot-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editing = slots.find((s) => s.id === btn.getAttribute("data-slot-edit")) || null;
        messageHtml = "";
        renderBody();
      });
    });
    document.querySelectorAll("[data-slot-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const slot = slots.find((s) => s.id === btn.getAttribute("data-slot-del"));
        if (!slot || !confirm(`Удалить занятие «${slotText(slot)}»? Отмены и переносы этого занятия тоже пропадут.`)) return;
        try {
          await api.del(`/slots/${encodeURIComponent(slot.id)}`);
          if (editing && editing.id === slot.id) editing = null;
          messageHtml = '<div class="alert alert-success">Занятие удалено.</div>';
          await reloadGroupSlots(group.id);
        } catch (e) {
          messageHtml = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
        }
        renderBody();
        rerenderOrg();
      });
    });

    document.getElementById("slot-save").addEventListener("click", async () => {
      const body = {
        weekday: parseInt(document.getElementById("slot-weekday").value, 10),
        start: document.getElementById("slot-start").value,
        end: document.getElementById("slot-end").value,
        place: document.getElementById("slot-place").value.trim(),
        validFrom: document.getElementById("slot-from").value,
        validTo: document.getElementById("slot-to").value,
      };
      const errorBox = document.getElementById("slots-error");
      if (!body.start || !body.end) {
        errorBox.innerHTML = '<div class="alert alert-error">Укажите время начала и окончания.</div>';
        return;
      }
      if (body.end <= body.start) {
        errorBox.innerHTML = '<div class="alert alert-error">Время окончания должно быть позже начала.</div>';
        return;
      }
      if (body.validFrom && body.validTo && body.validTo < body.validFrom) {
        errorBox.innerHTML = '<div class="alert alert-error">Дата «по» раньше даты «с».</div>';
        return;
      }
      const saveBtn = document.getElementById("slot-save");
      saveBtn.disabled = true;
      try {
        if (editing) await api.patch(`/slots/${encodeURIComponent(editing.id)}`, body);
        else await api.post(`/groups/${encodeURIComponent(group.id)}/slots`, body);
        editing = null;
        messageHtml = '<div class="alert alert-success">Сохранено.</div>';
        await reloadGroupSlots(group.id);
      } catch (e) {
        errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
        saveBtn.disabled = false;
        return;
      }
      renderBody();
      rerenderOrg();
    });
  }

  renderBody();
}

/* ---------------- редактор расписания филиала ---------------- */

// "Вторник/четверг\n2 группа - 14:05-15:05\n3 группа - 15:10-16:10"
// -> [{ days: "Вторник/четверг", slots: [{label:"2 группа", start:"14:05", end:"15:05"}, ...] }, ...]
function parseScheduleText(text) {
  const lines = String(text || "").split("\n").map((l) => l.trim());
  const slotRe = /^(.+?)\s*-\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/;
  const blocks = [];
  let current = null;
  lines.forEach((line) => {
    if (!line) return;
    const m = line.match(slotRe);
    if (m && current) {
      current.slots.push({ label: m[1].trim(), start: m[2], end: m[3] });
    } else {
      current = { days: line, slots: [] };
      blocks.push(current);
    }
  });
  if (blocks.length === 0) blocks.push({ days: "", slots: [] });
  return blocks;
}

function serializeSchedule(blocks) {
  return blocks
    .map((b) => {
      const slotLines = b.slots
        .filter((s) => s.label && s.start && s.end)
        .map((s) => `${s.label} - ${s.start}-${s.end}`);
      return [b.days.trim(), ...slotLines].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n");
}

function openBranchScheduleModal(branch) {
  let blocks = parseScheduleText(branch.schedule);
  let title = branch.title;
  let location = branch.location;

  function renderBody() {
    showModal(`
      <h3 style="margin-top:0">Расписание — ${escapeHtml(branch.name)}</h3>
      <div id="sched-error"></div>
      <div class="grid-2">
        <div class="field"><label>Название филиала</label><input type="text" id="sched-title" value="${escapeHtml(title)}" /></div>
        <div class="field"><label>Адрес</label><input type="text" id="sched-location" value="${escapeHtml(location)}" /></div>
      </div>
      <div id="sched-blocks"></div>
      <button class="btn btn-outline-dark btn-sm" id="sched-add-block" style="margin-top:6px">+ Добавить дни занятий</button>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:20px">
        <button class="btn btn-outline-dark btn-sm" id="sched-cancel">Отмена</button>
        <button class="btn btn-red btn-sm" id="sched-save">Сохранить</button>
      </div>
    `, { maxWidth: "640px" });

    const blocksBox = document.getElementById("sched-blocks");
    blocksBox.innerHTML = blocks
      .map(
        (b, bi) => `
      <div style="border:1px solid var(--line);padding:12px;margin-top:12px">
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
          <input type="text" data-days="${bi}" value="${escapeHtml(b.days)}" placeholder="напр. Вторник/четверг" style="flex:1" />
          <button class="btn btn-outline-dark btn-sm" data-role="del-block" data-bi="${bi}">Удалить дни</button>
        </div>
        ${b.slots
          .map(
            (s, si) => `
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
            <input type="text" data-slot-label="${bi}:${si}" value="${escapeHtml(s.label)}" placeholder="напр. 1 группа" style="flex:1" />
            <input type="time" data-slot-start="${bi}:${si}" value="${escapeHtml(s.start)}" style="width:120px" />
            <span style="color:var(--muted)">—</span>
            <input type="time" data-slot-end="${bi}:${si}" value="${escapeHtml(s.end)}" style="width:120px" />
            <button class="btn btn-outline-dark btn-sm" data-role="del-slot" data-bi="${bi}" data-si="${si}">✕</button>
          </div>`
          )
          .join("")}
        <button class="btn btn-outline-dark btn-sm" data-role="add-slot" data-bi="${bi}" style="margin-top:4px">+ Время</button>
      </div>
    `
      )
      .join("");

    // сохраняем текст полей при перерисовке, чтобы не терять фокус/значения
    document.getElementById("sched-title").addEventListener("input", (e) => (title = e.target.value));
    document.getElementById("sched-location").addEventListener("input", (e) => (location = e.target.value));

    blocksBox.querySelectorAll("[data-days]").forEach((el) => {
      el.addEventListener("input", (e) => { blocks[+el.getAttribute("data-days")].days = e.target.value; });
    });
    blocksBox.querySelectorAll("[data-slot-label]").forEach((el) => {
      el.addEventListener("input", (e) => {
        const [bi, si] = el.getAttribute("data-slot-label").split(":").map(Number);
        blocks[bi].slots[si].label = e.target.value;
      });
    });
    blocksBox.querySelectorAll("[data-slot-start]").forEach((el) => {
      el.addEventListener("input", (e) => {
        const [bi, si] = el.getAttribute("data-slot-start").split(":").map(Number);
        blocks[bi].slots[si].start = e.target.value;
      });
    });
    blocksBox.querySelectorAll("[data-slot-end]").forEach((el) => {
      el.addEventListener("input", (e) => {
        const [bi, si] = el.getAttribute("data-slot-end").split(":").map(Number);
        blocks[bi].slots[si].end = e.target.value;
      });
    });
    blocksBox.querySelectorAll('[data-role="del-block"]').forEach((el) => {
      el.addEventListener("click", () => {
        blocks.splice(+el.getAttribute("data-bi"), 1);
        renderBody();
      });
    });
    blocksBox.querySelectorAll('[data-role="add-slot"]').forEach((el) => {
      el.addEventListener("click", () => {
        blocks[+el.getAttribute("data-bi")].slots.push({ label: "", start: "16:00", end: "17:00" });
        renderBody();
      });
    });
    blocksBox.querySelectorAll('[data-role="del-slot"]').forEach((el) => {
      el.addEventListener("click", () => {
        blocks[+el.getAttribute("data-bi")].slots.splice(+el.getAttribute("data-si"), 1);
        renderBody();
      });
    });

    document.getElementById("sched-add-block").addEventListener("click", () => {
      blocks.push({ days: "", slots: [{ label: "", start: "16:00", end: "17:00" }] });
      renderBody();
    });
    document.getElementById("sched-cancel").addEventListener("click", closeModal);
    document.getElementById("sched-save").addEventListener("click", async () => {
      const errorBox = document.getElementById("sched-error");
      if (!title.trim()) {
        errorBox.innerHTML = '<div class="alert alert-error">Укажите название филиала.</div>';
        return;
      }
      const schedule = serializeSchedule(blocks);
      try {
        await api.patch(`/branches/${branch.id}`, { title: title.trim(), location: location.trim(), schedule });
        closeModal();
        await refreshAndRender();
      } catch (err) {
        errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      }
    });
  }

  renderBody();
}

/* ================================================================ Расписание (неделя) */

let scheduleWeekStart = null; // понедельник показываемой недели
let scheduleBranchFilter = "";
let scheduleGroupFilter = "";
let scheduleCache = { from: null, items: null, error: null };

function adminLessonCtx() {
  return {
    role: "admin",
    onChanged: async () => {
      scheduleCache = { from: null, items: null, error: null };
      if (ADMIN_STATE.currentTab === "schedule") renderScheduleTab(document.getElementById("tab-content"));
    },
    onAttendance: (o) => {
      const group = groupById(o.groupId);
      attendanceSelectedBranch = group ? group.branchId : o.branchId;
      attendanceSelectedGroup = o.groupId;
      adminAttendanceDate = o.date;
      switchTab("attendance");
    },
  };
}

function renderScheduleTab(root) {
  if (!scheduleWeekStart) scheduleWeekStart = mondayOfIso(schedTodayIso());
  const from = scheduleWeekStart;
  const to = addDaysIso(from, 6);
  const isCurrentWeek = from === mondayOfIso(schedTodayIso());
  const groupsForFilter = ADMIN_STATE.groups.filter((g) => !scheduleBranchFilter || g.branchId === scheduleBranchFilter);
  if (scheduleGroupFilter && !groupsForFilter.some((g) => g.id === scheduleGroupFilter)) scheduleGroupFilter = "";

  root.innerHTML = `
    <div class="toolbar">
      <div class="week-nav">
        <button class="btn btn-outline-dark btn-sm" id="sch-prev" aria-label="Предыдущая неделя">←</button>
        <span class="range">${escapeHtml(rangeLabel(from, to))}</span>
        <button class="btn btn-outline-dark btn-sm" id="sch-next" aria-label="Следующая неделя">→</button>
      </div>
      ${isCurrentWeek ? "" : '<button class="chip" id="sch-this-week">Текущая неделя</button>'}
      <button class="btn btn-red btn-sm" id="sch-add-extra" style="margin-left:auto">+ Добавить занятие</button>
    </div>
    <div class="toolbar">
      <select id="sch-branch" style="max-width:340px">
        <option value="">Все филиалы</option>
        ${ADMIN_STATE.branches.map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === scheduleBranchFilter ? "selected" : ""}>${escapeHtml(b.name)}</option>`).join("")}
      </select>
      <select id="sch-group" style="max-width:260px">
        <option value="">Все группы</option>
        ${groupsForFilter.map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === scheduleGroupFilter ? "selected" : ""}>${escapeHtml(g.name)}</option>`).join("")}
      </select>
    </div>
    <div class="side-note" style="margin:-6px 0 14px">Регулярные занятия групп настраиваются во вкладке «Филиалы и группы» → «Занятия».</div>
    <div id="admin-schedule-box"><div class="empty-state">Загружаем расписание…</div></div>
  `;

  const shiftWeek = (days) => {
    scheduleWeekStart = addDaysIso(from, days);
    renderScheduleTab(root);
  };
  document.getElementById("sch-prev").addEventListener("click", () => shiftWeek(-7));
  document.getElementById("sch-next").addEventListener("click", () => shiftWeek(7));
  const thisWeekBtn = document.getElementById("sch-this-week");
  if (thisWeekBtn) {
    thisWeekBtn.addEventListener("click", () => {
      scheduleWeekStart = mondayOfIso(schedTodayIso());
      renderScheduleTab(root);
    });
  }
  document.getElementById("sch-branch").addEventListener("change", (e) => {
    scheduleBranchFilter = e.target.value;
    scheduleGroupFilter = "";
    renderScheduleTab(root);
  });
  document.getElementById("sch-group").addEventListener("change", (e) => {
    scheduleGroupFilter = e.target.value;
    renderScheduleList();
  });
  document.getElementById("sch-add-extra").addEventListener("click", () => {
    const groups = groupsForFilter.map((g) => {
      const b = branchById(g.branchId);
      return { id: g.id, name: g.name, hint: b ? b.name : "" };
    });
    openExtraLessonModal(groups, adminLessonCtx(), scheduleGroupFilter);
  });

  if (scheduleCache.from === from && scheduleCache.items) {
    renderScheduleList();
    return;
  }
  fetchSchedule(from, to)
    .then((items) => {
      scheduleCache = { from, items, error: null };
    })
    .catch((e) => {
      scheduleCache = { from, items: null, error: e.message };
    })
    .then(() => {
      if (ADMIN_STATE.currentTab === "schedule" && scheduleWeekStart === from) renderScheduleList();
    });
}

function renderScheduleList() {
  const box = document.getElementById("admin-schedule-box");
  if (!box) return;
  if (scheduleCache.error) {
    box.innerHTML = `<div class="alert alert-error">Не удалось загрузить расписание: ${escapeHtml(scheduleCache.error)}</div>`;
    return;
  }
  if (!scheduleCache.items) return;
  const from = scheduleCache.from;
  const items = scheduleCache.items.filter(
    (o) => (!scheduleBranchFilter || o.branchId === scheduleBranchFilter) && (!scheduleGroupFilter || o.groupId === scheduleGroupFilter)
  );
  const allDates = [0, 1, 2, 3, 4, 5, 6].map((i) => addDaysIso(from, i));
  const registry = [];
  const counts = {
    total: items.length,
    cancelled: items.filter((o) => o.status === "cancelled").length,
  };
  box.innerHTML = `
    <div class="side-note" style="margin:0 0 12px">Занятий на неделе: ${counts.total}${counts.cancelled ? ` · отменено: ${counts.cancelled}` : ""}</div>
    ${lessonDaysHtml(items, registry, { role: "admin", showTrainer: true, showBranch: !scheduleBranchFilter, allDates })}
  `;
  wireLessonCards(box, registry, adminLessonCtx());
}

/* ================================================================ Журнал действий */

const AUDIT_ACTION_LABEL = {
  login: "Вход",
  login_failed: "Неудачный вход",
  logout: "Выход",
  logout_all: "Выход на всех устройствах",
  change_password: "Смена пароля",
  reset_password: "Сброс пароля",
  create: "Создание",
  update: "Изменение",
  delete: "Удаление",
  accept: "Зачисление",
  cancelled: "Отмена занятия",
  moved: "Перенос занятия",
  extra: "Доп. занятие",
  create_parent: "Аккаунт родителя",
};
const AUDIT_ENTITY_LABEL = {
  user: "Пользователь",
  application: "Заявка",
  child: "Ребёнок",
  group: "Группа",
  branch: "Филиал",
  payment: "Оплата",
  program: "Программа",
  attendance: "Посещаемость",
  slot: "Занятие (слот)",
  schedule: "Расписание",
};

function auditDetailsText(details) {
  if (details == null || details === "") return "";
  let text = typeof details === "string" ? details : JSON.stringify(details);
  if (text === "{}") return "";
  if (text.length > 160) text = text.slice(0, 157) + "…";
  return text;
}

async function renderAuditTab(root) {
  root.innerHTML = `
    <div class="toolbar">
      <span class="side-note">Последние 200 действий в системе: входы, изменения данных, расписание.</span>
      <button class="btn btn-outline-dark btn-sm" id="audit-refresh" style="margin-left:auto">Обновить</button>
    </div>
    <div id="audit-box"><div class="empty-state">Загружаем журнал…</div></div>
  `;
  document.getElementById("audit-refresh").addEventListener("click", () => renderAuditTab(root));

  let rows = [];
  try {
    rows = await api.get("/audit?limit=200");
  } catch (e) {
    if (ADMIN_STATE.currentTab !== "audit") return;
    document.getElementById("audit-box").innerHTML = `<div class="alert alert-error">Не удалось загрузить журнал: ${escapeHtml(e.message)}</div>`;
    return;
  }
  if (ADMIN_STATE.currentTab !== "audit") return;
  const box = document.getElementById("audit-box");
  if (!box) return;
  if (!rows.length) {
    box.innerHTML = '<div class="empty-state">Журнал пока пуст.</div>';
    return;
  }
  box.innerHTML = `
    <div class="table-scroll">
      <table class="simple-table">
        <thead><tr><th>Время</th><th>Пользователь</th><th>Действие</th><th>Объект</th><th>IP</th></tr></thead>
        <tbody>
          ${rows
            .map((r) => {
              const details = auditDetailsText(r.details);
              return `
            <tr>
              <td style="white-space:nowrap">${escapeHtml(formatDate(r.at))}</td>
              <td>${escapeHtml(r.username || "—")}</td>
              <td>${escapeHtml(AUDIT_ACTION_LABEL[r.action] || r.action || "—")}${details ? `<div class="side-note" style="word-break:break-word">${escapeHtml(details)}</div>` : ""}</td>
              <td>${escapeHtml(AUDIT_ENTITY_LABEL[r.entity] || r.entity || "—")}</td>
              <td>${escapeHtml(r.ip || "—")}</td>
            </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

const ROLE_LABEL_ADMIN = { admin: "Администратор", trainer: "Тренер", parent: "Родитель" };

function renderStaffTab(root) {
  root.innerHTML = `
    <div class="two-col">
      <div class="panel">
        <h3 style="font-size:16px;margin-top:0">Все аккаунты</h3>
        <div class="toolbar">
          ${["Все", "admin", "trainer", "parent"]
            .map(
              (r) =>
                `<button class="chip ${staffFilter === r ? "active" : ""}" data-role-filter="${r}">${r === "Все" ? "Все" : ROLE_LABEL_ADMIN[r]}</button>`
            )
            .join("")}
        </div>
        <div id="staff-list"></div>
      </div>
      <div class="panel">
        <h3 style="font-size:16px;margin-top:0">Добавить аккаунт</h3>
        <div class="field"><label>Логин</label><input type="text" id="new-user-username" maxlength="50" /><div class="side-note">${escapeHtml(USERNAME_HINT)}</div></div>
        <div class="field"><label>Пароль</label><input type="text" id="new-user-password" value="${escapeHtml(suggestPassword())}" maxlength="128" /><div class="side-note">Минимум 8 символов, не только цифры.</div></div>
        <div class="field"><label>ФИО</label><input type="text" id="new-user-fio" /></div>
        <div class="field"><label>Телефон</label><input type="text" id="new-user-phone" placeholder="важно для родителя — используется для автосвязи с заявками" /></div>
        <div class="field">
          <label>Роль</label>
          <select id="new-user-role">
            <option value="trainer">Тренер</option>
            <option value="parent">Родитель</option>
            <option value="admin">Администратор</option>
          </select>
        </div>
        <button class="btn btn-red btn-sm" id="add-user-btn">Создать аккаунт</button>
        <div class="side-note" style="margin-top:10px">Чтобы назначить тренера на группу — вкладка «Филиалы и группы». Чтобы привязать ребёнка к родителю — зачислите заявку или отредактируйте ребёнка.</div>
      </div>
    </div>
  `;

  root.querySelectorAll("[data-role-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      staffFilter = btn.getAttribute("data-role-filter");
      renderStaffTab(root);
    });
  });

  const list = document.getElementById("staff-list");
  const filteredUsers = ADMIN_STATE.users.filter((u) => staffFilter === "Все" || u.role === staffFilter);
  if (filteredUsers.length === 0) {
    list.innerHTML = '<div class="side-note">Никого не найдено.</div>';
  }
  filteredUsers.forEach((u) => {
    const row = document.createElement("div");
    row.className = "list-line";
    const groupsOfTrainer = u.role === "trainer" ? ADMIN_STATE.groups.filter((g) => g.trainerId === u.id).map((g) => g.name) : [];
    const childrenOfParent = u.role === "parent" ? ADMIN_STATE.children.filter((c) => c.parentUserId === u.id).map((c) => c.fio) : [];
    row.innerHTML = `
      <span>
        <b>${escapeHtml(u.username)}</b> — ${ROLE_LABEL_ADMIN[u.role]}${u.fio ? " · " + escapeHtml(u.fio) : ""}
        ${u.role === "trainer" ? `<div class="side-note">Группы: ${groupsOfTrainer.length ? escapeHtml(groupsOfTrainer.join(", ")) : "нет"}</div>` : ""}
        ${u.role === "parent" ? `<div class="side-note">Дети: ${childrenOfParent.length ? escapeHtml(childrenOfParent.join(", ")) : "не привязаны"}</div>` : ""}
      </span>
      <span style="display:flex;gap:6px;flex-shrink:0">
        <button class="btn btn-outline-dark btn-sm" data-role="reset-pw">Сбросить пароль</button>
        <button class="btn btn-outline-dark btn-sm" data-role="del-user">Удалить</button>
      </span>
    `;
    row.querySelector("[data-role=reset-pw]").addEventListener("click", () => openResetPasswordModal(u));
    row.querySelector("[data-role=del-user]").addEventListener("click", async () => {
      if (!confirm(`Удалить аккаунт «${u.username}»?`)) return;
      try {
        await api.del(`/users/${u.id}`);
        await refreshAndRender();
      } catch (e) { alert(e.message); }
    });
    list.appendChild(row);
  });

  document.getElementById("add-user-btn").addEventListener("click", async () => {
    const username = document.getElementById("new-user-username").value.trim();
    const password = document.getElementById("new-user-password").value;
    const fio = document.getElementById("new-user-fio").value.trim();
    const phone = document.getElementById("new-user-phone").value.trim();
    const role = document.getElementById("new-user-role").value;
    if (!username || !password) { alert("Укажите логин и пароль"); return; }
    if (!USERNAME_RE.test(username)) { alert(USERNAME_HINT); return; }
    const pwProblem = passwordProblem(password);
    if (pwProblem) { alert(pwProblem); return; }
    try {
      await api.post("/users", { username, password, fio, phone, role });
      await refreshAndRender();
    } catch (e) { alert(e.message); }
  });
}

let staffFilter = "Все";

function openResetPasswordModal(u) {
  showModal(`
    <h3 style="margin-top:0">Новый пароль для «${escapeHtml(u.username)}»</h3>
    <div id="reset-pw-error"></div>
    <div class="field"><label>Новый пароль</label><input type="text" id="reset-pw-value" value="${escapeHtml(suggestPassword())}" maxlength="128" /><div class="side-note">Минимум 8 символов, не только цифры. Пользователь будет разлогинен на всех устройствах.</div></div>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="reset-pw-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="reset-pw-save">Сохранить</button>
    </div>
  `);
  document.getElementById("reset-pw-cancel").addEventListener("click", closeModal);
  document.getElementById("reset-pw-save").addEventListener("click", async () => {
    const errorBox = document.getElementById("reset-pw-error");
    const password = document.getElementById("reset-pw-value").value;
    const pwProblem = passwordProblem(password);
    if (pwProblem) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(pwProblem)}</div>`;
      return;
    }
    try {
      await api.patch(`/users/${u.id}`, { password });
      showModal(`<div class="alert alert-success">Новый пароль для <b>${escapeHtml(u.username)}</b>: <b>${escapeHtml(password)}</b></div><button class="btn btn-red btn-sm" id="reset-pw-done">Понятно</button>`);
      document.getElementById("reset-pw-done").addEventListener("click", closeModal);
      await refreshAndRender();
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  });
}

init();
