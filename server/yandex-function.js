import roomApi, { SantaRoom } from "./worker.mjs";
import { ydbRoomStorage } from "./ydb-storage.mjs";

const appOrigin = process.env.APP_ORIGIN || "https://pimka23.github.io";

export function createHandler(storageFor = ydbRoomStorage) {
  const env = {
    APP_ORIGIN: appOrigin,
    ROOMS: {
      getByName(id) {
        const room = new SantaRoom({ storage: storageFor(id) });
        return { fetch: (input, init) => room.fetch(new Request(input, init)) };
      },
    },
  };

  return async event => {
    const path = event.queryStringParameters?.path ?? "";
    if (!/^\/api\/rooms(?:\/[a-f0-9]{32}(?:\/(?:join|host|draw|result))?)?$/.test(path)) {
      return { statusCode: 404, headers: { "Content-Type": "application/json" }, body: '{"error":"not_found"}' };
    }

    const headers = new Headers(event.headers);
    headers.delete("Authorization");
    const key = headers.get("X-Santa-Key");
    if (key) headers.set("Authorization", "Bearer " + key);
    const method = event.httpMethod;
    const rawBody = method === "POST" ? event.body ?? "" : undefined;
    const body = rawBody && event.isBase64Encoded ? Buffer.from(rawBody, "base64") : rawBody;

    let response;
    try {
      response = await roomApi.fetch(new Request("https://localhost" + path, { method, headers, body }), env);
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
