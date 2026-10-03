document.getElementById("year").textContent = new Date().getFullYear();

const hamburgerBtn = document.getElementById("hamburger-btn");
const mobileMenu = document.getElementById("mobile-menu");
hamburgerBtn.addEventListener("click", () => {
  const isOpen = mobileMenu.classList.toggle("open");
  hamburgerBtn.classList.toggle("open", isOpen);
  hamburgerBtn.setAttribute("aria-expanded", String(isOpen));
});
mobileMenu.querySelectorAll("a").forEach((a) => {
  a.addEventListener("click", () => {
    mobileMenu.classList.remove("open");
    hamburgerBtn.classList.remove("open");
    hamburgerBtn.setAttribute("aria-expanded", "false");
  });
});

let ALL_BRANCHES = [];

function branchArea(name) {
  // Грубое определение района по названию филиала — только для группировки в шапке карточки.
  if (/Мисайлово/i.test(name)) return "Мисайлово";
  if (/Молоково/i.test(name)) return "Молоково";
  if (/Горки Ленинские|Росинка/i.test(name)) return "Горки Ленинские";
  if (/Купелинка/i.test(name)) return "Сапроново / Купелинка";
  if (/Калиновка/i.test(name)) return "Видное";
  if (/Горки/i.test(name)) return "Видное";
  return "Ленинский округ";
}

function renderBranchList(list) {
  const container = document.getElementById("branch-list");
  document.getElementById("branch-count").textContent =
    `Найдено: ${list.length} из ${ALL_BRANCHES.length}`;

  if (list.length === 0) {
    container.innerHTML = '<div class="empty-state">Ничего не нашлось — попробуйте другой запрос.</div>';
    return;
  }

  container.innerHTML = list
    .map(
      (b) => `
      <div class="branch-row">
        <div>
          <div class="area">${escapeHtml(branchArea(b.name))}</div>
          <div class="addr">${escapeHtml(b.location || b.title)}</div>
          <div class="full">${escapeHtml(b.name)}</div>
        </div>
        <div class="schedule">${escapeHtml(b.schedule || "Расписание уточняется")}</div>
      </div>`
    )
    .join("");
}

function populateBranchSelect() {
  const select = document.getElementById("f-branchId");
  ALL_BRANCHES.forEach((b) => {
    const opt = document.createElement("option");
    opt.value = b.id;
    opt.textContent = `${branchArea(b.name)} — ${b.location || b.title}`;
    select.appendChild(opt);
  });
}

async function loadBranches() {
  try {
    ALL_BRANCHES = await api.get("/branches");
  } catch (e) {
    document.getElementById("branch-list").innerHTML =
      '<div class="empty-state">Не удалось загрузить список филиалов. Обновите страницу.</div>';
    return;
  }
  renderBranchList(ALL_BRANCHES);
  populateBranchSelect();
}

document.getElementById("branch-search").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  const filtered = !q
    ? ALL_BRANCHES
    : ALL_BRANCHES.filter(
        (b) =>
          b.name.toLowerCase().includes(q) ||
          (b.location || "").toLowerCase().includes(q) ||
          branchArea(b.name).toLowerCase().includes(q)
      );
  renderBranchList(filtered);
});

document.getElementById("f-branchId").addEventListener("change", (e) => {
  const branch = ALL_BRANCHES.find((b) => b.id === e.target.value);
  const preview = document.getElementById("f-schedule-preview");
  if (branch && branch.schedule) {
    preview.style.display = "block";
    preview.textContent = branch.schedule;
  } else {
    preview.style.display = "none";
  }
});

document.getElementById("apply-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorBox = document.getElementById("apply-error");
  errorBox.innerHTML = "";

  const payload = {
    parentFio: document.getElementById("f-parentFio").value.trim(),
    childFio: document.getElementById("f-childFio").value.trim(),
    gender: document.getElementById("f-gender").value,
    dob: document.getElementById("f-dob").value,
    phone: document.getElementById("f-phone").value.trim(),
    email: document.getElementById("f-email").value.trim(),
    branchId: document.getElementById("f-branchId").value,
    consent: document.getElementById("f-consent").checked,
  };

  if (!payload.parentFio || !payload.childFio || !payload.gender || !payload.dob || !payload.phone || !payload.branchId) {
    errorBox.innerHTML = '<div class="alert alert-error">Заполните, пожалуйста, все обязательные поля.</div>';
    return;
  }
  if (!payload.consent) {
    errorBox.innerHTML = '<div class="alert alert-error">Нужно согласие на обработку персональных данных, чтобы отправить заявку.</div>';
    return;
  }

  const submitBtn = document.getElementById("apply-submit");
  submitBtn.disabled = true;
  submitBtn.textContent = "Отправляем…";

  try {
    const result = await api.post("/applications", payload);
    document.getElementById("apply-form-box").innerHTML = `
      <div class="alert alert-success">
        Заявка № ${result.num} отправлена! Мы свяжемся с вами в ближайшее время.
      </div>
      <button class="btn btn-outline-dark btn-sm" id="apply-again-btn">Отправить ещё одну</button>
    `;
    document.getElementById("apply-again-btn").addEventListener("click", () => location.reload());
  } catch (err) {
    errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    submitBtn.disabled = false;
    submitBtn.textContent = "Отправить заявку";
  }
});

async function loadPricing() {
  const grid = document.getElementById("pricing-grid");
  let programs = [];
  try {
    programs = await api.get("/programs");
  } catch (e) {
    grid.innerHTML = '<div class="empty-state">Не удалось загрузить программы. Обновите страницу.</div>';
    return;
  }
  if (programs.length === 0) {
    grid.innerHTML = '<div class="empty-state">Программы скоро появятся — уточните цены у администратора.</div>';
    return;
  }
  grid.innerHTML = programs
    .map(
      (p) => `
    <div class="price-card">
      ${p.ageRange ? `<div class="age">${escapeHtml(p.ageRange)}</div>` : ""}
      <h3>${escapeHtml(p.title)}</h3>
      <div class="price display">${p.price ? p.price + " ₽" : "По запросу"} ${p.period ? `<span class="period">${escapeHtml(p.period)}</span>` : ""}</div>
      ${p.description ? `<div class="desc">${escapeHtml(p.description)}</div>` : ""}
      ${p.features && p.features.length ? `<ul>${p.features.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>` : ""}
      <a class="btn btn-outline-dark btn-sm" href="#apply" style="align-self:flex-start">Записаться</a>
    </div>`
    )
    .join("");
}

loadBranches();
loadPricing();
