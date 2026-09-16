// Перенос данных из старого файла data/db.json в PostgreSQL.
// Запуск: npm run import-json [-- путь/к/db.json]
//
// Скрипт работает только с ПУСТОЙ базой (где нет пользователей), чтобы
// случайно не смешать данные. Всё выполняется одной транзакцией: при любой
// ошибке база остаётся пустой. Хеши паролей переносятся как есть — старые
// пароли продолжат работать.

const fs = require("fs");
const path = require("path");
const db = require("../server/db");

const file = process.argv[2] || path.join(__dirname, "..", "data", "db.json");

async function main() {
  if (!fs.existsSync(file)) throw new Error(`Файл не найден: ${file}`);
  const data = JSON.parse(fs.readFileSync(file, "utf-8"));

  await db.migrate();
  const { n } = await db.one("SELECT count(*)::int AS n FROM users");
  if (n > 0) {
    throw new Error("В базе уже есть пользователи. Импорт выполняется только в пустую базу.");
  }

  const orNull = (x) => (x ? x : null);
  const counts = {};

  await db.tx(async (t) => {
    const insert = async (table, rows, columns, map) => {
      counts[table] = 0;
      for (const row of rows || []) {
        const values = map(row);
        const ph = values.map((_, i) => `$${i + 1}`).join(", ");
        await t.query(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${ph})`, values);
        counts[table]++;
      }
    };

    await insert("users", data.users, ["id", "username", "password_hash", "role", "fio", "phone", "created_at"], (u) => [
      u.id, u.username, u.passwordHash, u.role, u.fio || "", u.phone || "", u.createdAt || new Date().toISOString(),
    ]);
    await insert("branches", data.branches, ["id", "title", "location", "schedule"], (b) => [
      b.id, b.title || b.name || "", b.location || "", b.schedule || "",
    ]);
    await insert("groups", data.groups, ["id", "name", "branch_id", "trainer_id"], (g) => [
      g.id, g.name, g.branchId, orNull(g.trainerId),
    ]);
    await insert(
      "applications",
      data.applications,
      ["id", "num", "created_at", "parent_fio", "child_fio", "gender", "dob", "phone", "email", "branch_id",
        "status", "comment", "enrolled_group_id", "enrolled_child_id", "consent_given", "consent_at"],
      (a) => [
        a.id, a.num, a.createdAt, a.parentFio, a.childFio, a.gender || "", a.dob, a.phone, a.email || "",
        orNull(a.branchId), a.status || "Новый", a.comment || "", a.enrolledGroupId || "", a.enrolledChildId || "",
        !!a.consentGiven, orNull(a.consentAt),
      ]
    );
    // Счётчик номеров заявок продолжаем с максимального перенесённого.
    await t.query(
      "SELECT setval(pg_get_serial_sequence('applications', 'num'), GREATEST((SELECT max(num) FROM applications), 1))"
    );
    await insert(
      "children",
      data.children,
      ["id", "fio", "dob", "gender", "phone", "parent_fio", "email", "group_id", "parent_user_id", "application_id"],
      (c) => [
        c.id, c.fio, orNull(c.dob), c.gender || "", c.phone || "", c.parentFio || "", c.email || "",
        orNull(c.groupId), orNull(c.parentUserId), c.applicationId || "",
      ]
    );
    const childIds = new Set((data.children || []).map((c) => c.id));
    const marks = [];
    for (const entry of data.attendance || []) {
      for (const [childId, present] of Object.entries(entry.records || {})) {
        // Отметки по уже удалённым детям перенести нельзя — пропускаем.
        if (childIds.has(childId)) marks.push({ ...entry, childId, present: !!present });
      }
    }
    await insert("attendance", marks, ["group_id", "date", "child_id", "present", "marked_by", "marked_at"], (m) => [
      m.groupId, m.date, m.childId, m.present, orNull(m.markedBy), m.markedAt || new Date().toISOString(),
    ]);
    await insert(
      "payments",
      (data.payments || []).filter((p) => childIds.has(p.childId)),
      ["id", "child_id", "period", "amount", "status", "note", "updated_at"],
      (p) => [p.id, p.childId, p.period, Number(p.amount) || 0, p.status, p.note || "", p.updatedAt || new Date().toISOString()]
    );
    await insert(
      "programs",
      data.programs,
      ["id", "title", "age_range", "price", "period", "description", "features", "sort_order"],
      (p) => [
        p.id, p.title, p.ageRange || "", Number(p.price) || 0, p.period || "в месяц", p.description || "",
        JSON.stringify(p.features || []), p.order || 0,
      ]
    );
  });

  console.log("Импорт завершён:");
  for (const [table, count] of Object.entries(counts)) console.log(`  ${table}: ${count}`);
  console.log("Расписание (слоты групп) задайте в админке — в старом файле его не было в структурированном виде.");
}

main()
  .catch((e) => {
    console.error("Импорт не выполнен:", e.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
