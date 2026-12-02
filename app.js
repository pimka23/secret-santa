import { drawRecipients, makeGiftLink, makeWishReply, readGift, readWishReply, withHash } from "./draw.mjs";

const storageKey = "family-secret-santa-v1";
const defaultEvent = "Семейный Тайный Санта";
const $ = id => document.getElementById(id);
const form = $("draw-form");
const participantList = $("participant-list");
const formError = $("form-error");
const addButton = $("add-participant");
const eventFields = [$("event-name"), $("budget"), $("event-date")];
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" });
let assignments = null;
let organizerReady = false;

function readDraft() {
  try {
    return JSON.parse(localStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

function collectDraft() {
  return {
    participants: [...participantList.children].map(element => ({
      name: element.querySelector(".participant-name").value,
      wish: element.querySelector(".participant-wish").value,
    })),
    event: $("event-name").value,
    budget: $("budget").value,
    date: $("event-date").value,
    assignments,
  };
}

function saveDraft() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(collectDraft()));
    return true;
  } catch {
    return false;
  }
}

function updateRows() {
  const rows = [...participantList.children];
  rows.forEach((element, index) => {
    const number = index + 1;
    element.querySelector(".participant-index").textContent = number;
    element.querySelector(".participant-name").setAttribute("aria-label", "Имя участника " + number);
    element.querySelector(".participant-wish").setAttribute("aria-label", "Пожелание участника " + number + " (необязательно)");
    const remove = element.querySelector(".remove-button");
    remove.disabled = rows.length <= 2;
    remove.setAttribute("aria-label", "Удалить участника " + number);
  });
}

function addRow({ name = "", wish = "" } = {}) {
  const row = $("participant-template").content.firstElementChild.cloneNode(true);
  const nameInput = row.querySelector(".participant-name");
  nameInput.value = name;
  row.querySelector(".participant-wish").value = wish;
  row.querySelector(".remove-button").addEventListener("click", () => {
    const neighbor = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    updateRows();
    clearError();
    saveDraft();
    neighbor?.querySelector(".participant-name").focus();
  });
  participantList.append(row);
  return nameInput;
}

function populate(draft) {
  participantList.replaceChildren();
  const rows = draft?.participants?.length >= 2 ? draft.participants : [{}, {}, {}];
  for (const participant of rows) addRow(participant);
  updateRows();
  $("event-name").value = draft?.event ?? "";
  $("budget").value = draft?.budget ?? "";
  $("event-date").value = draft?.date ?? "";
}

function clearError() {
  formError.hidden = true;
  form.querySelector('[aria-invalid="true"]')?.removeAttribute("aria-invalid");
}

function showError(message, input) {
  formError.textContent = message;
  formError.hidden = false;
  input?.setAttribute("aria-invalid", "true");
  input?.focus();
}

function showSetup() {
  $("setup").hidden = false;
  $("results").hidden = true;
  $("hero-link").href = "#setup";
  $("hero-link").firstChild.textContent = "Розыгрыш в браузере ";
  $("help-link").hidden = false;
}

async function copyLink(input, status, message) {
  try {
    await navigator.clipboard.writeText(input.value);
    status.textContent = message;
  } catch {
    const field = input.closest("label[hidden]");
    if (field) field.hidden = false;
    input.focus();
    input.select();
    status.textContent = "Ссылка выделена. Скопируйте её вручную.";
  }
}

function showResults(saved = true) {
  const draft = collectDraft();
  const participants = draft.participants.filter(({ name }) => name.trim());
  const list = $("share-list");
  const status = $("copy-status");
  list.replaceChildren();
  status.textContent = saved ? "" : "Браузер не смог сохранить розыгрыш. Скопируйте ссылки перед закрытием страницы.";
  participants.forEach(({ name }, giver) => {
    const recipient = participants[assignments[giver]];
    const url = makeGiftLink(location.href, {
      giver: name.trim(),
      recipient: recipient.name.trim(),
      wish: recipient.wish.trim(),
      event: draft.event.trim() || defaultEvent,
      budget: draft.budget.trim(),
      date: draft.date,
    });
    const row = document.createElement("div");
    row.className = "share-row";
    const label = document.createElement("label");
    label.textContent = name.trim();
    const input = document.createElement("input");
    input.readOnly = true;
    input.value = url;
    input.addEventListener("focus", () => input.select());
    label.append(input);
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy-button";
    copy.textContent = "Скопировать";
    copy.setAttribute("aria-label", "Скопировать ссылку для «" + name.trim() + "»");
    copy.addEventListener("click", () => copyLink(input, status, "Ссылка для «" + name.trim() + "» скопирована."));
    row.append(label, copy);
    list.append(row);
  });
  $("setup").hidden = true;
  $("results").hidden = false;
  $("hero-link").href = "#results";
  $("hero-link").firstChild.textContent = "Посмотреть ссылки ";
  $("help-link").hidden = true;
}

