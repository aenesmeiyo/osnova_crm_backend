// Простая защита от подбора пароля и спама заявок — без внешних
// библиотек. Считает НЕУДАЧНЫЕ попытки по IP-адресу в памяти процесса.
// Успешные запросы счётчик не трогают, поэтому обычная работа не блокируется.
// Для одного сервера этого достаточно; при нескольких серверах за
// балансировщиком нагрузки понадобится общее хранилище (например Redis).

const buckets = new Map(); // key -> { count, firstAttemptAt, blockedUntil }

function getClientIp(req) {
  // По умолчанию используем реальный адрес TCP-соединения — его нельзя
  // подделать со стороны клиента. Заголовок X-Forwarded-For учитываем
  // ТОЛЬКО если TRUST_PROXY=true в .env (то есть сайт стоит за настроенным
  // реверс-прокси, который сам его выставляет и не даёт подделать).
  // Если довериться этому заголовку без прокси — кто угодно сможет
  // обходить защиту от подбора пароля и спама, просто меняя заголовок.
  const config = require("../config");
  if (config.trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    if (forwarded) return forwarded.split(",")[0].trim();
  }
  return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "unknown";
}

// Только читает текущее состояние блокировки, ничего не изменяет.
function isBlocked(key) {
  const bucket = buckets.get(key);
  const now = Date.now();
  if (bucket && bucket.blockedUntil && bucket.blockedUntil > now) {
    return { blocked: true, retryAfterSec: Math.ceil((bucket.blockedUntil - now) / 1000) };
  }
  return { blocked: false, retryAfterSec: 0 };
}

// Отмечает одну неудачную попытку; если превышен лимит — блокирует key
// на blockMs миллисекунд. maxAttempts — сколько неудач допускается
// за windowMs до блокировки.
function recordFailure(key, { maxAttempts, windowMs, blockMs }) {
  const now = Date.now();
  let bucket = buckets.get(key);

  if (!bucket || now - bucket.firstAttemptAt > windowMs) {
    bucket = { count: 0, firstAttemptAt: now, blockedUntil: 0 };
  }

  bucket.count += 1;
  if (bucket.count >= maxAttempts) {
    bucket.blockedUntil = now + blockMs;
  }
  buckets.set(key, bucket);
}

// Сбрасывает счётчик неудач (вызывается после успешного входа).
function reset(key) {
  buckets.delete(key);
}

// Периодически чистим старые записи, чтобы Map не рос бесконечно.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets.entries()) {
    const stale = (!bucket.blockedUntil || bucket.blockedUntil < now) && now - bucket.firstAttemptAt > 60 * 60 * 1000;
    if (stale) buckets.delete(key);
  }
}, 10 * 60 * 1000).unref();

module.exports = { getClientIp, isBlocked, recordFailure, reset };
