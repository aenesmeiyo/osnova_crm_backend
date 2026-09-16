// Проверки «кому что можно видеть». Все списки на сервере фильтруются
// по роли: тренер видит только свои группы, родитель — только своих детей.
// Подставив чужой id в запрос, получить чужие данные нельзя.

const db = require("../db");
const { forbidden, notFound } = require("./http");

async function assertGroupAccess(user, groupId) {
  const g = await db.one("SELECT id, trainer_id FROM groups WHERE id = $1", [groupId]);
  if (!g) throw notFound("Группа не найдена");
  if (user.role === "admin") return g;
  if (user.role === "trainer" && g.trainer_id === user.id) return g;
  if (user.role === "parent") {
    const own = await db.one("SELECT 1 FROM children WHERE group_id = $1 AND parent_user_id = $2 LIMIT 1", [
      groupId,
      user.id,
    ]);
    if (own) return g;
  }
  throw forbidden("Это не ваша группа");
}

// SQL-условие + параметры для выборки групп, доступных пользователю.
function groupScope(user, alias = "g", paramIndex = 1) {
  if (user.role === "admin") return { where: "TRUE", params: [] };
  if (user.role === "trainer") return { where: `${alias}.trainer_id = $${paramIndex}`, params: [user.id] };
  return {
    where: `${alias}.id IN (SELECT group_id FROM children WHERE parent_user_id = $${paramIndex})`,
    params: [user.id],
  };
}

module.exports = { assertGroupAccess, groupScope };