function focusSection(id) {
  const heading = $(id);
  heading.tabIndex = -1;
  heading.focus();
  heading.scrollIntoView({ block: "start" });
}

function saveEdits() {
  clearError();
  saveDraft();
}

function normalizeName(name) {
  return name.trim().replace(/\s+/g, " ").normalize("NFC").toLocaleLowerCase("ru");
}

form.addEventListener("input", saveEdits);
for (const field of eventFields) field.addEventListener("input", saveEdits);

addButton.addEventListener("click", () => {
  addRow().focus();
  updateRows();
  saveDraft();
});

form.addEventListener("submit", event => {
  event.preventDefault();
  clearError();
  const names = new Set();
  for (const row of participantList.children) {
    const input = row.querySelector(".participant-name");
    const name = normalizeName(input.value);
    if (!name) {
      if (row.querySelector(".participant-wish").value.trim()) {
        showError("Добавьте имя участника с этим пожеланием.", input);
        return;
      }
      continue;
    }
    if (names.has(name)) {
      showError("Имена повторяются. Добавьте фамилию или домашнее прозвище.", input);
      return;
    }
    names.add(name);
  }
  if (names.size < 2) {
    const empty = [...participantList.querySelectorAll(".participant-name")].find(input => !input.value.trim());
    showError("Добавьте как минимум два имени.", empty);
    return;
  }
  assignments = drawRecipients(names.size);
  showResults(saveDraft());
  focusSection("results-title");
});

$("edit-draw").addEventListener("click", () => {
  if (!confirm("Если вы разыграете заново, отправьте всем новые ссылки. По прежним ссылкам останутся прежние имена. Продолжить?")) return;
  assignments = null;
  saveDraft();
  showSetup();
  focusSection("setup-title");
});

$("delete-draw").addEventListener("click", () => {
  if (!confirm("Удалить участников и результаты из этого браузера? Отправленные ссылки останутся действительными.")) return;
  try {
    localStorage.removeItem(storageKey);
  } catch {
    $("copy-status").textContent = "Браузер не разрешил удалить сохранённые данные.";
    return;
  }
  assignments = null;
  populate(null);
  showSetup();
  focusSection("setup-title");
});

function fillGuestDetails(gift) {
  const details = $("guest-details");
  details.replaceChildren();
  const date = gift.date ? dateFormat.format(new Date(gift.date + "T00:00:00Z")) : "";
  for (const [label, value] of [["Бюджет", gift.budget], ["Дата обмена", date]]) {
    if (!value) continue;
    const item = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    item.append(term, description);
    details.append(item);
  }
  details.hidden = !details.children.length;
}

function showGuest(hash) {
  const gift = readGift(hash);
  $("guest-event").textContent = gift?.event ?? "Тайный Санта";
  $("guest-title").textContent = gift ? "Привет, " + gift.giver + "!" : "Ссылка не открылась";
  $("guest-intro").textContent = gift
    ? "Здесь имя того, кому ты даришь подарок. Открой его, когда никто не подсматривает."
    : "Попроси организатора прислать личную ссылку ещё раз.";
  fillGuestDetails(gift ?? {});
  $("guest-home").hidden = Boolean(gift);
  $("reveal-panel").hidden = true;
  $("reveal").hidden = !gift;
  $("recipient").textContent = gift?.recipient ?? "";
  $("recipient-wish").hidden = !gift?.wish;
  $("recipient-wish").textContent = gift?.wish ? "Пожелание: " + gift.wish : "";
}

$("reveal").addEventListener("click", () => {
  $("reveal").hidden = true;
  $("reveal-panel").hidden = false;
  $("recipient").focus();
});

$("copy-invite").addEventListener("click", () => {
  const input = $("invite-link");
  input.value = withHash(location.href, "wish");
  copyLink(input, $("invite-status"), "Ссылка скопирована. Отправьте её участникам.");
});

$("wish-form").addEventListener("input", () => {
  $("wish-error").hidden = true;
  $("wish-output").hidden = true;
});

$("wish-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = $("wish-name");
  if (!name.value.trim()) {
    $("wish-error").hidden = false;
    name.focus();
    return;
  }
  $("wish-link").value = makeWishReply(location.href, name.value, $("wish-text").value);
  $("wish-status").textContent = "";
  $("wish-output").hidden = false;
  $("copy-wish").focus();
});

