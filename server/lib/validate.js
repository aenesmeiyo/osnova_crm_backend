// Проверка входных данных. Каждая функция либо возвращает очищенное
// значение, либо бросает ошибку 400 с понятным текстом. Сервер никогда
// не доверяет тому, что прислал клиент — ни сайт, ни мобильное приложение.

const { badRequest } = require("./http");

// Управляющие символы (кроме перевода строки и табуляции) в тексте не нужны.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function str(value, name, { max = 200, required = false, multiline = false } = {}) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string" && typeof value !== "number") {
    throw badRequest(`Поле «${name}» заполнено некорректно`);
  }
  let s = String(value).replace(CONTROL_CHARS, "");
  if (!multiline) s = s.replace(/[\r\n\t]+/g, " ");
  s = s.trim();
  if (required && !s) throw badRequest(`Заполните поле «${name}»`);
  if (s.length > max) throw badRequest(`Поле «${name}» слишком длинное (максимум ${max} символов)`);
  return s;
}

function id(value, name = "id", { required = true } = {}) {
  if ((value === undefined || value === null || value === "") && !required) return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(value)) {
    throw badRequest(`Некорректный идентификатор: ${name}`);
  }
  return value;
}

function date(value, name, { required = true } = {}) {
  if ((value === undefined || value === null || value === "") && !required) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw badRequest(`Поле «${name}»: нужна дата в формате ГГГГ-ММ-ДД`);
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 1900 || y > 2100) {
    throw badRequest(`Поле «${name}»: такой даты не существует`);
  }
  return value;
}

function time(value, name, { required = true } = {}) {
  if ((value === undefined || value === null || value === "") && !required) return null;
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value)) {
    throw badRequest(`Поле «${name}»: нужно время в формате ЧЧ:ММ`);
  }
  return value.slice(0, 5);
}

function oneOf(value, name, allowed) {
  if (!allowed.includes(value)) throw badRequest(`Недопустимое значение поля «${name}»`);
  return value;
}

function int(value, name, { min = 0, max = 10_000_000, required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw badRequest(`Заполните поле «${name}»`);
    return 0;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw badRequest(`Поле «${name}» должно быть целым числом от ${min} до ${max}`);
  }
  return n;
}

function phone(value, name = "Телефон", { required = false } = {}) {
  const s = str(value, name, { max: 30, required });
  if (s && !/^\+?[\d\s()\-]{5,25}$/.test(s)) throw badRequest(`Поле «${name}»: некорректный номер телефона`);
  return s;
}

function email(value, name = "Email") {
  const s = str(value, name, { max: 120 });
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw badRequest(`Поле «${name}»: некорректный адрес`);
  return s;
}

function username(value) {
  const s = str(value, "Логин", { max: 50, required: true });
  if (!/^[A-Za-z0-9._-]{3,50}$/.test(s)) {
    throw badRequest("Логин: от 3 до 50 символов — латинские буквы, цифры, точка, дефис, подчёркивание");
  }
  return s;
}

// Пароль не обрезаем и не чистим — проверяем только длину.
function password(value, name = "Пароль") {
  if (typeof value !== "string") throw badRequest(`Заполните поле «${name}»`);
  if (value.length < 8) throw badRequest(`${name} слишком короткий (минимум 8 символов)`);
  if (value.length > 128) throw badRequest(`${name} слишком длинный (максимум 128 символов)`);
  if (/^\d+$/.test(value) || /^(.)\1+$/.test(value)) {
    throw badRequest(`${name} слишком простой — добавьте буквы`);
  }
  return value;
}

function bool(value) {
  return value === true;
}

module.exports = { str, id, date, time, oneOf, int, phone, email, username, password, bool };
