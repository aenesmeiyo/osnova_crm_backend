const config = require("../config");
const { sendJson } = require("../lib/http");
const { withPublic } = require("../lib/auth-helpers");
const { todayLocal } = require("../lib/dates");

module.exports = function registerMetaRoutes(router) {
  // Мобильное приложение запрашивает это при запуске: если его версия
  // ниже minAppVersion, оно попросит обновиться.
  router.get(
    "/meta",
    withPublic(async (req, res) => {
      sendJson(res, 200, { minAppVersion: config.minAppVersion, today: todayLocal() });
    })
  );
};
