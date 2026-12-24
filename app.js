"use strict";

const $ = (selector) => document.querySelector(selector);
const config = window.BCO_CONFIG;
const sessionKey = "bco-2026-session";
const photoKey = "bco-2026-photo";
const closeTime = Date.parse("2027-01-23T23:59:59+08:00");
let session = sessionStorage.getItem(sessionKey);
let board = null;
let editing = null;
let refreshing = false;
let currentTab = "home";
let awaitingPin = false;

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
      apikey: config.supabaseKey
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
    if (data && data.code === "23505" && (data.message || "").includes("bco_2026_teams_name_unique")) {
      throw new Error("That country was selected by another team. Close the editor and try another.");
    }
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
  if ("total" in team) return BigInt(team.total);
  return ["late", "boom", "quiz", "speedy", "flip"].reduce(
    (sum, key) => sum + BigInt(team[key]), 0n
  ) + team.performance.reduce((sum, item) => sum + BigInt(item.score), 0n);
}

function rankedTeams(teams) {
  const sorted = teams.map((team) => ({ team, score: total(team) }));
  sorted.sort((a, b) => {
    const difference = b.score - a.score;
    return difference > 0n ? 1 : difference < 0n ? -1 : a.team.id - b.team.id;
  });
  let rank = 0;
  let lastScore = null;
  return sorted.map((entry, index) => {
    if (lastScore === null || entry.score !== lastScore) rank = index + 1;
    lastScore = entry.score;
    return { ...entry, rank };
  });
}

function renderTopFive(ranked) {
  const list = $("#top-five-chart");
  list.replaceChildren();
  const top = ranked.slice(0, 5);
  if (!top.length) {
    list.append(element("li", "No team scores yet.", "hint"));
    return;
  }
  const minimum = top.reduce((value, entry) => entry.score < value ? entry.score : value, 0n);
  const maximum = top.reduce((value, entry) => entry.score > value ? entry.score : value, 0n);
  const range = maximum - minimum;
  const position = (value) => range === 0n ? 50 : Number((value - minimum) * 10000n / range) / 100;
  const zero = position(0n);
  top.forEach(({ team, score, rank }) => {
    const row = element("li", null, "chart-row");
    const label = element("div", null, "chart-label");
    const name = element("div", null, "chart-name");
    name.append(element("strong", team.name),
      element("small", `Team ${String(team.id).padStart(2, "0")}`));
    label.append(element("span", `#${rank}`, "chart-rank"), name,
      element("span", `${score} pts`, "chart-score"));
    const track = element("div", null, "chart-track");
    track.setAttribute("aria-hidden", "true");
    const axis = element("span", null, "chart-zero");
    axis.style.left = `${zero}%`;
    const bar = element("span", null, "chart-bar");
    if (rank <= 3) bar.classList.add(`rank-${rank}`);
    const end = position(score);
    bar.style.left = `${Math.min(zero, end)}%`;
    bar.style.width = `${Math.abs(end - zero)}%`;
    track.append(axis, bar);
    row.append(label, track);
    list.append(row);
  });
}

