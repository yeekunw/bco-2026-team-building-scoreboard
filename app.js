"use strict";

const $ = (selector) => document.querySelector(selector);
const config = window.BCO_CONFIG;
const sessionKey = "bco-2026-mobile-session";
const clientKey = "bco-2026-mobile-client";
let client = localStorage.getItem(clientKey);
if (!client) {
  client = crypto.randomUUID();
  localStorage.setItem(clientKey, client);
}
let session = sessionStorage.getItem(sessionKey);
let board = null;
let selectedRole = null;
let currentTab = "board";
let editing = null;
let refreshing = false;
let chatBusy = false;
let chatIds = "";
let avatarGenerator = null;
let avatarLibraryFailed = false;
const avatarCache = new Map();
const avatarColors = ["b6e3d4", "f6d69d", "c5d6ef", "f2bfbd", "d8c8ed", "e2edb7"];

function message(text) { $("#notice").textContent = text; }
function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== null) item.textContent = text;
  if (className) item.className = className;
  return item;
}

async function rpc(name, payload) {
  if (!config || !config.supabaseUrl || !config.supabaseKey) throw new Error("Add the Supabase URL and publishable key to config.js.");
  const response = await fetch(`${config.supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: config.supabaseKey },
    body: JSON.stringify(payload)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; }
  catch { throw new Error(`Invalid server response (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(data?.message || `Request failed (HTTP ${response.status}).`);
  return data;
}

function chooseRole(role) {
  selectedRole = role;
  const form = $("#login-form");
  form.reset();
  form.elements.pin.type = "password";
  $("#toggle-pin").textContent = "Show";
  $("#toggle-pin").setAttribute("aria-pressed", "false");
  $("#toggle-pin").setAttribute("aria-label", "Show PIN");
  form.hidden = false;
  $("#login-title").textContent = { guest: "Guest Login", member: "AR Member Login", committee: "Committee Login" }[role];
  $("#employee-label").hidden = role === "guest";
  $("#display-label").hidden = role !== "guest";
  $("#pin-label").hidden = role === "member";
  form.elements.employee.required = role !== "guest";
  form.elements.display.required = role === "guest";
  form.elements.pin.required = role !== "member";
  document.querySelectorAll("[data-role]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.role === role)));
  (role === "guest" ? form.elements.display : form.elements.employee).focus();
}

function showLanding() {
  $("#login").hidden = false;
  $("#identity").hidden = true;
  $("#navigation").hidden = true;
  ["board", "chart-view", "committee-view", "avatar-view", "chat-view"].forEach((id) => { document.getElementById(id).hidden = true; });
  $("#login-form").hidden = true;
  document.querySelectorAll("[data-role]").forEach((button) => button.setAttribute("aria-pressed", "false"));
}

function showTab(tab) {
  if (!board) return;
  const allowed = board.role === "guest" ? ["board", "chart", "committee", "avatar"] : ["board", "chart", "committee", "avatar", "chat"];
  const previousTab = currentTab;
  currentTab = allowed.includes(tab) ? tab : "board";
  for (const [name, id] of [["board", "board"], ["chart", "chart-view"], ["committee", "committee-view"], ["avatar", "avatar-view"], ["chat", "chat-view"]]) {
    document.getElementById(id).hidden = currentTab !== name;
  }
  document.querySelectorAll("#navigation [data-tab]").forEach((button) => {
    button.hidden = !allowed.includes(button.dataset.tab);
    if (button.dataset.tab === currentTab) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (currentTab === "avatar" && previousTab !== "avatar") populateAvatarTeams();
  if (currentTab === "chat") loadChat();
}

function appearanceFor(team) {
  const value = team.avatar || {};
  return {
    look: Number.isInteger(value.look) && value.look >= 1 && value.look <= 30 ? value.look : team.id,
    glasses: value.glasses === true,
    background: avatarColors.includes(value.background) ? value.background : "c5d6ef"
  };
}

function avatarUri(appearance) {
  if (!avatarGenerator) return null;
  const key = JSON.stringify(appearance);
  if (!avatarCache.has(key)) avatarCache.set(key, avatarGenerator(appearance));
  return avatarCache.get(key);
}

function avatarBadge(team, className = "team-avatar") {
  const badge = element("div", null, className);
  badge.setAttribute("aria-hidden", "true");
  const fallback = element("span", String(team.id).padStart(2, "0"));
  badge.append(fallback);
  const uri = avatarUri(appearanceFor(team));
  if (uri) {
    const image = element("img");
    image.alt = "";
    image.onload = () => { fallback.hidden = true; };
    image.onerror = () => { image.hidden = true; fallback.hidden = false; };
    image.src = uri;
    badge.append(image);
  }
  return badge;
}

function populateAvatarTeams() {
  const select = $("#avatar-team");
  const previous = select.value;
  select.replaceChildren();
  for (const team of [...board.teams].sort((first, second) => first.id - second.id)) {
    const option = element("option", `Team ${String(team.id).padStart(2, "0")} - ${team.name}`);
    option.value = String(team.id);
    select.append(option);
  }
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
  else {
    const editable = board.teams.find((team) => team.can_edit_avatar);
    if (editable) select.value = String(editable.id);
  }
  loadAvatarSelection();
}

function loadAvatarSelection() {
  const form = $("#avatar-form");
  const team = board?.teams.find((item) => String(item.id) === form.elements.team.value);
  const editable = !!team?.can_edit_avatar;
  $("#avatar-options").disabled = !editable;
  $("#avatar-permission").textContent = team ? (editable ? "" : "Only this team's selected leader or a committee member can edit its avatar.") : "No teams available.";
  $("#avatar-error").textContent = "";
  if (!team) return;
  const appearance = appearanceFor(team);
  form.elements.look.value = String(appearance.look);
  form.elements.glasses.checked = appearance.glasses;
  form.elements.background.value = appearance.background;
  updateAvatarPreview();
}

function updateAvatarPreview() {
  const form = $("#avatar-form");
  const team = board?.teams.find((item) => String(item.id) === form.elements.team.value);
  if (!team) return;
  const look = Number(form.elements.look.value);
  if (!Number.isInteger(look) || look < 1 || look > 30) return;
  const appearance = { look, glasses: form.elements.glasses.checked, background: form.elements.background.value };
  const uri = avatarUri(appearance);
  const image = $("#avatar-preview");
  const fallback = $("#avatar-fallback");
  fallback.textContent = `Team ${String(team.id).padStart(2, "0")}`;
  fallback.hidden = !!uri;
  image.hidden = !uri;
  if (uri) image.src = uri;
  if (avatarLibraryFailed) $("#avatar-error").textContent = "Avatar images could not load. Check your internet connection.";
}

function renderTeams() {
  const list = $("#team-list");
  list.replaceChildren();
  const search = $("#team-search").value.trim().toLowerCase();
  const teams = [...board.teams].sort((first, second) => first.id - second.id).filter((team) =>
    `${team.name} team ${String(team.id).padStart(2, "0")} ${team.id}`.toLowerCase().includes(search));
  if (!teams.length) list.append(element("p", "No teams found.", "muted"));
  for (const team of teams) {
    const card = element("article", null, "team-card");
    const header = element("div", null, "team-header");
    const title = element("div", null, "team-title");
    title.append(element("small", `TEAM ${String(team.id).padStart(2, "0")}`), element("h3", team.name));
    if (team.leader) title.append(element("p", `Leader: ${team.leader}`, "leader"));
    const score = element("div", null, "score");
    score.append(element("strong", team.total), element("small", "POINTS"));
    header.append(avatarBadge(team), title, score);
    card.append(header);
    if (board.role === "committee") {
      const details = element("div", null, "breakdown");
      for (const [label, value] of [["Late", team.late], ["Boom", team.boom], ["Quiz", team.quiz], ["Speedy", team.speedy], ["Flip", team.flip], ["My performance", team.performance]]) {
        const row = element("div");
        row.append(element("span", label), element("strong", value));
        details.append(row);
      }
      const edit = element("button", "Edit team", "secondary edit-button");
      edit.type = "button";
      edit.addEventListener("click", async () => {
        edit.disabled = true;
        try {
          const countries = await rpc("bco_2026_countries", { p_token: session });
          openEditor(team, countries);
        } catch (error) { message(error.message); }
        finally { edit.disabled = false; }
      });
      card.append(details, edit);
    }
    list.append(card);
  }
}

function rankedTeams() {
  const sorted = [...board.teams].sort((first, second) => {
    const difference = BigInt(second.total) - BigInt(first.total);
    return difference > 0n ? 1 : difference < 0n ? -1 : first.id - second.id;
  });
  let previous = null;
  let rank = 0;
  return sorted.map((team, index) => {
    const score = BigInt(team.total);
    if (score !== previous) rank = index + 1;
    previous = score;
    return { team, rank };
  });
}

function renderPodium(ranked) {
  const podium = $("#podium");
  podium.replaceChildren();
  ranked.slice(0, 3).forEach(({ team, rank }, index) => {
    const item = element("li", null, `podium-team podium-position-${index + 1}`);
    const badge = avatarBadge(team, "podium-badge");
    const details = element("div", null, "podium-details");
    details.append(element("span", `#${rank}`, "podium-rank"),
      element("strong", team.name, "podium-name"),
      element("span", `Team ${String(team.id).padStart(2, "0")}`, "podium-number"),
      element("span", `${team.total} pts`, "podium-score"));
    item.append(badge, details);
    podium.append(item);
  });
  if (!ranked.length) podium.append(element("li", "No team scores yet.", "muted"));
}

function renderTopFive(ranked) {
  const list = $("#top-five-chart");
  list.replaceChildren();
  ranked.slice(0, 5).forEach(({ team, rank }) => {
    const row = element("li", null, "top-row");
    const title = element("div", null, "top-name");
    title.append(element("strong", team.name), element("small", `Team ${String(team.id).padStart(2, "0")}`));
    const score = element("div", null, "score");
    score.append(element("strong", team.total), element("small", "POINTS"));
    row.append(element("span", String(rank).padStart(2, "0"), "top-rank"), avatarBadge(team), title, score);
    list.append(row);
  });
  if (!ranked.length) list.append(element("li", "No team scores yet.", "muted"));
}

function renderCommittee() {
  const list = $("#committee-list");
  list.replaceChildren();
  for (const person of board.committee) {
    const item = element("li", null, "committee-row");
    item.append(element("strong", person.name), element("span", person.department || "Department not listed"));
    list.append(item);
  }
  if (!board.committee.length) list.append(element("li", "No committee members imported yet.", "muted"));
}

function render() {
  $("#identity-name").textContent = board.display_name;
  $("#role").textContent = { guest: "Guest", member: "AR Member", committee: "Committee" }[board.role];
  const ranked = rankedTeams();
  renderPodium(ranked);
  renderTeams();
  renderTopFive(ranked);
  renderCommittee();
}

async function refresh() {
  if (!session || refreshing) return;
  refreshing = true;
  try {
    board = await rpc("bco_mobile_read", { p_token: session });
    $("#login").hidden = true;
    $("#identity").hidden = false;
    $("#navigation").hidden = false;
    render();
    showTab(currentTab);
  } catch (error) {
    if (error.message.includes("Session expired") || error.message.includes("scoreboard has closed")) {
      sessionStorage.removeItem(sessionKey);
      session = null;
      board = null;
      showLanding();
    }
    message(error.message);
  } finally { refreshing = false; }
}

async function loadChat(text = null) {
  if (!session || chatBusy || !board || board.role === "guest") return false;
  chatBusy = true;
  try {
    const messages = await rpc("bco_mobile_chat", { p_token: session, p_message: text });
    const ids = messages.map((item) => item.id).join(",");
    if (ids !== chatIds) {
      chatIds = ids;
      const list = $("#chat-messages");
      const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 100;
      list.replaceChildren();
      for (const item of messages) {
        const bubble = element("article", null, "chat-bubble");
        const info = element("div", null, "chat-info");
        const time = new Date(item.created_at);
        info.append(element("strong", item.name), element("time", time.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })));
        bubble.append(info, element("p", item.message));
        list.append(bubble);
      }
      if (nearBottom || text !== null) list.scrollTop = list.scrollHeight;
    }
    return true;
  } catch (error) { message(error.message); return false; }
  finally { chatBusy = false; }
}

function openEditor(team, countries) {
  editing = { id: team.id, version: team.version };
  const form = $("#edit-form");
  const select = form.elements.name;
  select.replaceChildren();
  const normalized = (name) => name.trim().toUpperCase();
  const defaultName = `Team ${String(team.id).padStart(2, "0")}`;
  const names = [...new Set([team.name, defaultName, ...countries])];
  for (const name of names) {
    const option = element("option", name);
    option.value = name;
    option.disabled = board.teams.some((other) => other.id !== team.id && normalized(other.name) === normalized(name));
    select.append(option);
  }
  select.value = team.name;
  const leader = form.elements.leader;
  leader.replaceChildren();
  const empty = element("option", "Not selected");
  empty.value = "";
  leader.append(empty);
  for (const member of team.members) {
    const option = element("option", member.name);
    option.value = member.id;
    leader.append(option);
  }
  leader.value = team.leader_id || "";
  for (const key of ["boom", "quiz", "speedy", "flip", "performance"]) form.elements[key].value = team[key];
  form.elements.late.value = (-BigInt(team.late)).toString();
  $("#edit-title").textContent = `Edit Team ${String(team.id).padStart(2, "0")}`;
  $("#edit-error").textContent = "";
  $("#edit-dialog").showModal();
}

function whole(value) {
  if (!/^\d+$/.test(value)) throw new Error("Scores must be non-negative whole numbers.");
  return BigInt(value);
}

document.querySelectorAll("[data-role]").forEach((button) => button.addEventListener("click", () => { message(""); chooseRole(button.dataset.role); }));
$("#change-login").addEventListener("click", () => { $("#login-form").hidden = true; message(""); });
$("#toggle-pin").addEventListener("click", (event) => {
  const pin = $("#login-pin");
  const visible = pin.type === "password";
  pin.type = visible ? "text" : "password";
  event.currentTarget.textContent = visible ? "Hide" : "Show";
  event.currentTarget.setAttribute("aria-pressed", String(visible));
  event.currentTarget.setAttribute("aria-label", visible ? "Hide PIN" : "Show PIN");
});
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await rpc("bco_mobile_login", { p_role: selectedRole, p_client: client,
      p_employee: form.elements.employee.value.trim() || null, p_pin: form.elements.pin.value || null,
      p_name: form.elements.display.value.trim() || null });
    if (result.switch_guest) { chooseRole("guest"); message(result.error); return; }
    if (result.error) throw new Error(result.error);
    if (result.needs_name) {
      $("#display-label").hidden = false;
      form.elements.display.required = true;
      form.elements.display.focus();
      message("Welcome! Choose your display name to finish signing in.");
      return;
    }
    session = result.token;
    sessionStorage.setItem(sessionKey, session);
    currentTab = "board";
    message("");
    await refresh();
  } catch (error) { message(error.message); }
  finally { button.disabled = false; }
});
document.querySelectorAll("#navigation [data-tab]").forEach((button) => button.addEventListener("click", () => showTab(button.dataset.tab)));
$("#nav-switch").addEventListener("click", () => $("#signout").click());
$("#team-search").addEventListener("input", () => { if (board) renderTeams(); });
$("#avatar-team").addEventListener("change", loadAvatarSelection);
$("#avatar-options").addEventListener("input", updateAvatarPreview);
$("#avatar-options").addEventListener("change", updateAvatarPreview);
$("#avatar-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const team = board?.teams.find((item) => String(item.id) === form.elements.team.value);
  if (!team?.can_edit_avatar) return;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const appearance = { look: Number(form.elements.look.value), glasses: form.elements.glasses.checked, background: form.elements.background.value };
    const result = await rpc("bco_mobile_avatar_save", { p_token: session, p_team: team.id, p_appearance: appearance });
    if (result?.error) throw new Error(result.error);
    team.avatar = appearance;
    render();
    $("#avatar-error").textContent = "";
    $("#avatar-permission").textContent = "Avatar saved.";
  } catch (error) { $("#avatar-error").textContent = error.message; }
  finally { button.disabled = false; }
});
$("#chat-input").addEventListener("input", (event) => { $("#chat-count").textContent = `${event.target.value.length} / 100`; });
$("#chat-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#chat-input");
  const text = input.value.trim();
  if (!text) return;
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  if (await loadChat(text)) { input.value = ""; $("#chat-count").textContent = "0 / 100"; message(""); }
  button.disabled = false;
});
$("#cancel-edit").addEventListener("click", () => $("#edit-dialog").close());
$("#edit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  try {
    const late = whole(form.elements.late.value);
    if (late !== 0n && (late < 10n || late > 100n)) throw new Error("Late demerit must be 0 or between 10 and 100.");
    const payload = { p_token: session, p_team: editing.id, p_version: editing.version, p_name: form.elements.name.value,
      p_leader: form.elements.leader.value || null, p_late: (-late).toString(),
      p_boom: whole(form.elements.boom.value).toString(), p_quiz: whole(form.elements.quiz.value).toString(),
      p_speedy: whole(form.elements.speedy.value).toString(), p_flip: whole(form.elements.flip.value).toString(),
      p_performance: whole(form.elements.performance.value).toString() };
    button.disabled = true;
    const result = await rpc("bco_mobile_save", payload);
    if (result?.error) throw new Error(result.error);
    $("#edit-dialog").close();
    await refresh();
  } catch (error) { $("#edit-error").textContent = error.message; }
  finally { button.disabled = false; }
});
$("#signout").addEventListener("click", async () => {
  const token = session;
  sessionStorage.removeItem(sessionKey);
  session = null;
  board = null;
  currentTab = "board";
  chatIds = "";
  $("#chat-messages").replaceChildren();
  $("#team-search").value = "";
  showLanding();
  message("");
  try { await rpc("bco_2026_logout", { p_token: token }); } catch { message("Signed out on this device; the server session could not be revoked."); }
});
setInterval(() => { if (!document.hidden) refresh(); }, 15000);
setInterval(() => { if (!document.hidden && currentTab === "chat") loadChat(); }, 4000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
Promise.all([
  import("https://esm.sh/@dicebear/core@9.2.4"),
  import("https://esm.sh/@dicebear/notionists@9.2.4")
]).then(([core, style]) => {
  avatarGenerator = (appearance) => core.createAvatar(style, {
    seed: `bco-look-${appearance.look}`,
    backgroundColor: [appearance.background],
    glassesProbability: appearance.glasses ? 100 : 0
  }).toDataUri();
  if (board) { render(); if (currentTab === "avatar") updateAvatarPreview(); }
}).catch(() => {
  avatarGenerator = null;
  avatarCache.clear();
  avatarLibraryFailed = true;
  if (board && currentTab === "avatar") updateAvatarPreview();
});
if (session) refresh();