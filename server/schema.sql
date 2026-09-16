-- Схема базы данных PostgreSQL (версия 13+).
-- Применяется автоматически при запуске сервера (server/migrate.js).
-- Все CREATE написаны с IF NOT EXISTS, поэтому повторный запуск безопасен.

CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  username       TEXT NOT NULL CHECK (length(username) BETWEEN 3 AND 50),
  password_hash  TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('admin', 'trainer', 'parent')),
  fio            TEXT NOT NULL DEFAULT '',
  phone          TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));

-- Сессии входа. В базе хранится только SHA-256 от токена: даже утечка
-- базы не даёт войти под чужим аккаунтом.
CREATE TABLE IF NOT EXISTS sessions (
  id            TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    TEXT NOT NULL UNIQUE,
  client        TEXT NOT NULL CHECK (client IN ('web', 'mobile')),
  device_name   TEXT NOT NULL DEFAULT '',
  ip            TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS branches (
  id        TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  title     TEXT NOT NULL,
  location  TEXT NOT NULL DEFAULT '',
  -- Текстовое описание расписания для главной страницы сайта.
  schedule  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS groups (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name        TEXT NOT NULL,
  branch_id   TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  trainer_id  TEXT REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS groups_trainer_idx ON groups (trainer_id);

CREATE TABLE IF NOT EXISTS applications (
  id                 TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  num                SERIAL UNIQUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  parent_fio         TEXT NOT NULL,
  child_fio          TEXT NOT NULL,
  gender             TEXT NOT NULL,
  dob                DATE NOT NULL,
  phone              TEXT NOT NULL,
  email              TEXT NOT NULL DEFAULT '',
  branch_id          TEXT REFERENCES branches(id) ON DELETE SET NULL,
  status             TEXT NOT NULL DEFAULT 'Новый',
  comment            TEXT NOT NULL DEFAULT '',
  enrolled_group_id  TEXT NOT NULL DEFAULT '',
  enrolled_child_id  TEXT NOT NULL DEFAULT '',
  consent_given      BOOLEAN NOT NULL DEFAULT false,
  consent_at         TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS children (
  id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  fio             TEXT NOT NULL,
  dob             DATE,
  gender          TEXT NOT NULL DEFAULT '',
  phone           TEXT NOT NULL DEFAULT '',
  parent_fio      TEXT NOT NULL DEFAULT '',
  email           TEXT NOT NULL DEFAULT '',
  group_id        TEXT REFERENCES groups(id) ON DELETE RESTRICT,
  parent_user_id  TEXT REFERENCES users(id) ON DELETE RESTRICT,
  application_id  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS children_group_idx ON children (group_id);
CREATE INDEX IF NOT EXISTS children_parent_idx ON children (parent_user_id);

-- Посещаемость: одна строка = один ребёнок на одном занятии группы.
CREATE TABLE IF NOT EXISTS attendance (
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  date       DATE NOT NULL,
  child_id   TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  present    BOOLEAN NOT NULL,
  marked_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  marked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, date, child_id)
);
CREATE INDEX IF NOT EXISTS attendance_child_idx ON attendance (child_id);

CREATE TABLE IF NOT EXISTS payments (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  child_id    TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  period      TEXT NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount      INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  status      TEXT NOT NULL CHECK (status IN ('Оплачено', 'Не оплачено', 'Частично')),
  note        TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (child_id, period)
);

CREATE TABLE IF NOT EXISTS programs (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  title        TEXT NOT NULL,
  age_range    TEXT NOT NULL DEFAULT '',
  price        INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  period       TEXT NOT NULL DEFAULT 'в месяц',
  description  TEXT NOT NULL DEFAULT '',
  features     JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order   INTEGER NOT NULL DEFAULT 0
);

-- Регулярные занятия группы: «каждый вторник 18:00–19:00».
-- weekday: 1 = понедельник … 7 = воскресенье.
CREATE TABLE IF NOT EXISTS schedule_slots (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  group_id    TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  weekday     SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time  TIME NOT NULL,
  end_time    TIME NOT NULL CHECK (end_time > start_time),
  place       TEXT NOT NULL DEFAULT '',
  valid_from  DATE,
  valid_to    DATE
);
CREATE INDEX IF NOT EXISTS schedule_slots_group_idx ON schedule_slots (group_id);

-- Изменения конкретного дня:
--   cancelled — занятие из регулярного слота отменено;
--   moved     — занятие из слота перенесено на другую дату/время;
--   extra     — дополнительное разовое занятие (без слота).
CREATE TABLE IF NOT EXISTS schedule_exceptions (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  group_id    TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  slot_id     TEXT REFERENCES schedule_slots(id) ON DELETE CASCADE,
  date        DATE NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('cancelled', 'moved', 'extra')),
  new_date    DATE,
  new_start   TIME,
  new_end     TIME,
  place       TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'extra') = (slot_id IS NULL)),
  CHECK (kind <> 'moved' OR (new_date IS NOT NULL AND new_start IS NOT NULL AND new_end IS NOT NULL)),
  CHECK (kind <> 'extra' OR (new_start IS NOT NULL AND new_end IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS schedule_exceptions_slot_date_idx
  ON schedule_exceptions (slot_id, date) WHERE slot_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS schedule_exceptions_group_idx ON schedule_exceptions (group_id, date);

-- Журнал действий: кто, когда и что менял. Видит только администратор.
CREATE TABLE IF NOT EXISTS audit_log (
  id         BIGSERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id    TEXT,
  username   TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL DEFAULT '',
  entity_id  TEXT NOT NULL DEFAULT '',
  ip         TEXT NOT NULL DEFAULT '',
  details    JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at DESC);

-- Уведомления для приложения: родитель узнаёт, что ребёнка отметили на
-- занятии, что тренировку отменили или перенесли. Приложение само
-- забирает новые записи (GET /api/notifications) — без сторонних push-сервисов.
CREATE TABLE IF NOT EXISTS notifications (
  id          BIGSERIAL PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, id);

-- «Ребёнок не придёт»: родитель заранее предупреждает тренера.
CREATE TABLE IF NOT EXISTS absences (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  child_id    TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  date        DATE NOT NULL,
  reason      TEXT NOT NULL DEFAULT '',
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (child_id, date)
);
CREATE INDEX IF NOT EXISTS absences_date_idx ON absences (date);

-- Заметки тренера/администратора о ребёнке. Родителям не показываются.
CREATE TABLE IF NOT EXISTS child_notes (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  child_id    TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  author_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  text        TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 1000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS child_notes_child_idx ON child_notes (child_id, created_at DESC);

-- Объявления академии: для всех (group_id IS NULL) или для одной группы.
CREATE TABLE IF NOT EXISTS announcements (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  author_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  group_id    TEXT REFERENCES groups(id) ON DELETE CASCADE,
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 150),
  body        TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS announcements_created_idx ON announcements (created_at DESC);