function render() {
  const list = $("#team-list");
  const expanded = new Set([...list.querySelectorAll("details[open]")].map((item) => item.dataset.key));
  list.replaceChildren();
  const sorted = rankedTeams(board.teams);
  renderTopFive(sorted);
  sorted.forEach(({ team, score, rank }) => {
    const card = element("article", null, "team-card");
    const header = element("div", null, "team-header");
    header.append(element("span", `#${rank}`, "rank"));
    const title = element("div", null, "team-title");
    title.append(element("h3", team.name), element("small", `Team ${String(team.id).padStart(2, "0")}`));
    header.append(title, element("span", score.toString(), "total"));
    card.append(header);
    if (board.committee_id !== null) {
      if (!Array.isArray(team.performance)) {
        throw new Error("Performance scores are unavailable. Update the scoreboard database.");
      }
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
    }
    const details = element("details", null, "details");
    details.dataset.key = `performance-${team.id}`;
    details.open = expanded.has(details.dataset.key);
    details.append(element("summary", "Performance breakdown"));
    const judges = element("ul");
    if (!Array.isArray(team.performance)) {
      judges.append(element("li", "Unavailable. The scoreboard database needs updating."));
    } else if (!team.performance.length) {
      judges.append(element("li", "No performance scores yet"));
    } else {
      team.performance.forEach((item) => judges.append(element("li", `${item.name}: ${item.score}`)));
    }
    details.append(judges);
    card.append(details);
    const members = element("details", null, "details");
    members.dataset.key = `members-${team.id}`;
    members.open = expanded.has(members.dataset.key);
    members.append(element("summary", `Team members (${team.members.length})`));
    const names = element("ul");
    if (!team.members.length) names.append(element("li", "No team members imported yet"));
    team.members.forEach((member) => {
      const item = element("li");
      if (typeof member === "string") {
        item.textContent = member;
      } else if (member.is_committee) {
        item.append(element("mark", `${member.name} (Committee)`, "committee-member"));
      } else {
        item.textContent = member.name;
      }
      names.append(item);
    });
    members.append(names);
    card.append(members);
    if (board.committee_id !== null) {
      const button = element("button", "Edit team", "secondary");
      button.type = "button";
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          const countries = await rpc("bco_2026_countries", { p_token: session });
          openEditor(team, countries);
        } catch (error) {
          message(error.message);
        } finally {
          button.disabled = false;
        }
      });
      card.append(button);
    }
    list.append(card);
  });
  $("#visitors").textContent = `Visitors online: ${board.active}`;
  $("#role").textContent = board.committee_id === null ? "Guest" : "Committee";
  $("#profile-name").textContent = board.display_name || "Your profile";
  $("#profile-role").textContent = board.committee_id === null ? "Guest" : "Committee";
  $("#switch-committee").hidden = board.committee_id !== null || !board.eligible_committee;
}