$("copy-wish").addEventListener("click", () => {
  copyLink($("wish-link"), $("wish-status"), "Ссылка скопирована. Вставь её в сообщение организатору.");
});

$("open-paste").addEventListener("click", event => {
  event.preventDefault();
  $("wish-paste").open = true;
  $("pasted-link").focus();
});

$("paste-reply").addEventListener("submit", event => {
  event.preventDefault();
  const input = $("pasted-link");
  let hash;
  try {
    hash = new URL(input.value).hash;
  } catch {
    hash = "";
  }
  if (!readWishReply(hash)) {
    $("paste-error").hidden = false;
    input.focus();
    return;
  }
  $("paste-error").hidden = true;
  $("wish-paste").open = false;
  input.value = "";
  location.hash = hash;
});

function findParticipantRows(name) {
  const normalized = normalizeName(name);
  return [...participantList.children].filter(row => (
    normalizeName(row.querySelector(".participant-name").value) === normalized
  ));
}

function showReply(reply) {
  const rows = reply ? findParticipantRows(reply.name) : [];
  $("reply-title").textContent = reply?.name ?? "Ссылка не открылась";
  $("reply-text").hidden = !reply;
  $("reply-text").textContent = reply?.wish || "Участник записался без пожелания.";
  $("reply-status").textContent = "";
  $("reply-home").href = assignments ? "#results" : "#setup";
  const accept = $("accept-reply");
  accept.hidden = !reply || rows.length > 1;
  accept.textContent = "Сохранить ответ";

  const intro = $("reply-intro");
  if (!reply) {
    intro.textContent = "Попросите участника прислать ссылку с ответом ещё раз.";
  } else if (rows.length > 1) {
    intro.textContent = "В списке есть несколько участников с этим именем. Уточните имена и снова откройте ответ.";
  } else if (assignments && !rows.length) {
    intro.textContent = "Этот участник добавился после жеребьёвки. Чтобы включить его, проведите розыгрыш заново и разошлите новые ссылки.";
    accept.textContent = "Добавить и вернуться к настройке";
  } else if (assignments) {
    intro.textContent = "Сохраните ответ и повторно отправьте обновлённую ссылку тому, кто дарит подарок этому участнику.";
  } else {
    intro.textContent = "Сохраните ответ в браузере, в котором проводите розыгрыш.";
  }
}

$("accept-reply").addEventListener("click", () => {
  const reply = readWishReply(location.hash);
  if (!reply) return;
  const rows = findParticipantRows(reply.name);
  if (rows.length > 1) return;
  const row = rows[0] ?? [...participantList.children].find(element => (
    !element.querySelector(".participant-name").value.trim()
    && !element.querySelector(".participant-wish").value.trim()
  )) ?? addRow().closest(".participant");
  if (!rows.length) {
    assignments = null;
    row.querySelector(".participant-name").value = reply.name;
  }
  row.querySelector(".participant-wish").value = reply.wish;
  updateRows();
  clearError();
  const saved = saveDraft();
  $("accept-reply").hidden = true;
  $("reply-status").textContent = saved
    ? "Ответ сохранён."
    : "Ответ добавлен на этой вкладке. Браузер не смог сохранить его после закрытия страницы.";
  if (assignments) {
    $("reply-status").textContent += " Откройте список ссылок и перешлите ссылки с обновлёнными пожеланиями.";
  }
  $("reply-home").href = assignments ? "#results" : "#setup";
  $("reply-home").focus();
});

function loadOrganizer() {
  const draft = readDraft();
  populate(draft);
  assignments = draft?.assignments ?? null;
  organizerReady = true;
}

function route() {
  const hash = location.hash;
  const isGuest = hash.startsWith("#gift");
  const isWish = hash === "#wish";
  const isReply = hash.startsWith("#wish-reply");
  $("guest").hidden = !isGuest;
  $("wish-entry").hidden = !isWish;
  $("wish-reply").hidden = !isReply;
  $("organizer").hidden = isGuest || isWish || isReply;
  if (isGuest || isWish || isReply) {
    $("help-link").hidden = true;
    if (isGuest) showGuest(hash);
    if (isReply) {
      if (!organizerReady) loadOrganizer();
      showReply(readWishReply(hash));
    }
    return;
  }
  if (!organizerReady) loadOrganizer();
  if (assignments) showResults();
  else showSetup();
}

window.addEventListener("hashchange", route);
window.addEventListener("storage", event => {
  if (!organizerReady || (event.key !== storageKey && event.key !== null)) return;
  loadOrganizer();
  route();
});
route();
