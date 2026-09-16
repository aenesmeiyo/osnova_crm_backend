// Работа с датами без часовых сдвигов. Все даты академии — по Москве,
// в виде строк "ГГГГ-ММ-ДД", чтобы результат не зависел от часового
// пояса сервера.

const TIME_ZONE = "Europe/Moscow";

function todayLocal() {
  // Локаль en-CA форматирует дату как ГГГГ-ММ-ДД.
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());
}

function toUtcDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function addDays(iso, days) {
  const dt = toUtcDate(iso);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  return Math.round((toUtcDate(toIso) - toUtcDate(fromIso)) / 86400000);
}

// 1 = понедельник … 7 = воскресенье
function isoWeekday(iso) {
  const day = toUtcDate(iso).getUTCDay();
  return day === 0 ? 7 : day;
}

module.exports = { TIME_ZONE, todayLocal, addDays, daysBetween, isoWeekday };
