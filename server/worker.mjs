import { drawRecipients } from "../draw.mjs";

const roomId = /^[a-f0-9]{32}$/;
const secretKey = /^[a-f0-9]{64}$/;
const minimumParticipants = 4;
const maximumParticipants = 40;
const roomLifetime = 90 * 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();

function json(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(error, status) {
  return json({ error }, status);
}

function clean(value, maxLength) {
  return typeof value === "string" && value.length <= maxLength ? value.trim() : null;
}

async function keyDigest(key) {
  if (typeof key !== "string" || !secretKey.test(key)) return null;
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(key));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function readJson(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(4096);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > buffer.length) {
        await reader.cancel();
        return null;
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length)));
  } catch {
    return null;
  }
}

function normalizeName(name) {
  return name.replace(/\s+/g, " ").normalize("NFC").toLocaleLowerCase("ru");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = /^\/api\/rooms\/([a-f0-9]{32})(?:\/(join|host|draw|result))?$/.exec(url.pathname);
    const origin = request.headers.get("Origin");
    if (origin && origin !== env.APP_ORIGIN) return failure("forbidden", 403);
    const headers = {
      "Access-Control-Allow-Origin": env.APP_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS" && (match || url.pathname === "/api/rooms")) {
      return new Response(null, { status: 204, headers });
    }

    let response;
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      const data = await readJson(request);
      if (typeof data?.id !== "string" || !roomId.test(data.id)) {
        response = failure("invalid", 400);
      } else {
        response = await env.ROOMS.getByName(data.id).fetch("https://room/create", {
          method: "POST",
          body: JSON.stringify(data),
        });
      }
    } else if (match) {
      response = await env.ROOMS.getByName(match[1]).fetch(
        new Request("https://room/" + (match[2] ?? "info"), request),
      );
    } else {
      response = failure("not_found", 404);
    }
    const result = new Response(response.body, response);
    for (const [name, value] of Object.entries(headers)) result.headers.set(name, value);
    return result;
  },
};

function hostView(room) {
  return { title: room.title, drawn: Boolean(room.recipients), participants: room.members.map(({ name }) => name) };
}

export class SantaRoom {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch(request) {
    const action = new URL(request.url).pathname;
    if (action === "/create" && request.method === "POST") return this.create(await readJson(request));
    if (action === "/join" && request.method === "POST") return this.join(await readJson(request));
    const room = await this.storage.get("room");
    if (!room || room.expiresAt <= Date.now()) return failure("not_found", 404);
    if (action === "/info" && request.method === "GET") {
      return json({ title: room.title, drawn: Boolean(room.recipients) });
    }
    const bearer = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") ?? "");
    const key = await keyDigest(bearer?.[1]);
    if (action === "/result" && request.method === "GET") {
      const index = room.members.findIndex(member => member.key === key);
      if (index < 0) return failure("forbidden", 403);
      if (!room.recipients) return json({ title: room.title, name: room.members[index].name, drawn: false });
      const recipient = room.members[room.recipients[index]];
      return json({
        title: room.title, name: room.members[index].name, drawn: true,
        recipient: recipient.name, wish: recipient.wish,
      });
    }
    if (key !== room.hostKey) return failure("forbidden", 403);
    if (action === "/host" && request.method === "GET") return json(hostView(room));
    if (action === "/draw" && request.method === "POST") return this.draw();
    return failure("not_found", 404);
  }

  async create(data) {
    const title = clean(data?.title, 80);
    const name = clean(data?.name, 60);
    const wish = clean(data?.wish, 240);
    const [hostKey, memberKey] = await Promise.all([keyDigest(data?.hostKey), keyDigest(data?.memberKey)]);
    if (!title || !name || wish === null || !hostKey || !memberKey || hostKey === memberKey) {
      return failure("invalid", 400);
    }
    return this.storage.transaction(async txn => {
      const existing = await txn.get("room");
      if (existing) {
        if (existing.hostKey === hostKey && existing.members[0].key === memberKey) return json({ ok: true });
        return failure("conflict", 409);
      }
      const expiresAt = Date.now() + roomLifetime;
      await txn.setAlarm(expiresAt);
      await txn.put("room", { title, hostKey, expiresAt, members: [{ name, wish, key: memberKey }], recipients: null });
      return json({ ok: true }, 201);
    });
  }

  async join(data) {
    const name = clean(data?.name, 60);
    const wish = clean(data?.wish, 240);
    const key = await keyDigest(data?.memberKey);
    if (!name || wish === null || !key) return failure("invalid", 400);
    return this.storage.transaction(async txn => {
      const room = await txn.get("room");
      if (!room || room.expiresAt <= Date.now()) return failure("not_found", 404);
      if (key === room.hostKey) return failure("invalid", 400);
      if (room.members.some(member => member.key === key)) return json({ ok: true });
      if (room.recipients) return failure("drawn", 409);
      if (room.members.length >= maximumParticipants) return failure("full", 409);
      if (room.members.some(member => normalizeName(member.name) === normalizeName(name))) return failure("name_taken", 409);
      room.members.push({ name, wish, key });
      await txn.put("room", room);
      return json({ ok: true }, 201);
    });
  }

  async draw() {
    return this.storage.transaction(async txn => {
      const room = await txn.get("room");
      if (!room || room.expiresAt <= Date.now()) return failure("not_found", 404);
      if (room.recipients) return json(hostView(room));
      if (room.members.length < minimumParticipants) return failure("too_few", 409);
      room.recipients = drawRecipients(room.members.length);
      await txn.put("room", room);
      return json(hostView(room));
    });
  }

  async alarm() {
    await this.storage.deleteAll();
  }
}
