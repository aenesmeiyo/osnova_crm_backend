document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorBox = document.getElementById("login-error");
  errorBox.innerHTML = "";

  const username = document.getElementById("username").value.trim();
  const password = document.getElementById("password").value;

  const btn = document.getElementById("login-submit");
  btn.disabled = true;
  btn.textContent = "Входим…";

  try {
    const result = await api.post("/auth/login", { username, password });
    const dest = result.role === "admin" ? "/admin.html" : result.role === "trainer" ? "/trainer.html" : "/parent.html";
    window.location.href = dest;
  } catch (err) {
    errorBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    btn.disabled = false;
    btn.textContent = "Войти";
  }
});
