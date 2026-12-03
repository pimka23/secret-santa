const productionApiOrigin = "https://secret-santa-rooms.pimka23.workers.dev";
const localDevelopment = location.hostname === "localhost";
const yandexSite = location.hostname.endsWith(".apigw.yandexcloud.net");
const apiOrigin = localDevelopment ? "http://localhost:8787" : productionApiOrigin;
const regionalEndpoint = localDevelopment ? "" : "https://functions.yandexcloud.net/d4e9qoef5fj9i7fu3662";
const $ = id => document.getElementById(id);
const form = $("room-form");
const roomTitle = $("room-title");
const intro = $("room-intro");
const error = $("room-error");
const defaultTitle = "Семейный Тайный Санта";
const savedKeys = new Map();
const pendingJoins = new Map();
let pendingCreate;
let view;
let generation = 0;
const messages = {
  invalid: "Проверьте имя и заполненные поля.",
  forbidden: "Для этой страницы нужна её личная ссылка.",
  not_found: "Розыгрыш не найден или срок хранения истёк.",
  drawn: "Жеребьёвка уже состоялась. Если вы участвуете, откройте свою личную ссылку.",
  full: "В этом розыгрыше уже 40 участников.",
  name_taken: "Такое имя уже есть. Добавьте фамилию или домашнее прозвище.",
  too_few: "Для закрытого розыгрыша нужны хотя бы четыре участника.",
  network: "Не удалось связаться с сервисом. Попробуйте ещё раз.",
};

function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}

function remember(id, role, key) {
  const storageKey = "santa-room:" + id + ":" + role;
  savedKeys.set(storageKey, key);
  try {
    localStorage.setItem(storageKey, key);
  } catch {
    // The current tab can still use the key when browser storage is unavailable.
  }
}

function remembered(id, role) {
  const storageKey = "santa-room:" + id + ":" + role;
  try {
    return savedKeys.get(storageKey) ?? localStorage.getItem(storageKey);
  } catch {
    return savedKeys.get(storageKey);
  }
}

function link(role, id, key) {
  const url = new URL("room.html", location.href);
  url.hash = role + (view.regional ? "-ru" : "") + "=" + id + (key ? "." + key : "");
  return url.href;
}

function readView() {
  if (!location.hash) return { role: "create", regional: yandexSite || Boolean(regionalEndpoint) };
  const invitation = /^#join(-ru)?=([a-f0-9]{32})$/.exec(location.hash);
  if (invitation) return { role: "join", id: invitation[2], regional: Boolean(invitation[1]) };
  const privateLink = /^#(host|member)(-ru)?=([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(location.hash);
  if (!privateLink) return { role: "invalid" };
  const [, role, region, id, key] = privateLink;
  return { role, id, key, regional: Boolean(region) };
}

async function request(path, { key, method = "GET", data } = {}) {
  const resource = "/api/rooms" + path;
  const headers = {};
  let url = apiOrigin + resource;
  if (yandexSite) {
    url = resource;
    if (key) headers["X-Santa-Key"] = key;
  } else if (view.regional) {
    if (!regionalEndpoint) return { problem: "network" };
    url = new URL(regionalEndpoint);
    url.searchParams.set("path", resource);
    if (key) headers["X-Santa-Key"] = key;
  } else if (key) {
    headers.Authorization = "Bearer " + key;
  }
  if (data) headers["Content-Type"] = "application/json";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { method, headers, body: JSON.stringify(data), signal: controller.signal });
    const payload = await response.json();
    return response.ok ? { payload } : { problem: payload.error ?? "network" };
  } catch {
    return { problem: "network" };
  } finally {
    clearTimeout(timeout);
  }
}

function showError(problem) {
  error.textContent = messages[problem] ?? messages.network;
  error.hidden = false;
}

function showForm(isCreate) {
  form.hidden = false;
  $("room-create-fields").hidden = !isCreate;
  $("room-submit").textContent = isCreate ? "Создать розыгрыш" : "Участвовать";
}

function showHost({ title, participants, drawn }) {
  roomTitle.textContent = title;
  intro.textContent = drawn
    ? "Жеребьёвка завершена. Каждый участник может открыть только свой результат по личной ссылке."
    : "Отправьте семье приглашение. Когда все запишутся, запустите жеребьёвку.";
  $("room-host-panel").hidden = false;
  $("room-count").textContent = "(" + participants.length + ")";
  $("room-participants").replaceChildren(...participants.map(name => {
    const item = document.createElement("li");
    item.textContent = name;
    return item;
  }));
  const draw = $("room-draw");
  draw.hidden = drawn;
  draw.disabled = participants.length < 4;
  if (!drawn && draw.disabled) intro.textContent += " Нужно минимум четыре участника.";
  const ownKey = remembered(view.id, "member");
  const ownLink = $("room-own-link");
  ownLink.hidden = !ownKey;
  if (ownKey) ownLink.href = link("member", view.id, ownKey);
}

function showMember({ title, name, drawn, recipient, wish }) {
  roomTitle.textContent = "Привет, " + name + "!";
  intro.textContent = drawn
    ? title + ". Откройте имя получателя, когда никто не подсматривает."
    : title + ". Вы участвуете. Сохраните личную ссылку и откройте её снова после жеребьёвки.";
  $("room-member-panel").hidden = false;
  $("room-reveal").hidden = !drawn;
  $("room-check").hidden = drawn;
  $("room-result").hidden = true;
  $("room-recipient").textContent = recipient ?? "";
  $("room-recipient-wish").textContent = wish ? "Пожелание: " + wish : "";
  $("room-recipient-wish").hidden = !wish;
  const hostKey = remembered(view.id, "host");
  const back = $("room-return-host");
  back.hidden = !hostKey;
  if (hostKey) back.href = link("host", view.id, hostKey);
}

