const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

function randomBelow(limit) {
  const range = 2 ** 32;
  const ceiling = range - (range % limit);
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= ceiling);
  return buffer[0] % limit;
}

export function drawRecipients(count) {
  if (!Number.isSafeInteger(count) || count < 2) {
    throw new RangeError("The draw needs at least two participants.");
  }
  let recipients;
  do {
    recipients = Array.from({ length: count }, (_, index) => index);
    for (let index = count - 1; index > 0; index--) {
      const selected = randomBelow(index + 1);
      [recipients[index], recipients[selected]] = [recipients[selected], recipients[index]];
    }
  } while (recipients.some((recipient, giver) => recipient === giver));
  return recipients;
}

export function withHash(base, hash) {
  const url = new URL(base);
  url.search = "";
  url.hash = hash;
  return url.href;
}

function pack(payload) {
  const bytes = textEncoder.encode(JSON.stringify(payload));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function unpack(encoded) {
  if (!/^[A-Za-z0-9_-]{1,5000}$/.test(encoded)) return null;
  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const payload = JSON.parse(textDecoder.decode(Uint8Array.from(binary, char => char.charCodeAt(0))));
    return payload?.v === 1 ? payload : null;
  } catch {
    return null;
  }
}

export function makeGiftLink(base, gift) {
  return withHash(base, "gift=" + pack({
    v: 1,
    g: gift.giver,
    r: gift.recipient,
    w: gift.wish,
    e: gift.event,
    b: gift.budget,
    d: gift.date,
  }));
}

function readPayload(hash, prefix) {
  return hash.startsWith(prefix) ? unpack(hash.slice(prefix.length)) : null;
}

export function readGift(hash) {
  const payload = readPayload(hash, "#gift=");
  if (!payload) return null;
  const { g: giver, r: recipient, w: wish, e: event, b: budget, d: date } = payload;
  for (const [value, limit, required] of [
    [giver, 60, true], [recipient, 60, true], [wish, 240, false],
    [event, 80, true], [budget, 50, false], [date, 10, false],
  ]) {
    if (typeof value !== "string" || value.length > limit || (required && !value.trim())) return null;
  }
  if (date && !isGiftDate(date)) return null;
  return { giver, recipient, wish, event, budget, date };
}

export function makeWishReply(base, name, wish) {
  return withHash(base, "wish-reply=" + pack({ v: 1, n: name.trim(), w: wish.trim() }));
}

export function readWishReply(hash) {
  const payload = readPayload(hash, "#wish-reply=");
  if (typeof payload?.n !== "string" || !payload.n.trim() || payload.n.length > 60) return null;
  if (typeof payload.w !== "string" || payload.w.length > 240) return null;
  return { name: payload.n.trim(), wish: payload.w.trim() };
}

function isGiftDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}
