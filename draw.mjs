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

export function makeGiftLink(base, gift) {
  const bytes = textEncoder.encode(JSON.stringify({
    v: 1,
    g: gift.giver,
    r: gift.recipient,
    w: gift.wish,
    e: gift.event,
    b: gift.budget,
    d: gift.date,
  }));
  const payload = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const url = new URL(base);
  url.search = "";
  url.hash = "gift=" + payload;
  return url.href;
}

export function readGift(hash) {
  const match = /^#gift=([A-Za-z0-9_-]{1,5000})$/.exec(hash);
  if (!match) return null;
  try {
    const binary = atob(match[1].replaceAll("-", "+").replaceAll("_", "/"));
    const payload = JSON.parse(textDecoder.decode(Uint8Array.from(binary, char => char.charCodeAt(0))));
    if (payload?.v !== 1) return null;
    const { g: giver, r: recipient, w: wish, e: event, b: budget, d: date } = payload;
    for (const [value, limit, required] of [
      [giver, 60, true], [recipient, 60, true], [wish, 240, false],
      [event, 80, true], [budget, 50, false], [date, 10, false],
    ]) {
      if (typeof value !== "string" || value.length > limit || (required && !value.trim())) return null;
    }
    if (date && !isGiftDate(date)) return null;
    return { giver, recipient, wish, event, budget, date };
  } catch {
    return null;
  }
}

function isGiftDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}