function showTab(tab) {
  currentTab = tab;
  $("#home-view").hidden = tab !== "home";
  $("#board").hidden = tab !== "rankings";
  $("#chart-view").hidden = tab !== "chart";
  $("#profile-view").hidden = tab !== "profile";
  document.querySelectorAll("#navigation button").forEach((button) => {
    if (button.dataset.tab === tab) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function showLanding() {
  $("#login").hidden = false;
  $("#home-view").hidden = true;
  $("#board").hidden = true;
  $("#chart-view").hidden = true;
  $("#profile-view").hidden = true;
  $("#navigation").hidden = true;
  resetLoginForm();
  $("#visitors").textContent = "Visitors: —";
}

function displayPhoto() {
  const photo = sessionStorage.getItem(photoKey);
  $("#avatar").hidden = !photo;
  $("#avatar-placeholder").hidden = !!photo;
  if (photo) $("#avatar").src = photo;
  else $("#avatar").removeAttribute("src");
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
    $("#navigation").hidden = false;
    showTab(currentTab);
    $("#connection").textContent = "Live";
    message("");
    render();
    displayPhoto();
  } catch (error) {
    $("#connection").textContent = "Not connected";
    message(error.message);
    if (error.message.includes("Session expired")) {
      sessionStorage.removeItem(sessionKey);
      sessionStorage.removeItem(photoKey);
      session = null;
      board = null;
      showLanding();
    }
  } finally {
    refreshing = false;
  }
}

function resetLoginForm() {
  const form = $("#login-form");
  form.reset();
  form.elements.employee.readOnly = false;
  form.elements.pin.required = false;
  $("#pin-label").hidden = true;
  $("#change-employee").hidden = true;
  awaitingPin = false;
}

function openEditor(team, countries) {
  editing = { id: team.id, version: team.version };
  const form = $("#edit-form");
  const select = form.elements.name;
  select.replaceChildren();
  const normalized = (name) => name.trim().toUpperCase();
  const selectedCountry = countries.find((country) => normalized(country) === normalized(team.name));
  const defaultName = `Team ${String(team.id).padStart(2, "0")}`;
  if (!selectedCountry) {
    const current = element("option", `Keep current name: ${team.name}`);
    current.value = team.name;
    select.append(current);
  } else {
    const release = element("option", `Release country (${defaultName})`);
    release.value = defaultName;
    release.disabled = board.teams.some((other) =>
      other.id !== team.id && normalized(other.name) === normalized(defaultName));
    select.append(release);
  }
  for (const country of countries) {
    const used = board.teams.some((other) =>
      other.id !== team.id && normalized(other.name) === normalized(country));
    const option = element("option", used ? `${country} (already selected)` : country);
    option.value = country;
    option.disabled = used;
    select.append(option);
  }
  select.value = selectedCountry || team.name;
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

$("#change-employee").addEventListener("click", () => {
  const form = $("#login-form");
  form.elements.employee.readOnly = false;
  form.elements.pin.value = "";
  form.elements.pin.required = false;
  $("#pin-label").hidden = true;
  $("#change-employee").hidden = true;
  awaitingPin = false;
  message("");
  form.elements.employee.focus();
});
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const changeButton = $("#change-employee");
  button.disabled = true;
  changeButton.disabled = true;
  form.elements.employee.readOnly = true;
  try {
    const employee = form.elements.employee.value.trim();
    const name = form.elements.display.value.trim();
    if (!employee || !name) throw new Error("Enter an employee ID and display name.");
    if (!awaitingPin) {
      const role = await rpc("bco_2026_role", { p_employee_id: employee });
      if (role.committee) {
        awaitingPin = true;
        $("#pin-label").hidden = false;
        form.elements.pin.required = true;
        changeButton.hidden = false;
        message("Committee member: enter the shared PIN.");
        form.elements.pin.focus();
        return;
      }
    }
    const payload = { p_employee_id: employee, p_name: name };
    if (awaitingPin) payload.p_pin = form.elements.pin.value;
    const data = await rpc("bco_2026_login", payload);
    session = data.token;
    sessionStorage.setItem(sessionKey, session);
    resetLoginForm();
    currentTab = "home";
    await refresh();
    if (data.pin_rejected && board) message("Five incorrect PIN attempts. You are signed in as a guest.");
  } catch (error) {
    message(error.message);
  } finally {
    button.disabled = false;
    changeButton.disabled = false;
    if (!awaitingPin) form.elements.employee.readOnly = false;
  }
});
document.querySelectorAll("#navigation button").forEach((button) => {
  button.addEventListener("click", () => showTab(button.dataset.tab));
});
$("#open-rankings").addEventListener("click", () => showTab("rankings"));
$("#photo").addEventListener("change", (event) => {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file) return;
  if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
    message("Choose an image smaller than 5 MB.");
    input.value = "";
    return;
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    try {
      const scale = Math.min(256 / image.width, 256 / image.height, 1);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Unable to process this picture.");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      sessionStorage.setItem(photoKey, canvas.toDataURL("image/jpeg", 0.82));
      displayPhoto();
      message("");
    } catch (error) {
      message(`Could not save your picture on this device: ${error.message}`);
    } finally {
      URL.revokeObjectURL(url);
      input.value = "";
    }
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    input.value = "";
    message("Could not read that picture. Choose a valid image.");
  };
  image.src = url;
});
$("#remove-photo").addEventListener("click", () => {
  sessionStorage.removeItem(photoKey);
  displayPhoto();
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
async function signOut(switchToCommittee) {
  $("#signout").disabled = true;
  $("#switch-committee").disabled = true;
  try {
    await rpc("bco_2026_logout", { p_token: session });
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(photoKey);
    session = null;
    board = null;
    currentTab = "home";
    showLanding();
    displayPhoto();
    $("#connection").textContent = "Not connected";
    message(switchToCommittee ? "Enter your employee ID to sign in as committee." : "");
  } catch (error) {
    message(error.message);
  } finally {
    $("#signout").disabled = false;
    $("#switch-committee").disabled = false;
  }
}
$("#signout").addEventListener("click", () => signOut(false));
$("#switch-committee").addEventListener("click", () => signOut(true));

updateCountdown();
setInterval(updateCountdown, 30000);
setInterval(refresh, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
if (session) refresh();
