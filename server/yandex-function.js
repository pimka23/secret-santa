import { readFile } from "node:fs/promises";
import roomApi, { SantaRoom } from "./worker.mjs";
import { ydbRoomStorage } from "./ydb-storage.mjs";

const githubOrigin = process.env.APP_ORIGIN || "https://pimka23.github.io";
const publicFiles = new Map([
  ["/", ["room.html", "text/html; charset=utf-8"]],
  ["/room.html", ["room.html", "text/html; charset=utf-8"]],
  ["/room.js", ["room.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/assets/star.svg", ["assets/star.svg", "image/svg+xml"]],
]);

function failure(statusCode, error) {
  return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error }) };
}

async function servePage(path) {
  const file = publicFiles.get(path);
  if (!file) return failure(404, "not_found");
  const [name, contentType] = file;
  return {
    statusCode: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
      "Content-Security-Policy": "default-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
    body: await readFile(new URL("../" + name, import.meta.url), "utf8"),
  };
}

export function createHandler(storageFor = ydbRoomStorage) {
  const ROOMS = {
    getByName(id) {
      const room = new SantaRoom({ storage: storageFor(id) });
      return { fetch: (input, init) => room.fetch(new Request(input, init)) };
    },
  };
  return async event => {
    const headers = new Headers(event.headers);
    const method = event.httpMethod;
    const site = event.requestContext?.apiGateway?.operationContext?.surface === "site";
    let path = event.queryStringParameters?.path ?? "";
    let appOrigin = githubOrigin;
    if (site) {
      const host = headers.get("Host")?.toLowerCase();
      if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)?\.apigw\.yandexcloud\.net$/.test(host ?? "")) {
        return failure(403, "forbidden");
      }
      appOrigin = "https://" + host;
      path = new URL(event.url ?? event.path ?? "/", appOrigin).pathname;
      if (method === "GET" && publicFiles.has(path)) return servePage(path);
    }

    if (!/^\/api\/rooms(?:\/[a-f0-9]{32}(?:\/(?:join|host|draw|result))?)?$/.test(path)) {
      return failure(404, "not_found");
    }

    headers.delete("Authorization");
    const key = headers.get("X-Santa-Key");
    if (key) headers.set("Authorization", "Bearer " + key);
    const rawBody = method === "POST" ? event.body ?? "" : undefined;
    const body = rawBody && event.isBase64Encoded ? Buffer.from(rawBody, "base64") : rawBody;

    let response;
    try {
      response = await roomApi.fetch(new Request(appOrigin + path, { method, headers, body }), {
        APP_ORIGIN: appOrigin,
        ROOMS,
      });
    } catch {
      response = Response.json({ error: "network" }, {
        status: 503,
        headers: { "Access-Control-Allow-Origin": appOrigin, "Cache-Control": "no-store" },
      });
    }
    const resultHeaders = Object.fromEntries(response.headers);
    if (resultHeaders["access-control-allow-headers"]) {
      resultHeaders["access-control-allow-headers"] += ", X-Santa-Key";
    }
    return { statusCode: response.status, headers: resultHeaders, body: await response.text() };
  };
}

export const handler = createHandler();
