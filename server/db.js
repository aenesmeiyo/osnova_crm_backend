// Подключение к PostgreSQL. Все запросы — только параметризованные
// ($1, $2 …): значения передаются отдельно от текста SQL, поэтому
// SQL-инъекция невозможна, что бы пользователь ни ввёл в поля формы.

const fs = require("fs");
const path = require("path");
const { Pool, types } = require("pg");
const config = require("./config");

// DATE и TIME отдаём строками ("2026-09-01", "18:00:00"), а не объектами
// Date — иначе дата «съезжает» из-за часового пояса сервера.
types.setTypeParser(1082, (v) => v); // date
types.setTypeParser(1083, (v) => v); // time
// COUNT(*) и BIGSERIAL приходят как bigint — для наших объёмов это обычное число.
types.setTypeParser(20, (v) => parseInt(v, 10));

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: true } : undefined,
  max: 10,
  statement_timeout: 10000,
});

pool.on("error", (e) => {
  console.error("Ошибка соединения с PostgreSQL:", e.message);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function one(text, params) {
  const { rows } = await pool.query(text, params);
  return rows[0] || null;
}

async function many(text, params) {
  const { rows } = await pool.query(text, params);
  return rows;
}

// Выполняет fn(client) в одной транзакции: либо применяются все
// изменения, либо (при любой ошибке) ни одного.
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn({
      query: (t, p) => client.query(t, p),
      one: async (t, p) => (await client.query(t, p)).rows[0] || null,
      many: async (t, p) => (await client.query(t, p)).rows,
    });
    await client.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      // соединение уже разорвано — освобождаем его ниже
    }
    throw e;
  } finally {
    client.release();
  }
}

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf-8");
  await pool.query(sql);
}

module.exports = { pool, query, one, many, tx, migrate };
