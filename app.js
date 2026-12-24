"use strict";

const $ = (selector) => document.querySelector(selector);
const config = window.BCO_CONFIG;
const sessionKey = "bco-2026-session";
const closeTime = Date.parse("2027-01-23T23:59:59+08:00");
let session = sessionStorage.getItem(sessionKey);
let board = null;
let editing = null;
let refreshing = false;

function message(text) {
  $("#notice").textContent = text;
}

async function rpc(name, payload) {
  if (!config.supabaseUrl || !config.supabaseKey) {
    throw new Error("Setup required: add the Supabase project URL and publishable key to config.js.");
  }
  const response = await fetch(`${config.supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: config.supabaseKey,
      Authorization: `Bearer ${config.supabaseKey}`
    },
    body: JSON.stringify(payload)
  });
  const raw = await response.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    throw new Error(`Server returned an invalid response (HTTP ${response.status}).`);
  }
  if (!response.ok || (data && data.error)) {
    throw new Error((data && (data.message || data.error)) || `Request failed (HTTP ${response.status}).`);
  }
  return data;
}

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== null) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function total(team) {
  return ["late", "boom", "quiz", "speedy", "flip"].reduce(
    (sum, key) => sum + BigInt(team[key]), 0n
  ) + team.performance.reduce((sum, item) => sum + BigInt(item.score), 0n);
}

function render() {
  const list = $("#team-list");
  list.replaceChildren();
  const sorted = [...board.teams].sort((a, b) => {
    const difference = total(b) - total(a);
    return difference > 0n ? 1 : difference < 0n ? -1 : a.id - b.id;
  });
  let rank = 0;
  let lastTotal = null;
  sorted.forEach((team, index) => {
    const score = total(team);
    if (lastTotal === null || score !== lastTotal) rank = index + 1;
    lastTotal = score;
    const card = element("article", null, "team-card");
    const header = element("div", null, "team-header");
    header.append(element("span", `#${rank}`, "rank"));
    const title = element("div", null, "team-title");
    title.append(element("h3", team.name), element("small", `Team ${String(team.id).padStart(2, "0")}`));
    header.append(title, element("span", score.toString(), "total"));
    card.append(header);
    const breakdown = element("div", null, "breakdown");
    const performance = team.performance.reduce((sum, item) => sum + BigInt(item.score), 0n);
    [
      ["Late demerit", team.late], ["Boom", team.boom], ["Quiz", team.quiz],
      ["Speedy Number", team.speedy], ["Flip Bottle", team.flip], ["Performance", performance.toString()]
    ].forEach(([label, value]) => {
      const row = element("div");
      row.append(element("span", label), element("strong", value));
      breakdown.append(row);
    });
    card.append(breakdown);
    const details = element("details", null, "details");
    details.append(element("summary", "Performance breakdown"));
    const judges = element("ul");
    if (!team.performance.length) judges.append(element("li", "No performance scores yet"));
    team.performance.forEach((item) => judges.append(element("li", `${item.name}: ${item.score}`)));
    details.append(judges);
    card.append(details);
    if (board.committee_id !== null) {
      const button = element("button", "Edit team", "secondary");
      button.type = "button";
      button.addEventListener("click", () => openEditor(team));
      card.append(button);
    }
    list.append(card);
  });
  $("#visitors").textContent = `Visitors online: ${board.active}`;
  $("#role").textContent = board.committee_id === null ? "Guest" : "Committee";
}

function updateCountdown() {
  const remaining = closeTime - Date.now();
  if (remaining <= 0) {
    $("#countdown").textContent = "Event page closed";
    return;
  }
  const days = Math.floor(remaining / 86400000);
  const hours = Math.floor((remaining % 86400000) / 3600000);
  const minutes = Math.floor((remaining % 3600000) / 60000);
  $("#countdown").textContent = `Closes in ${days}d ${hours}h ${minutes}m`;
}

async function refresh() {
  if (!session || refreshing) return;
  refreshing = true;
  try {
    board = await rpc("bco_2026_read", { p_token: session });
    $("#login").hidden = true;
    $("#board").hidden = false;
    $("#connection").textContent = "Live";
    message("");
    render();
  } catch (error) {
    $("#connection").textContent = "Not connected";
    message(error.message);
    if (error.message.includes("Session expired")) {
      sessionStorage.removeItem(sessionKey);
      session = null;
      $("#login").hidden = false;
      $("#board").hidden = true;
    }
  } finally {
    refreshing = false;
  }
}

async function signIn(payload, button) {
  button.disabled = true;
  try {
    const data = await rpc("bco_2026_login", payload);
    session = data.token;
    sessionStorage.setItem(sessionKey, session);
    $("#committee-form").reset();
    await refresh();
  } catch (error) {
    message(error.message);
  } finally {
    button.disabled = false;
  }
}

function openEditor(team) {
  editing = { id: team.id, version: team.version };
  const form = $("#edit-form");
  form.elements.name.value = team.name;
  for (const key of ["boom", "quiz", "speedy", "flip"]) form.elements[key].value = team[key];
  form.elements.late.value = (-BigInt(team.late)).toString();
  const own = team.performance.find((item) => item.judge_id === board.committee_id);
  form.elements.performance.value = own ? own.score : "0";
  $("#edit-title").textContent = `Edit Team ${String(team.id).padStart(2, "0")}`;
  $("#edit-error").textContent = "";
  $("#edit-dialog").showModal();
}

function whole(value) {
  if (!/^\d+$/.test(value)) throw new Error("Scores must be non-negative whole numbers.");
  return BigInt(value);
}

$("#guest").addEventListener("click", (event) => signIn({}, event.currentTarget));
$("#show-committee").addEventListener("click", () => { $("#committee-form").hidden = false; });
$("#committee-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  signIn({ p_employee_id: form.elements.employee.value, p_pin: form.elements.pin.value,
    p_name: form.elements.display.value }, form.querySelector('button[type="submit"]'));
});
$("#cancel-edit").addEventListener("click", () => $("#edit-dialog").close());
$("#edit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  try {
    const late = whole(form.elements.late.value);
    if (late !== 0n && (late < 10n || late > 100n)) {
      throw new Error("Late demerit must be 0 or between 10 and 100.");
    }
    const payload = {
      p_token: session, p_team: editing.id, p_version: editing.version,
      p_name: form.elements.name.value.trim(), p_late: (-late).toString(),
      p_boom: whole(form.elements.boom.value).toString(),
      p_quiz: whole(form.elements.quiz.value).toString(),
      p_speedy: whole(form.elements.speedy.value).toString(),
      p_flip: whole(form.elements.flip.value).toString(),
      p_performance: whole(form.elements.performance.value).toString()
    };
    button.disabled = true;
    await rpc("bco_2026_save", payload);
    $("#edit-dialog").close();
    await refresh();
  } catch (error) {
    $("#edit-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
$("#signout").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await rpc("bco_2026_logout", { p_token: session });
    sessionStorage.removeItem(sessionKey);
    session = null;
    board = null;
    $("#login").hidden = false;
    $("#board").hidden = true;
    $("#visitors").textContent = "Visitors: —";
    $("#connection").textContent = "Not connected";
    message("");
  } catch (error) {
    message(error.message);
  } finally {
    button.disabled = false;
  }
});

updateCountdown();
setInterval(updateCountdown, 30000);
setInterval(refresh, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
if (session) refresh();
