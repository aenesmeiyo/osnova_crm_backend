const db = require("../db");
const v = require("../lib/validate");
const { sendJson, badRequest, notFound } = require("../lib/http");
const { withAuth, withPublic } = require("../lib/auth-helpers");
const { hashPassword } = require("../lib/crypto-utils");
const { getClientIp, isBlocked, recordFailure } = require("../lib/rate-limit");
const { audit } = require("../lib/audit");
const { notify, adminIds } = require("../lib/notify");

const APPLY_LIMIT = { maxAttempts: 8, windowMs: 30 * 60 * 1000, blockMs: 30 * 60 * 1000 };
const STATUSES = ["Новый", "В работе", "Принят", "Отказ"];
const GENDERS = ["Мужской", "Женский"];

const APP_COLUMNS = `id, num, created_at AS "createdAt", parent_fio AS "parentFio", child_fio AS "childFio",
  gender, dob, phone, email, branch_id AS "branchId", status, comment,
  enrolled_group_id AS "enrolledGroupId", enrolled_child_id AS "enrolledChildId",
  consent_given AS "consentGiven", consent_at AS "consentAt"`;

module.exports = function registerApplicationRoutes(router) {
  // Публичная подача заявки — с сайта или из приложения, без входа.
  router.post(
    "/applications",
    withPublic(async (req, res) => {
      const limitKey = `apply:${getClientIp(req)}`;
      const blockStatus = isBlocked(limitKey);
      if (blockStatus.blocked) {
        res.setHeader("Retry-After", String(blockStatus.retryAfterSec));
        return sendJson(res, 429, { error: "Слишком много заявок подряд с вашего адреса. Попробуйте позже." });
      }
      // Каждая попытка (и удачная тоже) считается — защита от спама заявками.
      recordFailure(limitKey, APPLY_LIMIT);

      const b = req.body;
      const parentFio = v.str(b.parentFio, "ФИО родителя", { max: 120, required: true });
      const childFio = v.str(b.childFio, "ФИО ребёнка", { max: 120, required: true });
      const gender = v.oneOf(b.gender, "Пол ребёнка", GENDERS);
      const dob = v.date(b.dob, "Дата рождения");
      const phone = v.phone(b.phone, "Телефон", { required: true });
      const email = v.email(b.email);
      const branchId = v.id(b.branchId, "филиал");
      if (b.consent !== true) throw badRequest("Нужно согласие на обработку персональных данных");

      const branch = await db.one("SELECT id FROM branches WHERE id = $1", [branchId]);
      if (!branch) throw badRequest("Выбранный филиал не найден");

      const app = await db.one(
        `INSERT INTO applications (parent_fio, child_fio, gender, dob, phone, email, branch_id, consent_given, consent_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, now()) RETURNING num`,
        [parentFio, childFio, gender, dob, phone, email, branchId]
      );
      // Администраторам — уведомление, чтобы быстрее перезвонить родителю.
      notify(await adminIds(), {
        kind: "application",
        title: `Новая заявка №${app.num}`,
        body: `${childFio} — ${parentFio}, ${phone}`,
        data: { num: app.num },
      });
      sendJson(res, 200, { ok: true, num: app.num });
    })
  );

  router.get(
    "/applications",
    withAuth(["admin"], async (req, res) => {
      sendJson(res, 200, await db.many(`SELECT ${APP_COLUMNS} FROM applications ORDER BY num DESC`));
    })
  );

  router.patch(
    "/applications/:id",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const { status, comment } = req.body;
      const app = await db.one(
        `UPDATE applications SET
           status = COALESCE($2, status),
           comment = COALESCE($3, comment)
         WHERE id = $1 RETURNING ${APP_COLUMNS}`,
        [
          id,
          status === undefined ? null : v.oneOf(status, "Статус", STATUSES),
          comment === undefined ? null : v.str(comment, "Комментарий", { max: 2000, multiline: true }),
        ]
      );
      if (!app) throw notFound("Заявка не найдена");
      audit(req, user, "update", "application", id, { status, comment: comment !== undefined });
      sendJson(res, 200, app);
    })
  );

  // Принять заявку: создать ребёнка в выбранной группе, при необходимости —
  // создать аккаунт родителя (или привязать к уже существующему по телефону).
  router.post(
    "/applications/:id/accept",
    withAuth(["admin"], async (req, res, params, user) => {
      const id = v.id(params.id);
      const groupId = v.id(req.body.groupId, "группа");
      const createParentAccount = v.bool(req.body.createParentAccount);
      let parentUsername = null;
      let parentPassword = null;
      let passwordHash = null;
      if (createParentAccount) {
        parentUsername = v.username(req.body.parentUsername);
        parentPassword = v.password(req.body.parentPassword);
        passwordHash = await hashPassword(parentPassword);
      }

      const result = await db.tx(async (t) => {
        // FOR UPDATE — две одновременные попытки принять одну заявку не создадут двух детей.
        const app = await t.one("SELECT * FROM applications WHERE id = $1 FOR UPDATE", [id]);
        if (!app) throw notFound("Заявка не найдена");
        if (app.status === "Принят") throw badRequest("Эта заявка уже принята");
        const group = await t.one("SELECT id FROM groups WHERE id = $1", [groupId]);
        if (!group) throw badRequest("Группа не найдена");

        const existingParent = await t.one(
          "SELECT id FROM users WHERE role = 'parent' AND phone <> '' AND phone = $1 LIMIT 1",
          [app.phone]
        );
        let parentUserId = existingParent ? existingParent.id : null;

        let createdAccount = null;
        if (!parentUserId && createParentAccount) {
          const taken = await t.one("SELECT 1 FROM users WHERE lower(username) = lower($1)", [parentUsername]);
          if (taken) throw badRequest("Такой логин уже занят — выберите другой");
          const parentUser = await t.one(
            `INSERT INTO users (username, password_hash, role, fio, phone) VALUES ($1, $2, 'parent', $3, $4) RETURNING id`,
            [parentUsername, passwordHash, app.parent_fio, app.phone]
          );
          parentUserId = parentUser.id;
          createdAccount = { username: parentUsername, password: parentPassword };
        }

        const child = await t.one(
          `INSERT INTO children (fio, dob, gender, phone, parent_fio, email, group_id, parent_user_id, application_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id, fio, dob, gender, phone, parent_fio AS "parentFio", email,
                     group_id AS "groupId", COALESCE(parent_user_id, '') AS "parentUserId", application_id AS "applicationId"`,
          [app.child_fio, app.dob, app.gender, app.phone, app.parent_fio, app.email, groupId, parentUserId, app.id]
        );

        const application = await t.one(
          `UPDATE applications SET status = 'Принят', enrolled_group_id = $2, enrolled_child_id = $3
           WHERE id = $1 RETURNING ${APP_COLUMNS}`,
          [app.id, groupId, child.id]
        );
        return { child, application, createdAccount, linkedExistingParent: !!existingParent };
      });

      audit(req, user, "accept", "application", id, { childId: result.child.id, groupId });
      sendJson(res, 200, { ok: true, ...result });
    })
  );
};
