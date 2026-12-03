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
