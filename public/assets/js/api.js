// Небольшой помощник для обращения к /api/* с сессионной cookie.
// Подключается на всех страницах перед конкретным JS-файлом страницы.

const api = {
  async request(method, path, body) {
    const opts = {
      method,
      credentials: "same-origin",
      headers: {},
    };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch("/api" + path, opts);
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      const message = (data && data.error) || `Ошибка запроса (${res.status})`;
      const err = new Error(message);
      err.status = res.status;
      throw err;
    }
    return data;
  },
  get(path) { return api.request("GET", path); },
  post(path, body) { return api.request("POST", path, body || {}); },
  patch(path, body) { return api.request("PATCH", path, body || {}); },
  del(path) { return api.request("DELETE", path); },
};

// Требует, чтобы пользователь был залогинен и имел одну из ролей.
// Если нет — отправляет на страницу входа. Возвращает объект user.
async function requireRole(allowedRoles) {
  try {
    const { user } = await api.get("/auth/me");
    if (!allowedRoles.includes(user.role)) {
      window.location.href = "/login.html";
      return null;
    }
    return user;
  } catch (e) {
    window.location.href = "/login.html";
    return null;
  }
}

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString("ru-RU");
  } catch (e) {
    return iso;
  }
}

async function logout() {
  try { await api.post("/auth/logout"); } catch (e) {}
  window.location.href = "/";
}

/* ---------------- shared modal + change-password (used on all 3 dashboards) ---------------- */

function ensureModalRoot() {
  let root = document.getElementById("modal-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "modal-root";
    document.body.appendChild(root);
  }
  return root;
}

function showModal(innerHtml, opts) {
  const root = ensureModalRoot();
  const maxWidth = (opts && opts.maxWidth) || "480px";
  root.innerHTML = `<div class="modal-backdrop" id="modal-backdrop"><div class="modal-box" style="max-width:${maxWidth}">${innerHtml}</div></div>`;
  document.getElementById("modal-backdrop").addEventListener("click", (e) => {
    if (e.target.id === "modal-backdrop") closeModal();
  });
}
function closeModal() {
  const root = document.getElementById("modal-root");
  if (root) root.innerHTML = "";
}

async function logoutAll() {
  try {
    await api.post("/auth/logout-all");
  } catch (e) {
    alert(e.message || "Не удалось выйти на всех устройствах");
    return;
  }
  window.location.href = "/";
}

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;

// Те же правила, что и на сервере. Возвращает текст ошибки или "".
function passwordProblem(password) {
  if (!password || password.length < PASSWORD_MIN_LENGTH) return `Пароль слишком короткий (минимум ${PASSWORD_MIN_LENGTH} символов).`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Пароль слишком длинный (максимум ${PASSWORD_MAX_LENGTH} символов).`;
  if (/^\d+$/.test(password) || /^(.)\1+$/.test(password)) return "Пароль слишком простой — добавьте буквы.";
  return "";
}

function openChangePasswordModal() {
  showModal(`
    <h3 style="margin-top:0">Сменить пароль</h3>
    <div id="cp-error"></div>
    <div class="field"><label>Текущий пароль</label><input type="password" id="cp-current" autocomplete="current-password" /></div>
    <div class="field">
      <label>Новый пароль</label>
      <input type="password" id="cp-new" autocomplete="new-password" maxlength="${PASSWORD_MAX_LENGTH}" />
      <div class="side-note">Минимум ${PASSWORD_MIN_LENGTH} символов, не только цифры. После смены пароля на других устройствах нужно будет войти заново.</div>
    </div>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px">
      <button class="btn btn-outline-dark btn-sm" id="cp-cancel">Отмена</button>
      <button class="btn btn-red btn-sm" id="cp-save">Сохранить</button>
    </div>
    <div style="border-top:1px solid var(--line);margin-top:22px;padding-top:16px">
      <div class="side-note" style="margin:0 0 10px">Потеряли телефон или входили с чужого компьютера? Можно завершить все сеансы — и на этом устройстве тоже.</div>
      <button class="btn btn-outline-dark btn-sm" id="cp-logout-all">Выйти на всех устройствах</button>
    </div>
  `);
  document.getElementById("cp-cancel").addEventListener("click", closeModal);
  document.getElementById("cp-logout-all").addEventListener("click", () => {
    if (!confirm("Выйти из кабинета на всех устройствах, включая это?")) return;
    logoutAll();
  });
  document.getElementById("cp-save").addEventListener("click", async () => {
    const errorBox = document.getElementById("cp-error");
    const currentPassword = document.getElementById("cp-current").value;
    const newPassword = document.getElementById("cp-new").value;
    if (!currentPassword || !newPassword) {
      errorBox.innerHTML = '<div class="alert alert-error">Заполните оба поля.</div>';
      return;
    }
    const problem = passwordProblem(newPassword);
    if (problem) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(problem)}</div>`;
      return;
    }
    try {
      await api.post("/auth/change-password", { currentPassword, newPassword });
      showModal('<div class="alert alert-success">Пароль изменён. На всех остальных устройствах выполнен выход — там нужно будет войти с новым паролем.</div><button class="btn btn-red btn-sm" id="cp-done">Понятно</button>');
      document.getElementById("cp-done").addEventListener("click", closeModal);
    } catch (err) {
      errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  });
}

// Кнопки в шапке кабинетов (без inline-обработчиков — их запрещает CSP).
(function wireHeaderActions() {
  const changePwBtn = document.getElementById("change-password-btn");
  if (changePwBtn) changePwBtn.addEventListener("click", openChangePasswordModal);
  const logoutBtn = document.getElementById("logout-btn");
  if (logoutBtn) logoutBtn.addEventListener("click", logout);
})();
