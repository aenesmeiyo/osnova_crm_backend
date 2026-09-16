// Совсем небольшой роутер вместо Express: регистрируем метод+шаблон пути
// (поддерживаются сегменты вида :id) и находим обработчик по запросу.

class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const paramNames = [];
    const regexStr = pattern
      .split("/")
      .map((segment) => {
        if (segment.startsWith(":")) {
          paramNames.push(segment.slice(1));
          return "([^/]+)";
        }
        return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("/");
    const regex = new RegExp("^" + regexStr + "$");
    this.routes.push({ method, regex, paramNames, handler });
  }

  get(pattern, handler) { this.add("GET", pattern, handler); }
  post(pattern, handler) { this.add("POST", pattern, handler); }
  patch(pattern, handler) { this.add("PATCH", pattern, handler); }
  delete(pattern, handler) { this.add("DELETE", pattern, handler); }

  match(method, pathname) {
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const m = route.regex.exec(pathname);
      if (m) {
        const params = {};
        // Путь уже декодирован в index.js — повторный decodeURIComponent
        // мог бы бросить исключение на символе «%».
        route.paramNames.forEach((name, i) => {
          params[name] = m[i + 1];
        });
        return { handler: route.handler, params };
      }
    }
    return null;
  }
}

module.exports = Router;
