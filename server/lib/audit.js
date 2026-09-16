// Журнал действий. Запись в журнал никогда не должна ломать основной
// запрос, поэтому ошибки только пишутся в лог.

const db = require("../db");
const { getClientIp } = require("./rate-limit");

function audit(req, user, action, entity = "", entityId = "", details = {}) {
  db.query(
    `INSERT INTO audit_log (user_id, username, action, entity, entity_id, ip, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      user ? user.id : null,
      user ? user.username : "",
      action,
      entity,
      entityId || "",
      getClientIp(req),
      JSON.stringify(details || {}),
    ]
  ).catch((e) => console.error("Не удалось записать в журнал действий:", e.message));
}

module.exports = { audit };
