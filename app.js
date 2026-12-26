"use strict";

const $ = (selector) => document.querySelector(selector);
const config = window.BCO_CONFIG;
const sessionKey = "bco-2026-mobile-session";
const sessionStartedKey = "bco-2026-mobile-session-started";
const clientKey = "bco-2026-mobile-client";
const shortSessionMinutes = 10;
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
let chatPending = false;
let searchTimer = null;
let chatTimer = null;
let teamSearchVersion = 0;
let avatarMembers = null;
let avatarMembersError = false;
let onlineBusy = false;
let emojiPickerLoad = null;
const countries = [
  "AMERICA", "CHINA", "JAPAN", "GERMAN", "THAILAND",
  "KOREA", "IRAN", "SPAIN", "RUSIA", "BRAZIL",
  "ENGLAND", "VIETNAM", "TAIWAN", "ITALY", "INDIA"
];

function message(text) { $("#notice").textContent = text; }

function updateSessionTimer() {
  const timer = $("#session-time");
  if (!timer) return;
  if (!board || board.role === "committee") { timer.textContent = ""; return; }
  const started = Number(sessionStorage.getItem(sessionStartedKey) || 0);
  if (!started) { timer.textContent = ""; return; }
  const remaining = shortSessionMinutes * 60 * 1000 - (Date.now() - started);
  if (remaining <= 0) { timer.textContent = "Signing out..."; return; }
  const seconds = Math.ceil(remaining / 1000);
  const minutes = Math.floor(seconds / 60);
  timer.textContent = `Session ${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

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
  ["board", "chart-view", "committee-view", "search-view", "online-view", "avatar-view", "chat-view"].forEach((id) => { document.getElementById(id).hidden = true; });
  $("#login-form").hidden = true;
  document.querySelectorAll("[data-role]").forEach((button) => button.setAttribute("aria-pressed", "false"));
}

function showTab(tab) {
  if (!board) return;
  const allowed = board.role === "guest" ? ["board", "chart", "committee", "avatar"] : ["board", "chart", "committee", "search", "online", "avatar", "chat"];
  const previousTab = currentTab;
  currentTab = allowed.includes(tab) ? tab : "board";
  for (const [name, id] of [["board", "board"], ["chart", "chart-view"], ["committee", "committee-view"], ["search", "search-view"], ["online", "online-view"], ["avatar", "avatar-view"], ["chat", "chat-view"]]) {
    document.getElementById(id).hidden = currentTab !== name;
  }
  document.querySelectorAll("#navigation [data-tab]").forEach((button) => {
    button.hidden = !allowed.includes(button.dataset.tab);
    if (button.dataset.tab === currentTab) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (currentTab === "avatar" && previousTab !== "avatar") loadAvatarDirectory();
  if (currentTab === "search" && previousTab !== "search") searchTeams();
  if (currentTab === "online" && previousTab !== "online") loadOnline();
  if (currentTab === "chat") loadChat();
}

async function searchTeams() {
  if (!session || !board || board.role === "guest") return;
  const version = ++teamSearchVersion;
  const token = session;
  try {
    const teams = await rpc("bco_mobile_team_search", { p_token: token, p_search: $("#member-search").value.trim() });
    if (version !== teamSearchVersion || token !== session) return;
    const list = $("#search-results");
    list.replaceChildren();
    for (const team of teams) {
      const section = element("section", null, "search-team");
      const header = element("div", null, "search-team-heading");
      const heading = element("div", null, "search-team-title");
      if (countries.includes(team.name.trim().toUpperCase())) heading.append(avatarBadge(team));
      heading.append(element("h2", team.name));
      header.append(heading, element("span", `Team ${String(team.id).padStart(2, "0")}`));
      const table = element("table", null, "search-members");
      const tableHead = element("thead");
      const headerRow = element("tr");
      for (const label of ["Name", "Display name", "Department", "Employee ID"]) {
        const cell = element("th", label);
        cell.scope = "col";
        headerRow.append(cell);
      }
      tableHead.append(headerRow);
      const members = element("tbody");
      for (const member of team.members) {
        const row = element("tr");
        const name = element("strong", member.name, "member-name");
        if (member.is_leader) name.classList.add("member-leader");
        if (member.is_committee) name.classList.add("member-committee");
        const nameCell = element("td");
        nameCell.append(name);
        const employeeId = board.role === "committee" || member.is_self === true ? member.employee_id : null;
        row.append(nameCell, element("td", member.display_name || "--"),
          element("td", member.department || "--"), element("td", employeeId || "--"));
        members.append(row);
      }
      if (!team.members.length) {
        const row = element("tr");
        const cell = element("td", "No active members.");
        cell.colSpan = 4;
        row.append(cell);
        members.append(row);
      }
      table.append(tableHead, members);
      section.append(header, table);
      list.append(section);
    }
    if (!teams.length) list.append(element("p", "No matching teams found.", "muted"));
  } catch (error) { if (version === teamSearchVersion && token === session) message(error.message); }
}

function avatarBadge(team, className = "team-avatar") {
  const badge = element("div", null, className);
  badge.setAttribute("aria-hidden", "true");
  const index = countries.indexOf(team.name.trim().toUpperCase());
  if (index < 0) badge.append(element("span", String(team.id).padStart(2, "0")));
  else {
    badge.classList.add("country-art");
    const rowPositions = ["0%", "44.444%", "87.76%"];
    badge.style.backgroundPosition = `${(index % 5) * 25}% ${rowPositions[Math.floor(index / 5)]}`;
  }
  return badge;
}

function memberLabel(member) {
  const wrapper = element("span", null, "member-label");
  const name = element("strong", member.name, "member-name");
  if (member.is_leader) name.classList.add("member-leader");
  else if (member.is_committee) name.classList.add("member-committee");
  wrapper.append(name);
  if (member.is_leader) wrapper.append(element("span", "Leader", "member-role role-leader"));
  if (member.is_committee) wrapper.append(element("span", "Committee", "member-role role-committee"));
  return wrapper;
}

function renderAvatarDirectory() {
  const list = $("#avatar-directory");
  const expanded = new Set([...list.querySelectorAll("details[open]")].map((item) => item.dataset.country));
  list.replaceChildren();
  const search = $("#avatar-search").value.trim().toLowerCase();
  const gallery = countries.map((name) => ({
    name, team: board.teams.find((team) => team.name.trim().toUpperCase() === name)
  })).filter(({ name, team }) => {
    const teamText = team ? `team ${String(team.id).padStart(2, "0")} team ${team.id}` : "";
    return `${name} ${teamText}`.toLowerCase().includes(search)
      || (team && board.role !== "guest" && (avatarMembers?.get(team.id) || []).some((person) => person.name.toLowerCase().includes(search)));
  });
  if (!gallery.length) {
    const loading = board.role !== "guest" && !avatarMembers && !avatarMembersError;
    list.append(element("p", loading ? "Loading members..." : "No matching teams found.", "muted"));
  }
  for (const { name, team } of gallery) {
    const card = element("article", null, "avatar-card");
    const portrait = avatarBadge({ name, id: team?.id || 0 }, "country-portrait");
    const title = element("div", null, "avatar-card-title");
    title.append(element("h2", name));
    if (team) title.append(element("small", `TEAM ${String(team.id).padStart(2, "0")}`));
    card.append(portrait, title);
    if (team && board.role !== "guest") {
      const details = element("details", null, "avatar-member-details");
      details.dataset.country = name;
      details.open = expanded.has(name);
      const members = element("ul", null, "avatar-members");
      const people = avatarMembers?.get(team.id);
      details.append(element("summary", people ? `Team members (${people.length})` : "Team members"));
      if (!people) members.append(element("li", avatarMembersError ? "Members unavailable." : "Loading members...", "muted"));
      else if (!people.length) members.append(element("li", "No active members.", "muted"));
      else for (const person of people) {
        const row = element("li");
        row.append(memberLabel(person));
        members.append(row);
      }
      details.append(members);
      card.append(details);
    }
    list.append(card);
  }
}

async function loadAvatarDirectory() {
  if (!board || !session) return;
  avatarMembers = null;
  avatarMembersError = false;
  renderAvatarDirectory();
  if (board.role === "guest") return;
  const token = session;
  try {
    const teams = await rpc("bco_mobile_avatar_directory", { p_token: token });
    if (token !== session || !board) return;
    avatarMembers = new Map(teams.map((team) => [team.id, team.members]));
    if (currentTab === "avatar") renderAvatarDirectory();
  } catch (error) {
    if (token === session && board) { avatarMembersError = true; message(error.message); if (currentTab === "avatar") renderAvatarDirectory(); }
  }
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
  const leaders = ranked.filter(({ rank }) => rank <= 3);
  podium.classList.toggle("podium-many", leaders.length > 3);
  leaders.forEach(({ team, rank }, index) => {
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
  ranked.forEach(({ team, rank }) => {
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
  const ranked = rankedTeams();
  renderPodium(ranked);
  renderTeams();
  renderTopFive(ranked);
  renderCommittee();
  if (currentTab === "avatar") renderAvatarDirectory();
}

function onlineGroup(title, people, key, expanded, guest = false) {
  const details = element("details", null, "online-group");
  details.dataset.key = key;
  details.open = expanded.has(key);
  const summary = element("summary");
  summary.append(element("strong", title), element("span", String(people.length), "online-group-count"));
  const list = element("ul", null, "online-list");
  for (const person of people) {
    const row = element("li");
    if (!guest) row.append(element("strong", person.name || "--"));
    row.append(element("span", person.display_name || "--"));
    list.append(row);
  }
  if (!people.length) list.append(element("li", "No users online.", "muted"));
  details.append(summary, list);
  return details;
}

async function loadOnline() {
  if (!session || !board || board.role === "guest" || onlineBusy) return;
  onlineBusy = true;
  const token = session;
  try {
    const result = await rpc("bco_mobile_online", { p_token: token });
    if (token !== session || currentTab !== "online") return;
    const list = $("#online-results");
    const expanded = new Set([...list.querySelectorAll("details[open]")].map((item) => item.dataset.key));
    list.replaceChildren();
    list.append(onlineGroup("Committee", result.committee, "committee", expanded),
      onlineGroup("Guests", result.guests, "guests", expanded, true));
    for (const team of result.teams) {
      const number = `Team ${String(team.id).padStart(2, "0")}`;
      const title = team.name.trim().toLowerCase() === number.toLowerCase() ? number : `${number} - ${team.name}`;
      list.append(onlineGroup(title, team.users, `team-${team.id}`, expanded));
    }
    $("#online-count").textContent = `Online: ${result.total}`;
  } catch (error) { if (token === session) message(error.message); }
  finally { onlineBusy = false; }
}

async function refresh() {
  if (!session || refreshing) return;
  if (board && board.role !== "committee") {
    const started = Number(sessionStorage.getItem(sessionStartedKey) || 0);
    if (started && Date.now() - started >= shortSessionMinutes * 60 * 1000) {
      const token = session;
      sessionStorage.removeItem(sessionKey);
      sessionStorage.removeItem(sessionStartedKey);
      session = null;
      board = null;
      showLanding();
      message("Session ended after 10 minutes. Please sign in again.");
      try { await rpc("bco_2026_logout", { p_token: token }); } catch {}
      return;
    }
  }
  refreshing = true;
  const token = session;
  try {
    const updated = await rpc("bco_mobile_read", { p_token: token });
    if (token !== session) return;
    board = updated;
    $("#login").hidden = true;
    $("#identity").hidden = false;
    $("#navigation").hidden = false;
    render();
    updateSessionTimer();
    showTab(currentTab);
    try {
      const online = await rpc("bco_mobile_online_count", { p_token: token });
      if (token === session) $("#online-count").textContent = `Online: ${online.total}`;
    } catch { if (token === session) $("#online-count").textContent = "Online: --"; }
    if (currentTab === "online") loadOnline();
  } catch (error) {
    if (token !== session) return;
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
  if (!session || !board || board.role === "guest") return false;
  if (chatBusy) { if (text === null) chatPending = true; return false; }
  chatBusy = true;
  let sent = false;
  const token = session;
  try {
    if (text !== null) {
      await rpc("bco_mobile_chat", { p_token: token, p_message: text });
      sent = true;
    }
    if (token !== session) return sent;
    const result = await rpc("bco_mobile_chat_query", { p_token: token,
      p_search: $("#chat-search").value.trim(), p_pinned: $("#chat-pinned").getAttribute("aria-pressed") === "true" });
    if (token !== session) return sent;
    const messages = result.messages.slice(-30);
    $("#chat-input").disabled = !!result.closed;
    $("#chat-form button[type=submit]").disabled = !!result.closed;
    $("#emoji-toggle").disabled = !!result.closed;
    if (result.closed) { $("#chat-emojis").hidden = true; $("#emoji-toggle").setAttribute("aria-expanded", "false"); }
    $("#chat-status").textContent = result.closed ? "Chat is closed for new messages." : "";
    const ids = JSON.stringify([messages, result.can_pin]);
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
        const team = item.team_id ? `Team ${String(item.team_id).padStart(2, "0")} - ${item.team_name || "Unnamed"}` : "Team unavailable";
        const meta = element("div", team, "chat-team");
        meta.append(element("span", `Message #${item.id}`, "message-number"));
        if (item.pinned) meta.append(element("span", "Pinned", "pin-label"));
        bubble.append(info, element("p", item.message));
        bubble.insertBefore(meta, bubble.lastChild);
        if (result.can_pin) {
          const button = element("button", item.pinned ? "Unpin" : "Pin", "pin-button");
          const pinError = element("span", "", "pin-error");
          pinError.setAttribute("role", "alert");
          button.type = "button";
          button.setAttribute("aria-label", item.pinned ? "Unpin message" : "Pin message");
          button.addEventListener("click", async () => {
            button.disabled = true;
            try {
              await rpc("bco_mobile_chat_pin", { p_token: session, p_message_id: item.id, p_pinned: !item.pinned });
              await loadChat();
            } catch (error) { pinError.textContent = error.message; }
            finally { button.disabled = false; }
          });
          bubble.append(button, pinError);
        }
        list.append(bubble);
      }
      if (!messages.length) list.append(element("p", "No messages found.", "muted"));
      if (nearBottom || text !== null) list.scrollTop = list.scrollHeight;
    }
    return true;
  } catch (error) { if (token === session) message(error.message); return sent; }
  finally {
    chatBusy = false;
    if (chatPending && currentTab === "chat") { chatPending = false; queueMicrotask(() => loadChat()); }
  }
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
    const display = form.elements.display.value.trim();
    if ((form.elements.display.required || display) &&
        (!display || Array.from(display).length > 20 || !/^[\p{L} ]+$/u.test(display) || !/\p{L}/u.test(display))) {
      throw new Error("Display name must be 1 to 20 letters and spaces only.");
    }
    const result = await rpc("bco_mobile_login", { p_role: selectedRole, p_client: client,
      p_employee: form.elements.employee.value.trim() || null, p_pin: form.elements.pin.value || null,
      p_name: display || null });
    if (result.switch_guest) { chooseRole("guest"); message(result.error); return; }
    if (result.error) throw new Error(result.error);
    if (result.needs_name) {
      $("#display-label").hidden = false;
      form.elements.display.required = true;
      form.elements.display.focus();
      message("Enter a display name of up to 20 letters and spaces.");
      return;
    }
    session = result.token;
    sessionStorage.setItem(sessionKey, session);
    sessionStorage.setItem(sessionStartedKey, String(Date.now()));
    currentTab = "board";
    message("");
    await refresh();
  } catch (error) { message(error.message); }
  finally { button.disabled = false; }
});
document.querySelectorAll("#navigation [data-tab]").forEach((button) => button.addEventListener("click", () => showTab(button.dataset.tab)));
$("#nav-switch").addEventListener("click", () => $("#signout").click());
$("#team-search").addEventListener("input", () => { if (board) renderTeams(); });
$("#avatar-search").addEventListener("input", () => { if (board) renderAvatarDirectory(); });
$("#member-search").addEventListener("input", () => {
  teamSearchVersion++;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchTeams, 250);
});
$("#chat-search").addEventListener("input", () => {
  clearTimeout(chatTimer);
  chatTimer = setTimeout(() => loadChat(), 250);
});
$("#chat-pinned").addEventListener("click", (event) => {
  const button = event.currentTarget;
  button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
  loadChat();
});
function insertChatEmoji(emoji) {
  const input = $("#chat-input");
  if (input.disabled || !emoji) return;
  const start = input.selectionStart;
  const end = input.selectionEnd;
  const next = input.value.slice(0, start) + emoji + input.value.slice(end);
  if (Array.from(next).length > 100) { message("Messages can contain at most 100 characters."); return; }
  input.setRangeText(emoji, start, end, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
}

async function loadEmojiPicker() {
  const host = $("#emoji-picker-host");
  if (host.querySelector("emoji-picker")) return;
  if (!emojiPickerLoad) emojiPickerLoad = import("https://cdn.jsdelivr.net/npm/emoji-picker-element@1.30.2/+esm");
  host.textContent = "Loading emoji...";
  try {
    await emojiPickerLoad;
    if (host.querySelector("emoji-picker")) return;
    const picker = document.createElement("emoji-picker");
    picker.className = "dark";
    picker.addEventListener("emoji-click", (event) => insertChatEmoji(event.detail.unicode));
    host.replaceChildren(picker);
  } catch {
    emojiPickerLoad = null;
    host.textContent = "Emoji picker unavailable. Use the quick emojis above.";
  }
}

$("#emoji-toggle").addEventListener("click", (event) => {
  const open = $("#chat-emojis").hidden;
  $("#chat-emojis").hidden = !open;
  event.currentTarget.setAttribute("aria-expanded", String(open));
  if (open) loadEmojiPicker();
});
document.querySelectorAll("#chat-emojis [data-emoji]").forEach((button) => button.addEventListener("click", () => insertChatEmoji(button.dataset.emoji)));
$("#chat-input").addEventListener("input", (event) => {
  const characters = Array.from(event.target.value);
  if (characters.length > 100) event.target.value = characters.slice(0, 100).join("");
  $("#chat-count").textContent = `${Math.min(characters.length, 100)} / 100`;
});
$("#chat-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#chat-input");
  const text = input.value.trim();
  if (!text) return;
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  if (await loadChat(text)) { input.value = ""; $("#chat-count").textContent = "0 / 100"; message(""); }
  button.disabled = input.disabled;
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
  sessionStorage.removeItem(sessionStartedKey);
  session = null;
  board = null;
  avatarMembers = null;
  avatarMembersError = false;
  $("#online-count").textContent = "Online: --";
  currentTab = "board";
  chatIds = "";
  teamSearchVersion++;
  clearTimeout(searchTimer);
  clearTimeout(chatTimer);
  $("#chat-messages").replaceChildren();
  $("#chat-input").value = "";
  $("#chat-count").textContent = "0 / 100";
  $("#chat-emojis").hidden = true;
  $("#emoji-toggle").setAttribute("aria-expanded", "false");
  $("#search-results").replaceChildren();
  $("#online-results").replaceChildren();
  $("#avatar-directory").replaceChildren();
  $("#member-search").value = "";
  $("#avatar-search").value = "";
  $("#chat-search").value = "";
  $("#chat-pinned").setAttribute("aria-pressed", "false");
  $("#team-search").value = "";
  showLanding();
  message("");
  try { await rpc("bco_2026_logout", { p_token: token }); } catch { message("Signed out on this device; the server session could not be revoked."); }
});
setInterval(() => { updateSessionTimer(); if (!document.hidden) refresh(); }, 60000);
setInterval(() => { if (!document.hidden && currentTab === "chat") loadChat(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
if (session) refresh();