function go(role, id, key) {
  history.replaceState(null, "", link(role, id, key));
  route();
}

async function route() {
  const current = ++generation;
  view = readView();
  form.hidden = true;
  $("room-host-panel").hidden = true;
  $("room-member-panel").hidden = true;
  $("room-retry").hidden = true;
  $("room-host-link-field").hidden = true;
  $("room-member-link-field").hidden = true;
  $("room-host-status").textContent = "";
  $("room-member-status").textContent = "";
  error.hidden = true;
  roomTitle.textContent = "Тайный Санта";
  if (!apiOrigin) {
    intro.textContent = "Закрытый розыгрыш появится после подключения сервиса жеребьёвки.";
    return;
  }
  if (view.role === "invalid") {
    intro.textContent = "Проверьте, что скопировали ссылку целиком.";
    return;
  }
  if (view.role === "create") {
    intro.textContent = "Создайте розыгрыш и запишитесь как участник. Пожелания и результаты других участников доступны только их дарителям.";
    showForm(true);
    return;
  }
  const { role, id, key } = view;
  const previousKey = role === "join" && remembered(id, "member");
  if (previousKey) {
    go("member", id, previousKey);
    return;
  }
  intro.textContent = "Загружаем розыгрыш…";
  const suffix = { host: "/host", member: "/result", join: "" }[role];
  const { payload, problem } = await request("/" + id + suffix, { key });
  if (current !== generation) return;
  if (problem) {
    intro.textContent = "";
    $("room-retry").hidden = problem !== "network";
    showError(problem);
    return;
  }
  if (role === "host") {
    remember(id, role, key);
    showHost(payload);
  } else if (role === "member") {
    remember(id, role, key);
    showMember(payload);
  } else {
    roomTitle.textContent = payload.title;
    intro.textContent = payload.drawn
      ? "Жеребьёвка уже состоялась. Если вы участвуете, откройте свою личную ссылку."
      : "Впишите своё имя и пожелание. Его увидит участник, которому выпадет дарить вам подарок.";
    if (!payload.drawn) showForm(false);
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const current = generation;
  const fields = { name: $("room-member-name").value.trim(), wish: $("room-wish").value.trim() };
  if (!fields.name) {
    showError("invalid");
    $("room-member-name").focus();
    return;
  }
  const creating = view.role === "create";
  if (creating) {
    pendingCreate ??= { id: randomHex(16), hostKey: randomHex(32), memberKey: randomHex(32) };
  } else if (!pendingJoins.has(view.id)) {
    pendingJoins.set(view.id, randomHex(32));
  }
  const { id, hostKey, memberKey } = creating ? pendingCreate : { id: view.id, memberKey: pendingJoins.get(view.id) };
  const data = creating
    ? { ...fields, id, hostKey, memberKey, title: $("room-name").value.trim() || defaultTitle }
    : { ...fields, memberKey };
  error.hidden = true;
  $("room-submit").disabled = true;
  const { problem } = await request(creating ? "" : "/" + id + "/join", { method: "POST", data });
  $("room-submit").disabled = false;
  if (problem) {
    if (current === generation) showError(problem);
    return;
  }
  remember(id, "member", memberKey);
  if (creating) {
    remember(id, "host", hostKey);
    pendingCreate = undefined;
  } else {
    pendingJoins.delete(id);
  }
  if (current !== generation) return;
  form.reset();
  go(creating ? "host" : "member", id, creating ? hostKey : memberKey);
});

$("room-draw").addEventListener("click", async () => {
  if (!confirm("После жеребьёвки список участников закроется. Провести её сейчас?")) return;
  const current = generation;
  const { id, key } = view;
  const draw = $("room-draw");
  draw.disabled = true;
  error.hidden = true;
  const { payload, problem } = await request("/" + id + "/draw", { key, method: "POST" });
  if (current !== generation) return;
  if (problem) {
    draw.disabled = false;
    showError(problem);
  } else {
    showHost(payload);
  }
});

async function copy(role, panel, message) {
  const text = link(role, view.id, role === "join" ? null : view.key);
  const status = $("room-" + panel + "-status");
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = message;
  } catch {
    const input = $("room-" + panel + "-link");
    input.value = text;
    $("room-" + panel + "-link-field").hidden = false;
    input.focus();
    input.select();
    status.textContent = "Ссылка выделена. Скопируйте её вручную.";
  }
}

$("room-invite-copy").addEventListener("click", () => copy("join", "host", "Отправьте приглашение семье."));
$("room-host-copy").addEventListener("click", () => copy("host", "host", "Ссылка организатора скопирована. Сохраните её у себя."));
$("room-member-copy").addEventListener("click", () => copy("member", "member", "Личная ссылка скопирована. Сохраните её у себя."));
$("room-reveal").addEventListener("click", () => {
  $("room-reveal").hidden = true;
  $("room-result").hidden = false;
  $("room-recipient").focus();
});
for (const button of document.querySelectorAll(".room-refresh")) button.addEventListener("click", route);
window.addEventListener("hashchange", route);
route();
