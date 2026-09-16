// Создание уведомлений для пользователей. Ошибка здесь никогда не должна
// ломать основное действие (сохранение посещаемости, изменение расписания),
// поэтому всё пишется «по возможности» с записью ошибки в лог.

const db = require("../db");

const dayFormat = new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });

// "2026-10-28" → "ср, 28 октября"
function formatDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return dayFormat.format(new Date(Date.UTC(y, m - 1, d)));
}


async function notify(userIds, { kind, title, body = "", data = {} }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  try {
    await db.query(
      `INSERT INTO notifications (user_id, kind, title, body, data)
       SELECT unnest($1::text[]), $2, $3, $4, $5`,
      [ids, kind, title.slice(0, 200), body.slice(0, 1000), JSON.stringify(data)]
    );
  } catch (e) {
    console.error("Не удалось создать уведомление:", e.message);
  }
}

// Родители детей группы + тренер группы (кроме того, кто сам сделал изменение).
async function groupAudience(groupId, actorId) {
  const rows = await db.many(
    `SELECT parent_user_id AS id FROM children WHERE group_id = $1 AND parent_user_id IS NOT NULL
     UNION SELECT trainer_id FROM groups WHERE id = $1 AND trainer_id IS NOT NULL`,
    [groupId]
  );
  return rows.map((r) => r.id).filter((id) => id !== actorId);
}

// Все родители (у которых есть дети) и все тренеры — для общих объявлений.
async function academyAudience(actorId) {
  const rows = await db.many(
    `SELECT DISTINCT parent_user_id AS id FROM children WHERE parent_user_id IS NOT NULL
     UNION SELECT id FROM users WHERE role = 'trainer'`
  );
  return rows.map((r) => r.id).filter((id) => id !== actorId);
}

async function adminIds() {
  return (await db.many("SELECT id FROM users WHERE role = 'admin'")).map((r) => r.id);
}

// Удаляем уведомления старше 60 дней, чтобы таблица не росла бесконечно.
setInterval(() => {
  db.query("DELETE FROM notifications WHERE created_at < now() - interval '60 days'").catch(() => {});
}, 6 * 3600 * 1000).unref();

module.exports = { notify, groupAudience, academyAudience, adminIds, formatDay };
