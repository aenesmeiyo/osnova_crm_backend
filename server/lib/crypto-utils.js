// Пароли и токены сессии — только на встроенном модуле crypto
// Node.js. Внешние библиотеки (bcrypt) не используются
// намеренно, чтобы установка проекта не зависела от нативной сборки
// пакетов и всегда проходила гладко на любой машине.

const crypto = require("crypto");

const SCRYPT_KEYLEN = 64;

function hashPassword(plain) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("hex");
    crypto.scrypt(String(plain), salt, SCRYPT_KEYLEN, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString("hex")}`);
    });
  });
}

function verifyPassword(plain, stored) {
  return new Promise((resolve, reject) => {
    if (!stored || typeof stored !== "string" || !stored.includes(":")) {
      return resolve(false);
    }
    const [salt, key] = stored.split(":");
    crypto.scrypt(String(plain), salt, SCRYPT_KEYLEN, (err, derivedKey) => {
      if (err) return reject(err);
      const keyBuf = Buffer.from(key, "hex");
      if (keyBuf.length !== derivedKey.length) return resolve(false);
      resolve(crypto.timingSafeEqual(keyBuf, derivedKey));
    });
  });
}

// Токен сессии — 32 случайных байта. Клиенту отдаём сам токен, в базе
// храним только его SHA-256: украденная копия базы не даёт войти.
function generateToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

module.exports = { hashPassword, verifyPassword, generateToken, hashToken };
